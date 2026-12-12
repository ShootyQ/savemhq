"use strict";
const D = require("./documents"),
  M = require("./model");
function createScheduler(db, service) {
  async function invoice(uid, pointer, createdAt) {
    await service.authorize(uid);
    const cfg = await service.getSettings(uid);
    if (
      !cfg.connected ||
      !cfg.autoInvoices ||
      !cfg.invoiceEnabledAt ||
      createdAt < cfg.invoiceEnabledAt
    )
      return;
    const s = await D.snapshot(db, uid, pointer, cfg, service.now());
    if (s.balance <= 0 || s.archived || cfg.excluded.includes(s.customerId))
      return;
    const history = await service.deliveries(uid);
    if (
      history.some(
        (d) =>
          d.canonical === s.canonical &&
          ["queued", "sending", "sent", "needs-review"].includes(d.status),
      )
    )
      return;
    return service.preview(uid, s.pointer, {
      automatic: true,
      rule: "autoInvoices",
      key: M.hash("issued:" + s.canonical),
    });
  }
  async function business(uid) {
    await service.authorize(uid);
    const cfg = await service.getSettings(uid);
    if (!cfg.connected || (!cfg.monthly && !cfg.reminders)) return;
    const { day, hour } = M.local(service.now(), cfg.timezone);
    if (hour < cfg.hour) return;
    const monthly = cfg.monthly && Number(day.slice(8)) === cfg.monthlyDay;
    if (!monthly && !cfg.reminders) return;
    const clients = await D.rows(db, uid, "clients"),
      history = await service.deliveries(uid);
    let inputs;
    try {
      inputs = await D.statementInputs(db, uid);
    } catch (e) {
      if (/not found/.test(e.message)) return;
      throw e;
    }
    let queued = 0;
    for (const c of clients) {
      if (queued >= 100) break;
      if (c.archived || !c.email || cfg.excluded.includes(c.id)) continue;
      if (
        history.some(
          (d) => d.customerId === c.id && d.status === "needs-review",
        )
      )
        continue;
      const monthKey = M.hash(`monthly:${c.id}:${day.slice(0, 7)}`);
      if (monthly && (await service.deliveryRef(uid, monthKey).get()).exists)
        continue;
      let s;
      try {
        s = await D.snapshot(
          db,
          uid,
          { type: "statement", customerId: c.id },
          cfg,
          service.now(),
          inputs,
        );
      } catch (e) {
        if (/not found|Activate|email address/.test(e.message)) continue;
        throw e;
      }
      if (s.balance <= 0) continue;

      if (monthly) {
        const old = await service.deliveryRef(uid, monthKey).get();
        if (!old.exists) {
          await service.preview(uid, s.pointer, {
            automatic: true,
            rule: "monthly",
            key: monthKey,
          });
          queued++;
        }
        continue;
      }
      if (!cfg.reminders || !s.document.summary.overdue) continue;
      const recent = history.some(
        (d) =>
          d.customerId === c.id &&
          d.pointer.type === "statement" &&
          ["sent", "queued", "sending", "needs-review"].includes(d.status) &&
          M.local(d.sentAt || d.createdAt, cfg.timezone).day === day,
      );
      if (recent) continue;
      const stages = [];
      for (const d of s.document.open) {
        const stage = M.overdueStage(d, day, cfg.reminderDays);
        if (!stage) continue;
        const done = history.some(
          (h) =>
            h.customerId === c.id &&
            ["sent", "queued", "sending", "needs-review"].includes(h.status) &&
            h.stages?.some(
              (x) => x.canonical === d.canonical && x.stage >= stage,
            ),
        );
        if (!done)
          stages.push({ canonical: d.canonical, number: d.number, stage });
      }
      if (stages.length) {
        const result = await service.preview(
          uid,
          { ...s.pointer, reminder: true },
          {
            automatic: true,
            rule: "reminders",
            stages,
            key: M.hash(`reminders:${c.id}:${day}`),
          },
        );
        if (result && !result.existing) queued++;
      }
    }
  }
  async function all() {
    const settings = await db.collection("businessMailSettings").get();
    for (const s of settings.docs)
      try {
        await business(s.id);
      } catch (e) {
        if (!/approval/.test(e.message)) throw e;
      }
  }
  return { invoice, business, all };
}
module.exports = { createScheduler };
