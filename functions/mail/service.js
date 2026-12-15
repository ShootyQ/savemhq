"use strict";
const { randomUUID } = require("node:crypto"),
  M = require("./model"),
  D = require("./documents");
function createService(db, deps) {
  const now = () => (deps.now ? deps.now() : new Date().toISOString());
  const settingsRef = (uid) =>
    db.collection("businessMailSettings").doc(M.id(uid));
  const secretRef = (uid) =>
    db.collection("businessMailSecrets").doc(M.id(uid));
  const deliveryRef = (uid, key) =>
    D.root(db, uid).collection("mailDeliveries").doc(M.id(key));
  const lockRef = (uid, canonical) =>
    D.root(db, uid).collection("mailLocks").doc(M.hash(canonical));
  const activeStatus = (status) =>
    ["queued", "sending", "sent", "needs-review"].includes(status);
  async function authorize(uid, tx) {
    const ref = db.collection("loginApprovals").doc(M.id(uid));
    const s = await (tx ? tx.get(ref) : ref.get());
    const p = s.data();
    if (p?.status !== "approved" || !p.accessSections?.includes("business"))
      throw Error("Handyman Business approval is required.");
  }
  async function getSettings(uid) {
    const s = await settingsRef(uid).get();
    if (s.exists) return { ...M.defaults(), ...s.data() };
    const b = await D.root(db, uid).collection("settings").doc("profile").get();
    return {
      ...M.defaults(),
      timezone: b.data()?.timezone || "America/Chicago",
    };
  }
  async function deliveries(uid) {
    return D.rows(db, uid, "mailDeliveries");
  }
  async function updateDelivery(uid, key, fn) {
    return db.runTransaction(async (tx) => {
      await authorize(uid, tx);
      const ref = deliveryRef(uid, key),
        snap = await tx.get(ref);
      if (!snap.exists) throw Error("Email record not found.");
      const patch = fn(snap.data());
      if (patch) tx.set(ref, { ...snap.data(), ...patch, updatedAt: now() });
      return patch;
    });
  }
  async function guestCommand(owner, actor, token, input) {
    const ref = db
      .collection("accountingBooks")
      .doc(owner)
      .collection("members")
      .doc("guest");
    const verify = async (tx) =>
      require("../accounting/books").authorize(
        (await tx.get(ref)).data(),
        actor,
        token,
        { action: "mail" },
      );
    await db.runTransaction(verify);
    const p = input.payload || {};
    if (
      input.action === "preview" &&
      ["invoice", "statement"].includes(p.pointer?.type)
    )
      return preview(owner, p.pointer, { verify, actor });
    if (input.action === "queue") return queue(owner, p, { verify, actor });
    throw Error("Only the owner manages Gmail and delivery history.");
  }
  async function preview(uid, pointer, extra = {}) {
    await authorize(uid);
    const cfg = await getSettings(uid);
    if (!cfg.connected) throw Error("Connect Gmail before preparing email.");
    const snapshot = await D.snapshot(db, uid, pointer, cfg, now());
    if (
      extra.automatic &&
      (snapshot.archived || cfg.excluded.includes(snapshot.customerId))
    )
      return null;
    const key = extra.key || randomUUID(),
      ref = deliveryRef(uid, key);
    const old = await ref.get();
    if (old.exists) return { deliveryId: key, existing: true };
    const pdf = await deps.pdf(snapshot);
    if (pdf.length > 5 * 1024 * 1024)
      throw Error("The PDF is too large to email (5 MB limit).");
    const path = `businessMail/${uid}/${key}_${randomUUID()}/document.pdf`;
    await deps.savePdf(path, pdf);
    let recent = [];
    if (!extra.automatic)
      recent = (await deliveries(uid))
        .filter(
          (d) =>
            d.canonical === snapshot.canonical &&
            ["sent", "queued", "sending", "needs-review"].includes(d.status),
        )
        .slice(-5)
        .map((d) => ({
          id: d.id,
          status: d.status,
          at: d.sentAt || d.createdAt,
        }));
    const created = now();
    const saved = await db.runTransaction(async (tx) => {
      await authorize(uid, tx);
      if (extra.verify) await extra.verify(tx);
      const [s, existing] = await Promise.all([
        tx.get(settingsRef(uid)),
        tx.get(ref),
      ]);
      if (existing.exists) return false;
      const live = s.data();
      if (
        !live?.connected ||
        live.connectionId !== cfg.connectionId ||
        live.version !== cfg.version
      )
        throw Error("Email settings changed. Prepare the email again.");
      if (extra.automatic) {
        const lock = await tx.get(lockRef(uid, snapshot.canonical)),
          last = lock.data();
        const prior = last
          ? await tx.get(deliveryRef(uid, last.deliveryId))
          : null;
        const status = prior?.data()?.status;
        if (
          last &&
          (snapshot.pointer.type === "invoice"
            ? activeStatus(status)
            : ["queued", "sending", "needs-review"].includes(status) ||
              (activeStatus(status) &&
                last.day === M.local(now(), cfg.timezone).day))
        )
          return false;
        tx.set(lockRef(uid, snapshot.canonical), {
          deliveryId: key,
          day: M.local(now(), cfg.timezone).day,
        });
      }
      tx.set(ref, {
        id: key,
        preparedBy: extra.actor || uid,
        label: snapshot.document.number || "Customer statement",
        customerName: snapshot.customer.name,
        customerId: snapshot.customerId,
        canonical: snapshot.canonical,
        pointer: snapshot.pointer,
        snapshot,
        to: snapshot.to,
        subject: snapshot.subject,
        body: snapshot.body,
        sender: cfg.sender,
        connectionId: cfg.connectionId,
        pdfPath: path,
        status: extra.automatic ? "queued" : "draft",
        automatic: !!extra.automatic,
        rule: extra.rule || "",
        stages: extra.stages || [],
        attempts: 0,
        createdAt: created,
        updatedAt: created,
        notBefore: created,
        resendOf: extra.resendOf || "",
      });
      return true;
    });
    return {
      deliveryId: key,
      customerName: snapshot.customer.name,
      label: snapshot.document.number || "Customer statement",
      existing: !saved,
      sender: cfg.sender,
      to: snapshot.to,
      subject: snapshot.subject,
      body: snapshot.body,
      pdfBase64: extra.automatic ? undefined : pdf.toString("base64"),
      recent,
      customerId: snapshot.customerId,
    };
  }
  async function queue(uid, p, guest) {
    const ref = deliveryRef(uid, p.deliveryId),
      snap = await ref.get();
    if (!snap.exists) throw Error("Prepare an email first.");
    const draft = snap.data();
    if (guest && (guest.actor !== draft.preparedBy || p.to !== draft.to))
      throw Error("Use your own preview and the saved customer address.");
    if (
      draft.status === "queued" ||
      draft.status === "sending" ||
      draft.status === "sent"
    )
      return { id: ref.id };
    if (draft.status !== "draft")
      throw Error("Prepare a fresh preview before resending.");
    const cfg = await getSettings(uid),
      fresh = await D.snapshot(db, uid, draft.pointer, cfg, now());
    if (fresh.fingerprint !== draft.snapshot.fingerprint)
      throw Error(
        "This document, balance or sender changed. Prepare a fresh preview.",
      );
    const to = M.email(p.to),
      subject = M.clean(p.subject, 200),
      body = M.clean(p.body, 8000);
    if (!subject || /[\r\n]/.test(subject) || !body)
      throw Error("Enter a valid subject and message.");
    const prior = (await deliveries(uid)).filter(
      (d) =>
        d.id !== ref.id &&
        d.canonical === draft.canonical &&
        ["sent", "queued", "sending", "needs-review"].includes(d.status),
    );
    if (prior.length && !p.confirmResend)
      throw Error(
        "This document has previous email activity. Review the history and confirm resending.",
      );
    await db.runTransaction(async (tx) => {
      await authorize(uid, tx);
      if (guest) await guest.verify(tx);
      const [s, r] = await Promise.all([tx.get(settingsRef(uid)), tx.get(ref)]);
      const live = s.data(),
        d = r.data();
      const previous = d.resendOf
        ? await tx.get(deliveryRef(uid, d.resendOf))
        : null;
      const lock = await tx.get(lockRef(uid, d.canonical)),
        last = lock.data();
      const priorLock =
        last && last.deliveryId !== d.id
          ? await tx.get(deliveryRef(uid, last.deliveryId))
          : null;
      if (d.status !== "draft") return;
      if (
        priorLock?.exists &&
        activeStatus(priorLock.data().status) &&
        !p.confirmResend
      )
        throw Error(
          "New email activity appeared. Prepare a fresh preview and confirm resending.",
        );
      if (
        !live?.connected ||
        live.connectionId !== draft.connectionId ||
        live.version !== cfg.version
      )
        throw Error("Reconnect or prepare the email again.");
      if (previous?.data()?.status === "needs-review" && p.confirmResend)
        tx.set(previous.ref || deliveryRef(uid, d.resendOf), {
          ...previous.data(),
          status: "review-resolved",
          confirmation:
            "Owner reviewed uncertainty and explicitly chose a resend.",
          updatedAt: now(),
        });
      tx.set(lockRef(uid, d.canonical), {
        deliveryId: d.id,
        day: M.local(now(), cfg.timezone).day,
      });
      tx.set(ref, {
        ...d,
        to,
        subject,
        body,
        status: "queued",
        confirmedResend: p.confirmResend === true,
        updatedAt: now(),
      });
    });
    return { id: ref.id };
  }
  async function scheduleReview(uid, input) {
    const old = await getSettings(uid),
      cfg = M.settings(input, old);
    let monthly = 0,
      overdue = 0;
    const clients = await D.rows(db, uid, "clients"),
      day = M.local(now(), cfg.timezone).day;
    const recipients = [];
    let inputs;
    try {
      inputs = await D.statementInputs(db, uid);
    } catch (e) {
      if (!/not found/.test(e.message)) throw e;
    }
    for (const c of clients) {
      if (c.archived || cfg.excluded.includes(c.id) || !c.email) continue;
      try {
        const s = await D.snapshot(
          db,
          uid,
          { type: "statement", customerId: c.id },
          cfg,
          now(),
          inputs,
        );
        if (s.balance > 0) {
          monthly++;
          const eligible = s.document.open.some(
            (d) => M.overdueStage(d, day, cfg.reminderDays) > 0,
          );
          if (eligible) overdue++;
          recipients.push({
            id: c.id,
            name: c.name,
            email: c.email,
            netBalance: s.balance,
            reminderEligible: eligible,
          });
        }
      } catch (e) {
        if (!/Activate|not found|email address/.test(e.message)) throw e;
      }
    }
    return {
      recipients,
      monthlyCustomers: monthly,
      overdueCustomers: overdue,
      timezone: cfg.timezone,
      nextLocalTime: `${String(cfg.hour).padStart(2, "0")}:00`,
      monthlyDay: cfg.monthlyDay,
      reminderDays: cfg.reminderDays,
      reviewToken: M.hash({
        cfg,
        version: old.version,
        day,
        recipients,
        monthly,
        overdue,
      }),
    };
  }
  async function command(uid, input) {
    await authorize(uid);
    const p = input.payload || {};
    if (input.action === "state") {
      const cfg = await getSettings(uid);
      return {
        settings: cfg,
        configured: deps.configured?.() ?? true,
        deliveries: (await deliveries(uid))
          .map(({ snapshot, ...d }) => d)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      };
    }
    if (input.action === "preview") return preview(uid, p.pointer);
    if (input.action === "queue") return queue(uid, p);
    if (input.action === "scheduleReview") return scheduleReview(uid, p);
    if (input.action === "saveSettings") {
      const old = await getSettings(uid);
      if (p.version !== old.version)
        throw Error("Email settings changed. Reload first.");
      const cfg = M.settings(p, old);
      if (cfg.monthly || cfg.reminders) {
        const books = await D.record(db, uid, "settings", "profile", true);
        if (!books.active)
          throw Error(
            "Activate and review Accounting before enabling statements or reminders.",
          );
      }
      const enabled = ["autoInvoices", "monthly", "reminders"].some(
        (k) => cfg[k] && !old[k],
      );
      if (enabled) {
        if (!old.connected)
          throw Error("Connect Gmail before enabling automation.");
        const review = await scheduleReview(uid, p);
        if (p.reviewToken !== review.reviewToken)
          throw Error(
            "Review the current automation recipients before enabling.",
          );
      }
      const clients = await D.rows(db, uid, "clients");
      if (cfg.excluded.some((id) => !clients.some((c) => c.id === id)))
        throw Error("Choose customers from this business.");
      await db.runTransaction(async (tx) => {
        await authorize(uid, tx);
        const s = await tx.get(settingsRef(uid));
        const live = { ...M.defaults(), ...s.data() };
        if (live.version !== old.version)
          throw Error("Email settings changed. Reload first.");
        tx.set(settingsRef(uid), {
          ...cfg,
          version: old.version + 1,
          invoiceEnabledAt:
            cfg.autoInvoices && !old.autoInvoices
              ? now()
              : old.invoiceEnabledAt || "",
          automationEnabledAt: enabled ? now() : old.automationEnabledAt || "",
          updatedAt: now(),
        });
      });
      return { ok: true };
    }
    if (input.action === "disconnect") {
      const jobs = await deliveries(uid);
      await db.runTransaction(async (tx) => {
        await authorize(uid, tx);
        const s = await tx.get(settingsRef(uid));
        tx.set(settingsRef(uid), {
          ...M.defaults(),
          ...s.data(),
          connected: false,
          sender: "",
          connectionId: "",
          autoInvoices: false,
          monthly: false,
          reminders: false,
          version: (s.data()?.version || 0) + 1,
          updatedAt: now(),
        });
        tx.set(secretRef(uid), {});
      });
      for (const d of jobs.filter((d) =>
        ["draft", "queued"].includes(d.status),
      ))
        await updateDelivery(uid, d.id, () => ({
          status: "cancelled",
          error: "Gmail disconnected.",
        }));
      return { ok: true };
    }
    if (input.action === "cancel") {
      await updateDelivery(uid, p.deliveryId, (d) => {
        if (!["draft", "queued"].includes(d.status))
          throw Error("Only draft or queued email can be cancelled.");
        return { status: "cancelled" };
      });
      return { ok: true };
    }
    if (input.action === "confirmSent") {
      await updateDelivery(uid, p.deliveryId, (d) => {
        if (d.status !== "needs-review")
          throw Error("Only uncertain sends can be confirmed.");
        return {
          status: "sent",
          sentAt: now(),
          originalError: d.error || "",
          error: "",
          confirmation:
            "Owner checked Gmail Sent; delivery not independently verified.",
        };
      });
      return { ok: true };
    }
    if (input.action === "resend") {
      const d = await deliveryRef(uid, p.deliveryId).get();
      if (!d.exists) throw Error("Email record not found.");
      return preview(uid, d.data().pointer, { resendOf: p.deliveryId });
    }
    if (input.action === "download") {
      const d = await deliveryRef(uid, p.deliveryId).get();
      if (!d.exists) throw Error("Email record not found.");
      return {
        pdfBase64: (await deps.readPdf(d.data().pdfPath)).toString("base64"),
      };
    }
    if (input.action === "test") {
      const cfg = await getSettings(uid);
      if (!cfg.connected) throw Error("Connect Gmail first.");
      const key = randomUUID(),
        pointer = { type: "test" },
        snapshot = {
          pointer,
          canonical: "test:" + key,
          customerId: "",
          customer: { name: "Business owner", email: cfg.sender },
          business: { name: "SaveMHQ email test" },
          document: {
            kind: "test",
            number: "TEST",
            date: M.local(now(), cfg.timezone).day,
            dueDate: "",
            title: "Gmail connection test — no invoice or payment created",
            lines: [],
            subtotalCents: 0,
            taxCents: 0,
            totalCents: 0,
            paidCents: 0,
            creditedCents: 0,
            balanceCents: 0,
          },
          sender: cfg.sender,
          connectionId: cfg.connectionId,
        };
      const path = `businessMail/${uid}/${key}_${randomUUID()}/document.pdf`;
      await deps.savePdf(path, await deps.pdf(snapshot));
      await db.runTransaction(async (tx) => {
        await authorize(uid, tx);
        const s = await tx.get(settingsRef(uid));
        if (s.data()?.connectionId !== cfg.connectionId)
          throw Error("Gmail connection changed.");
        tx.set(deliveryRef(uid, key), {
          id: key,
          customerId: "",
          canonical: snapshot.canonical,
          label: "Gmail connection test",
          pointer,
          snapshot,
          to: cfg.sender,
          sender: cfg.sender,
          connectionId: cfg.connectionId,
          subject: "SaveMHQ Gmail connection test",
          body: "This is the test you requested. No customer email or financial entry was created.",
          pdfPath: path,
          status: "queued",
          automatic: false,
          attempts: 0,
          createdAt: now(),
          updatedAt: now(),
          notBefore: now(),
        });
      });
      return { id: key };
    }
    throw Error("Unsupported email action.");
  }
  return {
    guestCommand,
    command,
    preview,
    queue,
    authorize,
    getSettings,
    settingsRef,
    secretRef,
    deliveryRef,
    deliveries,
    updateDelivery,
    now,
  };
}
module.exports = { createService };
