# SaveMRoom · Phases 1–4

Open `savemroom.html` on a hosted copy of this branch. It uses the existing Firebase project and Google sign-in. Changes made through the existing editors affect real records. Use the browser test for a review with synthetic data.

The launcher opens the first permitted app or the start page selected in Settings. The start page and compact sidebar preference are saved per account in this browser. Direct links work independently.

| Area | Preview route |
| --- | --- |
| Workroom | `workroom-control.html?room=1` |
| Business | `business.html?room=1` |
| Accounting | `accounting.html?room=1` |
| AI Estimator | `business.html?room=1&view=Estimates&create=ai` |

Use **Settings → Open original layout** to exit the preview. Original URLs remain available. The Desk grant controls Workroom alongside its existing owner exception. Business access includes Accounting. The AI shortcut requires both the platform switch and the business add-on. Existing server checks still apply.

## Review

- Use **Ctrl/Cmd + K** to search permitted records. Opening search loads additional collections, including document history.
- Use **New** to open an existing form. Review and save in the relevant app.
- The bell lists due and overdue items inside the app. It sends no messages.
- Today and Week combine personal calendar entries, job visits and project schedule items. Dates follow the browser clock. Changing the date moves the agenda and visit count. Tasks and financial totals stay current.
- Check each standalone page without the preview query before release.

With the functions development dependencies and Playwright Chromium installed, run from the repository root.

```sh
node functions/test/room-browser.cjs
node functions/test/business-browser.cjs
node functions/test/accounting-browser.cjs
node functions/test/ai-browser.cjs
```

## Connected Workroom

- **Day** and **Week** show the same appointments. Weeks start on Monday. Weekends appear for scheduled events, a selected weekend day or the **Always show weekends** preference. Expand the calendar to use the full workspace.
- Choose **Customize** to toggle the summary, tasks, invoices and Google events. These settings and the last selected view are local to this browser and account.
- Select a visit to see job details, add checklist items and review open invoices for the customer across jobs. Job tasks are Workroom tasks with source `room-job` and the business job ID in `projectId`. Checking a task changes its status in Workroom. This does not mark the entire job complete.
- Drag a visit or personal event to propose a new time in 15-minute increments, or use **Reschedule** on any device. Check the date and time before saving. The business service checks visit versions, crew conflicts and linked workdays. Use the project scheduler for changes to project workdays or published client schedules.
- Enable the existing Google module in Workroom Settings and connect the account in Connections. The calendar reads the latest synced upcoming events. Use **Sync now** in Connections to refresh. Google events are read-only and limited to the existing summary of up to 150 events over the next 60 days. Google timestamps display in browser local time. Business and personal events keep their saved wall times.
- No domain, database schema, security rule or function deployment changes are required. Verify the real account configuration and timezone before release.

## Phase 3 · Business Hub

Open `business.html?room=1` with a Business account. The standalone portal remains available at `business.html`.

- The dashboard uses Business records. Contract revenue includes approved changes and excludes tax and cancelled jobs. Projected profit subtracts the revised estimated cost including overhead. Recorded expenses total nonvoided receipts, including unallocated purchases. Unpaid balances cover Business invoices. Use Accounting for the full ledger, standalone invoices and financial reports.
- Customers supports name, phone, email and address search. Select a customer to schedule visits against active jobs, start estimates, view photos, capture conversation notes, open email history or continue to Accounting. Sending email still requires the existing Gmail configuration and review flow.
- Open a job for Overview, Schedule, Tasks, Materials, Photos, Financials and Documents. Schedule tasks are available to Business users. Accounts with Desk access also share the Workroom job checklist. Material pickup checkmarks are local to this browser and account. Only recording the purchase affects job costs.
- Start manually or use the existing AI add-on when enabled. AI material planning and supplier lookup require the applicable permissions and allowance. The optional target margin action replaces selling prices after confirmation. It distributes the required pretax subtotal by direct cost and includes overhead and fixed discount recovery. Review the live figures after editing. Customer preview is marked DRAFT and excludes internal notes and costs.
- Converting an accepted estimate opens the new job on Schedule. Choose dates and crew before saving a visit. Issuing an invoice opens Financials. Existing payment and Accounting posting rules remain in effect.

The Business browser suite uses an isolated store to exercise issuance, acceptance, conversion, scheduling, invoicing and partial payment. The room browser suite checks the shared interface, mobile sizing, customer context, margin rounding and draft privacy.

## Phase 4 · Accounting and financial reporting

Open `accounting.html?room=1` with an active set of books. The original `accounting.html` route remains available.

- **Overview** shows bank and cash assets as of today, unpaid invoice and bill balances, and year-to-date profit. Open document balances are before unapplied deposits and credits. Credit cards appear separately in the list of accounts. The period follows Accounting’s existing America/Chicago calendar.
- **Income & expenses** uses the last six calendar months, starting no earlier than the opening date. The current month ends today. Switch between cash and accrual, then select a month for the underlying profit and loss report.
- **Sales and Purchases** support contact and document number searches and filters for open, overdue, settled or voided records. Matching totals cover only the filtered list. Bank register filters leave the full balance unchanged. Search the chart of accounts by code, name or type.
- **Reports** includes date shortcuts and custom ranges. Cash or accrual applies to profit and loss and vendor spending. The balance sheet, trial balance, aging reports and ledger use accrual. The top summary always shows profit and loss. Net margin is profit divided by income and is blank when income is nonpositive.
- Choose **Print / save report** to preview the selected report, then use the browser print dialog. These are internal reports. P&L and general ledger CSV exports are under **Dates, basis & exports**.

Run `node --test functions/test/accounting-service.test.js functions/test/accounting-centers.test.js` for service and center checks. The Accounting browser suite also verifies the shared dashboard against partially paid invoices and bills, all seven report previews, search, mobile layout and unchanged journal count after review.
