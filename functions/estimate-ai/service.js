"use strict";
const M = require("./model");
const fail = (message) => {
  throw new Error(message);
};
const safeUsage = (usage) => ({
  inputTokens:
    Number.isSafeInteger(usage?.inputTokens) && usage.inputTokens >= 0
      ? usage.inputTokens
      : 0,
  outputTokens:
    Number.isSafeInteger(usage?.outputTokens) && usage.outputTokens >= 0
      ? usage.outputTokens
      : 0,
});
const publicRun = (run) => ({
  requestId: run.requestId,
  clientId: run.clientId,
  state: run.state,
  error: run.error || "",
  result: run.state === "completed" ? run.result : null,
  resultHash: run.state === "completed" ? run.resultHash : "",
  model: run.model,
  mode: run.mode || "estimate",
  generatedAt: run.finishedAt || "",
  job: run.job || null,
});
function createService(db, provider, clock = () => new Date().toISOString()) {
  const root = (uid) => db.collection("businesses").doc(uid);
  const configRef = (uid) => db.collection("businessFeatureSettings").doc(uid);
  const platformRef = db.collection("businessAiConfig").doc("platform");
  async function access(tx, uid) {
    if (
      !M.approved(
        (await tx.get(db.collection("loginApprovals").doc(uid))).data(),
      )
    )
      fail("Handyman Business approval is required");
    const config = (await tx.get(configRef(uid))).data() || {};
    const platform = (await tx.get(platformRef)).data() || {};
    return {
      config,
      platform,
      enabled:
        config.aiEstimates?.enabled === true &&
        platform.enabled === true &&
        provider.configured(),
      limit: M.allowance(config),
    };
  }
  async function settle(uid, requestId, outcome) {
    const now = clock();
    return db.runTransaction(async (tx) => {
      const r = root(uid);
      const ref = r.collection("aiEstimateRuns").doc(requestId);
      const run = (await tx.get(ref)).data();
      if (!run || ["completed", "failed", "cancelled"].includes(run.state))
        return run && publicRun(run);
      const approval = (
        await tx.get(db.collection("loginApprovals").doc(uid))
      ).data();
      const config = (await tx.get(configRef(uid))).data() || {};
      const platform = (await tx.get(platformRef)).data() || {};
      const usageRef = r.collection("aiUsage").doc(run.month);
      const usage = (await tx.get(usageRef)).data() || {};
      const lockRef = r.collection("aiUsage").doc("lock");
      const lock = (await tx.get(lockRef)).data();
      const stillEnabled =
        M.approved(approval) &&
        config.aiEstimates?.enabled === true &&
        platform.enabled === true &&
        (config.version || 0) === run.featureVersion &&
        (platform.version || 0) === run.platformVersion;
      const usageDelta = safeUsage(outcome.usage);
      const state = !stillEnabled ? "cancelled" : outcome.state;
      const saved = {
        ...run,
        state,
        error: !stillEnabled
          ? "AI access changed. Existing estimates remain available."
          : outcome.error || "",
        finishedAt: now,
        counted: outcome.release !== true,
        usage: usageDelta,
      };
      if (state === "completed") {
        saved.result = outcome.result;
        saved.resultHash = M.hash(outcome.result);
      }
      tx.set(ref, saved);
      tx.set(usageRef, {
        ...usage,
        used: Math.max(0, (usage.used || 0) - (outcome.release ? 1 : 0)),
        inputTokens: (usage.inputTokens || 0) + usageDelta.inputTokens,
        outputTokens: (usage.outputTokens || 0) + usageDelta.outputTokens,
        updatedAt: now,
      });
      if (lock?.requestId === requestId)
        tx.set(lockRef, { requestId: "", expiresAt: "", updatedAt: now });
      return publicRun(saved);
    });
  }
  return async function command(uid, data) {
    M.id(uid);
    const now = clock();
    const month = now.slice(0, 7);
    const r = root(uid);
    if (data.action === "capabilities")
      return db.runTransaction(async (tx) => {
        const a = await access(tx, uid);
        const usage =
          (await tx.get(r.collection("aiUsage").doc(month))).data() || {};
        const lock = (await tx.get(r.collection("aiUsage").doc("lock"))).data();
        return {
          followUpSupported: true,
          materialShoppingSupported: true,
          featureVersion: a.config.version || 0,
          platformVersion: a.platform.version || 0,
          activeRequestId: lock?.requestId || "",
          enabled: a.enabled,
          assigned: a.config.aiEstimates?.enabled === true,
          month,
          limit: a.limit,
          used: usage.used || 0,
          remaining: Math.max(0, a.limit - (usage.used || 0)),
        };
      });
    if (data.action === "status") {
      M.id(data.requestId);
      return db.runTransaction(async (tx) => {
        await access(tx, uid);
        const ref = r.collection("aiEstimateRuns").doc(data.requestId);
        const run = (await tx.get(ref)).data();
        if (!run) fail("Generation not found");
        if (
          ["reserved", "submitted"].includes(run.state) &&
          run.expiresAt <= now
        ) {
          if (run.state === "reserved") {
            const usageRef = r.collection("aiUsage").doc(run.month);
            const usage = (await tx.get(usageRef)).data() || {};
            const lockRef = r.collection("aiUsage").doc("lock");
            const lock = (await tx.get(lockRef)).data();
            const saved = {
              ...run,
              state: "failed",
              counted: false,
              finishedAt: now,
              error:
                "Preparation timed out before submission. Your allowance slot was restored.",
            };
            tx.set(ref, saved);
            tx.set(usageRef, {
              ...usage,
              used: Math.max(0, (usage.used || 0) - (run.counted ? 1 : 0)),
              updatedAt: now,
            });
            if (lock?.requestId === run.requestId)
              tx.set(lockRef, { requestId: "", expiresAt: "", updatedAt: now });
            return publicRun(saved);
          }
          const saved = {
            ...run,
            state: "uncertain",
            error:
              "This generation could not be confirmed. It will not be retried automatically; check again or explicitly start a new generation.",
          };
          tx.set(ref, saved);
          return publicRun(saved);
        }
        return publicRun(run);
      });
    }
    if (data.action !== "generate") fail("Unsupported AI estimate action");
    const input = M.input(data);
    const fingerprint = M.hash(input);
    const claim = await db.runTransaction(async (tx) => {
      const a = await access(tx, uid);
      const ref = r.collection("aiEstimateRuns").doc(input.requestId);
      const prior = (await tx.get(ref)).data();
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          fail("Request identifier already used");
        return { prior };
      }
      if (!a.enabled) fail("AI Estimate Builder is disabled for this business");
      let chosenMaterials = input.chosenMaterials;
      let materialsConfirmed = input.materialsConfirmed;
      let materialNotes = input.materialNotes;
      let previousDraft = null;
      let followUp = input.followUp;
      if (input.sourceRequestId) {
        const source = (
          await tx.get(r.collection("aiEstimateRuns").doc(input.sourceRequestId))
        ).data();
        if (input.mode !== "estimate" || (source?.mode && source.mode !== "estimate") || source?.state !== "completed" || source.clientId !== input.clientId)
          fail("Choose a completed AI draft for the same customer");
        if (!followUp) fail("Answer a question or add a correction first");
        followUp = [source.job?.followUp, followUp]
          .filter(Boolean)
          .join("\n\nNext clarification:\n");
        if (followUp.length > 24000)
          fail(
            "This draft has too many follow-ups. Start a new draft with the confirmed job details.",
          );
        previousDraft = source.result;
        if (!materialsConfirmed && source.job?.materialsConfirmed) {
          chosenMaterials = source.job.chosenMaterials || [];
          materialsConfirmed = true;
          materialNotes = source.job.materialNotes || "";
        }
      }
      const client = (
        await tx.get(r.collection("clients").doc(input.clientId))
      ).data();
      if (!client || client.archived) fail("Choose an active customer");
      const usageRef = r.collection("aiUsage").doc(month);
      const usage = (await tx.get(usageRef)).data() || {};
      if ((usage.used || 0) >= a.limit)
        fail(
          "Monthly AI allowance reached. Manual estimates are still available.",
        );
      const lockRef = r.collection("aiUsage").doc("lock");
      const lock = (await tx.get(lockRef)).data();
      if (lock?.requestId && lock.expiresAt > now)
        fail(
          "Another generation is running. Check its status before starting another.",
        );
      const settings =
        (await tx.get(r.collection("settings").doc("profile"))).data() || {};
      const templates = await tx.get(
        r.collection("templates").where("archived", "==", false).limit(20),
      );
      const context = {
        mode: input.mode,
        shoppingItems: input.shoppingItems,
        zip: input.zip,
        domains: input.domains,
        chosenMaterials,
        materialsConfirmed,
        materialNotes,
        followUp,
        previousDraft,
        pricing: M.pricing(settings),
        catalog: M.catalog(
          templates.docs.map((d) => ({ ...d.data(), id: d.id })),
        ),
      };
      const run = {
        requestId: input.requestId,
        fingerprint,
        clientId: input.clientId,
        mode: input.mode,
        sourceRequestId: input.sourceRequestId,
        job: {
          description: input.description,
          measurements: input.measurements,
          region: input.region,
          followUp,
          chosenMaterials,
          materialsConfirmed,
          materialNotes,
          hadPhotos: input.photos.length > 0,
        },
        state: "reserved",
        month,
        model: provider.model,
        featureVersion: a.config.version || 0,
        platformVersion: a.platform.version || 0,
        createdAt: now,
        expiresAt: new Date(Date.parse(now) + 120000).toISOString(),
        counted: true,
      };
      tx.set(ref, run);
      tx.set(usageRef, {
        ...usage,
        used: (usage.used || 0) + 1,
        updatedAt: now,
      });
      tx.set(lockRef, {
        requestId: input.requestId,
        expiresAt: run.expiresAt,
        updatedAt: now,
      });
      return { run, context };
    });
    if (claim.prior) return publicRun(claim.prior);
    let photos;
    try {
      photos = await provider.prepare(input.photos);
    } catch {
      return settle(uid, input.requestId, {
        state: "failed",
        release: true,
        error:
          "A photo could not be read. Use a smaller JPEG, PNG or WebP and start a new generation.",
      });
    }
    const maySubmit = await db
      .runTransaction(async (tx) => {
        const a = await access(tx, uid);
        const ref = r.collection("aiEstimateRuns").doc(input.requestId);
        const run = (await tx.get(ref)).data();
        if (
          !a.enabled ||
          (a.config.version || 0) !== run.featureVersion ||
          (a.platform.version || 0) !== run.platformVersion ||
          run.state !== "reserved" ||
          run.expiresAt <= clock()
        )
          return false;
        tx.set(ref, { ...run, state: "submitted", submittedAt: clock() });
        return true;
      })
      .catch(() => false);
    if (!maySubmit)
      return settle(uid, input.requestId, {
        state: "cancelled",
        release: true,
        error: "AI access changed before submission. No generation was sent.",
      });
    let response;
    try {
      response = await provider.generate(
        {
          description: input.description,
          measurements: input.measurements,
          region: input.region,
          ...claim.context,
        },
        photos,
      );
    } catch (error) {
      const rejected = !error.consumed && [400, 401, 403, 404, 413, 422, 429].includes(
        error.status,
      );
      return settle(uid, input.requestId, {
        state: rejected ? "failed" : "uncertain",
        usage: error.usage,
        release: rejected,
        error: rejected
          ? "The AI service rejected this request. Your allowance was restored. Check configuration or try later."
          : "The AI response could not be confirmed. It will not be retried automatically. Check status before explicitly starting a new generation.",
      });
    }
    let result;
    try {
      result = M.result(response.result, {...claim.context, sources: response.sources, evidenceText: response.evidenceText, checkedAt: clock()});
    } catch {
      return settle(uid, input.requestId, {
        state: "failed",
        usage: response.usage,
        error:
          "AI returned an incomplete or invalid estimate. No estimate was changed. This generation used one allowance slot; try a smaller scope.",
      });
    }
    // Persistence is deliberately outside the provider catch: a database failure must never repeat a paid call.
    return settle(uid, input.requestId, {
      state: "completed",
      result,
      usage: response.usage,
    });
  };
}
module.exports = { createService };
