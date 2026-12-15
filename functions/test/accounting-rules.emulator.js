const { test, before, after, beforeEach } = require("node:test"),
  assert = require("node:assert/strict"),
  { readFileSync } = require("node:fs"),
  { resolve } = require("node:path");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const {
    doc,
    getDoc,
    getDocs,
    collection,
    setDoc,
  } = require("firebase/firestore"),
  { Firestore } = require("@google-cloud/firestore");
const { createService } = require("../accounting/service"),
  { createService: createBusiness } = require("../business/service");
const PROJECT = "demo-accounting";
let env,
  db,
  service,
  business,
  n = 0;
const send = (action, payload = {}, extra = {}) =>
  service("owner", { action, payload, requestId: "request" + ++n, ...extra });
before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw Error("Firestore emulator required.");
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: {
      rules: readFileSync(resolve(__dirname, "../../firestore.rules"), "utf8"),
    },
  });
  db = new Firestore({ projectId: PROJECT });
  service = createService(db, () => "2027-03-15T12:00:00Z");
  business = createBusiness(db, () => "2027-03-15T12:00:00Z");
});
beforeEach(async () => {
  await env.clearFirestore();
  for (const [uid, status, sections] of [
    ["owner", "approved", ["business"]],
    ["other", "approved", ["business"]],
    ["desk", "approved", ["desk"]],
    ["pending", "pending", ["business"]],
    ["revoked", "revoked", ["business"]],
  ])
    await db
      .doc("loginApprovals/" + uid)
      .set({ status, accessSections: sections });
  await db
    .doc("businesses/owner/clients/customer")
    .set({ name: "Synthetic Customer" });
  await send("initialize", {
    name: "Synthetic Business",
    startDate: "2027-01-01",
  });
  await send("activate", { confirm: true });
});
after(async () => {
  await env?.cleanup();
  await db?.terminate();
});
const web = (uid) =>
  uid
    ? env
        .authenticatedContext(uid, { email: uid + "@example.test" })
        .firestore()
    : env.unauthenticatedContext().firestore();
test("only approved business owner reads books; direct writes and request receipts are denied", async () => {
  for (const type of [
    "settings",
    "accounts",
    "vendors",
    "documents",
    "journals",
    "statementRows",
    "reconciliations",
    "activity",
  ])
    await assertSucceeds(
      getDocs(collection(web("owner"), "accountingBooks", "owner", type)),
    );
  for (const uid of [null, "other", "desk", "pending", "revoked"]) {
    await assertFails(
      getDocs(collection(web(uid), "accountingBooks", "owner", "accounts")),
    );
    await assertFails(
      getDoc(doc(web(uid), "accountingBooks", "owner", "settings", "profile")),
    );
  }
  await assertFails(
    setDoc(
      doc(web("owner"), "accountingBooks", "owner", "journals", "forged"),
      { lines: [] },
    ),
  );
  await assertFails(
    getDocs(collection(web("owner"), "accountingBooks", "owner", "requests")),
  );
});
test("real Firestore transactions post partial payments atomically and retries are idempotent", async () => {
  await send(
    "issueDocument",
    {
      kind: "invoice",
      contactId: "customer",
      date: "2027-01-02",
      dueDate: "2027-02-02",
      lines: [{ accountId: "services", amountCents: 10000, taxable: true }],
      taxPercent: 10,
    },
    { id: "invoice" },
  );
  const request = {
    action: "payDocument",
    requestId: "same-payment",
    payload: {
      documentId: "invoice",
      date: "2027-02-01",
      amountCents: 5500,
      bankAccountId: "checking",
    },
  };
  await Promise.all([service("owner", request), service("owner", request)]);
  assert.equal(
    (await db.doc("accountingBooks/owner/documents/invoice").get()).data()
      .balanceCents,
    5500,
  );
  assert.equal(
    (await db.collection("accountingBooks/owner/journals").get()).size,
    2,
  );
  assert.equal(
    (await db.collection("accountingBooks/owner/settlements").get()).size,
    1,
  );
});
test("portal and ledger commit together; failed posting leaves no source write", async () => {
  await db.doc("businesses/owner/settings/profile").set({ name: "Business" });
  await db.doc("businesses/owner/jobs/job").set({
    clientId: "customer",
    title: "Repair",
    invoiceId: "",
    baseline: {
      lines: [],
      subtotalCents: 10000,
      discountCents: 0,
      taxableCents: 0,
      taxPercent: 0,
      totalCents: 10000,
    },
    document: { terms: "" },
    version: 1,
  });
  const command = (action, payload, extra = {}) =>
    business("owner", { action, payload, requestId: "portal" + ++n, ...extra });
  await command("recordPayment", {
    jobId: "job",
    amountCents: 1000,
    date: "2027-01-02",
    bankAccountId: "checking",
  });
  assert.equal(
    (await db.collection("businesses/owner/payments").get()).size,
    1,
  );
  assert.equal(
    (await db.collection("accountingBooks/owner/deposits").get()).size,
    1,
  );
  await assert.rejects(
    command("recordPayment", {
      jobId: "job",
      amountCents: 2000,
      date: "2027-01-02",
      bankAccountId: "missing",
    }),
    /not found/,
  );
  assert.equal(
    (await db.collection("businesses/owner/payments").get()).size,
    1,
  );
});
test("revocation stops server commands and subsequent reads", async () => {
  await db
    .doc("loginApprovals/owner")
    .set({ status: "revoked", accessSections: ["business"] });
  await assert.rejects(send("saveVendor", { name: "Blocked" }), /approval/);
  await assertFails(
    getDocs(collection(web("owner"), "accountingBooks", "owner", "accounts")),
  );
  assert.equal(
    (await db.collection("accountingBooks/owner/vendors").get()).size,
    0,
  );
});

test("retained vendor credits persist and apply atomically with real Firestore serialization", async () => {
  await send("saveVendor", { name: "Synthetic Vendor" }, { id: "vendor" });
  const bill = {
    kind: "bill",
    contactId: "vendor",
    date: "2027-01-02",
    dueDate: "2027-02-02",
    lines: [{ accountId: "materials", amountCents: 10000 }],
  };
  await send("issueDocument", bill, { id: "old" });
  await send("payDocument", {
    documentId: "old",
    date: "2027-01-03",
    amountCents: 10000,
    bankAccountId: "checking",
  });
  await send(
    "retainCredit",
    {
      documentId: "old",
      date: "2027-01-04",
      amountCents: 3000,
      reason: "Vendor credit",
    },
    { id: "credit" },
  );
  await send(
    "issueDocument",
    { ...bill, lines: [{ accountId: "tools", amountCents: 2000 }] },
    { id: "new" },
  );
  await send("applyVendorCredit", {
    creditId: "credit",
    documentId: "new",
    date: "2027-01-05",
    amountCents: 2000,
  });
  assert.equal(
    (await db.doc("accountingBooks/owner/documents/new").get()).data()
      .balanceCents,
    0,
  );
  assert.equal(
    (await db.doc("accountingBooks/owner/vendorCredits/credit").get()).data()
      .remainingCents,
    1000,
  );
  await assertSucceeds(
    getDocs(
      collection(web("owner"), "accountingBooks", "owner", "vendorCredits"),
    ),
  );
  await assertFails(
    getDocs(
      collection(web("other"), "accountingBooks", "owner", "vendorCredits"),
    ),
  );
});
test("verified guest reads only the selected books and loses access on revocation", async () => {
  const token = { email: "guest@example.test", email_verified: true };
  const guest = env.authenticatedContext("guest", token).firestore();
  const grant = {
    email: token.email,
    rights: ["view"],
    active: true,
    version: 0,
  };
  const books = collection(guest, "accountingBooks/owner/accounts");
  await send("invite", grant);
  await assertFails(getDocs(books));
  await service(
    "guest",
    { action: "acceptInvite", ownerId: "owner", requestId: "accept" },
    token,
  );
  await assertSucceeds(getDocs(books));
  await assertFails(getDocs(collection(guest, "businesses/owner/clients")));
  await assertFails(setDoc(doc(books, "checking"), { name: "changed" }));
  await send("invite", { ...grant, version: 2, active: false });
  await assertFails(getDocs(books));
});
test("concurrent reviewed edits to a paid invoice leave one active replacement", async () => {
  const p = {
    kind: "invoice",
    contactId: "customer",
    date: "2027-01-04",
    dueDate: "2027-01-30",
    lines: [{ accountId: "services", amountCents: 10000 }],
  };
  await send("issueDocument", p, { id: "first" });
  await send("payDocument", {
    documentId: "first",
    date: "2027-01-05",
    bankAccountId: "checking",
    amountCents: 3000,
  });
  const d = (
    await db.doc("accountingBooks/owner/documents/first").get()
  ).data();
  const payload = {
    reason: "Fix service",
    version: d.version,
    replacement: { ...p, title: "Corrected" },
  };
  const attempts = await Promise.all(
    ["fixA", "fixB"].map(async (requestId) => {
      const params = { requestId, id: d.journalId };
      const { review } = await send("correct", payload, {
        ...params,
        preview: true,
      });
      return () => send("correct", payload, { ...params, review });
    }),
  );
  const results = await Promise.allSettled(attempts.map((fn) => fn()));
  assert.equal(
    results.filter((r) => r.status === "fulfilled").length,
    1,
    results.map((r) => r.reason?.message).join(","),
  );
  const docs = (
    await db.collection("accountingBooks/owner/documents").get()
  ).docs.map((d) => d.data());
  assert.equal(docs.length, 2);
  assert.equal(docs.find((d) => d.status === "issued").balanceCents, 7000);
});
