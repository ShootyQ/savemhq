#!/usr/bin/env bash
# Run with bash; do not source. Keeps the deploy alive if Cloud Shell's editor closes.
set -euo pipefail
trap 'printf "Schedule setup stopped at line %s. Keep the error above for diagnosis.\n" "$LINENO" >&2' ERR
SCHEDULE_REF="${1:-}"
if [[ ! "$SCHEDULE_REF" =~ ^[a-f0-9]{40}$ ]]; then
  printf 'Usage: bash deploy-project-schedules.sh FULL_REVIEWED_COMMIT_SHA\n' >&2
  exit 2
fi
SCHEDULE_DIR=$(mktemp -d "$HOME/savemhq-schedules.XXXXXX")
SCHEDULE_LOG="$HOME/savemhq-schedules-deploy.log"
printf '%s\n' "$SCHEDULE_DIR" > "$HOME/savemhq-schedules-last-dir.txt"
git init -q "$SCHEDULE_DIR/repo"
git -C "$SCHEDULE_DIR/repo" remote add origin https://github.com/ShootyQ/savemhq.git
git -C "$SCHEDULE_DIR/repo" fetch --depth 1 origin "$SCHEDULE_REF"
git -C "$SCHEDULE_DIR/repo" checkout --detach FETCH_HEAD
if [[ -f "$SCHEDULE_LOG" ]]; then
  SCHEDULE_OLD_LOG=$(mktemp "$HOME/savemhq-schedules-previous.XXXXXX.log")
  cp "$SCHEDULE_LOG" "$SCHEDULE_OLD_LOG"
fi
cat > "$SCHEDULE_DIR/run.sh" <<'DEPLOY'
#!/usr/bin/env bash
set -euo pipefail
trap 'printf "\nSchedule deployment failed at line %s. Frontend must wait.\n" "$LINENO" >&2' ERR
SCHEDULE_DIR="${1:?}"; SCHEDULE_REF="${2:?}"
cd "$SCHEDULE_DIR/repo/functions"
npx --yes --package node@22 -- npm ci
# Scope deployment to schedule dependencies. Existing Gmail/OAuth setup is untouched.
npx --yes --package node@22 -- node node_modules/firebase-tools/lib/bin/firebase.js \
  deploy --project savemhq --non-interactive \
  --only 'firestore:rules,functions:businessCommand,functions:businessPublicSchedule'
# A missing token must reach our handler and return its generic unavailable JSON.
node - <<'CHECK'
(async () => {
  const response = await fetch('https://us-central1-savemhq.cloudfunctions.net/businessPublicSchedule', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'invalid' }),
  });
  const body = await response.json();
  if (response.status !== 404 || body.error !== 'Schedule unavailable. Ask the business for a current link.') throw new Error('Public endpoint verification failed');
  console.log('Verified public schedule handler and invalid-token rejection.');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
CHECK
printf '\nBACKEND_READY_FOR_FRONTEND %s\n' "$SCHEDULE_REF"
DEPLOY
nohup bash "$SCHEDULE_DIR/run.sh" "$SCHEDULE_DIR" "$SCHEDULE_REF" > "$SCHEDULE_LOG" 2>&1 < /dev/null &
printf '%s\n' "$!" > "$HOME/savemhq-schedules-deploy.pid"
printf '\nSchedule backend deployment started; completion is not yet verified.\n'
printf 'Logs survive editor closure: tail -n 80 ~/savemhq-schedules-deploy.log\n'
printf 'Wait for BACKEND_READY_FOR_FRONTEND before publishing the frontend.\n'
