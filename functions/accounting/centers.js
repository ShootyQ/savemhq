/* Read-only contact projections; no financial writes or historical imports. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.AccountingCenters = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const sum = (rows, field) => rows.reduce((n, r) => n + (r[field] || 0), 0);
  function account(data, role, id, today) {
    const vendor = role === "vendor",
      kind = vendor ? "bill" : "invoice";
    const contact = (data[vendor ? "vendors" : "clients"] || []).find(
      (c) => c.id === id,
    );
    if (!contact) return null;
    const docs = (data.documents || []).filter(
      (d) => d.kind === kind && d.contactId === id,
    );
    const open = docs.filter((d) => d.status !== "void" && d.balanceCents > 0);
    const funds = (data[vendor ? "vendorCredits" : "deposits"] || []).filter(
      (d) => d.contactId === id && !d.voided,
    );
    const outstanding = sum(open, "balanceCents"),
      available = sum(funds, "remainingCents");
    const summary = {
      outstanding,
      available,
      overdue: sum(
        open.filter((d) => d.dueDate < today),
        "balanceCents",
      ),
      net: outstanding - available,
    };
    const rows = [],
      seen = new Set();
    const add = (row) => {
      if (row.journalId && seen.has(row.journalId)) return;
      if (row.journalId) seen.add(row.journalId);
      rows.push(row);
    };
    for (const d of docs)
      add({
        id: "document:" + d.id,
        documentId: d.id,
        date: d.date,
        type: kind,
        label: vendor ? "Bill" : "Invoice",
        reference: d.number,
        description: d.title,
        amount: d.totalCents,
        remaining: d.balanceCents,
        status:
          d.status === "void"
            ? "void"
            : d.balanceCents
              ? d.paidCents
                ? "partial"
                : "open"
              : "settled",
        source: d.source,
        jobId: d.jobId,
        opening: d.opening,
      });
    const labels = {
      payment: vendor ? "Bill payment" : "Payment received",
      credit: "Credit",
      refund: "Refund",
      "retained-credit": "Retained credit",
      "payment-reversal": "Payment correction",
      "vendor-credit-applied": "Credit applied",
      "vendor-credit-refund": "Credit refund",
    };
    for (const s of data.settlements || []) {
      const d = docs.find((d) => d.id === s.documentId),
        credit = vendor && funds.find((c) => c.id === s.documentId);
      if ((!d && !credit) || s.kind === "vendor-credit-used") continue;
      add({
        id: "settlement:" + s.id,
        settlementId: s.id,
        documentId: d?.id,
        date: s.date,
        type: s.depositId ? "application" : s.kind,
        label: s.depositId
          ? "Deposit / credit applied"
          : labels[s.kind] || s.kind,
        reference: d?.number || "Vendor credit",
        description: d?.title || "",
        amount: s.amountCents,
        status: s.voided
          ? "corrected"
          : s.kind === "payment-reversal"
            ? "correction"
            : "recorded",
        source: d?.source || "accounting",
        jobId: d?.jobId,
        journalId: s.journalId,
        depositId: s.depositId,
      });
    }
    if (!vendor)
      for (const dep of data.deposits || []) {
        if (dep.contactId !== id) continue;
        if (dep.kind !== "customer-credit")
          add({
            id: "deposit:" + dep.id,
            depositId: dep.id,
            date: dep.date,
            type: "deposit",
            label: "Deposit received",
            reference: dep.opening ? "Opening deposit" : "Deposit",
            amount: dep.amountCents,
            remaining: dep.remainingCents,
            status: dep.voided ? "void" : "recorded",
            source: dep.source,
            jobId: dep.jobId,
            journalId: dep.journalId,
          });
        // Older refund journals omitted the contact reference. Preserve an honest
        // aggregate rather than assigning an invented transaction date.
        if (dep.voided) continue;
        const applied = (data.settlements || [])
          .filter(
            (s) => s.depositId === dep.id && !s.voided && s.kind === "payment",
          )
          .reduce((n, s) => n + s.amountCents, 0);
        const returns = (data.journals || []).filter(
          (j) =>
            j.kind === "deposit-refund" &&
            j.lines.some(
              (l) => l.accountId === "deposits" && l.documentId === dep.id,
            ),
        );
        for (const j of returns)
          add({
            id: "return:" + j.id,
            date: j.date,
            type: "refund",
            label: "Deposit / credit refund",
            reference: "Deposit",
            amount: j.lines
              .filter((l) => l.accountId === "deposits")
              .reduce((n, l) => n + l.debitCents - l.creditCents, 0),
            status: "recorded",
            source: j.source,
            journalId: j.id,
          });
        const returned =
          dep.amountCents -
          dep.remainingCents -
          applied -
          returns.reduce(
            (n, j) =>
              n +
              j.lines
                .filter((l) => l.accountId === "deposits")
                .reduce((v, l) => v + l.debitCents - l.creditCents, 0),
            0,
          );
        if (returned > 0)
          add({
            id: "legacy-refund:" + dep.id,
            date: "",
            type: "refund",
            label: "Earlier deposit / credit refunds",
            reference: "Legacy total",
            description:
              "Original refund dates were not stored with this contact.",
            amount: returned,
            status: "recorded",
            source: dep.source,
          });
      }
    if (vendor)
      for (const t of data.transactions || []) {
        if (t.vendorId !== id) continue;
        const status = (data.journalStatus || []).find(
          (s) => s.id === t.journalId,
        );
        add({
          id: "purchase:" + t.id,
          date: t.date,
          type: "purchase",
          label: t.amountCents < 0 ? "Paid purchase" : "Bank refund",
          reference: "Bank transaction",
          description: t.description,
          amount: Math.abs(t.amountCents),
          status: status?.reversedBy ? "corrected" : "recorded",
          source: t.source,
          journalId: t.journalId,
        });
        const reversal =
          status?.reversedBy &&
          (data.journals || []).find((j) => j.id === status.reversedBy);
        if (reversal)
          add({
            id: "reversal:" + reversal.id,
            date: reversal.date,
            type: "correction",
            label: "Purchase correction",
            reference: "Reversal",
            description: reversal.description,
            amount: Math.abs(t.amountCents),
            status: "correction",
            source: reversal.source,
            journalId: reversal.id,
          });
      }
    rows.sort(
      (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
    );
    const buckets = [0, 0, 0, 0, 0];
    for (const d of open) {
      const days = Math.floor(
        (Date.parse(today) - Date.parse(d.dueDate)) / 86400000,
      );
      buckets[
        days <= 0 ? 0 : days <= 30 ? 1 : days <= 60 ? 2 : days <= 90 ? 3 : 4
      ] += d.balanceCents;
    }
    return { contact, docs, open, funds, summary, rows, buckets };
  }
  function filterRows(rows, filters) {
    return rows.filter(
      (r) =>
        (!filters.from || (r.date && r.date >= filters.from)) &&
        (!filters.to || (r.date && r.date <= filters.to)) &&
        (!filters.type || r.type === filters.type) &&
        (!filters.status || r.status === filters.status),
    );
  }
  return { account, filterRows };
});
