# Accounting workspace

`accounting.html` is a separate private workspace alongside `business.html`. It uses the same Google login and **Handyman Business** approval, shares the existing business customer directory, and is linked from both the handyman portal and The Desk. Customer/helper logins, bank feeds, subscriptions, payroll, inventory, tax filing, automatic depreciation, and payment execution are not included. All money movements are records of activity; no bank transfer, charge, email, or customer message is sent.

## Deployment and activation

The development environment has no authorized Firebase deployment account. The change must remain unpublished until its backend and rules are deployed. From an authenticated checkout of this branch, using Node 22:

```sh
cd functions
npm ci
npx firebase deploy --project savemhq --only "firestore:rules,functions:accountingCommand,functions:businessCommand"
```

Only these two callable Functions and the Firestore rules change. Existing Desk sync Functions, Storage rules, credentials, and bucket CORS need no changes. Do not deploy all unrelated Functions. After backend deployment, merge the PR; the existing Pages workflow publishes the frontend. Authenticated production saving and sign-in still require an owner-session pilot; automated browser tests replace Firebase transport.

The function update is dormant for businesses without active accounting settings. Approval remains required even for the administrator. Before enabling real books:

1. Open Accounting as the approved business owner. Choose a business name and bookkeeping **cutoff date**, normally today. This is an opening-balance migration, not a historical import.
2. Rename the starter bank/card accounts, add any additional accounts, and verify the default receiving/payment account in Settings. Add vendors, optionally linking them to existing customers. No real balances are seeded.
3. Review bank/card, equipment, loan, and owner balances as of the cutoff. Normal liability/equity credits are positive; bank assets are positive. The opening equity counterpart is previewed. A credit-card register subsequently shows an amount owed as negative, while the account/balance-sheet view shows its normal credit balance as positive.
4. Add outstanding portal invoices using **Add unpaid portal invoices**. Enter only unpaid amounts, including any unpaid sales tax. Original due dates are retained. Vendor bills are entered manually. Earlier customer deposits are entered separately; select the portal payment and enter only its unapplied portion. Review whether each deposit was already reported in prior cash-basis income.
5. Confirm the opening review and activate. Setup rejects omitted portal receivables/deposits, mismatched linked balances, or existing portal financial activity after the selected cutoff. Adjust the cutoff in Settings before activation if necessary. No closed historical invoices or purchases are silently posted.
6. Run a real invoice/payment and purchase alongside the owner's existing records, then reconcile one statement and review reports before treating these as primary books.

Records from before the cutoff are represented by reviewed opening items. Corrections to fully historical invoices/payments that were not brought into the books are deliberately blocked from automatic posting and require a reviewed conversion/correction; this release does not rewrite closed historical books. A partially pre-cutoff payment's already-applied portion likewise needs a reviewed opening correction before the original portal payment can be voided. Keep the prior bookkeeping system/export for that history.

## Core workflows

- **Chart of accounts:** Editable names/codes; unique account codes and immutable types. Active bank/cash/card accounts have registers. System control accounts cannot be archived. Zero-balance accounts can be archived only when they are not defaults or used by open documents; historical entries remain.
- **Standalone sales:** Create an invoice with income-account lines, sales tax, and due date. Receive partial payments into a chosen account. Unpaid credits reduce the amount due; paid refunds reduce paid income/tax and record the bank outflow. Paid customer returns can instead become reusable customer credits. Those appear with deposits and can be applied to future invoices or refunded.
- **Purchases:** Enter vendor bills against expense/equipment accounts, pay them partially or fully, or record already-paid expenses directly. Vendor tax is included in bill line amounts. Vendor credits can reduce an unpaid bill; returns from paid bills can be refunded or retained as vendor credit for later bills. Unused vendor credits appear as negative payable balances in aging and the balance sheet.
- **Deposits:** Ordinary customer deposits remain liabilities until applied to a customer invoice. Applications recognize cash-basis income at the original receipt date; a closed receipt period must be reopened before a retroactive application. Reviewed opening deposits already reported in prior cash income are not recognized again. Retained customer/vendor credits reclassify previously recognized amounts when applied, without inventing another receipt/payment.
- **Banking:** Record signed movements and category splits. Positive register movement is money in, negative is money out. For a $97 net deposit after a $3 fee, allocate $100 to income and −$3 to fees. Owner contributions/draws and loan principal use balance-sheet categories. Pay sales tax against its liability. Transfers and credit-card payments move balances without posting another expense.
- **Statements:** Read a CSV locally, map signed Amount or separate Debit/Credit columns, choose ISO or US dates, and optionally invert credit-card signs. Preview rows and suspected duplicates. Imports remain pending and do not post journals. Match an existing entry, or explicitly categorize a new entry. An accidental match can be removed without deleting the ledger transaction; reconciled matches require reopening the statement first.
- **Reconciliation:** Select cleared entries, enter an ending date/balance, and complete only at a zero difference. The first reconciliation includes opening balances; subsequent ones carry the previous closing balance. Reopen later statements before earlier ones. Reconciled entries cannot be reversed until their reconciliation is reopened.
- **Corrections:** Entered standalone payments/applications, bank transactions/transfers and advanced non-bank/non-control journal adjustments can be corrected with dated reversals. Payment history restores the unpaid balance and any unapplied deposit, rather than pretending a real refund occurred. Corrections that depend on later credits/refunds are blocked for review. Old entries are retained. Period close dates block postings and cash-recognition changes on or before the close. Reopening requires a reason. Contact metadata edits and portal expense note edits do not re-post financial history.

The statement UI supports batches of 200 rows and CSV files up to 2 MB. Suspected duplicates are unchecked; explicitly checking a separate real duplicate preserves it. Existing transaction matching never posts a second income/expense. No live bank connection or credentials are needed.

## Portal integration

`businessCommand` and `accountingCommand` share the deterministic ledger/posting service. When books are active, source invoices, deposits/receipts, actual purchases, payment voids and invoice replacements post in the **same Firestore transaction** as the source change. A failed posting blocks the source save; there is no asynchronous financial sync window.

- Portal customers are the canonical shared customer records; vendors live in Accounting and may link to customers.
- Portal payment and purchase forms show an account selector when accounting is active. Purchases can also link to an accounting vendor. The approved default account is used for older clients that do not supply a selector.
- Source job invoices appear in Accounting with a working link to their source job. Their financial actions stay in the portal to avoid divergent job payment totals. Standalone accounting documents never create phantom jobs.
- Portal receipts first create a deposit and apply it to the current linked job invoice; overpayments remain unapplied credits. Invoice replacement reverses the old posting/applications and reapplies the actual deposits to the new document. Payment voids restore the receivable and reverse the actual receipt. Reconciled or closed periods are protected.
- Source client/branding snapshots are retained. Editing customers, settings, tax defaults or account names does not rewrite previously issued document snapshots.
- Estimated owner labor, travel/mileage allowances and percentage overhead do not post to the books. Actual receipts post once regardless of job-cost allocations. Paying a credit card does not post the purchase again.

The separate administrator-only Project Billing workspace is intentionally untouched by accounting posting. Existing handyman job costing and Desk reminders continue to use their existing source records.

## Ledger, reports and access

Records are owner-scoped under `accountingBooks/{ownerUid}`: settings, accounts, vendors, documents, settlements, deposits, vendor credits, journals, transaction records, bank review/match records, reconciliation history and activity. Request receipts are server-only. Firestore permits approved owners to read their own books, denies all direct client writes, and denies other users, pending/revoked users, and Desk-only users. Revocation clears rendered forms, documents, and records. No accounting data enters AI/briefing or shared team contexts.

All money uses integer cents. Every journal has equal nonzero debits/credits. Accounts and contacts are validated within the same owner. Posted journals and financial settlement history cannot be overwritten. Reversals, credits and document source links retain the audit trail. Request IDs fingerprint commands and make retries idempotent; edited drafts/settings reject stale versions. The starter account definitions and financial model are shared verbatim between browser and server.

Profit and loss supports cash and accrual timing. Cash reports follow actual payment allocations, tax exclusions, refunds, deposits and credit applications; they are not bank deposits minus withdrawals. Accrual reports follow dated journals. The balance sheet and trial balance are explicitly accrual/ledger-based and include retained profit. Receivable/payable aging is reconstructed from dated settlements as of the selected date, including unused vendor credits. Vendor spending follows the chosen reporting basis. General ledger and P&L CSV exports neutralize formula-like text cells. Reports fetch every Firestore page, not just the first 100 records. Journal adjustments are accrual postings; cash reports are payment-based bookkeeping reports, not tax returns.

## Validation

From `functions/`:

```sh
npm run test:accounting
npm run test:accounting:browser
npm run test:accounting:rules
npm run test:business
npm run test:business:browser
npm run test:billing:browser
```

The accounting browser harness runs the real service and an atomic store, replacing only Firebase transport and Google authentication. It covers initialization/opening review, shared contacts, invoices/partial payments, bills, bank/card accounts, CSV mapping/import/match/category, transfers, reconciliation/reopening, corrections, close/reopen periods, cash/accrual reports, exports, retained customer/vendor credits, PDFs/private-note exclusion, mobile layout, revocation, and recording a payment through the real handyman UI into its chosen accounting account. Separate emulator tests exercise actual Firestore transactions, concurrent retry idempotency, source/ledger rollback, read/write authorization and revocation. Existing Desk, handyman, and billing tests are retained.

For restricted home directories use writable CLI/emulator caches:

```sh
XDG_CONFIG_HOME=/tmp/mca-firebase-config FIREBASE_EMULATORS_PATH=/tmp/mca-emulators npm run test:accounting:rules
```

The pilot should confirm actual Google sign-in, one real statement reconciliation, printed documents, and agreement with the owner's existing books. Check Firebase Function logs during the pilot. For rollback, keep the prior frontend/backend revisions. Do not delete accounting history or enable older unlinked financial writers after activating these books; hide the workspace or revoke access while preparing a compatible rollback.

## Customer and Vendor Centers

Customers and Vendors replace the combined Contacts directory. Search by name/email/phone, filter active or archived contacts and outstanding/overdue/credit balances, then open an individual account. Direct URLs use `accounting.html?view=Customers&record=<customerId>` or `?view=Vendors&record=<vendorId>` and resolve only within the authorized owner's loaded records; the old `view=Contacts` URL opens Customers. Browser back/forward and reload preserve the selected account. Contacts with matching names remain separate by ID. A vendor linked to a customer has a reciprocal account link; receivables and payables remain separate.

Account summaries use current stored document balances and unused funds, independent of history filters. Histories show invoices/bills, payments, deposit/credit applications, refunds and corrections; vendor histories also show bank purchases and their reversals. A receipt and its later application are separate labeled events, not two receipts. Source portal purchases have a separate reference list and never contribute a second time to balances. Before-cutoff closed portal history stays in the portal; reviewed opening items appear with their opening label.

From a customer, New invoice offers a standalone invoice prefilled for that customer or a link to an existing eligible handyman job's invoicing workflow. Existing job invoices are reviewed/replaced in that workflow. Vendor bill/purchase and customer deposit forms also prefill the selected contact. Portal-controlled payments and corrections stay in their source workflow. The handyman client file links back to the exact shared customer account; vendor source purchase links open the existing purchase editor. Editing contact details from Accounting preserves the client's portal job locations and follow-up date. Archived contacts retain history and existing-balance actions but do not offer new-document shortcuts.

Print statement / Save PDF creates a customer-facing **current open-item statement** dated when generated, with outstanding invoices, payments/credits, aging and separately listed unapplied funds. The net balance deducts available funds without claiming that they are already applied. It includes no private notes or portal-only contact metadata. The statement is independent of history filters and excludes settled/void invoices. Reviewed opening invoice amounts are labeled as such; it is not a backdated statement or a complete reconstruction of pre-cutoff history. Negative net balances are labeled as credit balances. Email delivery and scheduling are not part of this release.

### Center release deployment

The frontend is backward-compatible with the existing accounting backend and requires no new Firestore rules, indexes or migrations. This release also adds contact/deposit references to **new deposit-refund journal lines**, without changing their amounts or posting behavior. Deploy that metadata improvement from this branch before publishing so future refunds have dated customer history:

```sh
cd functions
npm ci
npx firebase deploy --project savemhq --only functions:accountingCommand
```

Old refund journals did not retain enough information to recover individual customer refund dates. Their residual amounts are shown explicitly as undated earlier-refund totals, not assigned guessed dates or rewritten. Date-filtered histories exclude these undated rows with an explanation. The current balance and statement remain correct on both backend versions. No messages are sent and no historical data is modified.

## Customer email delivery

See [Business Gmail emailing](business-email.md) for quick invoice/statement emailing, the separate send-only Gmail connection, optional schedules, delivery history, Google setup and targeted deployment. Automation starts off; emailing never changes financial balances or sends through the Desk connection.
