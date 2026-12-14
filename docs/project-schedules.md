# Project schedules

Open a job → **Project schedule**, or use **Schedule** in the business navigation.

Build an undated Day 1/Day 2 plan or choose a start date. Monday–Friday is the default; Saturday and Sunday are optional. Project days off are excluded. Tasks can overlap, span several working days, and hold separate public descriptions/private notes. Started, completed and pinned tasks stay fixed during cascading moves. Change the total duration to adjust remaining work on a started task.

Use **Move** on mobile, or drag a task title onto a working calendar date on desktop. Choose this task only or this task and later planned work. Review the dates and linked visit changes before applying. Linked timed visits retain crew and local times; actual crew conflicts require an explicit override. Independent visit edits must remain within the linked task's working dates; edit/unlink from the project schedule to move independently. All-day plans appear separately from timed crew bookings in Calendar.

**Copy a plan** works with an empty destination and clears dates, statuses, pinned flags, private notes, visits, history and sharing metadata. Limits: 100 tasks, 100 days off, 200 linked visits per project; start days 1–1000, durations 1–365 working days. No financial or time entries are created by schedule edits.

## Client review and publishing

**Review & publish** shows only the client-facing schedule. **Publish updates** replaces the published snapshot at the stable client URL. Draft edits remain private until the next publish. Printing a draft marks it Draft. A published version can also be printed. Browser-added URL/date headers and footers are controlled by the browser's print dialog: turn off **Headers and footers** there.

The no-login client URL is `https://www.savemhq.com/project-schedule.html#<random-token>`. Anyone with it can read that project's published schedule. Do not post it publicly unless that is intended. Tokens are 256 random bits, kept in the URL fragment (not HTTP URLs/referrers). Link controls support copy, expiry extension/re-enable, revoke and replace. Default expiry is 90 days; replacing immediately disables the old link. Publishing alone never re-enables a revoked link. No messages are sent by publishing.

The client page receives only business name/contact, project title, visible task titles/descriptions/day ranges/dates/status, optional linked appointment times, timezone and publication metadata. No crew identities, task IDs, private notes, financials, other jobs or direct Firestore access. Responses are `no-store`. Approval loss, cancellation/archival, expiry and revocation block subsequent requests immediately; previously viewed/printed documents cannot be recalled.

## Backend and consistency

- `businessCommand` routes owner-only `scheduleGet`, `schedulePreview`, `scheduleApply`, `scheduleClientPreview`, `schedulePublish`, `scheduleShare` actions. Normal approval, optimistic draft/sharing versions, transaction retries, audit history and request idempotency apply. A stale tab cannot revoke or replace a newer client link.
- `businesses/{uid}/schedules/{jobId}` stores the private draft. Owner reads only; all writes use the callable.
- `visits.scheduleItemId` optionally links existing visits. Omission preserves a prior link; an explicit empty string unlinks. Changes bump the draft version so other tabs and publish reviews become stale.
- Server-only `scheduleShareSecrets/{sha256([uid,jobId])}` keeps the current token; `scheduleShares/{sha256(token)}` holds only published snapshots plus access metadata. Firestore rules deny all direct access, even to the owner.
- `businessPublicSchedule` is a public POST endpoint in us-central1. Invalid/expired/revoked tokens return the same generic 404. A transactional read rechecks current business approval and project state. No new OAuth, secrets, or indexes.
- Working dates use strict date-only UTC arithmetic. Visit hours retain their local wall-clock times in the business timezone.
- A preview hash covers current draft, linked visits and destination conflicts. A changed booking invalidates the move review. A publish hash covers the public projection and version, including current business/project details. All reads precede writes and failed changes are atomic.

## Combined schedule + AI release

Scheduling is now integrated with the optional AI Estimate Builder in the combined reviewed source. Use `scripts/deploy-business-updates.sh FULL_REVIEWED_COMMIT_SHA` in authenticated Cloud Shell. It deploys both backend features and rules, verifies invalid-link and unauthenticated rejection, and prints `BUSINESS_BACKEND_READY_FOR_FRONTEND`. Check `~/savemhq-business-updates-deploy.log`. No AI grants are enabled. Publish the combined frontend only after this marker; do not run the older individual commands over this release.

## Original deployment order (individual schedule release)

Deploy the backend/rules **before** merging the frontend to main (GitHub Pages publishes main automatically). From authenticated Google Cloud Shell, download `scripts/deploy-project-schedules.sh` at the reviewed commit and run it with that full commit SHA. The helper checks out that exact source, installs with Node 22, and runs only:

```
firebase deploy --project savemhq --non-interactive \
  --only 'firestore:rules,functions:businessCommand,functions:businessPublicSchedule'
```

The background log survives editor closure at `~/savemhq-schedules-deploy.log`. Require `BACKEND_READY_FOR_FRONTEND <commit>`; it is printed only after Firebase succeeds and the public handler rejects an invalid token with the expected JSON. No Gmail settings or secrets are changed. Then merge the reviewed frontend, check Pages success and `https://www.savemhq.com/project-schedule.html`, and smoke-test publishing/revocation with an approved business. If backend deployment fails, keep the frontend PR unmerged. Existing jobs and visits remain usable without schedules.

## Validation

From `functions/`:

```
npm run test:business
npm run test:schedules:rules
npm run test:schedules:browser
npm run test:business:browser
npm run test:accounting
npm run test:mail
```

Rules tests require local Firestore emulator only. Browser tests use real business/schedule services in an isolated in-memory store with mocked auth transport; no production records, emails or external clients are used. PDFs/screenshots are written to `/tmp/project-schedule-*`.
