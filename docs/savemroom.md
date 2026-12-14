# SaveMRoom · Phases 1 and 2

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
