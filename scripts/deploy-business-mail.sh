#!/usr/bin/env bash
# Run as a child process, never source into the interactive shell.
set -euo pipefail
trap 'printf "\nSetup stopped at line %s. Copy the error above; the terminal can remain open.\n" "$LINENO" >&2' ERR

MAIL_DEPLOY_LOG="$HOME/savemhq-mail-deploy.log"
if [[ "${1:-}" == '--resume' ]]; then
  MAIL_SOURCE_DIR=$(cat "$HOME/savemhq-mail-last-dir.txt")
  if [[ ! -f "$MAIL_SOURCE_DIR/repo/functions/.env.savemhq" || ! -f "$MAIL_SOURCE_DIR/repo/functions/node_modules/firebase-tools/lib/bin/firebase.js" ]]; then
    printf 'The previous setup is incomplete. Run this helper with your Google Web client ID first.\n' >&2
    exit 2
  fi
  printf 'Resuming the existing setup in %s\n' "$MAIL_SOURCE_DIR"
else
  MAIL_CLIENT_ID="${1:-}"
  if [[ ! "$MAIL_CLIENT_ID" =~ ^[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$ ]]; then
    printf 'Usage: bash deploy-business-mail.sh YOUR_GOOGLE_WEB_CLIENT_ID\nOr: bash deploy-business-mail.sh --resume\n' >&2
    exit 2
  fi
  MAIL_SOURCE_DIR=$(mktemp -d "$HOME/savemhq-mail.XXXXXX")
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
  # Query metadata only. Never read or print a secret value.
  MAIL_SECRET_VERSION=$(gcloud secrets versions list BUSINESS_MAIL_GOOGLE_CLIENT_SECRET \
    --project=savemhq --filter='state=ENABLED' --limit=1 --format='value(name)' 2>/dev/null || true)
  if [[ -z "$MAIL_SECRET_VERSION" ]]; then
    printf '\nPaste the saved OAuth client secret only at the Firebase prompt.\n'
    npx --yes --package node@22 -- node node_modules/firebase-tools/lib/bin/firebase.js \
      functions:secrets:set BUSINESS_MAIL_GOOGLE_CLIENT_SECRET --project savemhq
  else
    printf '\nAn enabled OAuth client-secret version exists; keeping it.\n'
  fi
fi

# The runner is saved beside the checkout so resume works without fetching or
# reinstalling the application or changing the saved secret.
cat > "$MAIL_SOURCE_DIR/run-business-mail-deploy.sh" <<'DEPLOY'
#!/usr/bin/env bash
set -euo pipefail
trap 'printf "\nDeployment stopped at line %s. Keep this log for diagnosis.\n" "$LINENO" >&2' ERR
MAIL_SOURCE_DIR="${1:?Missing source directory}"
cd "$MAIL_SOURCE_DIR/repo/functions"
mail_firebase() {
  npx --yes --package node@22 -- node \
    "$MAIL_SOURCE_DIR/repo/functions/node_modules/firebase-tools/lib/bin/firebase.js" "$@"
}
# No --force here: an unexpected index deletion must remain a visible error.
mail_firebase deploy --project savemhq --non-interactive \
  --only 'firestore:rules,firestore:indexes,storage'
# Firebase requires --force to acknowledge newly enabled failure retries.
# Scope it to the six new mail functions only, never all functions or indexes.
mail_firebase deploy --project savemhq --non-interactive --force \
  --only 'functions:businessMailCommand,functions:businessMailGoogleCallback,functions:businessMailDelivery,functions:businessMailPortalInvoice,functions:businessMailAccountingInvoice,functions:businessMailSchedule'
mail_firebase functions:list --project savemhq
DEPLOY

if [[ -f "$MAIL_DEPLOY_LOG" ]]; then
  MAIL_OLD_LOG=$(mktemp "$HOME/savemhq-mail-previous.XXXXXX.log")
  cp "$MAIL_DEPLOY_LOG" "$MAIL_OLD_LOG"
fi
nohup bash "$MAIL_SOURCE_DIR/run-business-mail-deploy.sh" "$MAIL_SOURCE_DIR" \
  > "$MAIL_DEPLOY_LOG" 2>&1 < /dev/null &
printf '%s\n' "$!" > "$HOME/savemhq-mail-deploy.pid"
printf '\nDeployment started in the background, not yet verified complete.\n'
printf 'Its output will remain at %s even if the editor terminal disappears.\n' "$MAIL_DEPLOY_LOG"
printf 'After about a minute, run: tail -n 80 ~/savemhq-mail-deploy.log\n'
