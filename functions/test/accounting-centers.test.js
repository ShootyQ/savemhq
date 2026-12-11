"use strict";
const { test } = require("node:test"),
  assert = require("node:assert/strict");
const C = require("../../js/accounting/centers");
const data = () => ({
  clients: [
    { id: "a", name: "Same" },
    { id: "b", name: "Same" },
  ],
  vendors: [{ id: "v", name: "Same", clientId: "a" }],
  documents: [
    {
      id: "i",
      kind: "invoice",
      contactId: "a",
      date: "2026-01-01",
      dueDate: "2026-01-10",
      number: "I-1",
      title: "Work",
      totalCents: 10000,
      paidCents: 3000,
      balanceCents: 6000,
      creditedCents: 1000,
    },
    {
      id: "other",
      kind: "invoice",
      contactId: "b",
      date: "2026-01-01",
      dueDate: "2026-01-10",
      totalCents: 90000,
      balanceCents: 90000,
    },
    {
      id: "bill",
      kind: "bill",
      contactId: "v",
      date: "2026-01-01",
      dueDate: "2026-02-10",
      totalCents: 5000,
      balanceCents: 4000,
    },
  ],
  deposits: [
    {
      id: "dep",
      contactId: "a",
      date: "2026-01-02",
      amountCents: 5000,
      remainingCents: 2000,
    },
  ],
  settlements: [
    {
      id: "apply",
      documentId: "i",
      date: "2026-01-03",
      amountCents: 3000,
      kind: "payment",
      depositId: "dep",
      journalId: "apply-j",
    },
  ],
  vendorCredits: [
    {
      id: "vc",
      contactId: "v",
      date: "2026-01-05",
      totalCents: 500,
      remainingCents: 500,
    },
  ],
  journals: [],
  transactions: [],
  journalStatus: [],
});
test("customer totals use documents and unapplied funds, not summed timeline activity", () => {
  const a = C.account(data(), "customer", "a", "2026-02-01");
  assert.deepEqual(a.summary, {
    outstanding: 6000,
    available: 2000,
    overdue: 6000,
    net: 4000,
  });
  assert.equal(a.rows.filter((r) => r.type === "deposit").length, 1);
  assert.equal(a.rows.filter((r) => r.type === "application").length, 1);
  assert.equal(a.docs.length, 1);
  assert.equal(a.buckets[1], 6000);
  assert.equal(C.account(data(), "customer", "missing", "2026-02-01"), null);
});
test("dual-role contacts keep payable and receivable balances separate", () => {
  const a = C.account(data(), "vendor", "v", "2026-02-01");
  assert.deepEqual(a.summary, {
    outstanding: 4000,
    available: 500,
    overdue: 0,
    net: 3500,
  });
  assert.equal(a.rows.length, 1);
});
test("voided invoices and deposits do not contribute to current balances", () => {
  const d = data();
  d.documents[0].status = "void";
  d.deposits[0].voided = true;
  const a = C.account(d, "customer", "a", "2026-02-01");
  assert.equal(a.summary.net, 0);
  assert.equal(a.open.length, 0);
  assert.ok(a.rows.some((r) => r.status === "void"));
});
test("legacy refunds remain undated and new referenced refunds show their actual date", () => {
  const d = data();
  d.deposits[0].remainingCents = 500;
  let a = C.account(d, "customer", "a", "2026-02-01");
  assert.equal(a.rows.find((r) => r.type === "refund").amount, 1500);
  assert.equal(a.rows.find((r) => r.type === "refund").date, "");
  d.journals.push({
    id: "refund-j",
    kind: "deposit-refund",
    date: "2026-01-20",
    lines: [
      {
        accountId: "deposits",
        documentId: "dep",
        debitCents: 1000,
        creditCents: 0,
      },
    ],
  });
  a = C.account(d, "customer", "a", "2026-02-01");
  assert.equal(
    a.rows.filter((r) => r.type === "refund").reduce((n, r) => n + r.amount, 0),
    1500,
  );
  assert.equal(a.rows.find((r) => r.date === "2026-01-20").amount, 1000);
  assert.ok(C.filterRows(a.rows, { from: "2026-01-15" }).every((r) => r.date));
});
test("vendor credit application and paid purchase reversals appear once per journal", () => {
  const d = data();
  d.settlements = [
    {
      id: "one",
      documentId: "bill",
      kind: "vendor-credit-applied",
      date: "2026-01-20",
      amountCents: 500,
      journalId: "j",
    },
    {
      id: "two",
      documentId: "vc",
      kind: "vendor-credit-used",
      date: "2026-01-20",
      amountCents: 500,
      journalId: "j",
    },
  ];
  d.transactions = [
    {
      id: "t",
      vendorId: "v",
      date: "2026-01-10",
      amountCents: -2000,
      journalId: "bank",
      source: "portal",
    },
  ];
  d.journalStatus = [{ id: "bank", reversedBy: "reverse" }];
  d.journals = [
    { id: "reverse", date: "2026-01-22", description: "Correction" },
  ];
  const a = C.account(d, "vendor", "v", "2026-02-01");
  assert.equal(a.rows.filter((r) => r.journalId === "j").length, 1);
  assert.equal(a.rows.find((r) => r.type === "purchase").status, "corrected");
  assert.equal(a.rows.filter((r) => r.type === "correction").length, 1);
  assert.equal(
    C.filterRows(a.rows, { type: "purchase", status: "corrected" }).length,
    1,
  );
});
test("retained customer credits are a wallet and one history entry, not a second receipt", () => {
  const d = data();
  d.deposits = [
    {
      id: "retained",
      kind: "customer-credit",
      contactId: "a",
      date: "2026-01-15",
      amountCents: 1000,
      remainingCents: 1000,
    },
  ];
  d.settlements = [
    {
      id: "retained",
      documentId: "i",
      kind: "retained-credit",
      date: "2026-01-15",
      amountCents: 1000,
      journalId: "credit-j",
    },
  ];
  const a = C.account(d, "customer", "a", "2026-02-01");
  assert.equal(a.summary.available, 1000);
  assert.equal(a.rows.filter((r) => r.type === "retained-credit").length, 1);
  assert.equal(a.rows.filter((r) => r.type === "deposit").length, 0);
});
