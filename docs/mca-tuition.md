# MCA Tuition

An owner-only workspace at `tuition.html`, linked from both Desk views. It is independent of tasks, shared Teams, billing, and connected briefing/AI data. No family records or source spreadsheet are bundled with the site.

## Deployment order

1. From an authenticated checkout of this change, deploy **only Firestore rules** to the existing project:

   ```sh
   cd functions
   npm ci
   npx firebase deploy --project savemhq --only firestore:rules
   ```

   The development Cloud environment had no authorized Firebase accounts. Emulator checks succeeded; production rule deployment was not performed there. Do not merge/publish the frontend until these rules have been deployed. No Functions, Storage, or Hosting deployment is needed for this feature.

2. Merge the frontend change to `main`. The existing Pages workflow publishes the repository root, including `tuition.html`, `tuition.css`, and `js/tuition/`.
3. Open `https://www.savemhq.com/tuition.html`, sign in as the existing verified Desk owner, save a synthetic family, finalize and print a sample plan, and confirm a different account cannot open the workspace. Production authenticated saving remains an operator check until rules and Pages are deployed.
4. In Rates & partners, verify the school name/contact, payment instructions, and church awards. Then use Import spreadsheet to choose the CSV and review the preview. Only selected families are written. Nothing is automatically imported into production.

## Confirmed 2027–28 rules

All money is stored and computed in integer cents. PK, K, and grades 1–8 use $8,653 tuition; grades 9–12 use $10,816. All students receive $800/$1,000 MCA subsidy respectively. SDA membership applies $346/$433. MTKA membership applies $1,000. Conference employees receive 35% of base tuition. Four or more years attended earns $350/$450 loyalty aid. Every student after the first receives $350 sibling aid, regardless of division. Student order is explicit and can be changed.

All applicable aid combines. Partner-church awards are configured per division; scholarships are entered per student. Outreach and MTKA Worthy are the same award, counted once: MTKA membership assigns the payer to MTKA Church; otherwise the payer is the school. The tier labels select these fixed awards, not percentages of tuition:

| Division | 100% | 125% | 150% | 200% | 300% |
| --- | ---: | ---: | ---: | ---: | ---: |
| PK–8 | $2,133 | $1,707 | $1,280 | $854 | $427 |
| 9–12 | $2,667 | $2,132 | $1,599 | $1,066 | $533 |

Full payment saves 5% **after all aid**. Monthly plans support 9, 10, or 12 installments. Twice-yearly (semesterly) plans split net tuition into two payments, on the selected first payment date and six months later, without the full-payment discount. The last installment absorbs remaining cents. Dates follow the chosen start day, clamped to the last day of shorter months. Net tuition cannot be negative; excess aid produces a review warning. There are no added registration fees or inferred penalties.

Defaults are editable per school-year record. The first release exposes 2027–28. A finalized plan stores a complete snapshot of family, rates, calculations, and schedule; later changes do not affect it. Preview is marked draft. Finalized plans have create-only Firestore permissions and cannot be changed or deleted by the browser. Private notes are excluded from printed plans; family-facing notes and payment method are included.

## Import behavior

The CSV is parsed locally in the browser, including quoted commas/newlines. Family headers, student rows, family totals, blank separators, and summary rows are distinguished. CSV students use the same automatic rates and eligibility fields as manually created students. Membership is inferred from nonzero awards, scholarships are copied to the editable scholarship field, and Outreach/Worthy amounts matching the current chart select the corresponding editable tier. Nonmatching awards need manual eligibility review; they are never kept as fixed calculation amounts. Years attended and partner-church identities cannot be recovered reliably from the CSV, so they are flagged for review. Imported membership is inferred from awards and must also be reviewed. Old payment confirmation dates and notes are retained as private notes; the new schedule defaults to July 1, 2027. This is not an assertion that the old arrangement was reconfirmed for the new year.

Preview flags nonmatching totals, nonstandard loyalty amounts, and possible duplicate family names. Existing records are never overwritten by import. A batch is atomic; the same preview retains IDs when retrying an uncertain response. A later independent import creates additional records, so review duplicate warnings. No imported badge or override editor is shown. Legacy override amounts are ignored by all live calculations; legacy import metadata and overrides are stripped when families are loaded and removed from Firestore on their next normal save. Existing eligibility selections and years attended are preserved, without inferring years from prior loyalty amounts. Previously finalized payment-plan snapshots are unchanged.

The supplied CSV was locally checked: 58 families and 84 student rows, one skipped summary row, and one family whose stated total differs from its visible student deductions. No names or financial records from it are committed.

## Printing all families

The Families page has a Print all families button. It reloads the current school year's saved families and rates, sorts by family name, and previews every family, regardless of the search/grade filters. All plans use the saved payment selections and start dates; each family starts on a new printed page. Invalid records block the batch with family-specific errors rather than silently omitting families. This is a draft print preview and does not write data or finalize plans. Existing finalized plans can still be printed individually from history.

Browser-generated title, URL, date, and page-number headers/footers are controlled by the browser. Turn off Headers and footers in the print dialog (usually under More settings). The app shows this tip in the preview toolbar and excludes it from printed documents.

## Data and authorization

Records live in `tuitionWorkspaces/{ownerUid}/settings/{year}`, `families/{id}`, and `plans/{id}`. Both the UI and Firestore require the existing legacy Desk owner email; Firestore also requires a verified email and matching owner UID. Other Desk users, shared team members, signed-out sessions, and unverified accounts are denied. Family and settings saves use revision-checked transactions; an out-of-date edit is rejected. The app does not write localStorage or enable persistent Firebase caching for tuition. It clears rendered records and print documents on sign-out. No tuition collection is added to shared views or AI/context sources.

## Checks

From `functions/`:

```sh
npm run test:tuition
npm run test:tuition:browser
npm run test:tuition:rules
```

Browser tests use synthetic records and a test-only intercepted API, exercising editor, settings, scholarship view, import, failed saves, PDF output, immutable snapshots, mobile widths, and sign-out. Firestore emulator tests separately exercise real authorization, revision, schema, and immutable-plan rules. The existing Desk rules suite was also run against the changed rules.

On a restricted Cloud filesystem, use writable tool-cache paths for the emulator:

```sh
XDG_CONFIG_HOME=/tmp/mca-firebase-config FIREBASE_EMULATORS_PATH=/tmp/mca-emulators npm run test:tuition:rules
```
