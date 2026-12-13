"use strict";
const { test, before, after } = require("node:test"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
const {
    initializeTestEnvironment,
    assertSucceeds,
    assertFails,
  } = require("@firebase/rules-unit-testing"),
  { doc, getDoc, setDoc } = require("firebase/firestore"),
  { ref, uploadBytes, getBytes } = require("firebase/storage");
let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-business-mail",
    firestore: { rules: fs.readFileSync("../firestore.rules", "utf8") },
    storage: { rules: fs.readFileSync("../storage.rules", "utf8") },
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [uid, status, sections] of [
      ["owner", "approved", ["business"]],
      ["other", "approved", ["business"]],
      ["desk", "approved", ["desk"]],
      ["revoked", "revoked", ["business"]],
    ])
      await setDoc(doc(db, "loginApprovals", uid), {
        status,
        accessSections: sections,
      });
    for (const [path, data] of [
      ["businessMailSettings/owner", { sender: "owner@example.test" }],
      ["businessMailSecrets/owner", { refresh_token: "PRIVATE" }],
      ["businessMailOAuthStates/state", { uid: "owner" }],
      [
        "businesses/owner/mailDeliveries/message",
        { status: "draft", to: "customer@example.test" },
      ],
    ])
      await setDoc(doc(db, path), data);
    await uploadBytes(
      ref(ctx.storage(), "businessMail/owner/message/document.pdf"),
      new Uint8Array([37, 80, 68, 70]),
      { contentType: "application/pdf" },
    );
  });
});
after(async () => {
  await env?.cleanup();
});
test("approved owner reads only their settings and delivery records; all direct writes denied", async () => {
  const db = env.authenticatedContext("owner").firestore();
  await assertSucceeds(getDoc(doc(db, "businessMailSettings/owner")));
  await assertSucceeds(
    getDoc(doc(db, "businesses/owner/mailDeliveries/message")),
  );
  await assertFails(
    setDoc(doc(db, "businesses/owner/mailDeliveries/message"), {
      status: "queued",
    }),
  );
  await assertFails(
    setDoc(doc(db, "businessMailSettings/owner"), { autoInvoices: true }),
  );
  for (const path of [
    "businessMailSecrets/owner",
    "businessMailOAuthStates/state",
    "businesses/owner/mailLocks/canonical",
  ])
    await assertFails(getDoc(doc(db, path)));
});
test("other tenants, desk-only, revoked and signed-out users cannot read owner email data", async () => {
  for (const ctx of [
    env.authenticatedContext("other"),
    env.authenticatedContext("desk"),
    env.authenticatedContext("revoked"),
    env.unauthenticatedContext(),
  ]) {
    await assertFails(
      getDoc(doc(ctx.firestore(), "businessMailSettings/owner")),
    );
    await assertFails(
      getDoc(doc(ctx.firestore(), "businesses/owner/mailDeliveries/message")),
    );
  }
});
test("PDF artifacts are private, immutable from clients and approval revocation is immediate", async () => {
  const owner = env.authenticatedContext("owner");
  await assertSucceeds(
    getBytes(ref(owner.storage(), "businessMail/owner/message/document.pdf")),
  );
  await assertFails(
    uploadBytes(
      ref(owner.storage(), "businessMail/owner/message/document.pdf"),
      new Uint8Array([1]),
    ),
  );
  await assertFails(
    getBytes(
      ref(
        env.authenticatedContext("other").storage(),
        "businessMail/owner/message/document.pdf",
      ),
    ),
  );
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), "loginApprovals/owner"), {
      status: "revoked",
      accessSections: ["business"],
    });
  });
  await assertFails(
    getBytes(ref(owner.storage(), "businessMail/owner/message/document.pdf")),
  );
  assert.ok(true);
});
test("real Firestore canonical locks and claims prevent duplicate sends across concurrent drafts/workers", async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw Error("This test requires the Firestore emulator.");
  const admin = require("firebase-admin"),
    app = admin.initializeApp(
      { projectId: "demo-business-mail" },
      "mail-real-transactions",
    ),
    db = app.firestore(),
    files = new Map();
  try {
    await db
      .collection("loginApprovals")
      .doc("transaction-owner")
      .set({ status: "approved", accessSections: ["business"] });
    await db
      .collection("businesses")
      .doc("transaction-owner")
      .collection("clients")
      .doc("customer")
      .set({ name: "Transaction Customer", email: "customer@example.test" });
    const M = require("../mail/model"),
      now = () => "2027-03-01T15:00:00.000Z";
    let seq = 0,
      sends = 0;
    const books = require("../accounting/service").createService(db, now),
      financial = (action, payload = {}, extra = {}) =>
        books("transaction-owner", {
          action,
          payload,
          requestId: "real-mail-" + ++seq,
          ...extra,
        });
    await financial("initialize", {
      name: "Real transaction books",
      startDate: "2027-01-01",
    });
    await financial("activate", { confirm: true });
    const invoice = await financial("issueDocument", {
      kind: "invoice",
      contactId: "customer",
      title: "Service",
      date: "2027-02-01",
      dueDate: "2027-02-15",
      lines: [
        { accountId: "services", description: "Work", amountCents: 10000 },
      ],
    });
    await db
      .collection("businessMailSettings")
      .doc("transaction-owner")
      .set({
        ...M.defaults(),
        connected: true,
        sender: "owner@example.test",
        connectionId: "connection",
        version: 1,
      });
    const deps = {
      wait: async () => {},
      now,
      pdf: async () => Buffer.from("%PDF-test"),
      savePdf: async (p, b) => files.set(p, b),
      readPdf: async (p) => files.get(p),
      accessToken: async () => "fake-token",
      send: async () => ({ id: "accepted-" + ++sends }),
    };
    const service = require("../mail/service").createService(db, deps),
      worker = require("../mail/worker").createWorker(db, service, deps),
      pointer = { type: "invoice", source: "accounting", id: invoice.id };
    const [a, b] = await Promise.all([
      service.preview("transaction-owner", pointer),
      service.preview("transaction-owner", pointer),
    ]);
    const queued = await Promise.allSettled([
      service.queue("transaction-owner", a),
      service.queue("transaction-owner", b),
    ]);
    assert.equal(queued.filter((r) => r.status === "fulfilled").length, 1);
    const job = (await service.deliveries("transaction-owner")).find(
      (d) => d.status === "queued",
    );
    assert.ok(job);
    await Promise.all([
      worker.process("transaction-owner", job.id),
      worker.process("transaction-owner", job.id),
    ]);
    assert.equal(sends, 1);
    assert.equal(
      (await service.deliveries("transaction-owner")).find(
        (d) => d.id === job.id,
      ).status,
      "sent",
    );
  } finally {
    await app.delete();
  }
});
