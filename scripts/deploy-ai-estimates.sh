#!/usr/bin/env bash
# Run with bash, never source. Leaves deployment running if the Cloud Shell editor closes.
set -euo pipefail
trap 'printf "AI setup stopped at line %s. Keep the error above for diagnosis.\n" "$LINENO" >&2' ERR
AI_ESTIMATE_REF="${1:-}"
if [[ ! "$AI_ESTIMATE_REF" =~ ^[a-f0-9]{40}$ ]]; then
  printf 'Usage: bash deploy-ai-estimates.sh FULL_REVIEWED_COMMIT_SHA\n' >&2
  exit 2
fi
# Metadata only: never fetch or print the OpenAI secret value.
AI_SECRET_VERSION=$(gcloud secrets versions list OPENAI_API_KEY --project=savemhq \
  --filter='state=ENABLED' --limit=1 --format='value(name)')
if [[ -z "$AI_SECRET_VERSION" ]]; then
  printf 'No enabled OPENAI_API_KEY version exists in savemhq. Stop here and arrange secure OpenAI key setup before deployment.\n' >&2
  exit 2
fi
AI_ESTIMATE_DIR=$(mktemp -d "$HOME/savemhq-estimate-ai.XXXXXX")
AI_ESTIMATE_LOG="$HOME/savemhq-estimate-ai-deploy.log"
printf '%s\n' "$AI_ESTIMATE_DIR" > "$HOME/savemhq-estimate-ai-last-dir.txt"
git init -q "$AI_ESTIMATE_DIR/repo"
git -C "$AI_ESTIMATE_DIR/repo" remote add origin https://github.com/ShootyQ/savemhq.git
git -C "$AI_ESTIMATE_DIR/repo" fetch --depth 200 origin \
  refs/heads/main:refs/remotes/origin/main "$AI_ESTIMATE_REF"
git -C "$AI_ESTIMATE_DIR/repo" checkout --detach "$AI_ESTIMATE_REF"
# Prevent an old feature checkout from overwriting newer shared businessCommand code.
if ! git -C "$AI_ESTIMATE_DIR/repo" merge-base --is-ancestor origin/main HEAD; then
  printf 'This reviewed commit does not include current main. Update the feature branch before deploying shared functions.\n' >&2
  exit 2
fi
if [[ -f "$AI_ESTIMATE_LOG" ]]; then
  AI_ESTIMATE_OLD_LOG=$(mktemp "$HOME/savemhq-estimate-ai-previous.XXXXXX.log")
  cp "$AI_ESTIMATE_LOG" "$AI_ESTIMATE_OLD_LOG"
fi
cat > "$AI_ESTIMATE_DIR/run.sh" <<'DEPLOY'
#!/usr/bin/env bash
set -euo pipefail
trap 'printf "\nAI estimate deployment failed at line %s. Keep the frontend unpublished.\n" "$LINENO" >&2' ERR
AI_ESTIMATE_DIR="${1:?}"; AI_ESTIMATE_REF="${2:?}"
cd "$AI_ESTIMATE_DIR/repo/functions"
npx --yes --package node@22 -- npm ci
npx --yes --package node@22 -- node node_modules/firebase-tools/lib/bin/firebase.js \
  deploy --project savemhq --non-interactive \
  --only 'firestore:rules,functions:businessCommand,functions:businessEstimateAi'
node - <<'CHECK'
(async () => {
  const response = await fetch('https://us-central1-savemhq.cloudfunctions.net/businessEstimateAi', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: { action: 'capabilities' } }),
  });
  const body = await response.json();
  if (response.status !== 401 || body.error?.status !== 'UNAUTHENTICATED') throw new Error('Callable authentication verification failed');
  console.log('Verified AI callable rejects unauthenticated requests.');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
CHECK
printf '\nAI_BACKEND_READY_FOR_FRONTEND %s\n' "$AI_ESTIMATE_REF"
printf 'No add-on grants or platform switch were enabled by this deploy.\n'
DEPLOY
nohup bash "$AI_ESTIMATE_DIR/run.sh" "$AI_ESTIMATE_DIR" "$AI_ESTIMATE_REF" > "$AI_ESTIMATE_LOG" 2>&1 < /dev/null &
printf '%s\n' "$!" > "$HOME/savemhq-estimate-ai-deploy.pid"
printf '\nAI estimate backend deployment started; completion is not yet verified.\n'
printf 'Check: tail -n 80 ~/savemhq-estimate-ai-deploy.log\n'
printf 'Wait for AI_BACKEND_READY_FOR_FRONTEND before merging the frontend.\n'
