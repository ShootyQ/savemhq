# SaveMRoom · Phase 1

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

## Next phase

Review the shared layout with real accounts before expanding calendar editing, Google Calendar integration and configurable Workroom panels. Domain changes, data migrations and Firebase deployments are outside Phase 1.
