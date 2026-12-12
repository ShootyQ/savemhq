"use strict";
const { randomUUID } = require("node:crypto"),
  D = require("./documents"),
  M = require("./model");
function createWorker(db, service, deps) {
  const update = async (uid, key, attempt, patch, requireLease = false) =>
    db.runTransaction(async (tx) => {
      const ref = service.deliveryRef(uid, key),
        s = await tx.get(ref);
      if (
        s.exists &&
        s.data().attemptId === attempt &&
        s.data().status === "sending" &&
        (!requireLease || s.data().leaseUntil >= service.now())
      ) {
        tx.set(ref, { ...s.data(), ...patch, updatedAt: service.now() });
        return true;
      }
      return false;
    });
  async function process(uid, key) {
    const attempt = randomUUID();
    let job = await db.runTransaction(async (tx) => {
      await service.authorize(uid, tx);
      const [s, r] = await Promise.all([
        tx.get(service.settingsRef(uid)),
        tx.get(service.deliveryRef(uid, key)),
      ]);
      if (!r.exists) return;
      const d = r.data(),
        cfg = s.data();
      const rateRef = db.collection("businessMailRates").doc(uid),
        rate = await tx.get(rateRef);
      if (d.status !== "queued" || d.notBefore > service.now()) return;
      if (
        !cfg?.connected ||
        d.connectionId !== cfg.connectionId ||
        (d.automatic && (!cfg[d.rule] || cfg.excluded.includes(d.customerId)))
      ) {
        tx.set(service.deliveryRef(uid, key), {
          ...d,
          status: "cancelled",
          error: "Connection or automation was disabled.",
          updatedAt: service.now(),
        });
        return;
      }
      const slot = Math.max(
        Date.parse(service.now()),
        rate.data()?.nextSlotAt || 0,
      );
      tx.set(rateRef, { nextSlotAt: slot + 1000 });
      if (slot - Date.parse(service.now()) > 30000) {
        tx.set(service.deliveryRef(uid, key), {
          ...d,
          notBefore: new Date(slot).toISOString(),
          updatedAt: service.now(),
        });
        return;
      }
      const claimed = {
        ...d,
        slotAt: slot,
        attemptId: attempt,
        status: "sending",
        attempts: (d.attempts || 0) + 1,
        leaseUntil: new Date(Date.parse(service.now()) + 120000).toISOString(),
      };
      tx.set(service.deliveryRef(uid, key), claimed);
      return claimed;
    });
    if (!job) return;
    let submitted = false;
    try {
      const delay = Math.max(0, job.slotAt - Date.parse(service.now()));
      if (delay)
        await (deps.wait
          ? deps.wait(delay)
          : new Promise((resolve) => setTimeout(resolve, delay)));
      const token = await deps.accessToken(uid, job.connectionId);
      let pdf = await deps.readPdf(job.pdfPath);
      const cfg = await service.getSettings(uid);
      let current;
      if (job.pointer.type !== "test") {
        current = await D.snapshot(db, uid, job.pointer, cfg, service.now());
        if (
          job.automatic &&
          (current.archived ||
            cfg.excluded.includes(current.customerId) ||
            current.balance <= 0 ||
            (job.rule === "reminders" && current.document.summary.overdue <= 0))
        )
          throw Error("The customer no longer needs this automatic email.");
        if (job.automatic && job.rule === "reminders") {
          const docs = current.document.open;
          if (
            !job.stages.some((stage) =>
              docs.some(
                (d) =>
                  d.canonical === stage.canonical &&
                  M.overdueStage(d, current.document.date, cfg.reminderDays) >=
                    stage.stage,
              ),
            )
          )
            throw Error("No eligible overdue invoices remain.");
        }
        if (current.fingerprint !== job.snapshot.fingerprint) {
          if (!job.automatic)
            throw Error(
              "The document or balance changed. Prepare a fresh preview.",
            );
          pdf = await deps.pdf(current);
          if (pdf.length > 5 * 1024 * 1024) throw Error("PDF exceeds 5 MB.");
          const refreshedPath = `businessMail/${uid}/${key}_${attempt}/document.pdf`;
          await deps.savePdf(refreshedPath, pdf);
          job = {
            ...job,
            snapshot: current,
            pdfPath: refreshedPath,
            to: current.to,
            subject: current.subject,
            body: current.body,
          };
          const retained = await update(uid, key, attempt, {
            snapshot: current,
            pdfPath: refreshedPath,
            to: current.to,
            subject: current.subject,
            body: current.body,
          });
          if (!retained) return;
        }
      }
      await service.authorize(uid);
      const final = await service.getSettings(uid);
      if (
        !final.connected ||
        final.connectionId !== job.connectionId ||
        (job.automatic &&
          (!final[job.rule] || final.excluded.includes(job.customerId)))
      )
        throw Error("Connection or automation was disabled.");
      // A separate marker distinguishes safe preflight retries from uncertain submissions.
      const raw = M.mime({ ...job, business: job.snapshot.business.name, pdf });
      const maySubmit = await update(
        uid,
        key,
        attempt,
        { submissionStartedAt: service.now() },
        true,
      );
      if (!maySubmit) return;
      submitted = true;
      const result = await deps.send(token, raw);
      if (!result?.id) throw Error("Gmail did not confirm a message ID.");
      await update(uid, key, attempt, {
        status: "sent",
        providerMessageId: result.id,
        sentAt: service.now(),
        error: "",
      });
    } catch (error) {
      const reconnect = error.reconnect === true;
      if (reconnect)
        await db.runTransaction(async (tx) => {
          const s = await tx.get(service.settingsRef(uid));
          if (s.data()?.connectionId === job.connectionId)
            tx.set(service.settingsRef(uid), {
              ...s.data(),
              connected: false,
              reconnectRequired: true,
              version: (s.data().version || 0) + 1,
              updatedAt: service.now(),
            });
        });
      const retry =
        error.rejected === true && error.retryable === true && job.attempts < 3;
      const status =
        submitted && !error.rejected
          ? "needs-review"
          : retry
            ? "queued"
            : reconnect
              ? "failed"
              : /changed|disabled|no longer|eligible|replaced|voided|approval/.test(
                    error.message,
                  )
                ? "cancelled"
                : "failed";
      await update(uid, key, attempt, {
        status,
        error:
          status === "needs-review"
            ? "Gmail response was uncertain. Check Gmail Sent before confirming or resending."
            : M.clean(error.message, 300),
        ...(retry
          ? {
              notBefore: new Date(
                Date.parse(service.now()) + 15 * 60000,
              ).toISOString(),
            }
          : {}),
        ...(status === "needs-review"
          ? { reviewRequiredAt: service.now() }
          : {}),
      });
    }
  }
  async function sweep() {
    for (const status of ["sending", "queued"]) {
      const list = await db
        .collectionGroup("mailDeliveries")
        .where("status", "==", status)
        .limit(100)
        .get();
      for (const doc of list.docs) {
        const d = doc.data(),
          uid = doc.ref.path.split("/")[1];
        if (status === "sending" && d.leaseUntil < service.now()) {
          await update(uid, doc.id, d.attemptId, {
            status: "needs-review",
            error:
              "Sending was interrupted. Check Gmail Sent before resending.",
          });
        } else if (status === "queued" && d.notBefore <= service.now())
          try {
            await process(uid, doc.id);
          } catch (error) {
            if (/approval/.test(error.message))
              await db.runTransaction(async (tx) => {
                const s = await tx.get(doc.ref);
                if (s.data()?.status === "queued")
                  tx.set(doc.ref, {
                    ...s.data(),
                    status: "cancelled",
                    error: "Business access was revoked.",
                    updatedAt: service.now(),
                  });
              });
            else throw error;
          }
      }
    }
  }
  return { process, sweep };
}
module.exports = { createWorker };
