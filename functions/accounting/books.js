"use strict";
const M = require("./model"),
  { fail, text, date } = M;
const hash = (x) =>
  require("node:crypto")
    .createHash("sha256")
    .update(JSON.stringify(x))
    .digest("hex");
const rights = [
  "view",
  "create",
  "edit",
  "void",
  "export",
  "email",
  "reconcile",
  "journal",
  "close",
  "reopen",
];
function authorize(m, actor, token, input) {
  if (
    !m?.active ||
    m.uid !== actor ||
    !token.email_verified ||
    token.email?.toLowerCase() !== m.email ||
    !m.rights.includes("view")
  )
    fail("Books access is inactive. Ask the owner to review your invitation.");
  const action = input.action;
  const permission = {
    contacts: "view",
    issueDocument: "create",
    payDocument: "create",
    deposit: "create",
    transfer: "create",
    bankTransaction: "create",
    importStatement: "create",
    categorizeStatement: "create",
    creditDocument: "create",
    applyDeposit: "create",
    applyVendorCredit: "create",
    retainCredit: "create",
    refundDeposit: "create",
    refundVendorCredit: "create",
    saveCustomer: input.id ? "edit" : "create",
    saveVendor: input.id ? "edit" : "create",
    saveAccount: input.id ? "edit" : "create",
    journal: "journal",
    correct: "edit",
    void: "void",
    voidSettlement: "void",
    reverseTransaction: "void",
    matchStatement: "reconcile",
    unmatchStatement: "reconcile",
    reconcile: "reconcile",
    bankRule: "reconcile",
    reopenReconciliation: "reopen",
    reviewPeriod: "close",
    closePeriod: "close",
    reopenPeriod: "reopen",
    mail: "email",
  }[action];
  if (!permission || !m.rights.includes(permission))
    fail("The owner has not granted this permission.");
}
async function membership(c, action, p, actor, token, cfg) {
  const old = await c.get("members", "guest", true);
  let next;
  if (action === "acceptInvite") {
    if (
      actor === c.uid ||
      !token.email_verified ||
      !old ||
      old.email !== token.email?.toLowerCase() ||
      !old.active ||
      (old.uid && old.uid !== actor) ||
      (!old.uid && old.expires < c.now)
    )
      fail(
        "Use the invited verified Google account or request a new invitation.",
      );
    next = { ...old, uid: actor };
  } else {
    if (actor !== c.uid) fail("Only the owner manages access.");
    if ((old?.version || 0) !== p.version)
      fail("Access changed. Reload first.");
    const email = text(p.email, 254).toLowerCase();
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email === token.email?.toLowerCase()
    )
      fail("Enter the guest’s email.");
    next = {
      email,
      uid: old?.email === email && old.active ? old.uid : "",
      active: p.active === true,
      role: text(p.role, 40),
      rights: rights.filter((r) => p.rights?.includes(r)),
      expires: new Date(Date.parse(c.now) + 604800000).toISOString(),
    };
    if (!Array.isArray(p.rights)) fail("Select permissions.");
    if (next.active && !next.rights.includes("view"))
      fail("Enable view or revoke access.");
  }
  next.version = (old?.version || 0) + 1;
  c.put("members", "guest", next);
  for (const guest of new Set([old?.uid, next.uid]))
    if (guest)
      c.writes.set("link/" + guest, {
        ref: c.db
          .collection("bookLinks")
          .doc(guest)
          .collection("books")
          .doc(c.uid),
        data: {
          name: cfg.name,
          active: guest === next.uid && next.active,
          version: next.version,
        },
      });
}
async function correct(c, key, p, voidOnly, member) {
  const j = await c.get("journals", key),
    reason = text(p.reason, 300),
    n = p.replacement || {},
    out = hash([c.requestId, "replacement"]);
  if (!reason) fail("Enter a correction reason.");
  if (j.source === "portal") fail("Edit this entry in the handyman portal.");
  c.unlocked(j.date, j.cashDate);
  const reverse = () => c.reverse(key, j.date, reason, j.cashDate);
  const record = async (type) =>
    (await c.list(type)).find((x) => x.journalId === key) ||
    fail("Missing source record.");
  if (["invoice", "bill"].includes(j.kind)) {
    const d = await record("documents");
    if (d.version !== p.version)
      fail("The document changed. Reload before editing.");
    if (d.creditedCents || d.source !== "accounting" || d.opening)
      fail("Review credits or correct the original source first.");
    const payments = (await c.list("settlements"))
      .filter((s) => s.documentId === d.id && s.kind === "payment" && !s.voided)
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          a.createdAt.localeCompare(b.createdAt),
      );
    if (
      payments.some((s) => s.depositId) ||
      payments.reduce((t, s) => t + s.amountCents, 0) !== d.paidCents
    )
      fail("Review applied deposits or credits first.");
    if (payments.length && (voidOnly || d.contactId !== n.contactId))
      fail("Resolve linked payments before voiding or changing contacts.");
    for (const s of payments)
      await c.voidSettlement(
        { settlementId: s.id, date: s.date, reason },
        hash([out, s.id]),
      );
    await reverse();
    const updated = await c.get("documents", d.id);
    c.put("documents", d.id, {
      ...updated,
      status: "void",
      balanceCents: 0,
      remainingParts: [],
      version: updated.version + 1,
      replacedBy: voidOnly ? "" : out,
    });
    c.put("settlements", hash([out, "void"]), {
      documentId: d.id,
      date: j.date,
      kind: j.kind + "-void",
      amountCents: d.totalCents,
      balanceReductionCents: d.totalCents,
      createdAt: c.now,
    });
    if (!voidOnly) {
      const replacement = await c.issueDocument(
        { ...n, kind: j.kind, taxCents: undefined, sourceId: "", jobId: "" },
        out,
      );
      if (replacement.totalCents < d.paidCents)
        fail(
          "Total is below payments. Correct the payment or record a credit/refund first.",
        );
      c.put("documents", out, { ...replacement, replaces: d.id });
      for (const s of payments) {
        if (s.date < n.date)
          fail("The document cannot start after a linked payment.");
        await c.settle(
          out,
          s.amountCents,
          s.bankAccountId,
          s.date,
          hash([out, "payment", s.id]),
        );
      }
    }
  } else if (j.kind === "document-payment") {
    const s = await record("settlements");
    await c.voidSettlement({ settlementId: s.id, date: s.date, reason }, out);
    if (!voidOnly)
      await c.settle(
        s.documentId,
        n.amountCents,
        n.bankAccountId,
        date(n.date),
        out,
      );
  } else if (j.kind === "deposit") {
    const d = await record("deposits");
    if (d.remainingCents !== d.amountCents)
      fail("Review applications and refunds before correcting this deposit.");
    await reverse();
    c.put("deposits", d.id, { ...d, voided: true, remainingCents: 0 });
    if (!voidOnly)
      await c.deposit({ ...n, source: "accounting", jobId: "" }, out);
  } else if (j.kind === "bank-transaction") {
    await reverse();
    if (!voidOnly) await c.bankTransaction({ ...n, source: "accounting" }, out);
  } else if (["manual-journal", "transfer"].includes(j.kind)) {
    if (
      member &&
      j.kind === "manual-journal" &&
      !member.rights.includes("journal")
    )
      fail("Journal permission required.");
    await reverse();
    if (!voidOnly) await adjustment(c, j.kind, n);
  } else fail("Correct through the source record.");
  const entries = [...c.writes.values()]
    .filter((w) => w.ref.path.includes("/journals/"))
    .map((w) => w.data);
  const released = [...c.writes.values()].filter((w) =>
    w.ref.path.includes("/statementRows/"),
  ).length;
  const changes = [...c.writes]
    .filter(([path]) =>
      /^(documents|deposits|statementRows|settlements|journals)\//.test(path),
    )
    .map(
      ([
        path,
        {
          data: { createdAt, ...rest },
        },
      ]) => [path, rest],
    );
  const review = hash([key, voidOnly, p, changes]);
  return {
    review,
    entries,
    released,
    document: c.writes.get("documents/" + out)?.data || null,
  };
}
async function adjustment(c, kind, p) {
  if (kind === "transfer") {
    const from = await c.account(p.fromAccountId, true),
      to = await c.account(p.toAccountId, true),
      n = M.integer(p.amountCents);
    if (from.id === to.id) fail("Choose two different accounts.");
    if (!n) fail("Transfer must be positive.");
    await c.post(
      kind,
      date(p.date),
      p.description || "Transfer / credit-card payment",
      [
        { accountId: to.id, debitCents: n, creditCents: 0 },
        { accountId: from.id, debitCents: 0, creditCents: n },
      ],
    );
  } else {
    if (!text(p.reason)) fail("Describe the purpose of this journal.");
    for (const l of p.lines || []) {
      const a = await c.account(l.accountId);
      if (a.control || a.bank)
        fail(
          "Use the banking, opening, document or deposit forms for bank/control accounts.",
        );
    }
    await c.post(kind, date(p.date), p.reason, p.lines);
  }
}
async function checkClose(c, day) {
  const [
    accounts,
    journals,
    docs,
    settlements,
    credits,
    deposits,
    rows,
    statements,
    status,
  ] = await Promise.all(
    [
      "accounts",
      "journals",
      "documents",
      "settlements",
      "vendorCredits",
      "deposits",
      "statementRows",
      "reconciliations",
      "journalStatus",
    ].map(c.list),
  );
  const posted = journals.filter((j) => j.date <= day);
  const balances = M.balances(accounts, posted);
  const sum = (arr, fn) => arr.reduce((t, x) => t + fn(x), 0);
  const balance = (id) => balances.find((a) => a.id === id)?.balanceCents || 0;
  const activity = new Map();
  for (const s of settlements)
    if (s.date <= day)
      activity.set(
        s.documentId,
        (activity.get(s.documentId) || 0) + s.balanceReductionCents,
      );
  const outstanding = (kind) =>
    sum(
      docs.filter((d) => d.kind === kind && d.date <= day),
      (d) => d.totalCents - (activity.get(d.id) || 0),
    );
  const vendor = sum(
    credits.filter((v) => v.date <= day),
    (v) => v.totalCents + (activity.get(v.id) || 0),
  );
  const depositTotal =
    sum(deposits, (d) => d.remainingCents) -
    sum(
      journals.filter((j) => j.date > day),
      (j) =>
        sum(
          j.lines.filter((l) => l.accountId === "deposits"),
          (l) => -M.netLine(l),
        ),
    );
  const total = (type) =>
    sum(
      balances.filter((a) => a.type === type),
      (a) => a.balanceCents,
    );
  const checks = {
    "Trial balance": sum(posted, (j) => Math.abs(sum(j.lines, M.netLine))),
    "Balance sheet":
      total("asset") -
      total("liability") -
      total("equity") -
      total("income") +
      total("expense"),
    Receivables: balance("ar") - outstanding("invoice"),
    Payables: balance("ap") - outstanding("bill") + vendor,
    "Customer deposits": balance("deposits") - depositTotal,
  };
  const warnings = [],
    seen = new Set(),
    reversed = new Set(status.filter((s) => s.reversedBy).map((s) => s.id));
  const byJournal = new Map(status.map((s) => [s.id, s]));
  const pending = rows.filter((r) => r.status === "pending" && r.date <= day);
  if (pending.length) warnings.push(pending.length + " pending bank rows");
  for (const a of accounts.filter((a) => a.bank && !a.archived)) {
    const end =
      statements
        .filter((s) => s.bankAccountId === a.id && s.status === "closed")
        .map((s) => s.date)
        .sort()
        .at(-1) || "";
    if (
      posted.some(
        (j) =>
          j.lines.some((l) => l.accountId === a.id) &&
          (j.date > end || !byJournal.get(j.id)?.reconciliations?.[a.id]),
      )
    )
      warnings.push(a.name + " needs reconciliation");
  }
  for (const j of posted) {
    if (j.reversesId || reversed.has(j.id)) continue;
    const signature = hash([j.date, j.description, j.lines]);
    if (seen.has(signature)) warnings.push("Possible duplicate #" + j.number);
    seen.add(signature);
    if (j.lines.some((l) => l.accountId === "other"))
      warnings.push("Review other expenses #" + j.number);
  }
  const revision = hash([
    posted.map((j) => j.id),
    pending.map((r) => r.id),
    statements.map((s) => [s.id, s.status]),
    checks,
    warnings,
  ]);
  return { checks, warnings, revision };
}
module.exports = { authorize, membership, correct, adjustment, checkClose };
