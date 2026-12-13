#!/usr/bin/env bash
# Run with bash as a child process, never source into the interactive shell.
set -euo pipefail

MAIL_CLIENT_ID="${1:-}"
if [[ ! "$MAIL_CLIENT_ID" =~ ^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$ ]]; then
  printf 'Usage: bash deploy-business-mail.sh YOUR_GOOGLE_WEB_CLIENT_ID\n' >&2
  exit 2
fi
trap 'printf "\nSetup stopped at line %s. The terminal can remain open; copy the error above.\n" "$LINENO" >&2' ERR

MAIL_SOURCE_DIR=$(mktemp -d "$HOME/savemhq-mail.XXXXXX")
MAIL_DEPLOY_LOG="$HOME/savemhq-mail-deploy.log"
printf '%s\n' "$MAIL_SOURCE_DIR" > "$HOME/savemhq-mail-last-dir.txt"
printf 'Preparing source in %s\n' "$MAIL_SOURCE_DIR"
git clone --branch feature/business-gmail --single-branch \
  https://github.com/ShootyQ/savemhq.git "$MAIL_SOURCE_DIR/repo"
cd "$MAIL_SOURCE_DIR/repo/functions"
npx --yes --package node@22 -- npm ci
printf '%s\n' \
  "BUSINESS_MAIL_GOOGLE_CLIENT_ID=$MAIL_CLIENT_ID" \
  'BUSINESS_MAIL_GOOGLE_REDIRECT_URI=https://us-central1-savemhq.cloudfunctions.net/businessMailGoogleCallback' \
  > .env.savemhq

firebase_mail() {
  npx --yes --package node@22 -- node \
    "$MAIL_SOURCE_DIR/repo/functions/node_modules/firebase-tools/lib/bin/firebase.js" "$@"
}
# Query version metadata only. Never read or print the secret value.
MAIL_SECRET_VERSION=$(gcloud secrets versions list BUSINESS_MAIL_GOOGLE_CLIENT_SECRET \
  --project=savemhq --filter='state=ENABLED' --limit=1 --format='value(name)' 2>/dev/null || true)
if [[ -z "$MAIL_SECRET_VERSION" ]]; then
  printf '\nNo enabled client-secret version found. Paste the saved OAuth client secret only at the Firebase prompt.\n'
  firebase_mail functions:secrets:set BUSINESS_MAIL_GOOGLE_CLIENT_SECRET --project savemhq
else
  printf '\nAn enabled OAuth client-secret version exists; keeping it.\n'
fi

# Preserve an earlier attempt before starting the new log.
if [[ -f "$MAIL_DEPLOY_LOG" ]]; then
  MAIL_OLD_LOG=$(mktemp "$HOME/savemhq-mail-previous.XXXXXX.log")
  cp "$MAIL_DEPLOY_LOG" "$MAIL_OLD_LOG"
fi
# Non-interactive mode reports confirmation requirements as errors. Do not use
# --force: unrelated index/function deletions must not be approved blindly.
nohup npx --yes --package node@22 -- node \
  "$MAIL_SOURCE_DIR/repo/functions/node_modules/firebase-tools/lib/bin/firebase.js" \
  deploy --project savemhq --non-interactive \
  --only 'firestore:rules,firestore:indexes,storage,functions:businessMailCommand,functions:businessMailGoogleCallback,functions:businessMailDelivery,functions:businessMailPortalInvoice,functions:businessMailAccountingInvoice,functions:businessMailSchedule' \
  > "$MAIL_DEPLOY_LOG" 2>&1 < /dev/null &
printf '%s\n' "$!" > "$HOME/savemhq-mail-deploy.pid"
printf '\nDeployment started in the background, not yet verified complete.\n'
printf 'Its output will remain at %s even if the editor terminal disappears.\n' "$MAIL_DEPLOY_LOG"
printf 'After about a minute, run: tail -n 60 ~/savemhq-mail-deploy.log\n'
