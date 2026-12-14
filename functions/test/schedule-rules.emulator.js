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
const { doc, getDoc, setDoc } = require("firebase/firestore");
const { Firestore } = require("@google-cloud/firestore");
const { createService } = require("../business/service");
const { hash, publicSchedule } = require("../business/schedule-service");
const M = require("../business/schedule-model");
const PROJECT = "demo-project-schedule";
let env,
  db,
  service,
  n = 0;
const send = async (action, payload = {}) => {
  if (action === "scheduleShare")
    payload = {
      ...payload,
      shareVersion: (await send("scheduleGet")).share.version,
    };
  return service("owner", {
    action,
    requestId: "req" + ++n,
    payload: { jobId: "job", ...payload },
  });
};
const item = {
  id: "phase",
  title: "Preparation",
  startDay: 1,
  duration: 1,
  status: "planned",
  visible: true,
};
before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error("Requires Firestore emulator");
  env = await initializeTestEnvironment({
    projectId: PROJECT,
    firestore: {
      rules: readFileSync(resolve(__dirname, "../../firestore.rules"), "utf8"),
    },
  });
  db = new Firestore({ projectId: PROJECT });
  service = createService(db, () => "2026-12-13T12:00:00.000Z");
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
    .doc("businesses/owner/jobs/job")
    .set({ title: "Client job", clientId: "client", status: "scheduled" });
  await db
    .doc("businesses/owner/settings/profile")
    .set({ name: "Business", timezone: "America/Chicago" });
  await db.doc("businesses/owner/schedules/job").set({
    ...M.normalize({ startDate: "2026-12-14", items: [item] }),
    jobId: "job",
    version: 1,
    publishedVersion: 0,
  });
});
test("only approved owner reads drafts; all direct writes and all share metadata reads are denied", async () => {
  const owner = env.authenticatedContext("owner").firestore();
  await assertSucceeds(getDoc(doc(owner, "businesses/owner/schedules/job")));
  for (const context of [
    env.unauthenticatedContext(),
    env.authenticatedContext("other"),
  ])
    await assertFails(
      getDoc(doc(context.firestore(), "businesses/owner/schedules/job")),
    );
  await assertFails(
    setDoc(doc(owner, "businesses/owner/schedules/job"), { items: [] }),
  );
  for (const collection of ["scheduleShares", "scheduleShareSecrets"]) {
    await db.doc(collection + "/secret").set({ token: "SECRET" });
    for (const context of [
      env.unauthenticatedContext(),
      env.authenticatedContext("owner", {
        email: "andrewpcarlson85@gmail.com",
      }),
    ]) {
      await assertFails(
        getDoc(doc(context.firestore(), collection + "/secret")),
      );
      await assertFails(
        setDoc(doc(context.firestore(), collection + "/secret"), {
          enabled: true,
        }),
      );
    }
  }
  await db.doc("loginApprovals/owner").update({ status: "revoked" });
  await assertFails(getDoc(doc(owner, "businesses/owner/schedules/job")));
});
test("real transactions serialize competing reviewed edits without losing work", async () => {
  const change = { type: "move", id: "phase", startDay: 2 };
  const preview = await send("schedulePreview", { version: 1, change });
  const payload = { version: 1, change, previewHash: preview.previewHash };
  const outcomes = await Promise.allSettled([
    send("scheduleApply", payload),
    send("scheduleApply", payload),
  ]);
  assert.equal(outcomes.filter((r) => r.status === "fulfilled").length, 1);
  assert.match(
    outcomes.find((r) => r.status === "rejected").reason.message,
    /changed/,
  );
  assert.equal(
    (await db.doc("businesses/owner/schedules/job").get()).data().version,
    2,
  );
});
test("real transaction shifts linked visit and deduplicates repeat requests", async () => {
  await db.doc("businesses/owner/visits/visit").set({
    jobId: "job",
    clientId: "client",
    scheduleItemId: "phase",
    date: "2026-12-14",
    start: "09:00",
    end: "10:00",
    workerIds: ["owner"],
    version: 1,
  });
  const change = { type: "move", id: "phase", startDay: 3 };
  const preview = await send("schedulePreview", { version: 1, change });
  const input = {
    action: "scheduleApply",
    requestId: "dedup",
    payload: {
      jobId: "job",
      version: 1,
      change,
      previewHash: preview.previewHash,
    },
  };
  const result = await Promise.all([
    service("owner", input),
    service("owner", input),
  ]);
  assert.deepEqual(result[0], result[1]);
  const visit = (await db.doc("businesses/owner/visits/visit").get()).data();
  assert.equal(visit.date, "2026-12-16");
  assert.equal(visit.version, 2);
  assert.equal(
    (await db.doc("businesses/owner/schedules/job").get()).data().version,
    2,
  );
});
test("public snapshots stay separate from drafts and revocation/approval apply immediately", async () => {
  const preview = await send("scheduleClientPreview", { version: 1 });
  const { token } = await send("schedulePublish", {
    version: 1,
    previewHash: preview.previewHash,
  });
  assert.equal(
    (await publicSchedule(db, token, "2026-12-14T00:00:00.000Z")).items[0]
      .title,
    "Preparation",
  );
  const secret = (
    await db.doc("scheduleShareSecrets/" + hash(["owner", "job"])).get()
  ).data();
  assert.equal(secret.token, token);
  await db
    .doc("businesses/owner/schedules/job")
    .update({ items: [{ ...item, title: "PRIVATE DRAFT" }] });
  assert.equal(
    (await publicSchedule(db, token, "2026-12-14T00:00:00.000Z")).items[0]
      .title,
    "Preparation",
  );
  await db.doc("loginApprovals/owner").update({ status: "revoked" });
  assert.equal(await publicSchedule(db, token), null);
  await db.doc("loginApprovals/owner").update({ status: "approved" });
  await send("scheduleShare", { version: 1, operation: "revoke" });
  assert.equal(await publicSchedule(db, token), null);
});
