"use strict";
const { context, hash, line } = require("./service"),
  M = require("./model");
async function syncPortal(
  db,
  tx,
  uid,
  input,
  pending,
  now,
  timezone = "America/Chicago",
) {
  const relevant =
    input.action === "issueInvoice" ||
    input.action === "recordPayment" ||
    (input.action === "save" && input.collection === "expenses") ||
    (input.action === "voidEntry" &&
      ["payments", "expenses"].includes(input.collection));
  if (!relevant) return;
  const c = context(db, tx, uid, "portal_" + input.requestId, now),
    cfg = await c.settings();
  if (!cfg.active) return;
  const staged = (type, key) => pending.get(`businesses/${uid}/${type}/${key}`);
  const source = async (type, key) => staged(type, key) || c.shared(type, key);
  const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(now)),
    p = input.payload || {};
  async function undoSettlement(s, day) {
    if (s.voided) return;
    await c.reverse(
      s.journalId,
      day,
      "Portal payment / invoice correction",
      s.cashDate || day,
    );
    const doc = await c.get("documents", s.documentId);
    c.put("documents", doc.id, {
      ...doc,
      remainingParts: M.mergeParts(doc.remainingParts, s.parts),
      paidParts: M.mergeParts(
        doc.paidParts,
        s.parts.map((v) => ({ ...v, amountCents: -v.amountCents })),
      ),
      paidCents: doc.paidCents - s.amountCents,
      balanceCents: doc.balanceCents + s.amountCents,
      version: doc.version + 1,
    });
    if (s.depositId) {
      const dep = await c.get("deposits", s.depositId);
      c.put("deposits", dep.id, {
        ...dep,
        remainingCents: dep.remainingCents + s.amountCents,
      });
    }
    c.put("settlements", s.id, { ...s, voided: true });
    c.put("settlements", hash(input.requestId + ":undo:" + s.id), {
      documentId: doc.id,
      date: day,
      balanceReductionCents: -s.amountCents,
      amountCents: s.amountCents,
      kind: "payment-reversal",
      parts: [],
      createdAt: now,
    });
  }
  async function applyJobDeposits(documentId, jobId, day) {
    for (const dep of await c.list("deposits")) {
      const d = await c.get("documents", documentId);
      if (!d.balanceCents) break;
      if (dep.jobId === jobId && dep.remainingCents > 0 && !dep.voided)
        await c.applyDeposit(
          {
            depositId: dep.id,
            documentId,
            amountCents: Math.min(dep.remainingCents, d.balanceCents),
            date: day,
          },
          hash(input.requestId + ":apply:" + dep.id),
          true,
        );
    }
  }
  if (input.action === "issueInvoice") {
    const record = staged("invoices", input.requestId);
    if (!record) throw Error("Missing issued portal invoice.");
    if (record.replacesId) {
      const link = await c.get(
        "sourceLinks",
        hash("invoice:" + record.replacesId),
        true,
      );
      if (!link)
        throw Error(
          "Review the existing invoice in opening balances before replacing it.",
        );
      const old = await c.get("documents", link.documentId);
      for (const s of await c.list("settlements"))
        if (s.documentId === old.id && s.kind === "payment" && !s.voided)
          await undoSettlement(s, record.document.date);
      if (old.journalId)
        await c.reverse(
          old.journalId,
          record.document.date,
          "Portal invoice replaced",
        );
      const current = await c.get("documents", old.id);
      c.put("documents", old.id, {
        ...current,
        status: "void",
        remainingParts: [],
        balanceCents: 0,
      });
      c.put("settlements", hash(input.requestId + ":void-document"), {
        documentId: old.id,
        date: record.document.date,
        kind: "invoice-void",
        amountCents: old.totalCents,
        balanceReductionCents: old.totalCents,
        createdAt: now,
      });
    }
    const key = hash("portal-invoice:" + input.requestId),
      d = record.document;
    await c.issueDocument(
      {
        kind: "invoice",
        contactId: record.clientId,
        date: d.date,
        dueDate: d.dueDate,
        title: d.title,
        number: d.number,
        sourceId: input.requestId,
        jobId: record.jobId,
        lines: [
          {
            accountId: cfg.incomeAccountId,
            description: d.title,
            amountCents: d.subtotalCents - d.discountCents,
          },
        ],
        taxCents: d.taxCents,
        taxPercent: 0,
        business: {
          name: d.business.name,
          contact: d.business.contact,
          instructions: d.paymentInstructions || "",
        },
        contactDetails: d.client,
      },
      key,
      "portal",
    );
    c.put("sourceLinks", hash("invoice:" + input.requestId), {
      documentId: key,
      sourceId: input.requestId,
    });
    await applyJobDeposits(key, record.jobId, d.date);
  } else if (input.action === "recordPayment") {
    const record = staged("payments", input.requestId),
      depKey = hash("portal-payment:" + input.requestId);
    if (!record) throw Error("Missing portal payment.");
    record.bankAccountId = p.bankAccountId || cfg.bankAccountId;
    await c.deposit(
      {
        contactId: record.clientId,
        jobId: record.jobId,
        date: record.date,
        amountCents: record.amountCents,
        bankAccountId: p.bankAccountId || cfg.bankAccountId,
        source: "portal",
      },
      depKey,
    );
    const job = await source("jobs", record.jobId);
    if (job.invoiceId) {
      const link = await c.get(
        "sourceLinks",
        hash("invoice:" + job.invoiceId),
        true,
      );
      if (!link) {
        const invoice = await source("invoices", job.invoiceId),
          payments = await tx.get(
            c.business.collection("payments").where("jobId", "==", job.id),
          );
        const previouslyPaid = payments.docs
          .map((s) => ({ ...s.data(), id: s.id }))
          .filter((v) => !v.voided && v.id !== input.requestId)
          .reduce((n, v) => n + v.amountCents, 0);
        if (previouslyPaid < invoice.totalCents)
          throw Error(
            "Add this earlier invoice to opening balances before recording its payment.",
          );
      } else await applyJobDeposits(link.documentId, record.jobId, record.date);
    }
    c.put("sourceLinks", hash("payment:" + input.requestId), {
      depositId: depKey,
      sourceId: input.requestId,
    });
  } else if (input.action === "save" && input.collection === "expenses") {
    const key = input.id || input.requestId,
      record = staged("expenses", key),
      linkKey = hash("expense:" + key),
      prior = await c.get("sourceLinks", linkKey, true);
    record.bankAccountId =
      p.bankAccountId || record.bankAccountId || cfg.bankAccountId;
    record.vendorId = p.vendorId || "";
    if (prior) {
      const oldSource = await c.shared("expenses", key);
      record.vendorId = p.vendorId || oldSource.vendorId || "";
      if (
        record.amountCents === oldSource.amountCents &&
        record.date === oldSource.date &&
        record.category === oldSource.category &&
        record.bankAccountId === oldSource.bankAccountId &&
        record.vendorId === (oldSource.vendorId || "")
      ) {
        c.put("activity", "portal_" + input.requestId, {
          action: "portal:save",
          recordId: key,
          reason: "Non-financial source details updated; ledger unchanged.",
          createdAt: now,
        });
        return c;
      }
    }
    if (prior)
      await c.reverse(
        prior.journalId,
        p.correctionDate || today,
        "Portal expense updated",
      );
    const accounts = await c.list("accounts"),
      category =
        accounts.find(
          (a) =>
            a.id === record.category && a.type === "expense" && !a.archived,
        )?.id || cfg.expenseAccountId;
    const j = await c.bankTransaction(
      {
        date: record.date,
        description: record.merchant || "Portal expense",
        amountCents: -record.amountCents,
        bankAccountId: p.bankAccountId || cfg.bankAccountId,
        vendorId: record.vendorId || p.vendorId || "",
        splits: [{ accountId: category, amountCents: record.amountCents }],
        source: "portal",
      },
      hash(input.requestId + ":expense"),
    );
    c.put("sourceLinks", linkKey, { journalId: j.id, sourceId: key });
  } else if (input.action === "voidEntry") {
    if (!M.text(p.reason)) throw Error("A correction reason is required.");
    if (input.collection === "expenses") {
      const link = await c.get(
        "sourceLinks",
        hash("expense:" + input.id),
        true,
      );
      if (!link)
        throw Error(
          "This expense predates the accounting link. Review opening balances before voiding it.",
        );
      await c.reverse(link.journalId, p.date || today, p.reason);
    } else {
      const link = await c.get(
        "sourceLinks",
        hash("payment:" + input.id),
        true,
      );
      if (!link)
        throw Error(
          "This payment predates the accounting link. Review opening balances before voiding it.",
        );
      const dep = await c.get("deposits", link.depositId);
      if (dep.preStartAppliedCents)
        throw Error(
          "This payment has allocations before the books started. A reviewed opening-balance correction is required.",
        );
      for (const s of await c.list("settlements"))
        if (s.depositId === dep.id && s.kind === "payment" && !s.voided)
          await undoSettlement(s, p.date || today);
      await c.reverse(dep.journalId, p.date || today, p.reason);
      c.put("deposits", dep.id, { ...dep, remainingCents: 0, voided: true });
    }
  }
  c.put("activity", "portal_" + input.requestId, {
    action: "portal:" + input.action,
    recordId: input.id || input.requestId,
    reason: M.text(p.reason),
    createdAt: now,
  });
  // Caller owns the shared transaction; keep all reads before either workspace writes.
  return c;
}
module.exports = { syncPortal };
