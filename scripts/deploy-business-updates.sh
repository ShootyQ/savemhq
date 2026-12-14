#!/usr/bin/env bash
# Run with bash, never source. Leaves deployment running if the Cloud Shell editor closes.
set -euo pipefail
trap 'printf "Business update setup stopped at line %s. Keep the error above for diagnosis.\n" "$LINENO" >&2' ERR
BUSINESS_UPDATE_RESUME=false
if [[ "${1:-}" == '--resume' ]]; then
  BUSINESS_UPDATE_RESUME=true
  shift
fi
BUSINESS_UPDATE_REF="${1:-}"
if [[ ! "$BUSINESS_UPDATE_REF" =~ ^[a-f0-9]{40}$ ]]; then
  printf 'Usage: bash deploy-business-updates.sh [--resume] FULL_REVIEWED_COMMIT_SHA\n' >&2
  exit 2
fi
BUSINESS_UPDATE_PID_FILE="$HOME/savemhq-business-updates-deploy.pid"
if [[ -f "$BUSINESS_UPDATE_PID_FILE" ]]; then
  BUSINESS_UPDATE_PID=$(cat "$BUSINESS_UPDATE_PID_FILE")
  if [[ "$BUSINESS_UPDATE_PID" =~ ^[0-9]+$ ]] && kill -0 "$BUSINESS_UPDATE_PID" 2>/dev/null; then
    BUSINESS_UPDATE_PROCESS=$(ps -p "$BUSINESS_UPDATE_PID" -o args= || true)
    if [[ "$BUSINESS_UPDATE_PROCESS" == *"/savemhq-business-updates."*"/run.sh "* ]]; then
      printf 'The previous deployment is still running. Check: tail -n 80 ~/savemhq-business-updates-deploy.log\n'
      exit 0
    fi
  fi
fi
# Metadata only: never fetch or print the OpenAI secret value.
AI_SECRET_VERSION=$(gcloud secrets versions list OPENAI_API_KEY --project=savemhq \
  --filter='state=ENABLED' --limit=1 --format='value(name)')
if [[ -z "$AI_SECRET_VERSION" ]]; then
  printf 'No enabled OPENAI_API_KEY version exists in savemhq. Stop here and arrange secure OpenAI key setup before deployment.\n' >&2
  exit 2
fi
BUSINESS_UPDATE_REUSE_DEPS=false
BUSINESS_UPDATE_OLD_LOCK=''
if [[ "$BUSINESS_UPDATE_RESUME" == true ]]; then
  BUSINESS_UPDATE_DIR=$(cat "$HOME/savemhq-business-updates-last-dir.txt")
  if [[ "$BUSINESS_UPDATE_DIR" != "$HOME"/savemhq-business-updates.* || ! -d "$BUSINESS_UPDATE_DIR/repo/.git" ]]; then
    printf 'The previous checkout is unavailable. Run this helper without --resume.\n' >&2
    exit 2
  fi
  BUSINESS_UPDATE_OLD_LOCK=$(git -C "$BUSINESS_UPDATE_DIR/repo" rev-parse HEAD:functions/package-lock.json HEAD:functions/package.json)
  printf 'Resuming the existing checkout in %s\n' "$BUSINESS_UPDATE_DIR"
else
  BUSINESS_UPDATE_DIR=$(mktemp -d "$HOME/savemhq-business-updates.XXXXXX")
  printf '%s\n' "$BUSINESS_UPDATE_DIR" > "$HOME/savemhq-business-updates-last-dir.txt"
  git init -q "$BUSINESS_UPDATE_DIR/repo"
  git -C "$BUSINESS_UPDATE_DIR/repo" remote add origin https://github.com/ShootyQ/savemhq.git
fi
BUSINESS_UPDATE_LOG="$HOME/savemhq-business-updates-deploy.log"
git -C "$BUSINESS_UPDATE_DIR/repo" fetch --depth 200 origin \
  refs/heads/main:refs/remotes/origin/main "$BUSINESS_UPDATE_REF"
git -C "$BUSINESS_UPDATE_DIR/repo" checkout --detach "$BUSINESS_UPDATE_REF"
# Prevent an old feature checkout from overwriting newer shared businessCommand code.
if ! git -C "$BUSINESS_UPDATE_DIR/repo" merge-base --is-ancestor origin/main HEAD; then
  printf 'This reviewed commit does not include current main. Update the feature branch before deploying shared functions.\n' >&2
  exit 2
fi
BUSINESS_UPDATE_NEW_LOCK=$(git -C "$BUSINESS_UPDATE_DIR/repo" rev-parse HEAD:functions/package-lock.json HEAD:functions/package.json)
if [[ "$BUSINESS_UPDATE_OLD_LOCK" == "$BUSINESS_UPDATE_NEW_LOCK" && -f "$BUSINESS_UPDATE_DIR/repo/functions/node_modules/firebase-tools/lib/bin/firebase.js" ]]; then
  BUSINESS_UPDATE_REUSE_DEPS=true
fi
node "$BUSINESS_UPDATE_DIR/repo/scripts/configure-business-deploy-env.cjs" "$BUSINESS_UPDATE_DIR/repo/functions"
if [[ -f "$BUSINESS_UPDATE_LOG" ]]; then
  BUSINESS_UPDATE_OLD_LOG=$(mktemp "$HOME/savemhq-business-updates-previous.XXXXXX.log")
  cp "$BUSINESS_UPDATE_LOG" "$BUSINESS_UPDATE_OLD_LOG"
fi
cat > "$BUSINESS_UPDATE_DIR/run.sh" <<'DEPLOY'
#!/usr/bin/env bash
set -euo pipefail
trap 'printf "\nBusiness deployment failed at line %s. Keep the frontend unpublished.\n" "$LINENO" >&2' ERR
BUSINESS_UPDATE_DIR="${1:?}"; BUSINESS_UPDATE_REF="${2:?}"
cd "$BUSINESS_UPDATE_DIR/repo/functions"
if [[ "${3:-false}" == true ]]; then
  printf 'Reusing installed dependencies; package and lockfile are unchanged.\n'
else
  npx --yes --package node@22 -- npm ci
fi
npx --yes --package node@22 -- node node_modules/firebase-tools/lib/bin/firebase.js \
  deploy --project savemhq --non-interactive \
  --only 'firestore:rules,functions:businessCommand,functions:businessEstimateAi,functions:businessPublicSchedule'
node - <<'CHECK'
(async () => {
  const response = await fetch('https://us-central1-savemhq.cloudfunctions.net/businessEstimateAi', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { action: 'capabilities' } }),
  });
  const body = await response.json();
  if (response.status !== 401 || body.error?.status !== 'UNAUTHENTICATED') throw new Error('Callable authentication verification failed');
  console.log('Verified AI callable rejects unauthenticated requests.');
  const schedule = await fetch('https://us-central1-savemhq.cloudfunctions.net/businessPublicSchedule', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: 'invalid' }),
  });
  const scheduleBody = await schedule.json();
  if (schedule.status !== 404 || scheduleBody.error !== 'Schedule unavailable. Ask the business for a current link.') throw new Error('Public schedule handler verification failed');
  console.log('Verified public schedule handler rejects invalid links.');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
CHECK
printf '\nBUSINESS_BACKEND_READY_FOR_FRONTEND %s\n' "$BUSINESS_UPDATE_REF"
printf 'Schedules and AI backend deployed together. AI grants and the platform switch were not enabled by this deploy.\n'
DEPLOY
nohup bash "$BUSINESS_UPDATE_DIR/run.sh" "$BUSINESS_UPDATE_DIR" "$BUSINESS_UPDATE_REF" "$BUSINESS_UPDATE_REUSE_DEPS" > "$BUSINESS_UPDATE_LOG" 2>&1 < /dev/null &
printf '%s\n' "$!" > "$HOME/savemhq-business-updates-deploy.pid"
printf '\nBusiness backend deployment started; completion is not yet verified.\n'
printf 'Check: tail -n 80 ~/savemhq-business-updates-deploy.log\n'
printf 'Wait for BUSINESS_BACKEND_READY_FOR_FRONTEND before merging the frontend.\n'
