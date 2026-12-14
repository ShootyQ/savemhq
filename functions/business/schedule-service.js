"use strict";
const crypto = require("node:crypto");
const M = require("./schedule-model");
const fail = (message) => {
  throw new Error(message);
};
const id = (v) =>
  /^[\w-]{1,100}$/.test(v || "") ? v : fail("Invalid record identifier");
const hash = (v) =>
  crypto
    .createHash("sha256")
    .update(typeof v === "string" ? v : JSON.stringify(v))
    .digest("hex");
const allowed = (a) =>
  a?.status === "approved" &&
  Array.isArray(a.accessSections) &&
  a.accessSections.includes("business");
const overlap = (a, b) =>
  a.date === b.date &&
  a.start < b.end &&
  b.start < a.end &&
  a.workerIds.some((w) => b.workerIds.includes(w));
const rows = (snap) => snap.docs.map((d) => ({ ...d.data(), id: d.id }));
function proposed(current, change, source, visits) {
  const plan = M.change(current, change, source);
  const moved = [];
  for (const v of visits.filter((v) => v.scheduleItemId)) {
    const old = current.items.find((i) => i.id === v.scheduleItemId);
    const next = plan.items.find((i) => i.id === v.scheduleItemId);
    if (!old || !next)
      fail("Unlink visits before removing or replacing their task");
    const index = M.itemDates(current, old).indexOf(v.date);
    const date = M.itemDates(plan, next)[index];
    if (index < 0 || !date)
      fail(
        "This change would leave a linked visit outside its task. Adjust or unlink the visit first.",
      );
    if (date !== v.date) moved.push({ ...v, date });
  }
  return { plan, moved };
}
function createScheduleService(db, clock = () => new Date().toISOString()) {
  return async (uid, input) => {
    id(uid);
    id(input.requestId);
    const p = input.payload || {};
    id(p.jobId);
    const fingerprint = hash(input);
    const now = clock();
    return db.runTransaction(async (tx) => {
      const root = db.collection("businesses").doc(uid);
      if (
        !allowed(
          (await tx.get(db.collection("loginApprovals").doc(uid))).data(),
        )
      )
        fail("Handyman Business approval is required");
      const receipt = root.collection("requests").doc(input.requestId);
      const prior = await tx.get(receipt);
      if (prior.exists) {
        if (prior.data().fingerprint !== fingerprint)
          fail("Request identifier already used");
        return prior.data().result;
      }
      const job =
        (await tx.get(root.collection("jobs").doc(p.jobId))).data() ||
        fail("Job not found");
      const ref = root.collection("schedules").doc(p.jobId);
      const current = (await tx.get(ref)).data() || {
        ...M.normalize(),
        version: 0,
        publishedVersion: 0,
      };
      const settings =
        (await tx.get(root.collection("settings").doc("profile"))).data() || {};
      const visits = rows(
        await tx.get(root.collection("visits").where("jobId", "==", p.jobId)),
      );
      if (visits.filter((v) => v.scheduleItemId).length > 200)
        fail("Use at most 200 linked visits per project");
      const secretRef = db
        .collection("scheduleShareSecrets")
        .doc(hash([uid, p.jobId]));
      const secret = (await tx.get(secretRef)).data();
      const shareRef = secret
        ? db.collection("scheduleShares").doc(hash(secret.token))
        : null;
      const share = shareRef ? (await tx.get(shareRef)).data() : null;
      const shareState = share
        ? {
            token: secret.token,
            version: share.version || 1,
            enabled: share.enabled,
            expiresAt: share.expiresAt,
            publishedAt: share.snapshot?.publishedAt || "",
            snapshot: share.snapshot || null,
          }
        : null;
      if (input.action === "scheduleGet")
        return {
          plan: current,
          visits,
          share: shareState,
          timezone: settings.timezone || "America/Chicago",
        };
      if (p.version !== current.version)
        fail("Schedule changed. Reload before continuing.");
      let result = { ok: true };
      const writes = [];
      if (["schedulePreview", "scheduleApply"].includes(input.action)) {
        const source =
          p.change?.type === "copy"
            ? (
                await tx.get(
                  root.collection("schedules").doc(id(p.change.sourceJobId)),
                )
              ).data() || fail("Source schedule not found")
            : null;
        const { plan, moved } = proposed(
          current,
          p.change || {},
          source,
          visits,
        );
        const candidates = [];
        for (const date of [...new Set(moved.map((v) => v.date))])
          candidates.push(
            ...rows(
              await tx.get(root.collection("visits").where("date", "==", date)),
            ),
          );
        const finalVisits = new Map(candidates.map((v) => [v.id, v]));
        moved.forEach((v) => finalVisits.set(v.id, v));
        const conflicts = moved.flatMap((v) =>
          [...finalVisits.values()]
            .filter((other) => v.id !== other.id && overlap(v, other))
            .map((other) => ({
              visitId: v.id,
              otherId: other.id,
              date: v.date,
              start: v.start,
              end: v.end,
            })),
        );
        const previewHash = hash({
          current,
          plan,
          visits,
          candidates,
          conflicts,
        });
        result = {
          plan,
          moved: moved.map((v) => ({
            id: v.id,
            from: visits.find((old) => old.id === v.id).date,
            date: v.date,
            start: v.start,
            end: v.end,
          })),
          conflicts,
          previewHash,
        };
        if (input.action === "schedulePreview") return result;
        if (p.previewHash !== previewHash)
          fail("Preview changed. Review the updated move before applying.");
        if (conflicts.length && p.overrideConflict !== true)
          fail(
            "Schedule overlaps an assigned helper. Confirm the overlap override to save.",
          );
        const next = {
          ...plan,
          jobId: p.jobId,
          version: current.version + 1,
          publishedVersion: current.publishedVersion || 0,
          updatedAt: now,
        };
        writes.push(() => tx.set(ref, next));
        for (const v of moved) {
          const { id: visitId, ...data } = v;
          writes.push(() =>
            tx.set(root.collection("visits").doc(visitId), {
              ...data,
              overrideConflict: conflicts.some((c) => c.visitId === visitId),
              version: (v.version || 0) + 1,
              updatedAt: now,
            }),
          );
        }
        result = { ok: true, version: next.version };
      } else if (
        ["scheduleClientPreview", "schedulePublish"].includes(input.action)
      ) {
        if (job.archived || job.status === "cancelled")
          fail("Inactive projects cannot be published");
        const snapshot = M.projection(current, job, settings, visits);
        if (Buffer.byteLength(JSON.stringify(snapshot), "utf8") > 850000)
          fail(
            "Client schedule is too large to publish. Shorten public descriptions or task durations.",
          );
        if (!snapshot.items.length)
          fail("Add at least one client-visible task before publishing");
        const previewHash = hash({ snapshot, version: current.version });
        if (input.action === "scheduleClientPreview")
          return { snapshot, previewHash };
        if (p.previewHash !== previewHash)
          fail("Client preview changed. Review it again before publishing.");
        const token = secret?.token || crypto.randomBytes(32).toString("hex");
        const target = db.collection("scheduleShares").doc(hash(token));
        const published = {
          ...snapshot,
          publishedAt: now,
          revision: current.version,
        };
        // Publishing never re-enables a revoked link. Rotate or extend explicitly.
        writes.push(() => tx.set(secretRef, { token }));
        writes.push(() =>
          tx.set(target, {
            uid,
            version: (share?.version || 0) + 1,
            jobId: p.jobId,
            enabled: share ? share.enabled : true,
            expiresAt:
              share?.expiresAt ||
              new Date(Date.parse(now) + 90 * 86400000).toISOString(),
            snapshot: published,
          }),
        );
        writes.push(() =>
          tx.set(ref, {
            ...current,
            publishedVersion: current.version,
            publishedHash: previewHash,
            updatedAt: now,
          }),
        );
        result = { ok: true, token };
      } else if (input.action === "scheduleShare") {
        if (!share || !share.snapshot)
          fail("Publish a reviewed schedule first");
        if (p.shareVersion !== (share.version || 1))
          fail("Client link changed. Reload before updating sharing.");
        const updatedShare = { ...share, version: (share.version || 1) + 1 };
        if (p.operation === "revoke")
          writes.push(() =>
            tx.set(shareRef, { ...updatedShare, enabled: false }),
          );
        else if (p.operation === "extend") {
          const expiresAt = `${M.date(p.expiresOn)}T23:59:59.999Z`;
          if (
            Date.parse(expiresAt) <= Date.parse(now) ||
            Date.parse(expiresAt) > Date.parse(now) + 366 * 86400000
          )
            fail("Choose an expiry within the next year");
          writes.push(() =>
            tx.set(shareRef, { ...updatedShare, enabled: true, expiresAt }),
          );
        } else if (p.operation === "rotate") {
          const token = crypto.randomBytes(32).toString("hex");
          writes.push(() =>
            tx.set(shareRef, { ...updatedShare, enabled: false }),
          );
          writes.push(() =>
            tx.set(db.collection("scheduleShares").doc(hash(token)), {
              ...updatedShare,
              enabled: true,
              expiresAt: new Date(
                Date.parse(now) + 90 * 86400000,
              ).toISOString(),
            }),
          );
          writes.push(() => tx.set(secretRef, { token }));
          result.token = token;
        } else fail("Unsupported link operation");
      } else fail("Unsupported schedule action");
      writes.push(() =>
        tx.set(root.collection("activity").doc(input.requestId), {
          action:
            input.action === "schedulePublish"
              ? "Project schedule published"
              : input.action === "scheduleShare"
                ? "Schedule link updated"
                : "Project schedule updated",
          clientId: job.clientId || "",
          jobId: p.jobId,
          recordId: p.jobId,
          createdAt: now,
        }),
      );
      writes.forEach((write) => write());
      tx.set(receipt, { fingerprint, result, createdAt: now });
      return result;
    });
  };
}
async function publicSchedule(db, token, now = new Date().toISOString()) {
  if (!/^[a-f0-9]{64}$/.test(token || "")) return null;
  // Transactional reads make approval and link revocation part of a coherent snapshot.
  return db.runTransaction(async (tx) => {
    const share = (
      await tx.get(db.collection("scheduleShares").doc(hash(token)))
    ).data();
    if (!share?.enabled || !(share.expiresAt > now) || !share.snapshot)
      return null;
    const approval = (
      await tx.get(db.collection("loginApprovals").doc(share.uid))
    ).data();
    const job = (
      await tx.get(
        db
          .collection("businesses")
          .doc(share.uid)
          .collection("jobs")
          .doc(share.jobId),
      )
    ).data();
    if (
      !allowed(approval) ||
      !job ||
      job.archived ||
      job.status === "cancelled"
    )
      return null;
    return share.snapshot;
  });
}
module.exports = { createScheduleService, publicSchedule, proposed, hash };
