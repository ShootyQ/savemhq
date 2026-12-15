const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const { Store } = require("./helpers/business-store"),
  { createService, hash } = require("../accounting/service"),
  M = require("../accounting/model"),
  { createService: createBusiness } = require("../business/service");
function fixture() {
  const db = new Store();
  db.seed("loginApprovals/owner", {
    status: "approved",
    accessSections: ["business"],
    email: "owner@example.test",
  });
  db.seed("businesses/owner/clients/customer", {
    name: "Example Customer",
    email: "customer@example.test",
    address: "Example address",
    notes: "PRIVATE NOTE",
  });
  db.seed("businesses/owner/clients/other", { name: "Other Customer" });
  let n = 0;
  let day = "2027-03-15";
  const service = createService(db, () => day + "T12:00:00Z"),
    business = createBusiness(db, () => day + "T12:00:00Z");
  const send = (action, payload = {}, extra = {}) =>
    service("owner", { action, payload, requestId: "r" + ++n, ...extra });
  const portal = (action, payload = {}, extra = {}) =>
    business("owner", { action, payload, requestId: "b" + ++n, ...extra });
  const rows = (type) =>
      [...db.rows]
        .filter(([p]) => p.startsWith("accountingBooks/owner/" + type + "/"))
        .map(([, v]) => v),
    read = (type, key) => db.read("accountingBooks/owner/" + type + "/" + key);
  return { db, send, portal, rows, read, day: (v) => (day = v) };
}
async function setup(f, activate = true, opening = {}) {
  await f.send("initialize", {
    name: "Example Handyman",
    startDate: "2027-01-01",
  });
  await f.send("saveVendor", { name: "Example Supply" }, { id: "vendor" });
  if (activate) await f.send("activate", { confirm: true, ...opening });
}
const invoice = (extra = {}) => ({
  kind: "invoice",
  contactId: "customer",
  title: "Example work",
  date: "2027-01-05",
  dueDate: "2027-02-05",
  lines: [
    {
      accountId: "services",
      description: "Work",
      amountCents: 10000,
      taxable: true,
    },
  ],
  taxPercent: 10,
  ...extra,
});
const bill = (extra = {}) => ({
  kind: "bill",
  contactId: "vendor",
  title: "Supplies",
  date: "2027-01-10",
  dueDate: "2027-02-10",
  lines: [
    { accountId: "materials", description: "Materials", amountCents: 6000 },
  ],
  ...extra,
});
function pnl(f, basis, from = "2027-01-01", to = "2027-12-31") {
  return M.profitLoss(f.rows("accounts"), f.rows("journals"), from, to, basis);
}
function balanced(f) {
  for (const j of f.rows("journals")) M.validateJournal(j.lines);
  const balances = M.balances(f.rows("accounts"), f.rows("journals"));
  assert.equal(
    balances.reduce((n, a) => n + a.debitBalance, 0),
    0,
  );
}
test("shared browser/server model stays identical", () =>
  assert.equal(
    fs.readFileSync(require.resolve("../accounting/model"), "utf8"),
    fs.readFileSync(require.resolve("../../js/accounting/model"), "utf8"),
  ));
test("approval is rechecked and other owners cannot access or cross-link records", async () => {
  const f = fixture();
  await assert.rejects(
    createService(f.db)("other", {
      action: "initialize",
      requestId: "r",
      payload: { name: "Other", startDate: "2027-01-01" },
    }),
    /approval/,
  );
  await setup(f);
  await assert.rejects(
    f.send("issueDocument", invoice({ contactId: "not-owned" })),
    /not found/,
  );
  f.db.seed("loginApprovals/owner", {
    status: "revoked",
    accessSections: ["business"],
  });
  await assert.rejects(f.send("bankTransaction", {}), /approval/);
});
test("opening balances and unpaid documents post to equity, with reviewed activation", async () => {
  const f = fixture();
  await setup(f, false);
  await assert.rejects(f.send("activate", { balances: [] }), /Confirm/);
  await f.send("activate", {
    confirm: true,
    balances: [
      { accountId: "checking", balanceCents: 50000 },
      { accountId: "card", balanceCents: 10000 },
    ],
    documents: [
      invoice({
        date: "2027-01-01",
        dueDate: "2026-12-01",
        lines: [{ accountId: "services", amountCents: 20000 }],
        taxPercent: 0,
      }),
    ],
  });
  assert.equal(pnl(f, "accrual").incomeCents, 0);
  assert.equal(pnl(f, "cash").incomeCents, 0);
  const d = f.rows("documents")[0];
  assert.equal(d.dueDate, "2026-12-01");
  assert.equal(M.aging([d], [], "2027-01-01").rows[0].daysOverdue, 31);
  await f.send("payDocument", {
    documentId: d.id,
    amountCents: 20000,
    bankAccountId: "checking",
    date: "2027-02-01",
  });
  assert.equal(pnl(f, "cash").incomeCents, 20000);
  balanced(f);
  await assert.rejects(f.send("activate", { confirm: true }), /already active/);
});
test("invoice partial payments allocate income/tax cents exactly and distinguish cash/accrual periods", async () => {
  const f = fixture();
  await setup(f);
  await f.send("issueDocument", invoice(), { id: "sale" });
  assert.equal(
    pnl(f, "accrual", "2027-01-01", "2027-01-31").incomeCents,
    10000,
  );
  assert.equal(pnl(f, "cash", "2027-01-01", "2027-01-31").incomeCents, 0);
  await f.send("payDocument", {
    documentId: "sale",
    amountCents: 5500,
    bankAccountId: "checking",
    date: "2027-02-01",
  });
  assert.equal(pnl(f, "cash").incomeCents, 5000);
  await f.send("payDocument", {
    documentId: "sale",
    amountCents: 5500,
    bankAccountId: "checking",
    date: "2027-03-01",
  });
  assert.equal(f.read("documents", "sale").balanceCents, 0);
  assert.equal(pnl(f, "cash").incomeCents, 10000);
  assert.equal(
    f
      .rows("journals")
      .flatMap((j) => j.cashLines)
      .filter((l) => l.accountId === "tax").length,
    0,
  );
  const a = M.aging(
    [f.read("documents", "sale")],
    f.rows("settlements"),
    "2027-02-02",
  );
  assert.equal(a.totalCents, 5500);
  balanced(f);
});
test("vendor bill payments, credits and refunds do not double count expenses", async () => {
  const f = fixture();
  await setup(f);
  await f.send("issueDocument", bill(), { id: "bill" });
  assert.equal(pnl(f, "accrual").expenseCents, 6000);
  assert.equal(pnl(f, "cash").expenseCents, 0);
  await f.send("payDocument", {
    documentId: "bill",
    amountCents: 3000,
    bankAccountId: "card",
    date: "2027-02-01",
  });
  await f.send("creditDocument", {
    documentId: "bill",
    amountCents: 1000,
    date: "2027-02-02",
    reason: "Unused items",
  });
  assert.equal(f.read("documents", "bill").balanceCents, 2000);
  await f.send("payDocument", {
    documentId: "bill",
    amountCents: 2000,
    bankAccountId: "card",
    date: "2027-02-03",
  });
  await f.send("creditDocument", {
    documentId: "bill",
    amountCents: 500,
    date: "2027-02-04",
    reason: "Vendor refund",
    refund: true,
    bankAccountId: "checking",
  });
  assert.equal(pnl(f, "accrual").expenseCents, 4500);
  assert.equal(pnl(f, "cash").expenseCents, 4500);
  await f.send("transfer", {
    fromAccountId: "checking",
    toAccountId: "card",
    amountCents: 5000,
    date: "2027-03-01",
  });
  assert.equal(pnl(f, "cash").expenseCents, 4500);
  balanced(f);
});
test("customer refunds reverse paid income/tax; over-crediting is rejected", async () => {
  const f = fixture();
  await setup(f);
  await f.send("issueDocument", invoice(), { id: "sale" });
  await f.send("payDocument", {
    documentId: "sale",
    amountCents: 11000,
    bankAccountId: "checking",
    date: "2027-02-01",
  });
  await f.send("creditDocument", {
    documentId: "sale",
    amountCents: 1100,
    date: "2027-02-02",
    bankAccountId: "checking",
    refund: true,
    reason: "Refund",
  });
  assert.equal(pnl(f, "cash").incomeCents, 9000);
  assert.equal(pnl(f, "accrual").incomeCents, 9000);
  assert.equal(f.read("documents", "sale").balanceCents, 0);
  await assert.rejects(
    f.send("creditDocument", {
      documentId: "sale",
      amountCents: 99999,
      date: "2027-02-02",
      bankAccountId: "checking",
      refund: true,
    }),
    /exceeds/,
  );
  balanced(f);
});
test("deposits remain liabilities, apply once, and retain receipt-date cash reporting", async () => {
  const f = fixture();
  await setup(f);
  await f.send(
    "deposit",
    {
      contactId: "customer",
      date: "2027-01-02",
      amountCents: 11000,
      bankAccountId: "checking",
    },
    { id: "deposit" },
  );
  assert.equal(pnl(f, "cash").incomeCents, 0);
  await f.send("issueDocument", invoice(), { id: "sale" });
  await assert.rejects(
    f.send("applyDeposit", {
      depositId: "deposit",
      documentId: "sale",
      amountCents: 11001,
      date: "2027-02-01",
    }),
    /exceeds/,
  );
  await f.send("applyDeposit", {
    depositId: "deposit",
    documentId: "sale",
    amountCents: 5500,
    date: "2027-02-01",
  });
  assert.equal(pnl(f, "cash", "2027-01-01", "2027-01-31").incomeCents, 5000);
  await f.send("refundDeposit", {
    depositId: "deposit",
    amountCents: 5500,
    date: "2027-02-02",
    bankAccountId: "checking",
    reason: "Unused advance",
  });
  assert.equal(f.read("deposits", "deposit").remainingCents, 0);
  const returned = f.rows("journals").find((j) => j.kind === "deposit-refund");
  assert.ok(
    returned.lines.some(
      (l) =>
        l.accountId === "deposits" &&
        l.contactId === "customer" &&
        l.documentId === "deposit",
    ),
  );
  balanced(f);
});
test("bank fees, owner activity, loans, sales tax and transfers classify correctly", async () => {
  const f = fixture();
  await setup(f);
  await f.send("bankTransaction", {
    bankAccountId: "checking",
    date: "2027-01-01",
    amountCents: 9700,
    description: "Net sales after fee",
    splits: [
      { accountId: "services", amountCents: 10000 },
      { accountId: "fees", amountCents: -300 },
    ],
  });
  assert.equal(pnl(f, "cash").incomeCents, 10000);
  assert.equal(pnl(f, "cash").expenseCents, 300);
  for (const [accountId, n] of [
    ["capital", 50000],
    ["loan", 20000],
    ["draws", -1000],
    ["tax", -300],
  ])
    await f.send("bankTransaction", {
      bankAccountId: "checking",
      date: "2027-01-02",
      amountCents: n,
      description: "Balance sheet movement",
      splits: [{ accountId, amountCents: Math.abs(n) }],
    });
  await f.send("transfer", {
    fromAccountId: "checking",
    toAccountId: "cash",
    amountCents: 1000,
    date: "2027-01-03",
  });
  assert.equal(pnl(f, "cash").profitCents, 9700);
  balanced(f);
});
test("CSV rows stay pending, duplicate import is skipped and matching creates no extra journal", async () => {
  const f = fixture();
  await setup(f);
  await f.send("bankTransaction", {
    bankAccountId: "checking",
    date: "2027-01-02",
    amountCents: -300,
    description: "Bank fee",
    splits: [{ accountId: "fees", amountCents: 300 }],
  });
  const rows = [
    { date: "2027-01-02", description: "Bank fee", amountCents: -300 },
  ];
  const a = await f.send("importStatement", {
    bankAccountId: "checking",
    rows,
  });
  assert.equal(a.added, 1);
  assert.equal(f.rows("journals").length, 1);
  const b = await f.send("importStatement", {
    bankAccountId: "checking",
    rows,
  });
  assert.equal(b.duplicates, 1);
  await f.send(
    "matchStatement",
    { journalId: f.rows("journals")[0].id },
    { id: f.rows("statementRows")[0].id },
  );
  assert.equal(f.rows("journals").length, 1);
  await assert.rejects(
    f.send(
      "categorizeStatement",
      { splits: [{ accountId: "fees", amountCents: 300 }] },
      { id: f.rows("statementRows")[0].id },
    ),
    /already matched/,
  );
  assert.equal(
    (
      await f.send("importStatement", {
        bankAccountId: "checking",
        rows: rows.map((r) => ({ ...r, keepDuplicate: true })),
      })
    ).added,
    1,
  );
});
test("reconciliation requires zero difference and protects entries until explicitly reopened", async () => {
  const f = fixture();
  await setup(f);
  await f.send("bankTransaction", {
    bankAccountId: "checking",
    date: "2027-01-02",
    amountCents: -300,
    description: "Bank fee",
    splits: [{ accountId: "fees", amountCents: 300 }],
  });
  const j = f.rows("journals")[0];
  await assert.rejects(
    f.send("reconcile", {
      bankAccountId: "checking",
      date: "2027-01-31",
      endingBalanceCents: 0,
      journalIds: [j.id],
    }),
    /difference/,
  );
  await f.send(
    "reconcile",
    {
      bankAccountId: "checking",
      date: "2027-01-31",
      endingBalanceCents: -300,
      journalIds: [j.id],
    },
    { id: "recon" },
  );
  await assert.rejects(
    f.send(
      "reverseTransaction",
      { date: "2027-02-01", reason: "Correction" },
      { id: j.id },
    ),
    /Reopen/,
  );
  await f.send(
    "reopenReconciliation",
    { reason: "Correct fee" },
    { id: "recon" },
  );
  await f.send(
    "reverseTransaction",
    { date: "2027-02-01", reason: "Correction" },
    { id: j.id },
  );
  assert.equal(pnl(f, "cash").expenseCents, 0);
  balanced(f);
});
test("period close, account archival and request revision safeguards", async () => {
  const f = fixture();
  await setup(f);
  const request = {
    action: "bankTransaction",
    requestId: "same",
    payload: {
      date: "2027-01-01",
      bankAccountId: "checking",
      amountCents: 10000,
      description: "Sale",
      splits: [{ accountId: "services", amountCents: 10000 }],
    },
  };
  const svc = createService(f.db, () => "2027-03-15T12:00:00Z");
  await Promise.all([svc("owner", request), svc("owner", request)]);
  assert.equal(f.rows("journals").length, 1);
  await assert.rejects(
    svc("owner", {
      ...request,
      payload: { ...request.payload, description: "Different" },
    }),
    /already used/,
  );
  await f.send("closePeriod", {
    date: "2027-01-31",
    confirm: true,
    reason: "Waiting for the first statement",
  });
  await assert.rejects(f.send("bankTransaction", request.payload), /closed/);
  await f.send("reopenPeriod", { date: "", reason: "Review needed" });
  await assert.rejects(
    f.send(
      "saveAccount",
      { ...f.read("accounts", "checking"), archived: true },
      { id: "checking" },
    ),
    /zero-balance/,
  );
  await assert.rejects(
    f.send(
      "saveAccount",
      { ...f.read("accounts", "services"), type: "expense" },
      { id: "services" },
    ),
    /type/,
  );
  await assert.rejects(
    f.send("journal", {
      date: "2027-01-02",
      reason: "Invalid control adjustment",
      lines: [
        { accountId: "ar", debitCents: 100 },
        { accountId: "opening", creditCents: 100 },
      ],
    }),
    /control/,
  );
});
async function portalJob(f) {
  await f.portal("settings", { name: "Example Handyman" });
  await f.portal(
    "save",
    {
      clientId: "customer",
      title: "Repair",
      lines: [{ description: "Repair work", priceCents: 10000, taxable: true }],
      taxPercent: 10,
    },
    { collection: "estimates", id: "estimate" },
  );
  await f.portal("issueEstimate", { date: "2027-01-02" }, { id: "estimate" });
  await f.portal(
    "estimateDecision",
    { status: "accepted", date: "2027-01-02" },
    { id: "estimate" },
  );
  return (await f.portal("convertJob", {}, { id: "estimate" })).id;
}
test("portal invoice/deposit/payment posting is atomic and never counts estimated labor/overhead", async () => {
  const f = fixture();
  await setup(f);
  const job = await portalJob(f);
  await f.portal(
    "recordPayment",
    {
      jobId: job,
      amountCents: 5500,
      date: "2027-01-03",
      method: "ACH",
      bankAccountId: "checking",
    },
    { requestId: "deposit" },
  );
  assert.equal(pnl(f, "cash").incomeCents, 0);
  await f.portal(
    "issueInvoice",
    { date: "2027-01-05", dueDate: "2027-02-05" },
    { id: job, requestId: "invoice" },
  );
  assert.equal(f.rows("documents")[0].balanceCents, 5500);
  await f.portal(
    "recordPayment",
    {
      jobId: job,
      amountCents: 5500,
      date: "2027-02-01",
      method: "ACH",
      bankAccountId: "checking",
    },
    { requestId: "final" },
  );
  assert.equal(f.rows("documents")[0].balanceCents, 0);
  assert.equal(pnl(f, "accrual").incomeCents, 10000);
  assert.equal(pnl(f, "cash").incomeCents, 10000);
  assert.equal(pnl(f, "cash").expenseCents, 0);
  const originalRows = f.db.rows.size;
  await assert.rejects(
    f.portal(
      "recordPayment",
      {
        jobId: job,
        amountCents: 100,
        date: "2027-02-01",
        bankAccountId: "not-owned",
      },
      { requestId: "badpayment" },
    ),
    /not found/,
  );
  assert.equal(f.db.rows.size, originalRows);
  assert.equal(f.db.read("businesses/owner/payments/badpayment"), undefined);
  balanced(f);
});
test("portal invoice replacement reapplies deposits without duplicate revenue; voiding payments restores balance", async () => {
  const f = fixture();
  await setup(f);
  const job = await portalJob(f);
  await f.portal(
    "issueInvoice",
    { date: "2027-01-05", dueDate: "2027-02-05" },
    { id: job, requestId: "invoice" },
  );
  await f.portal(
    "recordPayment",
    {
      jobId: job,
      amountCents: 5500,
      date: "2027-02-01",
      bankAccountId: "checking",
    },
    { requestId: "payment" },
  );
  await f.portal(
    "issueInvoice",
    {
      date: "2027-02-02",
      dueDate: "2027-03-01",
      replace: true,
      reason: "Correct terms",
    },
    { id: job, requestId: "replacement" },
  );
  assert.equal(pnl(f, "accrual").incomeCents, 10000);
  assert.equal(pnl(f, "cash").incomeCents, 5000);
  assert.equal(
    f.rows("documents").filter((d) => d.status !== "void")[0].balanceCents,
    5500,
  );
  await f.portal(
    "voidEntry",
    { reason: "Entered twice", date: "2027-02-03" },
    { collection: "payments", id: "payment", requestId: "voidpayment" },
  );
  assert.equal(pnl(f, "cash").incomeCents, 0);
  assert.equal(
    f.rows("documents").filter((d) => d.status !== "void")[0].balanceCents,
    11000,
  );
  assert.equal(
    M.aging(f.rows("documents"), f.rows("settlements"), "2027-02-04")
      .totalCents,
    11000,
  );
  balanced(f);
});
test("portal expense corrections retain history and roll back portal edits if reconciled", async () => {
  const f = fixture();
  await setup(f);
  await f.portal(
    "save",
    {
      merchant: "Hardware",
      date: "2027-01-05",
      amountCents: 1000,
      category: "materials",
      allocations: [],
      bankAccountId: "card",
    },
    { collection: "expenses", id: "expense" },
  );
  let expense = f.db.read("businesses/owner/expenses/expense");
  await f.portal(
    "save",
    { ...expense, amountCents: 1200, bankAccountId: "card" },
    { collection: "expenses", id: "expense" },
  );
  assert.equal(pnl(f, "accrual").expenseCents, 1200);
  const live = f.rows("transactions").at(-1).journalId;
  await f.send(
    "reconcile",
    {
      bankAccountId: "card",
      date: "2027-03-15",
      endingBalanceCents: -1200,
      journalIds: f.rows("journals").map((j) => j.id),
    },
    { id: "recon" },
  );
  const current = f.db.read("businesses/owner/expenses/expense");
  await assert.rejects(
    f.portal(
      "save",
      { ...current, amountCents: 1300, bankAccountId: "card" },
      { collection: "expenses", id: "expense" },
    ),
    /Reopen/,
  );
  assert.equal(
    f.db.read("businesses/owner/expenses/expense").amountCents,
    1200,
  );
  assert.ok(live);
  balanced(f);
});
test("CSV mapping validates dates, sign conventions and escaped formula exports", () => {
  const rows = M.importRows(
    'Date,Description,Debit,Credit\n01/02/2027,"Shop, Inc",20.01,\n01/03/2027,Deposit,,100.00\n',
    {
      date: "Date",
      description: "Description",
      debit: "Debit",
      credit: "Credit",
      dateFormat: "mdy",
    },
  );
  assert.equal(rows[0].amountCents, -2001);
  assert.equal(rows[1].amountCents, 10000);
  assert.throws(
    () =>
      M.importRows("Date,Description,Amount\n2027-02-30,X,1", {
        date: "Date",
        description: "Description",
        amount: "Amount",
      }),
    /valid date/,
  );
  assert.match(M.exportCSV(["Description"], [["=malicious()"]]), /'=malicious/);
});

test("largest remainder allocation preserves every cent with several nonzero remainders", () => {
  assert.equal(
    M.allocate(5, [2, 2, 2]).reduce((a, b) => a + b, 0),
    5,
  );
  assert.deepEqual(M.allocate(5, [2, 2, 2]), [2, 2, 1]);
  for (let n = 1; n < 30; n++)
    assert.equal(
      M.allocate(n, [11, 13, 17]).reduce((a, b) => a + b, 0),
      n,
    );
});
test("opening portal receivables link future payments and must equal the actual unpaid amount", async () => {
  const f = fixture();
  const job = await portalJob(f);
  await f.portal(
    "issueInvoice",
    { date: "2026-12-20", dueDate: "2027-01-20" },
    { id: job, requestId: "old-invoice" },
  );
  await setup(f, false);
  const original = {
    ...invoice({
      contactId: "customer",
      date: "2027-01-01",
      dueDate: "2027-01-20",
    }),
    portalSourceId: "old-invoice",
  };
  await assert.rejects(
    f.send("activate", {
      confirm: true,
      documents: [{ ...original, taxPercent: 0 }],
    }),
    /unpaid portal balance/,
  );
  await f.send("activate", { confirm: true, documents: [original] });
  assert.equal(pnl(f, "accrual").incomeCents, 0);
  await f.portal("recordPayment", {
    jobId: job,
    amountCents: 11000,
    date: "2027-02-01",
    bankAccountId: "checking",
  });
  assert.equal(f.rows("documents")[0].balanceCents, 0);
  assert.equal(pnl(f, "cash").incomeCents, 10000);
  balanced(f);
});
test("opening deposits previously included in cash income do not recognize income again", async () => {
  const f = fixture();
  await setup(f, false);
  await f.send("activate", {
    confirm: true,
    deposits: [
      { contactId: "customer", amountCents: 10000, cashAlreadyReported: true },
    ],
  });
  await f.send("issueDocument", invoice({ taxPercent: 0 }), { id: "sale" });
  await f.send("applyDeposit", {
    depositId: f.rows("deposits")[0].id,
    documentId: "sale",
    amountCents: 10000,
    date: "2027-02-01",
  });
  assert.equal(pnl(f, "cash").incomeCents, 0);
  assert.equal(pnl(f, "accrual").incomeCents, 10000);
  balanced(f);
});
test("cash-date closure prevents retroactively recognizing a deposit in a closed period", async () => {
  const f = fixture();
  await setup(f);
  await f.send(
    "deposit",
    {
      contactId: "customer",
      date: "2027-01-03",
      amountCents: 11000,
      bankAccountId: "checking",
    },
    { id: "dep" },
  );
  await f.send("closePeriod", {
    date: "2027-01-31",
    confirm: true,
    reason: "Deposit awaiting reconciliation",
  });
  await f.send(
    "issueDocument",
    invoice({ date: "2027-02-01", dueDate: "2027-03-01" }),
    { id: "sale" },
  );
  await assert.rejects(
    f.send("applyDeposit", {
      depositId: "dep",
      documentId: "sale",
      amountCents: 11000,
      date: "2027-02-01",
    }),
    /closed/,
  );
  assert.equal(f.read("deposits", "dep").remainingCents, 11000);
});
test("zero-priced portal invoices do not invent journal movements", async () => {
  const f = fixture();
  await setup(f);
  await f.portal("settings", { name: "Example Handyman" });
  await f.portal(
    "save",
    {
      clientId: "customer",
      title: "Warranty repair",
      lines: [{ description: "No charge", priceCents: 0 }],
    },
    { collection: "estimates", id: "free" },
  );
  await f.portal("issueEstimate", { date: "2027-01-02" }, { id: "free" });
  await f.portal(
    "estimateDecision",
    { status: "accepted", date: "2027-01-02" },
    { id: "free" },
  );
  const job = (await f.portal("convertJob", {}, { id: "free" })).id;
  await f.portal(
    "issueInvoice",
    { date: "2027-01-05", dueDate: "2027-02-05" },
    { id: job },
  );
  assert.equal(f.rows("documents")[0].totalCents, 0);
  assert.equal(f.rows("journals").length, 0);
});

test("setup refuses to omit existing receivables, unapplied payments or activity after cutoff", async () => {
  const f = fixture();
  const job = await portalJob(f);
  await f.portal(
    "recordPayment",
    { jobId: job, amountCents: 2000, date: "2027-01-03" },
    { requestId: "old-deposit" },
  );
  await setup(f, false);
  await assert.rejects(
    f.send("activate", { confirm: true }),
    /after the bookkeeping start date/,
  );
  await f.send("settings", {
    name: "Example",
    startDate: "2027-01-04",
    bankAccountId: "checking",
    incomeAccountId: "services",
    expenseAccountId: "other",
    version: 0,
  });
  await assert.rejects(
    f.send("activate", { confirm: true }),
    /unapplied portal payment/,
  );
  await f.send("activate", {
    confirm: true,
    deposits: [
      {
        contactId: "customer",
        portalPaymentId: "old-deposit",
        amountCents: 2000,
        cashAlreadyReported: true,
      },
    ],
  });
  assert.equal(f.rows("deposits")[0].jobId, job);
  assert.equal(pnl(f, "cash").incomeCents, 0);
  balanced(f);
});
test("portal expense note edits do not repost or unlock reconciled financial history", async () => {
  const f = fixture();
  await setup(f);
  await f.portal(
    "save",
    {
      merchant: "Shop",
      date: "2027-01-03",
      category: "materials",
      amountCents: 1000,
      allocations: [],
      bankAccountId: "card",
    },
    { collection: "expenses", id: "expense" },
  );
  await f.send("reconcile", {
    bankAccountId: "card",
    date: "2027-01-31",
    endingBalanceCents: -1000,
    journalIds: f.rows("journals").map((j) => j.id),
  });
  await f.send("closePeriod", { date: "2027-01-31", confirm: true });
  const old = f.db.read("businesses/owner/expenses/expense");
  await f.portal(
    "save",
    { ...old, notes: "Add receipt description" },
    { collection: "expenses", id: "expense" },
  );
  assert.equal(f.rows("journals").length, 1);
  assert.equal(
    f.db.read("businesses/owner/expenses/expense").notes,
    "Add receipt description",
  );
});

test("unmatching a statement row leaves the ledger unchanged and permits a corrected match", async () => {
  const f = fixture();
  await setup(f);
  await f.send("bankTransaction", {
    bankAccountId: "checking",
    date: "2027-01-01",
    amountCents: 100,
    description: "Sale",
    splits: [{ accountId: "services", amountCents: 100 }],
  });
  await f.send("importStatement", {
    bankAccountId: "checking",
    rows: [{ date: "2027-01-01", description: "Sale", amountCents: 100 }],
  });
  const row = f.rows("statementRows")[0],
    j = f.rows("journals")[0];
  await f.send("matchStatement", { journalId: j.id }, { id: row.id });
  await f.send("unmatchStatement", {}, { id: row.id });
  assert.equal(f.rows("journals").length, 1);
  assert.equal(f.read("statementRows", row.id).status, "pending");
  await f.send("matchStatement", { journalId: j.id }, { id: row.id });
  await f.send("reconcile", {
    bankAccountId: "checking",
    date: "2027-01-31",
    endingBalanceCents: 100,
    journalIds: [j.id],
  });
  await assert.rejects(
    f.send("unmatchStatement", {}, { id: row.id }),
    /Reopen/,
  );
});

test("retained customer credits apply to future invoices and refund without recognizing income twice", async () => {
  const f = fixture();
  await setup(f);
  await f.send("issueDocument", invoice({ taxPercent: 0 }), { id: "sale" });
  await f.send("payDocument", {
    documentId: "sale",
    date: "2027-01-06",
    amountCents: 10000,
    bankAccountId: "checking",
  });
  await f.send(
    "retainCredit",
    {
      documentId: "sale",
      date: "2027-01-07",
      amountCents: 3000,
      reason: "Customer return retained for future work",
    },
    { id: "credit" },
  );
  assert.equal(pnl(f, "cash").incomeCents, 10000);
  assert.equal(pnl(f, "accrual").incomeCents, 7000);
  await f.send(
    "issueDocument",
    invoice({
      date: "2027-02-01",
      dueDate: "2027-03-01",
      taxPercent: 0,
      lines: [{ accountId: "materialsIncome", amountCents: 2000 }],
    }),
    { id: "future" },
  );
  await f.send("applyDeposit", {
    depositId: "credit",
    documentId: "future",
    date: "2027-02-01",
    amountCents: 2000,
  });
  assert.equal(f.read("deposits", "credit").remainingCents, 1000);
  await f.send("refundDeposit", {
    depositId: "credit",
    date: "2027-02-02",
    amountCents: 1000,
    bankAccountId: "checking",
    reason: "Refund unused credit",
  });
  assert.equal(pnl(f, "cash").incomeCents, 9000);
  assert.equal(pnl(f, "accrual").incomeCents, 9000);
  assert.equal(
    pnl(f, "cash").rows.find((r) => r.id === "materialsIncome").amountCents,
    2000,
  );
  balanced(f);
});
test("vendor credits can pay later bills or be refunded, and aging agrees with payable control", async () => {
  const f = fixture();
  await setup(f);
  await f.send(
    "issueDocument",
    bill({ lines: [{ accountId: "tools", amountCents: 10000 }] }),
    { id: "old" },
  );
  await f.send("payDocument", {
    documentId: "old",
    date: "2027-01-11",
    amountCents: 10000,
    bankAccountId: "checking",
  });
  await f.send(
    "retainCredit",
    {
      documentId: "old",
      date: "2027-01-12",
      amountCents: 3000,
      reason: "Store credit for returns",
    },
    { id: "vcredit" },
  );
  await f.send(
    "issueDocument",
    bill({
      date: "2027-02-01",
      dueDate: "2027-03-01",
      lines: [{ accountId: "materials", amountCents: 5000 }],
    }),
    { id: "new" },
  );
  const aging = () =>
    M.aging(
      f
        .rows("documents")
        .filter((d) => d.kind === "bill")
        .concat(
          f.rows("vendorCredits").map((c) => ({
            ...c,
            totalCents: -c.totalCents,
            number: "Credit",
            dueDate: c.date,
          })),
        ),
      f.rows("settlements"),
      "2027-03-15",
    ).totalCents;
  assert.equal(aging(), 2000);
  await f.send("applyVendorCredit", {
    creditId: "vcredit",
    documentId: "new",
    date: "2027-02-02",
    amountCents: 2000,
  });
  assert.equal(f.read("documents", "new").balanceCents, 3000);
  assert.equal(aging(), 2000);
  await f.send("payDocument", {
    documentId: "new",
    date: "2027-02-03",
    amountCents: 3000,
    bankAccountId: "checking",
  });
  assert.equal(aging(), -1000);
  await f.send("refundVendorCredit", {
    creditId: "vcredit",
    date: "2027-02-04",
    amountCents: 1000,
    bankAccountId: "checking",
    reason: "Remaining credit refunded",
  });
  assert.equal(aging(), 0);
  assert.equal(pnl(f, "cash").expenseCents, 12000);
  assert.equal(pnl(f, "accrual").expenseCents, 12000);
  assert.equal(
    pnl(f, "cash").rows.find((r) => r.id === "tools").amountCents,
    7000,
  );
  assert.equal(
    pnl(f, "cash").rows.find((r) => r.id === "materials").amountCents,
    5000,
  );
  balanced(f);
});

test("financial record identifiers cannot overwrite posted transactions or settlements", async () => {
  const f = fixture();
  await setup(f);
  const transaction = {
    bankAccountId: "checking",
    date: "2027-01-02",
    amountCents: 100,
    description: "Original",
    splits: [{ accountId: "services", amountCents: 100 }],
  };
  await f.send("bankTransaction", transaction, { id: "original" });
  await assert.rejects(
    f.send(
      "bankTransaction",
      {
        ...transaction,
        amountCents: 200,
        splits: [{ accountId: "services", amountCents: 200 }],
      },
      { id: "original" },
    ),
    /already exists/,
  );
  await f.send("issueDocument", invoice({ taxPercent: 0 }), { id: "sale" });
  const payment = {
    documentId: "sale",
    date: "2027-02-01",
    amountCents: 1000,
    bankAccountId: "checking",
  };
  await f.send("payDocument", payment, { id: "settlement" });
  await assert.rejects(
    f.send("payDocument", payment, { id: "settlement" }),
    /already exists/,
  );
  assert.equal(f.read("documents", "sale").balanceCents, 9000);
  balanced(f);
});

test("mistaken standalone payments can be reversed without deleting history or changing issued totals", async () => {
  const f = fixture();
  await setup(f);
  await f.send("issueDocument", invoice({ taxPercent: 0 }), { id: "sale" });
  await f.send(
    "payDocument",
    {
      documentId: "sale",
      date: "2027-02-01",
      amountCents: 3000,
      bankAccountId: "checking",
    },
    { id: "payment" },
  );
  await f.send("voidSettlement", {
    settlementId: "payment",
    date: "2027-02-02",
    reason: "Entered the wrong payment",
  });
  assert.equal(f.read("documents", "sale").balanceCents, 10000);
  assert.equal(f.read("documents", "sale").totalCents, 10000);
  assert.equal(f.read("settlements", "payment").voided, true);
  assert.equal(pnl(f, "cash").incomeCents, 0);
  assert.equal(
    M.aging([f.read("documents", "sale")], f.rows("settlements"), "2027-02-03")
      .totalCents,
    10000,
  );
  balanced(f);
});
test("reviewed corrections retain partial payments, audit links and idempotent retries", async () => {
  const f = fixture();
  await setup(f);
  await f.send("issueDocument", invoice(), { id: "original" });
  await f.send("payDocument", {
    documentId: "original",
    amountCents: 5000,
    date: "2027-01-10",
    bankAccountId: "checking",
  });
  const d = f.read("documents", "original");
  const payload = {
    version: d.version,
    reason: "Change charge",
    replacement: invoice({
      lines: [{ accountId: "services", amountCents: 12000 }],
    }),
  };
  const params = { id: d.journalId, requestId: "fix" };
  const preview = await f.send("correct", payload, {
    ...params,
    preview: true,
  });
  assert.equal(f.rows("journals").length, 2);
  assert.equal(preview.entries.length, 4);
  await assert.rejects(
    f.send(
      "correct",
      { ...payload, reason: "changed" },
      { ...params, review: preview.review },
    ),
    /Review/,
  );
  const post = () =>
    f.send("correct", payload, { ...params, review: preview.review });
  assert.deepEqual(...(await Promise.all([post(), post()])));
  assert.equal(f.read("documents", "original").status, "void");
  assert.equal(f.rows("documents").find((v) => v.replaces).balanceCents, 7000);
  assert.equal(pnl(f, "cash").incomeCents, 5000);
  assert.equal(pnl(f, "accrual").incomeCents, 12000);
  assert.equal(f.read("activity", "fix").journalIds.length, 4);
  assert.equal(
    M.aging(f.rows("documents"), f.rows("settlements"), "2027-02-01").rows
      .length,
    1,
  );
  balanced(f);
});
test("overpayments, reconciled items and stale previews roll back", async () => {
  const f = fixture();
  await setup(f);
  await f.send("issueDocument", bill(), { id: "b" });
  await f.send("payDocument", {
    documentId: "b",
    date: "2027-01-11",
    bankAccountId: "checking",
    amountCents: 4500,
  });
  const d = f.read("documents", "b"),
    args = { id: d.journalId, requestId: "fix", preview: true },
    p = { reason: "Correction", version: d.version, replacement: bill() };
  await assert.rejects(
    f.send(
      "correct",
      {
        ...p,
        replacement: bill({
          lines: [{ accountId: "materials", amountCents: 10 }],
        }),
      },
      args,
    ),
    /below payments/,
  );
  await assert.rejects(f.send("void", p, args), /linked payments/);
  const { review } = await f.send("correct", p, args);
  await f.send("reconcile", {
    bankAccountId: "checking",
    date: "2027-01-31",
    endingBalanceCents: -4500,
    journalIds: f.rows("settlements").map((s) => s.journalId),
  });
  await assert.rejects(
    f.send("correct", p, { ...args, preview: false, review }),
    /reconciliation/,
  );
  assert.equal(f.rows("journals").length, 2);
  assert.equal(f.read("documents", "b").balanceCents, 1500);
});
test("guest invitation, custom rights, verified email and revocation", async () => {
  const f = fixture();
  await setup(f);
  const email = "guest@example.org",
    token = { email, email_verified: true };
  const service = createService(f.db, () => "2027-03-16T00:00:00Z");
  const grant = { email, active: true, version: 0, rights: ["view", "create"] };
  await f.send("invite", grant);
  const asGuest = (action, payload = {}, identity = token) =>
    service(
      "guest",
      { action, payload, ownerId: "owner", requestId: "test" + action },
      identity,
    );
  await assert.rejects(asGuest("acceptInvite", {}, { email }), /verified/);
  await asGuest("acceptInvite");
  await asGuest("issueDocument", invoice());
  assert.equal(f.rows("documents").length, 1);
  assert.equal(f.rows("documents")[0].skipAutoEmail, true);
  await assert.rejects(
    service(
      "guest",
      {
        ownerId: "owner",
        action: "saveCustomer",
        requestId: "customer",
        payload: { name: "Changed" },
      },
      token,
    ),
    /permission/,
  );
  await assert.rejects(asGuest("journal"), /permission/);
  await assert.rejects(asGuest("invite", grant), /permission/);
  assert.equal((await asGuest("contacts")).clients[0].notes, undefined);
  await f.send("invite", { ...grant, version: 2, active: false });
  await assert.rejects(asGuest("issueDocument", invoice()), /inactive/);
});
test("month end requires documented exceptions, blocks control differences, rejects account cycles", async () => {
  const f = fixture();
  await setup(f);
  const date = "2027-01-31";
  await f.send(
    "saveAccount",
    { type: "expense", name: "Tile", code: "5201", parentId: "materials" },
    { id: "tile" },
  );
  await assert.rejects(
    f.send(
      "saveAccount",
      { ...f.read("accounts", "materials"), parentId: "tile" },
      { id: "materials" },
    ),
    /ancestor/,
  );
  await f.send("importStatement", {
    bankAccountId: "checking",
    rows: [{ date, description: "Shop", amountCents: -500 }],
  });
  const r = await f.send("reviewPeriod", { date });
  assert.equal(r.warnings.length, 1);
  await assert.rejects(
    f.send("closePeriod", { date, confirm: true }),
    /Document/,
  );
  await f.send("closePeriod", {
    date,
    confirm: true,
    reason: "Waiting on receipt",
    review: r.revision,
  });
  assert.equal(f.rows("closes")[0].actor, "owner");
  await f.send("reopenPeriod", { reason: "Resolve bank" });
  await f.send("issueDocument", invoice(), { id: "inv" });
  f.db.seed("accountingBooks/owner/documents/inv", {
    ...f.read("documents", "inv"),
    totalCents: 10,
  });
  await assert.rejects(
    f.send("closePeriod", { date, confirm: true, reason: "Pending" }),
    /balance differences/,
  );
});
test("replacement bank lines, transfers, deposits and manual journals keep books balanced", async () => {
  const f = fixture();
  await setup(f);
  const date = "2027-01-10";
  for (const [action, payload] of [
    [
      "bankTransaction",
      {
        date,
        bankAccountId: "checking",
        description: "Tools",
        amountCents: -500,
        splits: [{ accountId: "materials", amountCents: 500 }],
      },
    ],
    [
      "transfer",
      {
        date,
        fromAccountId: "checking",
        toAccountId: "card",
        amountCents: 200,
      },
    ],
    [
      "deposit",
      {
        date,
        contactId: "customer",
        bankAccountId: "checking",
        amountCents: 400,
      },
    ],
    [
      "journal",
      {
        date,
        reason: "Adjustment",
        lines: [
          { accountId: "materials", debitCents: 300, creditCents: 0 },
          { accountId: "capital", creditCents: 300, debitCents: 0 },
        ],
      },
    ],
  ]) {
    await f.send(action, payload);
    const id = f.rows("journals").at(-1).id,
      requestId = "change" + action;
    const p = {
      reason: "Date update",
      replacement: { ...payload, date: "2027-01-12" },
    };
    const { review } = await f.send("correct", p, {
      preview: true,
      id,
      requestId,
    });
    await f.send("correct", p, { review, id, requestId });
    assert.ok(f.read("journalStatus", id).reversedBy);
    assert.equal(f.rows("journals").at(-1).date, "2027-01-12");
    balanced(f);
  }
  const r = await f.send("reviewPeriod", { date: "2027-01-31" });
  assert.ok(Object.values(r.checks).every((n) => n === 0));
});
