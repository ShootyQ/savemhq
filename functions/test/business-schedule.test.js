"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const M = require("../business/schedule-model");
const { createService } = require("../business/service");
const { publicSchedule } = require("../business/schedule-service");
const { Store } = require("./helpers/business-store");
const task = (id, startDay = 1, extra = {}) => ({
  id,
  title: id,
  startDay,
  duration: 1,
  status: "planned",
  ...extra,
});
function fixture() {
  const db = new Store();
  let n = 0;
  db.seed("loginApprovals/owner", {
    status: "approved",
    accessSections: ["business"],
  });
  db.seed("businesses/owner/jobs/job", {
    title: "Client project",
    clientId: "client",
    status: "scheduled",
    notes: "PRIVATE JOB",
    baseline: { totalCents: 999999 },
  });
  db.seed("businesses/owner/settings/profile", {
    name: "Business",
    contact: "Public contact",
    timezone: "America/Chicago",
  });
  const service = createService(db, () => "2026-12-13T12:00:00.000Z");
  const send = async (action, payload = {}, extra = {}) => {
    if (action === "scheduleShare" && payload.shareVersion === undefined)
      payload = {
        ...payload,
        shareVersion: (await send("scheduleGet")).share.version,
      };
    return service("owner", {
      action,
      requestId: "req" + ++n,
      payload: { jobId: "job", ...payload },
      ...extra,
    });
  };
  const get = () => send("scheduleGet");
  async function apply(change, extra = {}) {
    const { plan } = await get();
    const p = { version: plan.version, change };
    const preview = await send("schedulePreview", p);
    return send("scheduleApply", {
      ...p,
      previewHash: preview.previewHash,
      ...extra,
    });
  }
  const seed = (p) =>
    db.seed("businesses/owner/schedules/job", {
      ...M.normalize(p),
      version: 1,
      publishedVersion: 0,
      jobId: "job",
    });
  async function publish() {
    const { plan } = await get();
    const preview = await send("scheduleClientPreview", {
      version: plan.version,
    });
    return send("schedulePublish", {
      version: plan.version,
      previewHash: preview.previewHash,
    });
  }
  return { db, service, send, get, apply, seed, publish };
}
test("browser/server model parity and workdays across DST, weekends, days off and undated tasks", () => {
  assert.equal(
    fs.readFileSync(require.resolve("../business/schedule-model"), "utf8"),
    fs.readFileSync(
      require.resolve("../../js/business/schedule-model"),
      "utf8",
    ),
  );
  let p = M.normalize({
    startDate: "2026-03-06",
    daysOff: ["2026-03-09"],
    items: [task("a", 1, { duration: 3 })],
  });
  assert.deepEqual(M.itemDates(p, p.items[0]), [
    "2026-03-06",
    "2026-03-10",
    "2026-03-11",
  ]);
  p = M.normalize({ ...p, workdays: [0, 1, 2, 3, 4, 5, 6] });
  assert.deepEqual(M.itemDates(p, p.items[0]), [
    "2026-03-06",
    "2026-03-07",
    "2026-03-08",
  ]);
  assert.deepEqual(M.itemDates({ ...p, startDate: "" }, p.items[0]), []);
  assert.throws(() => M.normalize({ startDate: "2026-02-30" }), /valid date/);
  assert.throws(() => M.normalize({ workdays: [] }), /weekday/);
});
test("cascade keeps parallel offsets and excludes pinned, started and complete work", () => {
  const p = M.normalize({
    items: [
      task("a"),
      task("b", 2),
      task("c", 2),
      task("pin", 3, { pinned: true }),
      task("done", 4, { status: "complete" }),
      task("started", 5, { status: "in-progress" }),
    ],
  });
  const next = M.change(p, {
    type: "move",
    id: "a",
    startDay: 3,
    cascade: true,
  });
  assert.deepEqual(
    next.items.map((i) => [i.id, i.startDay]),
    [
      ["a", 3],
      ["pin", 3],
      ["b", 4],
      ["c", 4],
      ["done", 4],
      ["started", 5],
    ],
  );
  assert.throws(
    () => M.change(p, { type: "move", id: "done", startDay: 9 }),
    /fixed/,
  );
  assert.throws(
    () => M.change(p, { type: "move", id: "b", startDay: 0 }),
    /whole number/,
  );
});
test("calendar protects fixed dates; started duration can change, completed duration cannot", () => {
  const p = M.normalize({
    startDate: "2026-12-14",
    items: [task("a", 1, { status: "in-progress" })],
  });
  assert.throws(
    () =>
      M.change(p, { type: "settings", settings: { startDate: "2026-12-15" } }),
    /fixed work/,
  );
  assert.equal(
    M.change(p, { type: "item", item: { ...p.items[0], duration: 3 } }).items[0]
      .duration,
    3,
  );
  assert.throws(
    () =>
      M.change(M.normalize({ items: [task("a", 1, { status: "complete" })] }), {
        type: "item",
        item: task("a", 1, { status: "complete", duration: 2 }),
      }),
    /Completed/,
  );
});
test("copy clears dates, history, links, private notes, status and pinned flags", async () => {
  const f = fixture();
  f.db.seed("businesses/owner/schedules/source", {
    ...M.normalize({
      startDate: "2026-12-14",
      items: [
        task("old", 2, {
          privateNotes: "SECRET",
          pinned: true,
          status: "complete",
        }),
      ],
    }),
    token: "secret",
  });
  await f.apply({ type: "copy", sourceJobId: "source" });
  const p = (await f.get()).plan;
  assert.equal(p.startDate, "");
  assert.equal(p.items[0].privateNotes, "");
  assert.equal(p.items[0].status, "planned");
  assert.equal(p.items[0].pinned, false);
  assert.equal(p.token, undefined);
  await assert.rejects(
    f.apply({ type: "copy", sourceJobId: "source" }),
    /empty/,
  );
});
test("preview/apply is atomic, versioned, reviewed and idempotent", async () => {
  const f = fixture();
  const p = { version: 0, change: { type: "item", item: task("a") } };
  const preview = await f.send("schedulePreview", p);
  assert.equal((await f.get()).plan.version, 0);
  await assert.rejects(
    f.send("scheduleApply", { ...p, previewHash: "wrong" }),
    /Preview changed/,
  );
  const input = {
    action: "scheduleApply",
    requestId: "retry",
    payload: { jobId: "job", ...p, previewHash: preview.previewHash },
  };
  assert.deepEqual(
    await f.service("owner", input),
    await f.service("owner", input),
  );
  assert.equal((await f.get()).plan.version, 1);
  await assert.rejects(
    f.send("scheduleApply", { ...p, previewHash: preview.previewHash }),
    /changed/,
  );
});
test("linked visits shift atomically with times/crew; conflicts need override and preview stays current", async () => {
  const f = fixture();
  f.seed({ startDate: "2026-12-14", items: [task("a", 1, { duration: 2 })] });
  const visit = {
    jobId: "job",
    date: "2026-12-15",
    start: "09:00",
    end: "11:00",
    workerIds: ["owner"],
    scheduleItemId: "a",
    version: 1,
  };
  f.db.seed("businesses/owner/visits/v", visit);
  const change = { type: "move", id: "a", startDay: 2 };
  const p = { version: 1, change };
  const preview = await f.send("schedulePreview", p);
  f.db.seed("businesses/owner/visits/other", {
    ...visit,
    jobId: "other-job",
    scheduleItemId: "",
    date: "2026-12-16",
  });
  await assert.rejects(
    f.send("scheduleApply", {
      ...p,
      previewHash: preview.previewHash,
      overrideConflict: true,
    }),
    /Preview changed/,
  );
  await assert.rejects(f.apply(change), /overlaps/);
  assert.equal(f.db.read("businesses/owner/visits/v").date, "2026-12-15");
  assert.equal((await f.get()).plan.version, 1);
  await f.apply(change, { overrideConflict: true });
  const moved = f.db.read("businesses/owner/visits/v");
  assert.equal(moved.date, "2026-12-16");
  assert.equal(moved.start, "09:00");
  assert.deepEqual(moved.workerIds, ["owner"]);
  assert.equal(moved.version, 2);
  assert.equal(moved.overrideConflict, true);
});
test("linked phases cannot orphan visits; direct legacy visit edits retain links and enforce dates", async () => {
  const f = fixture();
  f.seed({ startDate: "2026-12-14", items: [task("a", 1, { duration: 2 })] });
  f.db.seed("businesses/owner/visits/v", {
    jobId: "job",
    date: "2026-12-15",
    start: "09:00",
    end: "10:00",
    workerIds: ["owner"],
    scheduleItemId: "a",
    version: 1,
  });
  await assert.rejects(f.apply({ type: "item", item: task("a") }), /outside/);
  await assert.rejects(f.apply({ type: "remove", id: "a" }), /Unlink/);
  const v = f.db.read("businesses/owner/visits/v");
  const { scheduleItemId, ...legacy } = v;
  await assert.rejects(
    f.send(
      "save",
      { ...legacy, date: "2026-12-16" },
      { collection: "visits", id: "v" },
    ),
    /task workday/,
  );
  await f.send(
    "save",
    { ...v, scheduleItemId: "", date: "2026-12-16" },
    { collection: "visits", id: "v" },
  );
  assert.equal((await f.get()).plan.version, 2);
  await f.apply({ type: "remove", id: "a" });
});
test("public projection excludes notes, crew, hidden tasks, financials and draft edits; URL stays stable", async () => {
  const f = fixture();
  f.seed({
    startDate: "2026-12-14",
    showTimes: true,
    items: [
      task("a", 1, {
        privateNotes: "PRIVATE PHASE",
        clientDescription: "Client-safe work",
      }),
      task("hidden", 2, { visible: false }),
    ],
  });
  f.db.seed("businesses/owner/visits/v", {
    jobId: "job",
    date: "2026-12-14",
    start: "09:00",
    end: "10:00",
    workerIds: ["SECRET CREW"],
    scheduleItemId: "a",
    notes: "PRIVATE VISIT",
  });
  const { token } = await f.publish();
  const snapshot = await publicSchedule(
    f.db,
    token,
    "2026-12-14T00:00:00.000Z",
  );
  assert.equal(snapshot.items.length, 1);
  assert.equal(snapshot.items[0].appointments.length, 1);
  for (const secret of [
    "PRIVATE",
    "SECRET CREW",
    "999999",
    "hidden",
    "workerIds",
    "jobId",
    "scheduleItemId",
  ])
    assert.equal(JSON.stringify(snapshot).includes(secret), false, secret);
  await f.apply({
    type: "item",
    item: task("a", 1, { title: "Unpublished title" }),
  });
  assert.equal(
    (await publicSchedule(f.db, token, "2026-12-14T00:00:00.000Z")).items[0]
      .title,
    "a",
  );
  assert.equal((await f.publish()).token, token);
  assert.equal(
    (await publicSchedule(f.db, token, "2026-12-14T00:00:00.000Z")).items[0]
      .title,
    "Unpublished title",
  );
});
test("publication invalidates when business details change; sharing expiry/revoke/rotate and approval enforced", async () => {
  const f = fixture();
  f.seed({ items: [task("a")] });
  const preview = await f.send("scheduleClientPreview", { version: 1 });
  f.db.seed("businesses/owner/settings/profile", { name: "Changed" });
  await assert.rejects(
    f.send("schedulePublish", { version: 1, previewHash: preview.previewHash }),
    /preview changed/,
  );
  const { token } = await f.publish();
  assert.equal(await publicSchedule(f.db, "bad"), null);
  assert.equal(
    await publicSchedule(f.db, token, "2027-12-13T00:00:00.000Z"),
    null,
  );
  await f.send("scheduleShare", { version: 1, operation: "revoke" });
  assert.equal(await publicSchedule(f.db, token), null);
  await f.publish();
  assert.equal(
    await publicSchedule(f.db, token),
    null,
    "publish must not enable revoked link",
  );
  await f.send("scheduleShare", {
    version: 1,
    operation: "extend",
    expiresOn: "2027-01-01",
  });
  assert.ok(await publicSchedule(f.db, token, "2026-12-14T00:00:00.000Z"));
  const rotated = await f.send("scheduleShare", {
    version: 1,
    operation: "rotate",
  });
  assert.notEqual(rotated.token, token);
  assert.equal(await publicSchedule(f.db, token), null);
  f.db.seed("loginApprovals/owner", {
    status: "revoked",
    accessSections: ["business"],
  });
  assert.equal(await publicSchedule(f.db, rotated.token), null);
  await assert.rejects(f.get(), /approval/);
  f.db.seed("loginApprovals/owner", {
    status: "approved",
    accessSections: ["business"],
  });
  f.db.seed("businesses/owner/jobs/job", { status: "cancelled" });
  assert.equal(await publicSchedule(f.db, rotated.token), null);
});
test("owner approval, tenant isolation and unowned copy source enforced", async () => {
  const f = fixture();
  const input = {
    action: "scheduleGet",
    requestId: "x",
    payload: { jobId: "job" },
  };
  await assert.rejects(f.service("stranger", input), /approval/);
  f.db.seed("loginApprovals/stranger", {
    status: "approved",
    accessSections: ["business"],
  });
  await assert.rejects(f.service("stranger", input), /Job not found/);
  await assert.rejects(
    f.apply({ type: "copy", sourceJobId: "not-owned" }),
    /not found/,
  );
  await assert.rejects(f.send("scheduleDelete", { version: 0 }), /Unsupported/);
});

test("copy drops absolute days off and a stale sharing action cannot affect a replacement link", async () => {
  const f = fixture();
  f.db.seed("businesses/owner/schedules/source", {
    ...M.normalize({
      startDate: "2026-12-14",
      daysOff: ["2026-12-25"],
      items: [task("a")],
    }),
  });
  await f.apply({ type: "copy", sourceJobId: "source" });
  assert.deepEqual((await f.get()).plan.daysOff, []);
  await f.publish();
  const state = await f.get();
  const rotated = await f.send("scheduleShare", {
    version: state.plan.version,
    shareVersion: state.share.version,
    operation: "rotate",
  });
  await assert.rejects(
    f.send("scheduleShare", {
      version: state.plan.version,
      shareVersion: state.share.version,
      operation: "revoke",
    }),
    /Client link changed/,
  );
  assert.ok(
    await publicSchedule(f.db, rotated.token, "2026-12-14T00:00:00.000Z"),
  );
});

test("invalid horizon, oversized unicode data and cross-job legacy linked edits are rejected", async () => {
  assert.throws(
    () => M.normalize({ startDate: "9999-12-31", items: [task("late", 1000)] }),
    /valid date/,
  );
  assert.throws(
    () =>
      M.normalize({
        items: Array.from({ length: 100 }, (_, i) =>
          task("t" + i, 1, {
            clientDescription: "😀".repeat(1000),
            privateNotes: "😀".repeat(1000),
          }),
        ),
      }),
    /too large/,
  );
  const f = fixture();
  f.seed({ startDate: "2026-12-14", items: [task("a")] });
  f.db.seed("businesses/owner/jobs/other", {
    title: "Other",
    clientId: "client",
  });
  f.db.seed("businesses/owner/visits/v", {
    version: 1,
    jobId: "job",
    date: "2026-12-14",
    start: "09:00",
    end: "10:00",
    workerIds: ["owner"],
    scheduleItemId: "a",
  });
  await assert.rejects(
    f.send(
      "save",
      {
        version: 1,
        jobId: "other",
        date: "2026-12-14",
        start: "09:00",
        end: "10:00",
      },
      { collection: "visits", id: "v" },
    ),
    /explicitly choose a task/,
  );
});

test("oversized public projections fail clearly before Firestore writes", async () => {
  const f = fixture();
  f.seed({
    startDate: "2026-12-14",
    items: Array.from({ length: 100 }, (_, n) =>
      task("t" + n, 1, { duration: 365, clientDescription: "漢".repeat(2000) }),
    ),
  });
  await assert.rejects(f.publish(), /too large to publish/);
  assert.equal((await f.get()).share, null);
});
