"use strict";
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { doc, setDoc, getDoc, serverTimestamp } = require("firebase/firestore");
const { Firestore } = require("@google-cloud/firestore");
const { createService } = require("../estimate-ai/service");
const PROJECT = "demo-estimate-ai";
let env, db;
let n = 0;
const raw = {
  title: "Repair",
  lines: [
    {
      templateId: null,
      group: "Work",
      description: "Repair wall",
      minutes: 60,
      materialQuantity: 1,
      materialUnitCostCents: 1000,
      subcontractCents: 0,
      travelCents: 0,
      otherCents: 0,
    },
  ],
  assumptions: [],
  questions: [],
};
before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw Error("Requires Firestore emulator");
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: {
      rules: readFileSync(resolve(__dirname, "../../firestore.rules"), "utf8"),
    },
  });
  db = new Firestore({ projectId: PROJECT });
});
after(async () => {
  await env?.cleanup();
  await db?.terminate();
});
beforeEach(async () => {
  await env.clearFirestore();
  await db
    .doc("loginApprovals/owner")
    .set({ status: "approved", accessSections: ["business"] });
  await db
    .doc("loginApprovals/other")
    .set({ status: "approved", accessSections: ["business"] });
  await db.doc("businesses/owner/clients/client").set({ name: "Client" });
  await db
    .doc("businesses/owner/settings/profile")
    .set({ name: "Business", costRateCents: 2500 });
});
const adminDb = () =>
  env
    .authenticatedContext("admin", { email: "andrewpcarlson85@gmail.com" })
    .firestore();
const config = (version = 1, enabled = true, limit = 100) => ({
  version,
  aiEstimates: { enabled, monthlyLimit: limit },
  updatedAt: serverTimestamp(),
  updatedBy: "andrewpcarlson85@gmail.com",
});
test("only administrator can enable add-ons, adjust limits or operate the platform switch with version checks", async () => {
  const admin = adminDb();
  await assertSucceeds(
    setDoc(doc(admin, "businessFeatureSettings/owner"), config()),
  );
  await assertSucceeds(
    setDoc(doc(admin, "businessFeatureSettings/owner"), config(2, false, 25)),
  );
  await assertFails(
    setDoc(doc(admin, "businessFeatureSettings/owner"), config(2)),
  );
  await assertFails(
    setDoc(doc(admin, "businessFeatureSettings/owner"), config(3, true, -1)),
  );
  await assertFails(
    setDoc(doc(admin, "businessFeatureSettings/owner"), {
      ...config(3),
      extra: "unexpected",
    }),
  );
  await assertSucceeds(
    setDoc(doc(admin, "businessAiConfig/platform"), {
      version: 1,
      enabled: true,
      updatedAt: serverTimestamp(),
      updatedBy: "andrewpcarlson85@gmail.com",
    }),
  );
  for (const context of [
    env.unauthenticatedContext(),
    env.authenticatedContext("owner"),
    env.authenticatedContext("other"),
  ]) {
    await assertFails(
      setDoc(
        doc(context.firestore(), "businessFeatureSettings/owner"),
        config(3),
      ),
    );
    await assertFails(
      setDoc(doc(context.firestore(), "businessAiConfig/platform"), {
        version: 2,
        enabled: false,
      }),
    );
  }
  await assertSucceeds(
    getDoc(
      doc(
        env.authenticatedContext("owner").firestore(),
        "businessFeatureSettings/owner",
      ),
    ),
  );
  await assertFails(
    getDoc(
      doc(
        env.authenticatedContext("other").firestore(),
        "businessFeatureSettings/owner",
      ),
    ),
  );
});
test("only approved owner and admin read AI results/usage; no browser can write them", async () => {
  for (const path of [
    "businesses/owner/aiEstimateRuns/result",
    "businesses/owner/aiUsage/2026-12",
  ]) {
    await db.doc(path).set({ state: "completed", result: raw });
    await assertSucceeds(getDoc(doc(adminDb(), path)));
    await assertSucceeds(
      getDoc(doc(env.authenticatedContext("owner").firestore(), path)),
    );
    for (const context of [
      env.unauthenticatedContext(),
      env.authenticatedContext("other"),
    ])
      await assertFails(getDoc(doc(context.firestore(), path)));
    await assertFails(
      setDoc(doc(env.authenticatedContext("owner").firestore(), path), {
        used: 0,
      }),
    );
    await assertFails(setDoc(doc(adminDb(), path), { used: 0 }));
  }
  await db.doc("loginApprovals/owner").update({ status: "revoked" });
  await assertFails(
    getDoc(
      doc(
        env.authenticatedContext("owner").firestore(),
        "businesses/owner/aiEstimateRuns/result",
      ),
    ),
  );
});
test("real transactions deduplicate paid work and serialize competing quota reservations", async () => {
  await db
    .doc("businessFeatureSettings/owner")
    .set({ version: 1, aiEstimates: { enabled: true, monthlyLimit: 1 } });
  await db.doc("businessAiConfig/platform").set({ version: 1, enabled: true });
  let calls = 0;
  const service = createService(db, {
    model: "test",
    configured: () => true,
    prepare: async (p) => p,
    generate: async () => {
      calls++;
      return { result: raw, usage: { inputTokens: 100, outputTokens: 20 } };
    },
  });
  const p = {
    action: "generate",
    requestId: "same",
    clientId: "client",
    description: "Repair wall",
  };
  const same = await Promise.all([service("owner", p), service("owner", p)]);
  assert.equal(calls, 1);
  assert.ok(same.some((r) => r.state === "completed"));
  await assert.rejects(
    service("owner", { ...p, requestId: "different" }),
    /allowance reached/,
  );
  assert.equal(
    (
      await db
        .doc("businesses/owner/aiUsage/" + new Date().toISOString().slice(0, 7))
        .get()
    ).data().used,
    1,
  );
});
test("real transactions permit only one new concurrent generation with a larger allowance", async () => {
  await db
    .doc("businessFeatureSettings/owner")
    .set({ version: 1, aiEstimates: { enabled: true, monthlyLimit: 100 } });
  await db.doc("businessAiConfig/platform").set({ version: 1, enabled: true });
  let release, started;
  const gate = new Promise((r) => (release = r)),
    ready = new Promise((r) => (started = r));
  let calls = 0;
  const service = createService(db, {
    model: "test",
    configured: () => true,
    prepare: async (p) => p,
    generate: async () => {
      calls++;
      started();
      await gate;
      return { result: raw };
    },
  });
  const send = (requestId) =>
    service("owner", {
      action: "generate",
      requestId,
      clientId: "client",
      description: "Repair",
    });
  const first = send("first");
  await ready;
  await assert.rejects(send("second"), /Another generation/);
  release();
  await first;
  assert.equal(calls, 1);
});
