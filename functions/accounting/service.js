"use strict";
const { isDeepStrictEqual } = require("node:util");
const crypto = require("node:crypto"),
  M = require("./model");
const B = require("./books");
const { fail, text, integer, date } = M;
const id = (value) =>
  /^[A-Za-z0-9_-]{1,100}$/.test(String(value || ""))
    ? String(value)
    : fail("Invalid record identifier.");
const hash = (value) =>
  crypto.createHash("sha256").update(String(value)).digest("hex");
const DEFAULTS = {
  name: "",
  currency: "USD",
  startDate: "",
  active: false,
  closedThrough: "",
  nextJournal: 1,
  nextInvoice: 1,
  nextBill: 1,
  incomeAccountId: "services",
  expenseAccountId: "other",
  bankAccountId: "checking",
  taxPercent: 0,
  contact: "",
  instructions: "",
};
const line = (accountId, amount, extra = {}) => ({
  accountId,
  debitCents: amount > 0 ? amount : 0,
  creditCents: amount < 0 ? -amount : 0,
  ...extra,
});
function context(db, tx, uid, requestId, now) {
  const root = db.collection("accountingBooks").doc(uid),
    business = db.collection("businesses").doc(uid),
    cache = new Map(),
    writes = new Map();
  let config,
    dirty = false,
    serial = 0;
  const ref = (type, key) => root.collection(type).doc(id(key));
  async function get(type, key, optional = false) {
    const path = `${type}/${id(key)}`;
    if (writes.has(path)) return writes.get(path).data;
    if (!cache.has(path)) {
      const snap = await tx.get(ref(type, key));
      cache.set(path, snap.exists ? { ...snap.data(), id: snap.id } : null);
    }
    const value = cache.get(path);
    if (!value && !optional) fail(`${type} record not found.`);
    return value;
  }
  function put(type, key, data) {
    writes.set(`${type}/${id(key)}`, {
      ref: ref(type, key),
      data: { ...data, id: key },
    });
    return { ...data, id: key };
  }
  async function list(type) {
    const snap = await tx.get(root.collection(type));
    const map = new Map(
      snap.docs.map((d) => [d.id, { ...d.data(), id: d.id }]),
    );
    for (const [path, w] of writes)
      if (path.startsWith(type + "/")) map.set(w.data.id, w.data);
    return [...map.values()];
  }
  async function shared(type, key) {
    const snap = await tx.get(business.collection(type).doc(id(key)));
    if (!snap.exists) fail("Linked business record not found.");
    return { ...snap.data(), id: snap.id };
  }
  async function settings() {
    if (!config)
      config = { ...DEFAULTS, ...(await get("settings", "profile", true)) };
    return config;
  }
  function changeSettings(patch) {
    Object.assign(config, patch);
    dirty = true;
  }
  function unlocked(day, cashDay = day) {
    date(day);
    date(cashDay);
    if (day < config.startDate || cashDay < config.startDate)
      fail(
        "Transaction precedes the bookkeeping start date. Use reviewed opening balances.",
      );
    if (
      config.closedThrough &&
      (day <= config.closedThrough || cashDay <= config.closedThrough)
    )
      fail("This period is closed. Reopen it with a reason first.");
  }
  async function account(key, bank = false) {
    const a = await get("accounts", key);
    if (a.archived) fail("Choose an active account.");
    if (bank && !a.bank)
      fail("Choose a bank, cash, undeposited-funds or credit-card account.");
    return a;
  }
  async function cashParts(parts, sign = 1) {
    const result = [];
    for (const p of parts) {
      const a = await account(p.accountId);
      if (["income", "expense"].includes(a.type))
        result.push({ accountId: a.id, amountCents: p.amountCents * sign });
    }
    return result;
  }
  async function post(kind, day, description, lines, options = {}) {
    unlocked(day, options.cashDate || day);
    M.validateJournal(lines);
    for (const l of lines) await account(l.accountId);
    const key = hash(`${requestId}:journal:${serial++}`),
      number = config.nextJournal++;
    dirty = true;
    const journal = {
      number,
      date: day,
      kind,
      description: text(description, 300),
      lines,
      cashLines: options.cashLines || [],
      cashDate: options.cashDate || day,
      source: options.source || "",
      reversesId: options.reversesId || "",
      createdAt: now,
    };
    put("journals", key, journal);
    return { ...journal, id: key };
  }
  async function ensureUnreconciled(journalId) {
    const status = await get("journalStatus", journalId, true);
    if (Object.values(status?.reconciliations || {}).some(Boolean))
      fail(
        "Reopen the bank reconciliation before correcting this transaction.",
      );
  }
  async function reverse(journalId, day, reason, cashDate = day) {
    const old = await get("journals", journalId);
    unlocked(old.date, old.cashDate);
    await ensureUnreconciled(journalId);
    const status = await get("journalStatus", journalId, true);
    if (status?.reversedBy) fail("This transaction is already reversed.");
    for (const match of await list("bankMatches"))
      if (match.journalId === journalId && !match.released) {
        const row = await get("statementRows", match.rowId);
        put("statementRows", row.id, {
          ...row,
          status: "pending",
          journalId: "",
        });
        put("bankMatches", match.id, { ...match, released: true });
      }
    const reversal = await post(
      "reversal",
      day,
      reason,
      old.lines.map((l) => ({
        ...l,
        debitCents: l.creditCents,
        creditCents: l.debitCents,
      })),
      {
        cashLines: old.cashLines.map((l) => ({
          ...l,
          amountCents: -l.amountCents,
        })),
        cashDate,
        source: old.source,
        reversesId: old.id,
      },
    );
    put("journalStatus", old.id, { ...status, reversedBy: reversal.id });
    return reversal;
  }
  async function issueDocument(p, key, source = "accounting", opening = false) {
    const kind = p.kind;
    if (!["invoice", "bill"].includes(kind)) fail("Choose invoice or bill.");
    const contact =
      kind === "invoice"
        ? await shared("clients", p.contactId)
        : await get("vendors", p.contactId);
    if (contact.archived) fail("Choose an active contact.");
    const day = date(p.date),
      dueDate = date(p.dueDate);
    if (dueDate < day && !opening)
      fail("Due date cannot precede invoice/bill date.");
    if (await get("documents", key, true)) fail("Document already exists.");
    if (!Array.isArray(p.lines) || !p.lines.length || p.lines.length > 30)
      fail("Add 1–30 document lines.");
    const parts = [],
      items = [];
    let taxable = 0;
    for (const raw of p.lines) {
      const a = await account(raw.accountId);
      if (
        kind === "invoice"
          ? a.type !== "income"
          : !["expense", "asset"].includes(a.type) || a.control || a.bank
      )
        fail(
          "Select income accounts for sales, and expense or equipment accounts for bills.",
        );
      const n = integer(raw.amountCents);
      if (!n && source !== "portal") fail("Line amount must be positive.");
      items.push({
        description: text(raw.description, 500),
        accountId: a.id,
        amountCents: n,
        taxable: raw.taxable === true,
      });
      parts.push({ accountId: a.id, amountCents: n });
      if (raw.taxable) taxable += n;
    }
    const taxPercent = Number(p.taxPercent || 0);
    if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 100)
      fail("Tax percentage must be 0–100.");
    if (kind === "bill" && taxPercent)
      fail("Enter vendor tax in bill line amounts.");
    const subtotalCents = items.reduce((n, l) => n + l.amountCents, 0),
      taxCents =
        p.taxCents === undefined
          ? Math.round((taxable * taxPercent) / 100)
          : integer(p.taxCents);
    if (kind === "bill" && taxCents)
      fail("Vendor tax must be included in bill lines.");
    if (taxCents) parts.push({ accountId: "tax", amountCents: taxCents });
    const totalCents = integer(subtotalCents + taxCents);
    const counter = kind === "invoice" ? "ar" : "ap",
      sign = kind === "invoice" ? 1 : -1;
    const lines = [
      line(counter, totalCents * sign, {
        contactId: contact.id,
        documentId: key,
      }),
      ...(opening
        ? [line("opening", -totalCents * sign)]
        : parts.map((p) =>
            line(
              p.accountId,
              -p.amountCents * sign,
              kind === "bill" ? { vendorId: contact.id } : {},
            ),
          )),
    ];
    const number =
      source === "portal"
        ? text(p.number, 80)
        : (kind === "invoice" ? "AC-INV-" : "AC-BILL-") +
          String(
            config[kind === "invoice" ? "nextInvoice" : "nextBill"]++,
          ).padStart(5, "0");
    dirty = true;
    const journal = totalCents
      ? await post(
          opening ? "opening-document" : kind,
          day,
          `${number} · ${contact.name}`,
          lines,
          { source },
        )
      : null;
    return put("documents", key, {
      kind,
      source,
      sourceId: p.sourceId || "",
      jobId: p.jobId || "",
      number,
      contactId: contact.id,
      contactName: contact.name,
      date: day,
      dueDate,
      business:
        source === "portal" && p.business
          ? p.business
          : {
              name: config.name,
              contact: config.contact,
              instructions: config.instructions,
            },
      contactDetails:
        source === "portal" && p.contactDetails
          ? p.contactDetails
          : {
              name: contact.name,
              email: contact.email || "",
              address: contact.address || "",
            },
      title: text(p.title, 240),
      lines: items,
      taxPercent,
      taxCents,
      subtotalCents,
      totalCents,
      remainingParts: M.mergeParts([], parts),
      paidParts: [],
      balanceCents: totalCents,
      paidCents: 0,
      creditedCents: 0,
      status: "issued",
      opening,
      journalId: journal?.id || "",
      version: 1,
      createdAt: now,
    });
  }
  async function settle(
    documentId,
    amountCents,
    bankAccountId,
    day,
    key,
    options = {},
  ) {
    if (await get("settlements", key, true)) fail("Payment already exists.");
    const d = await get("documents", documentId);
    if (d.status === "void") fail("Document is void.");
    if (d.source === "portal" && !options.portal && !options.depositId)
      fail("Record this payment in the handyman portal.");
    const n = integer(amountCents);
    if (!n || n > d.balanceCents)
      fail("Payment must be positive and cannot exceed the unpaid balance.");
    const { taken, remaining } = M.takeParts(d.remainingParts, n),
      sign = d.kind === "invoice" ? 1 : -1,
      bank = options.depositId
        ? "deposits"
        : (await account(bankAccountId, true)).id;
    const j = await post(
      options.depositId ? "deposit-applied" : "document-payment",
      day,
      `${d.number} payment`,
      [
        line(bank, n * sign),
        line(d.kind === "invoice" ? "ar" : "ap", -n * sign, {
          contactId: d.contactId,
          documentId: d.id,
        }),
      ],
      {
        cashLines: options.creditParts
          ? [
              ...(await cashParts(taken)),
              ...(await cashParts(options.creditParts, -1)),
            ]
          : options.skipCash
            ? []
            : (await cashParts(taken)).map((l) => ({
                ...l,
                vendorId: d.kind === "bill" ? d.contactId : "",
              })),
        cashDate: options.cashDate || day,
        source: d.source,
      },
    );
    put("documents", d.id, {
      ...d,
      remainingParts: remaining,
      paidParts: M.mergeParts(d.paidParts, taken),
      paidCents: d.paidCents + n,
      balanceCents: d.balanceCents - n,
      version: d.version + 1,
    });
    put("settlements", key, {
      documentId: d.id,
      date: day,
      amountCents: n,
      balanceReductionCents: n,
      parts: taken,
      kind: "payment",
      journalId: j.id,
      bankAccountId: options.depositId ? "" : bank,
      depositId: options.depositId || "",
      creditParts: options.creditParts || [],
      cashDate: options.cashDate || day,
      createdAt: now,
    });
    return j;
  }
  async function credit(p, key) {
    if (await get("settlements", key, true)) fail("Credit already exists.");
    const d = await get("documents", id(p.documentId));
    if (d.source === "portal")
      fail(
        "Correct portal invoices in the handyman portal using invoice replacement/payment correction.",
      );
    if (d.status === "void") fail("Document is void.");
    const n = integer(p.amountCents),
      refund = p.refund === true;
    if (!n) fail("Enter a positive credit/refund.");
    const available = refund ? d.paidParts : d.remainingParts;
    if (n > available.reduce((a, p) => a + p.amountCents, 0))
      fail("Credit exceeds the available document balance.");
    if (!text(p.reason)) fail("Explain the credit or refund.");
    const { taken, remaining } = M.takeParts(available, n),
      sign = d.kind === "invoice" ? 1 : -1;
    const bank = refund
      ? (await account(p.bankAccountId, true)).id
      : d.kind === "invoice"
        ? "ar"
        : "ap";
    const j = await post(
      refund ? "refund" : "credit",
      date(p.date),
      text(p.reason) || "Credit / refund",
      [
        ...taken.map((p) =>
          line(
            p.accountId,
            p.amountCents * sign,
            d.kind === "bill" ? { vendorId: d.contactId } : {},
          ),
        ),
        line(bank, -n * sign, { contactId: d.contactId, documentId: d.id }),
      ],
      {
        cashLines: refund
          ? (await cashParts(taken, -1)).map((l) => ({
              ...l,
              vendorId: d.kind === "bill" ? d.contactId : "",
            }))
          : [],
        source: "accounting",
      },
    );
    put("documents", d.id, {
      ...d,
      remainingParts: refund ? d.remainingParts : remaining,
      paidParts: refund ? remaining : d.paidParts,
      paidCents: d.paidCents - (refund ? n : 0),
      creditedCents: d.creditedCents + n,
      balanceCents: d.balanceCents - (refund ? 0 : n),
      version: d.version + 1,
    });
    put("settlements", key, {
      documentId: d.id,
      date: p.date,
      kind: refund ? "refund" : "credit",
      amountCents: n,
      balanceReductionCents: refund ? 0 : n,
      parts: taken,
      journalId: j.id,
      createdAt: now,
    });
    return j;
  }
  async function voidSettlement(p, key) {
    const settlement = await get("settlements", p.settlementId),
      d = await get("documents", settlement.documentId);
    if (settlement.kind !== "payment" || settlement.voided)
      fail("Only an active payment/application can be corrected.");
    if (d.source === "portal")
      fail("Correct this payment in the handyman portal.");
    if (!text(p.reason)) fail("Explain the payment correction.");
    const restored = M.mergeParts(
      d.paidParts,
      settlement.parts.map((v) => ({ ...v, amountCents: -v.amountCents })),
    );
    if (
      d.paidCents < settlement.amountCents ||
      restored.some((v) => v.amountCents < 0)
    )
      fail(
        "Later credits/refunds depend on this payment; review that later activity first.",
      );
    const journal = await reverse(
      settlement.journalId,
      date(p.date),
      p.reason,
      settlement.cashDate || settlement.date,
    );
    put("documents", d.id, {
      ...d,
      remainingParts: M.mergeParts(d.remainingParts, settlement.parts),
      paidParts: restored,
      paidCents: d.paidCents - settlement.amountCents,
      balanceCents: d.balanceCents + settlement.amountCents,
      version: d.version + 1,
    });
    if (settlement.depositId) {
      const deposit = await get("deposits", settlement.depositId);
      put("deposits", deposit.id, {
        ...deposit,
        remainingCents: deposit.remainingCents + settlement.amountCents,
        ...(deposit.creditParts
          ? {
              creditParts: M.mergeParts(
                deposit.creditParts,
                settlement.creditParts || [],
              ),
            }
          : {}),
      });
    }
    put("settlements", settlement.id, { ...settlement, voided: true });
    put("settlements", hash(key + ":payment-void"), {
      documentId: d.id,
      date: p.date,
      kind: "payment-reversal",
      amountCents: settlement.amountCents,
      balanceReductionCents: -settlement.amountCents,
      journalId: journal.id,
      createdAt: now,
    });
  }
  async function retainCredit(p, key) {
    const d = await get("documents", p.documentId);
    if (d.source === "portal")
      fail("Correct this invoice in the handyman portal.");
    if (
      await get(d.kind === "invoice" ? "deposits" : "vendorCredits", key, true)
    )
      fail("Credit already exists.");
    const n = integer(p.amountCents);
    if (!n || n > d.paidCents || !text(p.reason))
      fail("Enter a positive credit within the paid amount and a reason.");
    const { taken, remaining } = M.takeParts(d.paidParts, n),
      invoice = d.kind === "invoice";
    const lines = invoice
      ? [
          ...taken.map((v) => line(v.accountId, v.amountCents)),
          line("deposits", -n, { contactId: d.contactId }),
        ]
      : [
          line("ap", n, { contactId: d.contactId }),
          ...taken.map((v) =>
            line(v.accountId, -v.amountCents, { vendorId: d.contactId }),
          ),
        ];
    const journal = await post(
      "retained-credit",
      date(p.date),
      p.reason,
      lines,
    );
    put("documents", d.id, {
      ...d,
      paidParts: remaining,
      paidCents: d.paidCents - n,
      creditedCents: d.creditedCents + n,
      version: d.version + 1,
    });
    put("settlements", key, {
      documentId: d.id,
      date: p.date,
      kind: "retained-credit",
      amountCents: n,
      balanceReductionCents: 0,
      journalId: journal.id,
      createdAt: now,
    });
    if (invoice)
      put("deposits", key, {
        contactId: d.contactId,
        contactName: d.contactName,
        date: p.date,
        amountCents: n,
        remainingCents: n,
        creditParts: taken,
        source: "accounting",
        kind: "customer-credit",
        bankAccountId: "",
        jobId: "",
        cashAlreadyReported: true,
        journalId: journal.id,
        createdAt: now,
      });
    else
      put("vendorCredits", key, {
        contactId: d.contactId,
        contactName: d.contactName,
        date: p.date,
        totalCents: n,
        remainingCents: n,
        remainingParts: taken,
        documentId: d.id,
        journalId: journal.id,
        createdAt: now,
      });
  }
  async function applyVendorCredit(p, key) {
    const credit = await get("vendorCredits", p.creditId),
      d = await get("documents", p.documentId),
      n = integer(p.amountCents);
    if (
      d.kind !== "bill" ||
      d.source === "portal" ||
      d.contactId !== credit.contactId
    )
      fail("Choose an accounting bill for the same vendor.");
    if (!n || n > credit.remainingCents || n > d.balanceCents)
      fail("Amount exceeds the available credit or bill balance.");
    const old = M.takeParts(credit.remainingParts, n),
      current = M.takeParts(d.remainingParts, n);
    const j = await post(
      "vendor-credit-applied",
      date(p.date),
      "Vendor credit applied to " + d.number,
      [
        line("ap", n, { contactId: d.contactId, documentId: d.id }),
        line("ap", -n, { contactId: d.contactId, documentId: credit.id }),
      ],
      {
        cashLines: [
          ...(await cashParts(current.taken)),
          ...(await cashParts(old.taken, -1)),
        ].map((l) => ({ ...l, vendorId: d.contactId })),
      },
    );
    put("documents", d.id, {
      ...d,
      balanceCents: d.balanceCents - n,
      remainingParts: current.remaining,
      paidParts: M.mergeParts(d.paidParts, current.taken),
      paidCents: d.paidCents + n,
      version: d.version + 1,
    });
    put("vendorCredits", credit.id, {
      ...credit,
      remainingCents: credit.remainingCents - n,
      remainingParts: old.remaining,
    });
    put("settlements", key, {
      documentId: d.id,
      date: p.date,
      kind: "vendor-credit-applied",
      amountCents: n,
      balanceReductionCents: n,
      journalId: j.id,
      createdAt: now,
    });
    put("settlements", hash(key + ":credit"), {
      documentId: credit.id,
      date: p.date,
      kind: "vendor-credit-used",
      amountCents: n,
      balanceReductionCents: -n,
      journalId: j.id,
      createdAt: now,
    });
  }
  async function deposit(p, key) {
    if (await get("deposits", key, true)) fail("Deposit already exists.");
    const contact = await shared("clients", p.contactId);
    const n = integer(p.amountCents);
    if (!n) fail("Enter a positive deposit.");
    const bank = await account(p.bankAccountId, true),
      j = await post(
        "deposit",
        date(p.date),
        `Deposit · ${contact.name}`,
        [line(bank.id, n), line("deposits", -n, { contactId: contact.id })],
        { source: p.source || "accounting" },
      );
    return put("deposits", key, {
      contactId: contact.id,
      contactName: contact.name,
      date: p.date,
      amountCents: n,
      remainingCents: n,
      bankAccountId: bank.id,
      jobId: p.jobId || "",
      source: p.source || "accounting",
      journalId: j.id,
      createdAt: now,
    });
  }
  async function applyDeposit(p, key, portal = false) {
    const dep = await get("deposits", p.depositId),
      doc = await get("documents", p.documentId);
    if (doc.kind !== "invoice" || doc.contactId !== dep.contactId)
      fail("Choose an invoice for the same customer.");
    if (doc.source === "portal" && !portal)
      fail("Apply portal deposits through the handyman portal.");
    const n = integer(p.amountCents);
    if (!n || n > dep.remainingCents) fail("Amount exceeds unapplied deposit.");
    await settle(doc.id, n, "", date(p.date), key, {
      depositId: dep.id,
      cashDate: dep.cashAlreadyReported ? date(p.date) : dep.date,
      creditParts: dep.creditParts
        ? M.takeParts(dep.creditParts, n).taken
        : null,
      skipCash: dep.cashAlreadyReported === true,
      portal,
    });
    put("deposits", dep.id, {
      ...dep,
      ...(dep.creditParts
        ? { creditParts: M.takeParts(dep.creditParts, n).remaining }
        : {}),
      remainingCents: dep.remainingCents - n,
    });
  }
  async function bankTransaction(p, key) {
    if (await get("transactions", key, true))
      fail("Transaction already exists. Use a reversal to correct it.");
    const n = integer(p.amountCents, -10000000000);
    if (!n) fail("Enter a nonzero bank amount (positive in, negative out).");
    const bank = await account(p.bankAccountId, true);
    if (!text(p.description)) fail("Enter a transaction description.");
    if (!Array.isArray(p.splits) || !p.splits.length || p.splits.length > 30)
      fail("Add 1–30 category splits.");
    let total = 0;
    const lines = [line(bank.id, n)],
      parts = [];
    for (const split of p.splits) {
      const a = await account(split.accountId);
      if (a.bank || (a.control && a.id !== "tax"))
        fail(
          "Use transfer or document-payment forms for bank/control accounts.",
        );
      const value = integer(split.amountCents, -10000000000);
      if (!value) fail("Split amounts must be positive.");
      total += value;
      lines.push(
        line(a.id, n > 0 ? -value : value, { vendorId: p.vendorId || "" }),
      );
      if (["income", "expense"].includes(a.type))
        parts.push({
          accountId: a.id,
          vendorId: p.vendorId || "",
          amountCents:
            value * (a.type === "income" ? (n > 0 ? 1 : -1) : n < 0 ? 1 : -1),
        });
    }
    if (total !== Math.abs(n))
      fail("Category splits must equal the bank amount.");
    const j = await post(
      "bank-transaction",
      date(p.date),
      p.description,
      lines,
      { cashLines: parts, source: p.source || "accounting" },
    );
    put("transactions", key, {
      journalId: j.id,
      bankAccountId: bank.id,
      amountCents: n,
      date: p.date,
      description: text(p.description, 300),
      vendorId: p.vendorId || "",
      source: p.source || "accounting",
      createdAt: now,
    });
    if (p.vendorId) await get("vendors", id(p.vendorId));
    return j;
  }
  async function flush() {
    if (dirty) put("settings", "profile", { ...config, updatedAt: now });
    // Check append-only records before either workspace writes.
    for (const [path, w] of writes) {
      const type = path.split("/")[0];
      if (!["journals", "transactions", "settlements"].includes(type)) continue;
      const existing = await tx.get(w.ref);
      if (!existing.exists) continue;
      if (type !== "settlements")
        fail(
          "Posted financial entries cannot be overwritten. Use a new transaction or reversal.",
        );
      const before = { ...existing.data() },
        after = { ...w.data };
      delete before.voided;
      delete after.voided;
      if (!isDeepStrictEqual(before, after))
        fail("Settlement history cannot be overwritten.");
    }
    for (const w of writes.values()) tx.set(w.ref, w.data);
  }
  return {
    db,
    tx,
    uid,
    root,
    business,
    now,
    requestId,
    ref,
    get,
    put,
    list,
    shared,
    settings,
    changeSettings,
    unlocked,
    account,
    cashParts,
    post,
    reverse,
    ensureUnreconciled,
    issueDocument,
    settle,
    credit,
    deposit,
    applyDeposit,
    bankTransaction,
    retainCredit,
    voidSettlement,
    applyVendorCredit,
    flush,
    writes,
  };
}
function createService(db, clock = () => new Date().toISOString()) {
  return async (actor, input, token = {}) => {
    const uid = input.ownerId || actor;
    id(actor);
    id(uid);
    id(input.requestId);
    const now = clock(),
      localToday = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Chicago",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(now)),
      fingerprint = hash(JSON.stringify([actor, input]));
    return db.runTransaction(async (tx) => {
      const approval = (
        await tx.get(db.collection("loginApprovals").doc(uid))
      ).data();
      if (
        approval?.status !== "approved" ||
        !approval.accessSections?.includes("business")
      )
        fail("Handyman Business approval is required.");
      const c = context(db, tx, uid, input.requestId, now),
        member = actor === uid ? null : await c.get("members", "guest", true);
      if (actor !== uid && input.action !== "acceptInvite") {
        if (!member) fail("Books access is inactive.");
        if (
          ["saveVendor", "saveAccount", "saveCustomer"].includes(input.action)
        ) {
          const type = {
            saveVendor: "vendors",
            saveAccount: "accounts",
            saveCustomer: "clients",
          }[input.action];
          const key = id(input.id || input.requestId);
          const existing =
            type === "clients"
              ? (await tx.get(c.business.collection(type).doc(key))).exists
              : await c.get(type, key, true);
          B.authorize(member, actor, token, {
            action: input.action,
            id: existing ? key : null,
          });
        } else B.authorize(member, actor, token, input);
      }
      if (input.action === "contacts") {
        const clients = await tx.get(c.business.collection("clients"));
        return {
          clients: clients.docs.map((d) => {
            const {
              name,
              email = "",
              address = "",
              phone = "",
              archived = false,
              version = 0,
            } = d.data();
            return { id: d.id, name, email, address, phone, archived, version };
          }),
        };
      }
      const prior = await c.get("requests", input.requestId, true);
      if (prior) {
        if (
          prior.fingerprint !== fingerprint &&
          !(actor === uid && prior.fingerprint === hash(JSON.stringify(input)))
        )
          fail("Request identifier already used.");
        return prior.result;
      }
      const cfg = await c.settings(),
        previousClose = cfg.closedThrough || "",
        p = input.payload || {},
        key = input.id ? id(input.id) : input.requestId;
      let result = { ok: true, id: key },
        audit = {};
      if (input.action === "initialize") {
        if (cfg.startDate) fail("The books have already been initialized.");
        const startDate = date(p.startDate);
        if (!text(p.name, 120)) fail("Enter a business name.");
        for (const a of M.CHART) c.put("accounts", a.id, a);
        c.changeSettings({
          ...DEFAULTS,
          name: text(p.name, 120),
          startDate,
          active: false,
          contact: text(p.contact),
          instructions: text(p.instructions),
        });
      } else {
        if (!cfg.startDate) fail("Set up the books first.");
        if (["invite", "acceptInvite"].includes(input.action)) {
          if (!cfg.active) fail("Activate the books before inviting a guest.");
          await B.membership(c, input.action, p, actor, token, cfg);
        } else if (input.action === "saveCustomer") {
          const ref = c.business.collection("clients").doc(key);
          const before = (await tx.get(ref)).data() || {};
          if ((before.version || 0) !== (p.version || 0))
            fail("Customer changed. Reload before editing.");
          if (!text(p.name, 120)) fail("Customer name required.");
          const data = {
            ...before,
            name: text(p.name, 120),
            email: text(p.email, 200),
            phone: text(p.phone, 80),
            address: text(p.address, 1000),
            archived: p.archived === true,
            version: (before.version || 0) + 1,
            createdAt: before.createdAt || now,
            updatedAt: now,
          };
          c.writes.set("clients/" + key, { ref, data });
          const summary = (x) => ({
            name: x.name || "",
            email: x.email || "",
            phone: x.phone || "",
            address: x.address || "",
            archived: !!x.archived,
          });
          audit = { before: summary(before), after: summary(data) };
        } else if (input.action === "saveAccount") {
          const old = await c.get("accounts", key, true);
          audit = { before: old, collection: "accounts" };
          if (old && (p.version || 0) !== old.version)
            fail("Account changed. Reload before editing.");
          const code = text(p.code, 8);
          if (
            !text(p.name, 120) ||
            !/^\d{3,8}$/.test(code) ||
            !M.TYPES.includes(p.type)
          )
            fail("Enter an account name, numeric code, and valid type.");
          const accounts = await c.list("accounts");
          const parentId =
            p.parentId === undefined ? old?.parentId || "" : p.parentId;
          if (
            p.archived &&
            accounts.some((a) => a.parentId === key && !a.archived)
          )
            fail("Move or archive active subaccounts first.");
          const seen = new Set([key]);
          for (let parent = parentId; parent; ) {
            if (seen.has(parent))
              fail("An account cannot be its own ancestor.");
            seen.add(parent);
            const a = await c.account(parent);
            if (a.type !== p.type || a.control || old?.control)
              fail(
                "Choose a parent of the same type outside control accounts.",
              );
            parent = a.parentId;
          }
          if (accounts.some((a) => a.id !== key && a.code === code))
            fail("Account code already exists.");
          if (old && (old.type !== p.type || old.bank !== (p.bank === true)))
            fail(
              "Account type/bank status cannot change; create a new account instead.",
            );
          if (old?.control && p.archived)
            fail("Control accounts cannot be archived.");
          if (p.bank && !["asset", "liability"].includes(p.type))
            fail("Bank/card accounts must be assets or liabilities.");
          if (p.archived && !old)
            fail("Create an account before archiving it.");
          if (p.archived) {
            const js = await c.list("journals");
            const b = M.balances([old], js)[0];
            if (b?.balanceCents)
              fail("Only zero-balance accounts can be archived.");
            if (
              (await c.list("documents")).some((d) =>
                d.remainingParts.some((v) => v.accountId === key),
              )
            )
              fail("An open document uses this account.");
            if (
              [
                cfg.bankAccountId,
                cfg.incomeAccountId,
                cfg.expenseAccountId,
              ].includes(key)
            )
              fail("Change the default account before archiving it.");
          }
          c.put("accounts", key, {
            code,
            parentId,
            name: text(p.name, 120),
            type: p.type,
            bank: p.bank === true,
            control: old?.control || false,
            archived: p.archived === true,
            version: (old?.version || 0) + 1,
          });
        } else if (input.action === "saveVendor") {
          const old = await c.get("vendors", key, true);
          audit = { before: old, collection: "vendors" };
          if (old && (p.version || 0) !== old.version)
            fail("Vendor changed. Reload before editing.");
          if (!text(p.name, 120)) fail("Vendor name is required.");
          if (p.clientId) await c.shared("clients", p.clientId);
          c.put("vendors", key, {
            name: text(p.name, 120),
            email: text(p.email, 200),
            phone: text(p.phone, 80),
            address: text(p.address, 1000),
            notes: text(p.notes),
            clientId: p.clientId || "",
            archived: p.archived === true,
            version: (old?.version || 0) + 1,
          });
        } else if (input.action === "settings") {
          const bank = await c.account(p.bankAccountId, true),
            income = await c.account(p.incomeAccountId),
            expense = await c.account(p.expenseAccountId);
          if (income.type !== "income" || expense.type !== "expense")
            fail("Choose income and expense defaults.");
          const taxPercent = Number(p.taxPercent || 0);
          if (
            !Number.isFinite(taxPercent) ||
            taxPercent < 0 ||
            taxPercent > 100
          )
            fail("Invalid tax percentage.");
          if ((p.version || 0) !== (cfg.version || 0))
            fail("Settings changed. Reload before editing.");
          if (!cfg.active && p.startDate)
            c.changeSettings({ startDate: date(p.startDate) });
          c.changeSettings({
            version: (cfg.version || 0) + 1,
            name: text(p.name, 120) || cfg.name,
            contact: text(p.contact),
            instructions: text(p.instructions),
            bankAccountId: bank.id,
            incomeAccountId: income.id,
            expenseAccountId: expense.id,
            taxPercent,
          });
        } else if (input.action === "activate") {
          if (cfg.active) fail("Books are already active.");
          if (p.confirm !== true)
            fail("Confirm the reviewed opening balances before activating.");
          const rows = p.balances || [];
          if (rows.length > 50) fail("At most 50 opening balances.");
          const lines = [],
            seen = new Set();
          let net = 0;
          for (const row of rows) {
            const a = await c.account(row.accountId);
            if (
              a.control ||
              ["income", "expense"].includes(a.type) ||
              seen.has(a.id)
            )
              fail(
                "Opening balances need unique non-control balance-sheet accounts.",
              );
            seen.add(a.id);
            const normal = integer(row.balanceCents, -10000000000),
              amount = normal * (M.debitNormal(a) ? 1 : -1);
            if (amount) {
              lines.push(line(a.id, amount));
              net += amount;
            }
          }
          if (net) lines.push(line("opening", -net));
          if (lines.length)
            await c.post(
              "opening",
              cfg.startDate,
              "Reviewed opening balances",
              lines,
            );
          if ((p.documents || []).length > 40)
            fail("Enter up to 40 opening documents per activation.");
          let i = 0;
          for (const d of p.documents || []) {
            const docKey = hash(
              `opening:${d.portalSourceId || input.requestId + ":" + i++}`,
            );
            if (d.portalSourceId) {
              if (d.kind !== "invoice")
                fail("Only customer invoices link to portal opening items.");
              const source = await c.shared("invoices", d.portalSourceId);
              if (source.status === "void" || source.clientId !== d.contactId)
                fail(
                  "Opening portal invoice must be active and belong to this customer.",
                );
              if (source.document.date > cfg.startDate)
                fail(
                  "Opening invoice must be on or before the bookkeeping start date.",
                );
            }
            const saved = await c.issueDocument(
              {
                ...d,
                date: cfg.startDate,
                dueDate: d.dueDate,
                sourceId: d.portalSourceId || "",
              },
              docKey,
              d.portalSourceId ? "portal" : "accounting",
              true,
            );
            if (d.portalSourceId) {
              const source = await c.shared("invoices", d.portalSourceId),
                payments = await tx.get(
                  c.business
                    .collection("payments")
                    .where("jobId", "==", source.jobId),
                );
              const paid = payments.docs
                .map((v) => v.data())
                .filter((v) => !v.voided)
                .reduce((n, v) => n + v.amountCents, 0);
              if (
                saved.totalCents !== source.totalCents - paid ||
                saved.totalCents <= 0
              )
                fail("Opening invoice must equal its unpaid portal balance.");
              c.put("documents", saved.id, { ...saved, jobId: source.jobId });
              c.put("sourceLinks", hash("invoice:" + d.portalSourceId), {
                documentId: saved.id,
                sourceId: d.portalSourceId,
              });
            }
          }
          if ((p.deposits || []).length > 40)
            fail("Enter up to 40 opening customer deposits.");
          for (let i = 0; i < (p.deposits || []).length; i++) {
            const d = p.deposits[i],
              client = await c.shared("clients", d.contactId),
              n = integer(d.amountCents);
            if (!n || typeof d.cashAlreadyReported !== "boolean")
              fail(
                "Review the amount and prior cash reporting for each opening deposit.",
              );
            const depKey = hash("opening-deposit:" + input.requestId + ":" + i);
            const j = await c.post(
              "opening-deposit",
              cfg.startDate,
              "Opening customer deposit · " + client.name,
              [line("opening", n), line("deposits", -n)],
            );
            c.put("deposits", depKey, {
              contactId: client.id,
              contactName: client.name,
              date: cfg.startDate,
              amountCents: n,
              remainingCents: n,
              jobId: d.jobId || "",
              source: d.portalPaymentId ? "portal" : "accounting",
              bankAccountId: "",
              cashAlreadyReported: d.cashAlreadyReported,
              journalId: j.id,
              createdAt: now,
            });
            if (d.portalPaymentId) {
              const payment = await c.shared("payments", d.portalPaymentId);
              const job = await c.shared("jobs", payment.jobId);
              let unapplied = payment.amountCents;
              if (job.invoiceId) {
                const inv = await c.shared("invoices", job.invoiceId),
                  payments = await tx.get(
                    c.business
                      .collection("payments")
                      .where("jobId", "==", job.id),
                  );
                const earlier = payments.docs
                  .map((d) => ({ ...d.data(), id: d.id }))
                  .filter((v) => !v.voided)
                  .sort(
                    (a, b) =>
                      a.date.localeCompare(b.date) ||
                      (a.createdAt || "").localeCompare(b.createdAt || "") ||
                      a.id.localeCompare(b.id),
                  );
                let previous = 0;
                for (const row of earlier) {
                  if (row.id === payment.id) break;
                  previous += row.amountCents;
                }
                if (inv.status !== "void")
                  unapplied =
                    payment.amountCents -
                    Math.min(
                      payment.amountCents,
                      Math.max(0, inv.totalCents - previous),
                    );
              }
              if (n !== unapplied || n <= 0)
                fail(
                  "Opening deposit must equal the unapplied portion of this portal payment.",
                );
              if (
                await c.get(
                  "sourceLinks",
                  hash("payment:" + d.portalPaymentId),
                  true,
                )
              )
                fail("This portal deposit is already linked.");
              if (
                payment.voided ||
                payment.clientId !== client.id ||
                payment.date > cfg.startDate
              )
                fail(
                  "Opening deposit must match an earlier active portal payment.",
                );
              c.put("deposits", depKey, {
                ...(await c.get("deposits", depKey)),
                jobId: payment.jobId,
                preStartAppliedCents: payment.amountCents - n,
              });
              c.put("sourceLinks", hash("payment:" + d.portalPaymentId), {
                depositId: depKey,
                sourceId: d.portalPaymentId,
              });
            }
          }
          const legacyPayments = await tx.get(
              c.business.collection("payments"),
            ),
            legacyExpenses = await tx.get(c.business.collection("expenses"));
          const legacyInvoices = await tx.get(
            c.business.collection("invoices"),
          );
          for (const record of [
            ...legacyPayments.docs.map((d) => d.data()),
            ...legacyExpenses.docs.map((d) => d.data()),
            ...legacyInvoices.docs.map((d) => ({
              ...d.data(),
              date: d.data().document?.date,
            })),
          ])
            if (
              !record.voided &&
              record.status !== "void" &&
              record.date > cfg.startDate
            )
              fail(
                "Existing portal financial activity falls after the bookkeeping start date. Choose a cutoff on or after the latest portal activity; full historical import is not enabled.",
              );
          for (const snapshot of legacyInvoices.docs) {
            const source = { ...snapshot.data(), id: snapshot.id };
            if (source.status === "void") continue;
            const payments = await tx.get(
              c.business
                .collection("payments")
                .where("jobId", "==", source.jobId),
            );
            const paid = payments.docs
              .map((v) => v.data())
              .filter((v) => !v.voided)
              .reduce((n, v) => n + v.amountCents, 0);
            if (
              source.totalCents > paid &&
              !(await c.get("sourceLinks", hash("invoice:" + source.id), true))
            )
              fail(
                "Add outstanding portal invoice " +
                  source.document.number +
                  " to the reviewed opening documents, or choose a start date that supports this migration.",
              );
          }
          const portalPaymentRows = legacyPayments.docs
            .map((d) => ({ ...d.data(), id: d.id }))
            .filter((p) => !p.voided)
            .sort(
              (a, b) =>
                a.date.localeCompare(b.date) ||
                (a.createdAt || "").localeCompare(b.createdAt || "") ||
                a.id.localeCompare(b.id),
            );
          const priorByJob = new Map();
          for (const payment of portalPaymentRows) {
            const job = await c.shared("jobs", payment.jobId),
              invoice = job.invoiceId
                ? legacyInvoices.docs
                    .find((d) => d.id === job.invoiceId)
                    ?.data()
                : null,
              prior = priorByJob.get(job.id) || 0;
            const unpaid =
              invoice && invoice.status !== "void"
                ? payment.amountCents -
                  Math.min(
                    payment.amountCents,
                    Math.max(0, invoice.totalCents - prior),
                  )
                : payment.amountCents;
            priorByJob.set(job.id, prior + payment.amountCents);
            if (
              unpaid > 0 &&
              !(await c.get("sourceLinks", hash("payment:" + payment.id), true))
            )
              fail(
                "Add unapplied portal payment " +
                  payment.id +
                  " (" +
                  M.money(unpaid) +
                  ") to the reviewed opening deposits.",
              );
          }
          c.changeSettings({ active: true, activatedAt: now });
        } else {
          if (!cfg.active)
            fail("Review opening balances and activate the books first.");
          if (input.action === "issueDocument") {
            const doc = await c.issueDocument(
              { ...p, jobId: "", sourceId: "", taxCents: undefined },
              key,
            );
            if (member && !member.rights.includes("email"))
              c.put("documents", key, { ...doc, skipAutoEmail: true });
          } else if (input.action === "payDocument")
            await c.settle(
              id(p.documentId),
              p.amountCents,
              p.bankAccountId,
              date(p.date),
              key,
            );
          else if (input.action === "creditDocument") await c.credit(p, key);
          else if (input.action === "voidSettlement")
            await c.voidSettlement(p, key);
          else if (input.action === "retainCredit")
            await c.retainCredit(p, key);
          else if (input.action === "applyVendorCredit")
            await c.applyVendorCredit(p, key);
          else if (input.action === "refundVendorCredit") {
            const credit = await c.get("vendorCredits", p.creditId),
              n = integer(p.amountCents);
            if (!n || n > credit.remainingCents)
              fail("Refund exceeds the unused vendor credit.");
            const bank = await c.account(p.bankAccountId, true),
              parts = M.takeParts(credit.remainingParts, n);
            const journal = await c.post(
              "vendor-credit-refund",
              date(p.date),
              text(p.reason) || "Vendor credit refund",
              [
                line(bank.id, n),
                line("ap", -n, { contactId: credit.contactId }),
              ],
              {
                cashLines: (await c.cashParts(parts.taken, -1)).map((l) => ({
                  ...l,
                  vendorId: credit.contactId,
                })),
              },
            );
            c.put("vendorCredits", credit.id, {
              ...credit,
              remainingCents: credit.remainingCents - n,
              remainingParts: parts.remaining,
            });
            c.put("settlements", key, {
              documentId: credit.id,
              date: p.date,
              kind: "vendor-credit-refund",
              amountCents: n,
              balanceReductionCents: -n,
              journalId: journal.id,
              createdAt: now,
            });
          } else if (input.action === "deposit")
            await c.deposit({ ...p, source: "accounting", jobId: "" }, key);
          else if (input.action === "applyDeposit")
            await c.applyDeposit(p, key);
          else if (input.action === "refundDeposit") {
            const dep = await c.get("deposits", p.depositId);
            if (dep.source === "portal")
              fail("Correct this deposit in the handyman portal.");
            const n = integer(p.amountCents);
            if (!n || n > dep.remainingCents)
              fail("Refund exceeds the unapplied deposit.");
            const bank = await c.account(p.bankAccountId, true);
            await c.post(
              "deposit-refund",
              date(p.date),
              text(p.reason) || "Deposit refund",
              [
                line("deposits", n, {
                  contactId: dep.contactId,
                  documentId: dep.id,
                }),
                line(bank.id, -n),
              ],
              {
                cashLines: dep.creditParts
                  ? await c.cashParts(M.takeParts(dep.creditParts, n).taken, -1)
                  : [],
              },
            );
            c.put("deposits", dep.id, {
              ...dep,
              ...(dep.creditParts
                ? { creditParts: M.takeParts(dep.creditParts, n).remaining }
                : {}),
              remainingCents: dep.remainingCents - n,
            });
          } else if (input.action === "bankTransaction")
            await c.bankTransaction({ ...p, source: "accounting" }, key);
          else if (input.action === "transfer" || input.action === "journal")
            await B.adjustment(
              c,
              input.action === "transfer" ? "transfer" : "manual-journal",
              p,
            );
          else if (["correct", "void"].includes(input.action)) {
            const preview = await B.correct(
              c,
              key,
              p,
              input.action === "void",
              member,
            );
            if (input.preview === true) return preview;
            if (preview.review !== input.review)
              fail("Ledger changed. Review this correction again.");
            result.journalIds = preview.entries.map((j) => j.id);
          } else if (input.action === "bankRule") {
            await c.account(p.bankAccountId, true);
            const category = await c.account(p.accountId);
            if (!text(p.pattern, 80) || category.bank || category.control)
              fail("Enter a description phrase and a category.");
            c.put("bankRules", key, {
              bankAccountId: p.bankAccountId,
              accountId: p.accountId,
              pattern: text(p.pattern, 80),
              disabled: p.disabled === true,
            });
          } else if (input.action === "reviewPeriod")
            return B.checkClose(c, date(p.date));
          else if (input.action === "reverseTransaction") {
            if (!text(p.reason)) fail("A correction reason is required.");
            const j = await c.get("journals", key);
            if (
              member &&
              j.kind === "manual-journal" &&
              !member.rights.includes("journal")
            )
              fail("Journal permission required.");
            if (
              !["bank-transaction", "transfer", "manual-journal"].includes(
                j.kind,
              ) ||
              j.source === "portal"
            )
              fail(
                "Correct this entry through its source document or the handyman portal.",
              );
            await c.reverse(key, date(p.date), p.reason);
          } else if (input.action === "closePeriod") {
            const day = date(p.date);
            if (
              day > localToday ||
              day < cfg.startDate ||
              (cfg.closedThrough && day < cfg.closedThrough)
            )
              fail("Choose a valid close date on or before today.");
            if (p.confirm !== true) fail("Confirm the close date.");
            const review = await B.checkClose(c, day);
            if (Object.values(review.checks).some(Boolean))
              fail("Resolve the balance differences before closing.");
            if (review.warnings.length && !text(p.reason))
              fail("Document the unresolved items before closing.");
            if (p.review && review.revision !== p.review)
              fail("Review changed. Refresh the checklist.");
            c.put("closes", input.requestId, {
              ...review,
              date: day,
              actor,
              createdAt: now,
              reason: text(p.reason),
            });
            c.changeSettings({ closedThrough: day });
          } else if (input.action === "reopenPeriod") {
            if (!text(p.reason))
              fail("Explain why the period is being reopened.");
            if (p.date && date(p.date) >= cfg.closedThrough)
              fail("The reopened close date must be earlier.");
            c.changeSettings({ closedThrough: p.date || "" });
          } else if (input.action === "importStatement") {
            await c.account(p.bankAccountId, true);
            if (!Array.isArray(p.rows) || !p.rows.length || p.rows.length > 200)
              fail("Import 1–200 statement rows.");
            let added = 0,
              duplicates = 0;
            for (let i = 0; i < p.rows.length; i++) {
              const r = p.rows[i];
              c.unlocked(r.date);
              const n = integer(r.amountCents, -10000000000);
              if (!n || !text(r.description))
                fail(
                  "Each statement row needs a description and nonzero amount.",
                );
              const signature = hash(
                [
                  p.bankAccountId,
                  r.date,
                  n,
                  text(r.description, 240).toLowerCase(),
                ].join("|"),
              );
              const previous = await c.get("importKeys", signature, true);
              if (previous && !r.keepDuplicate) {
                duplicates++;
                continue;
              }
              const rowKey = hash(input.requestId + ":row:" + i);
              c.put("statementRows", rowKey, {
                bankAccountId: p.bankAccountId,
                date: r.date,
                description: text(r.description, 240),
                amountCents: n,
                status: "pending",
                signature,
                importId: input.requestId,
                createdAt: now,
              });
              c.put("importKeys", signature, { rowId: rowKey });
              added++;
            }
            result = { ...result, added, duplicates };
          } else if (
            input.action === "matchStatement" ||
            input.action === "categorizeStatement"
          ) {
            const row = await c.get("statementRows", key);
            c.unlocked(row.date);
            if (row.status !== "pending")
              fail("Statement row is already matched.");
            const j =
              input.action === "categorizeStatement"
                ? await c.bankTransaction(
                    {
                      ...p,
                      source: "accounting",
                      bankAccountId: row.bankAccountId,
                      date: row.date,
                      description: row.description,
                      amountCents: row.amountCents,
                    },
                    hash("row:" + row.id),
                  )
                : await c.get("journals", p.journalId);
            const reversed = await c.get("journalStatus", j.id, true);
            if (reversed?.reversedBy || j.reversesId)
              fail("Match an active transaction.");
            const actual = j.lines
              .filter((l) => l.accountId === row.bankAccountId)
              .reduce((n, l) => n + M.netLine(l), 0);
            if (actual !== row.amountCents)
              fail("The bank amount does not match.");
            const matchKey = hash(row.bankAccountId + ":" + j.id);
            if (
              (await c.get("bankMatches", matchKey, true))?.released !== true &&
              (await c.get("bankMatches", matchKey, true))
            )
              fail("This bank transaction is already matched.");
            c.put("bankMatches", matchKey, {
              rowId: row.id,
              journalId: j.id,
              accountId: row.bankAccountId,
            });
            c.put("statementRows", row.id, {
              ...row,
              status: "matched",
              categorized: input.action === "categorizeStatement",
              journalId: j.id,
            });
          } else if (input.action === "unmatchStatement") {
            const row = await c.get("statementRows", key);
            c.unlocked(row.date);
            if (row.status !== "matched")
              fail("This statement row is not matched.");
            const status = await c.get("journalStatus", row.journalId, true);
            if (status?.reconciliations?.[row.bankAccountId])
              fail(
                "Reopen the bank reconciliation before changing this match.",
              );
            const matchKey = hash(row.bankAccountId + ":" + row.journalId),
              match = await c.get("bankMatches", matchKey);
            c.put("bankMatches", matchKey, { ...match, released: true });
            c.put("statementRows", row.id, {
              ...row,
              status: "pending",
              journalId: "",
            });
          } else if (input.action === "reconcile") {
            await c.account(p.bankAccountId, true);
            if (await c.get("reconciliations", key, true))
              fail("Statement reconciliation already exists.");
            const day = date(p.date);
            c.unlocked(day);
            if (day > localToday)
              fail("Statement ending date cannot be in the future.");
            const js = await c.list("journals"),
              recs = await c.list("reconciliations"),
              closed = recs
                .filter(
                  (r) =>
                    r.status === "closed" &&
                    r.bankAccountId === p.bankAccountId,
                )
                .sort((a, b) => b.date.localeCompare(a.date));
            if (closed[0] && day <= closed[0].date)
              fail(
                "The new statement must end after the previous reconciliation.",
              );
            if (
              !Array.isArray(p.journalIds) ||
              p.journalIds.length > 200 ||
              new Set(p.journalIds).size !== p.journalIds.length
            )
              fail("Select up to 200 distinct bank entries.");
            const previousIds = new Set(closed.flatMap((r) => r.journalIds));
            let balance = closed[0]?.endingBalanceCents || 0;
            for (const jid of p.journalIds) {
              const j = js.find((j) => j.id === jid);
              if (!j || j.date > day || previousIds.has(jid))
                fail(
                  "Choose unreconciled entries on or before the statement date.",
                );
              const amount = j.lines
                .filter((l) => l.accountId === p.bankAccountId)
                .reduce((n, l) => n + M.netLine(l), 0);
              if (!amount)
                fail("Selected journal has no movement in this account.");
              balance += amount;
            }
            const ending = integer(p.endingBalanceCents, -10000000000);
            if (balance !== ending)
              fail("Reconciliation difference must be zero.");
            for (const jid of p.journalIds) {
              const st = await c.get("journalStatus", jid, true);
              c.put("journalStatus", jid, {
                ...st,
                reconciliations: {
                  ...st?.reconciliations,
                  [p.bankAccountId]: key,
                },
              });
            }
            c.put("reconciliations", key, {
              bankAccountId: p.bankAccountId,
              date: day,
              endingBalanceCents: ending,
              journalIds: p.journalIds,
              status: "closed",
              actor,
              createdAt: now,
            });
          } else if (input.action === "reopenReconciliation") {
            const r = await c.get("reconciliations", key);
            if (!text(p.reason))
              fail("Explain why this statement is being reopened.");
            c.unlocked(r.date);
            const closed = (await c.list("reconciliations")).filter(
              (v) =>
                v.bankAccountId === r.bankAccountId && v.status === "closed",
            );
            if (closed.some((v) => v.date > r.date))
              fail("Reopen later statements first.");
            if (r.status !== "closed") fail("Statement is already open.");
            for (const jid of r.journalIds) {
              const st = await c.get("journalStatus", jid, true);
              c.put("journalStatus", jid, {
                ...st,
                reconciliations: {
                  ...st?.reconciliations,
                  [r.bankAccountId]: "",
                },
              });
            }
            c.put("reconciliations", key, {
              ...r,
              status: "reopened",
              reason: text(p.reason),
              reopenedAt: now,
            });
          } else fail("Unsupported accounting action.");
        }
      }
      if (audit.collection) audit.after = await c.get(audit.collection, key);
      c.put("activity", input.requestId, {
        ...audit,
        action: input.action,
        actor,
        journalIds: [...c.writes]
          .filter(([path]) => path.startsWith("journals/"))
          .map(([, w]) => w.data.id),
        date: text(p.date, 10),
        previousClose,
        recordId: key,
        reason: text(p.reason),
        createdAt: now,
      });
      c.put("requests", input.requestId, {
        fingerprint,
        result,
        createdAt: now,
      });
      await c.flush();
      return result;
    });
  };
}
module.exports = { createService, context, DEFAULTS, line, hash, id };
