# Business Gmail emailing

This adds customer invoice/statement emails to Accounting and the Handyman Business portal. It does not affect the separate administrator Project Billing workspace or the Desk's read-only Google integration. Every business connects one primary Gmail/Google Workspace mailbox; the account that signs into SaveMHQ can differ from the connected sending mailbox. Mail is sent only through the connected account, never an arbitrary From address.

## Google setup and deployment

The development environment does not have Firebase deployment credentials or a business-mail OAuth client. No real messages have been sent. Keep the PR unpublished until these prerequisites and backend deployment are complete.

1. In [Google Cloud credentials](https://console.cloud.google.com/apis/credentials?project=savemhq) / Google Auth Platform, configure a **dedicated Web application OAuth client** for business sending. Do not change the Desk's `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, scopes or tokens. Enable the Gmail API in the OAuth client's project. Configure app branding, authorized domain `savemhq.com`, audience and privacy information. Request only `openid`, `email`, and `https://www.googleapis.com/auth/gmail.send`.
2. Add this exact authorized redirect URI: `https://us-central1-savemhq.cloudfunctions.net/businessMailGoogleCallback`. This is a server OAuth flow; no browser-held client secret or app password is used. Configure test users if using Google's Testing audience. For dependable unattended use, complete Google's production publishing/verification requirements. External Testing refresh tokens with Gmail scopes can expire after seven days; a successful connection is not proof of permanent automation access. Workspace administrators may also restrict app access. A dedicated client avoids repurposing the Desk connection; do not revoke unrelated Google grants when disconnecting this feature.
3. From an authenticated checkout of this branch using Node 22, place the public client ID and redirect in **untracked** `functions/.env.savemhq` (do not overwrite any existing settings):

   ```dotenv
   BUSINESS_MAIL_GOOGLE_CLIENT_ID=YOUR_WEB_APPLICATION_CLIENT_ID
   BUSINESS_MAIL_GOOGLE_REDIRECT_URI=https://us-central1-savemhq.cloudfunctions.net/businessMailGoogleCallback
   ```

4. Store the OAuth **client secret** in Secret Manager using its interactive prompt. Never paste it into chat, source files or PRs:

   ```sh
   cd functions
   npm ci
   npx firebase functions:secrets:set BUSINESS_MAIL_GOOGLE_CLIENT_SECRET --project savemhq
   npx firebase deploy --project savemhq --only "firestore:rules,firestore:indexes,storage,functions:businessMailCommand,functions:businessMailGoogleCallback,functions:businessMailDelivery,functions:businessMailPortalInvoice,functions:businessMailAccountingInvoice,functions:businessMailSchedule"
   ```

   No existing financial or Desk Functions need redeployment. Wait for the mail delivery status collection-group index to finish building. Only the new callback, sender worker and scheduler bind the new secret. The callable and invoice triggers do not require it.
5. Merge the PR to publish the frontend through Pages. Open Accounting → Email, connect the intended Gmail account, and verify the displayed sender. Connection/reconnection leaves every automation rule **off**. Send the explicitly requested test to the connected mailbox, check its Sent folder and PDF, then pilot one manual invoice. Enable automation only after reviewing the recipient counts/schedules.

If Google OAuth, required APIs, permissions, indexes or deployment cannot be completed, leave this release unpublished and report the blocker; do not work around it by exposing credentials, reusing Desk tokens or sending through an unrelated mailbox.

## Recovering a disappearing Cloud Shell terminal

Run the deployment helper as a child script, not with `source`. Using `set -e` in the interactive shell itself can close that shell after an error. The helper keeps its checkout in the persistent home directory, reuses an enabled client-secret version (without reading its value), and launches the targeted deployment with `nohup` and a persistent log. It requests Node 22 for CLI execution and deploys the declared Node 22 Functions runtime. Non-interactive deployment is split: rules/indexes/storage run without `--force`, then only the six mail functions use `--force` to acknowledge Firebase’s newly enabled failure retries. Unrelated function or index deletions are not approved by that acknowledgement.

```sh
set +e
curl -fsSL https://raw.githubusercontent.com/ShootyQ/savemhq/feature/business-gmail/scripts/deploy-business-mail.sh -o ~/deploy-business-mail.sh
bash ~/deploy-business-mail.sh YOUR_GOOGLE_WEB_CLIENT_ID
```

After an interrupted or failed attempt, download the latest helper again and resume the existing installed checkout without cloning, reinstalling or setting the secret again:

```sh
set +e
curl -fsSL https://raw.githubusercontent.com/ShootyQ/savemhq/feature/business-gmail/scripts/deploy-business-mail.sh -o ~/deploy-business-mail.sh
bash ~/deploy-business-mail.sh --resume
```

If no enabled secret version exists, the setup asks for the saved OAuth client secret at the Firebase prompt before launching deployment. It never prints or fetches that value. The helper starting is not proof that deployment finished. Inspect the persistent log after a minute, and share its final error or completion lines:

```sh
tail -n 80 ~/savemhq-mail-deploy.log
```

A later attempt preserves the previous log in a separate `savemhq-mail-previous.*.log` file. The source location and background process ID are saved in `~/savemhq-mail-last-dir.txt` and `~/savemhq-mail-deploy.pid`. Logging survives terminal/editor disconnects; it cannot keep the Cloud Shell VM running if Google stops the VM itself. Do not merge/publish until successful deployment and function status have been verified.

## Owner workflows

- **Manual invoices:** Email invoice appears in Accounting invoice rows and the portal's client/job invoice lists. The server normalizes portal mirrors to the original invoice so both screens share history. The owner reviews sender, one recipient, subject, body and the PDF before clicking Send. Changing the one-time recipient does not alter the customer record. Paid invoices can be manually sent as records; void/replaced invoices and jobs awaiting invoice replacement are blocked.
- **Statements:** Customer accounts offer Email statement and Email history. The Customer Center offers a reviewed batch of up to 25 selected statements. Missing addresses fail visibly before sending; no guessed recipients are used. Each message has one PDF attachment, no public document URL, tracking pixel or payment execution.
- **History:** Email shows draft, queued, sending, sent, failed, cancelled, needs-review and review-resolved states. Owner confirmation is labeled explicitly. Sent means Gmail returned a message ID, not that delivery or reading was verified. Refresh history to see asynchronous results. PDFs and immutable public document snapshots are retained privately with email history; cancelled/draft records are not silently deleted.
- **Resends:** Previous activity is shown and requires explicit confirmation. An uncertain result instructs the owner to check Gmail Sent. Confirming an existing sent message records that the owner verified it. Choosing a fresh resend explicitly resolves the uncertain old attempt as review-resolved, not as a fabricated Gmail success.
- **Settings:** Schedule days/hour, timezone, reminder ages, customer exclusions, and message templates are editable. Allowed template fields are `{customer}`, `{business}`, `{number}`, `{balance}`, `{dueDate}`. Settings edits are version checked. Schedule activation requires a fresh server recipient review, including names, email addresses and balances; changes invalidate that review.
- **Disconnect/revocation:** Disconnect removes server-held tokens, disables rules and cancels pending drafts/queued work. Revoked business approval blocks API access, PDF reads and sending. An in-flight message that Gmail has already accepted cannot be recalled. Removing this local connection does not revoke unrelated Desk grants in Google Account settings.

## Automation defaults and eligibility

Defaults are off; monthly day 1, local hour 9, reminder days 7 and 14. Timezone defaults to the existing business timezone or America/Chicago. Monthly days support 1–28; reminder ages support 1–4 distinct days from 1–365. Statements/reminders require active reviewed Accounting books. Portal invoice emailing can operate without activating Accounting.

The scheduler runs every 15 minutes and evaluates each business's local date/hour, including daylight-saving offsets. Monthly candidates run on the selected local day at/after the selected hour; missed previous days are not backfilled. Existing outstanding balances can appear in future monthly statements. Existing overdue invoices can enter the next reviewed reminder run, using only their latest eligible stage, not every missed stage. Monthly statements take precedence over reminders that day. A customer receives at most one automatic reminder/statement per local day; explicit manual invoice sends are separate intentional actions.

Only customers with a positive **net** balance after available deposits/credits receive automatic statements or reminders. Excluded/archived customers, missing/invalid email addresses, paid/void/replaced invoices and unresolved uncertain sends are skipped. Reminders consolidate eligible invoices into a current statement and remember stages by canonical invoice ID. Payments, credits, current addresses and sender connections are rechecked immediately before submission. Automatic messages refresh their PDF and balances; manual messages whose preview changed require review again. There is an unavoidable short interval between the final check and an external Gmail submission; email submission is not a financial transaction lock.

Issued-invoice triggers process committed new records only, after invoice automation was enabled. Reviewed opening invoices are excluded. Portal-derived accounting documents never trigger a second email. Replacement invoices receive a new source ID/number and therefore a separately labeled invoice; no historical invoice blast occurs on activation.

Gmail quotas and account policies still apply. A server-side per-business pacing reservation spaces submissions by at least one second; jobs wait at most 30 seconds inside a worker before being deferred to the pending sweep. Sender Functions run with five concurrent requests per instance, up to five instances. Explicit transient rejections use bounded retries (up to three attempts with 15-minute backoff). Ambiguous network/5xx responses or interrupted sending leases become needs-review and are never blindly retried. Gmail has no general idempotency key for `messages.send`; a stable Message-ID helps the owner inspect Sent but is not claimed to guarantee exactly-once delivery. Transactional canonical send locks also prevent two browser drafts or manual sending and invoice automation from racing past one another without an explicit resend confirmation. Transactional queue claims prevent simultaneous workers from submitting the same queued job. The worker sweep processes up to 100 pending jobs per status per scheduler run; live queued-job triggers handle normal immediate delivery.

## Data and access

`businessMailSettings/{uid}` contains nonsecret settings and the verified sender/connection identifier. Refresh/access tokens live in server-only `businessMailSecrets/{uid}`. Single-use, ten-minute OAuth state records live in server-only `businessMailOAuthStates`; callback completion rechecks approval and the settings version. Client ID/redirect are public configuration; the client secret is bound through Secret Manager. Application code does not log tokens, OAuth codes or customer document contents.

Server-only pacing reservations live at `businessMailRates/{uid}`. Server-only canonical send locks live under `businesses/{uid}/mailLocks`. Delivery records live at `businesses/{uid}/mailDeliveries/{id}`. Their snapshot is created on the server from allowed invoice/statement fields; client-supplied snapshots are never trusted. Private notes, costs, job allowances and unrelated contacts are excluded. Private PDF objects live at `businessMail/{uid}/{artifactId}/document.pdf`; only approved owners can read, and all client writes are denied. Each prepared/refreshed PDF uses a distinct artifact path, so a losing concurrent preview or expired worker cannot overwrite a retained sent document. Sending has no effect on paid flags, balances, journals or reconciliations.

The statement projection is mirrored between `functions/accounting/centers.js` and `js/accounting/centers.js` with a parity test. The server renderer uses PDFKit and no public browser or screenshot service. Current open-item statements are not reconstructed historical statements. Issued invoice details preserve their source snapshots while the recipient defaults to the current saved customer email.

## Validation

```sh
cd functions
npm run test:mail
npm run test:mail:browser
XDG_CONFIG_HOME=/tmp/mca-firebase-config FIREBASE_EMULATORS_PATH=/tmp/mca-emulators npm run test:mail:rules
npm run test:accounting
npm run test:accounting:browser
npm run test:business
npm run test:business:browser
```

The mail browser harness uses the real service, worker, finance service and PDF renderer; only Firebase/Google transports are replaced. Emulator checks cover Firestore/Storage ownership and immutability plus actual concurrent Firestore queue/worker transactions. All automated sends use fake Gmail responses; real sign-in/consent, production Google policies and mailbox delivery require the explicit owner pilot.

For rollback, first disable the new invoice triggers and mail schedule/worker or disconnect business mail, then restore a compatible frontend. Keep delivery history and PDFs. Do not retry needs-review records during rollback or turn a Gmail acceptance into a payment record.
