"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const {
  configure,
  readPublic,
  KEYS,
} = require("../../scripts/configure-business-deploy-env.cjs");
const { parseStrict } = require("firebase-tools/lib/functions/env");
const { resolveParams } = require("firebase-tools/lib/deploy/functions/params");
const CLIENT = "123456-testclient.apps.googleusercontent.com";
const CALLBACK =
  "https://us-central1-savemhq.cloudfunctions.net/businessMailGoogleCallback";
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "business-deploy-"));
  const dir = path.join(home, "checkout/functions");
  fs.mkdirSync(dir, { recursive: true });
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return { home, dir, target: path.join(dir, ".env.savemhq") };
}
const params = KEYS.map((name) => ({
  name,
  type: "string",
  default: name.includes("MODEL")
    ? "gpt-5.4-mini"
    : name.includes("REDIRECT")
      ? CALLBACK
      : "",
}));
test("reproduces Firebase non-interactive failure despite defaults, then resolves all three restored params", async (t) => {
  const f = fixture(t);
  await assert.rejects(
    resolveParams(params, { projectId: "savemhq" }, {}, true),
    /non-interactive mode/,
  );
  configure(f.dir, f.home, () => ({
    BUSINESS_MAIL_GOOGLE_CLIENT_ID: CLIENT,
    BUSINESS_MAIL_GOOGLE_REDIRECT_URI: CALLBACK,
  }));
  const env = parseStrict(fs.readFileSync(f.target, "utf8"));
  const result = await resolveParams(
    params,
    { projectId: "savemhq" },
    env,
    true,
  );
  assert.equal(result.BUSINESS_MAIL_GOOGLE_CLIENT_ID, CLIENT);
  assert.equal(result.BUSINESS_MAIL_GOOGLE_REDIRECT_URI, CALLBACK);
  assert.equal(result.BUSINESS_ESTIMATE_AI_MODEL, "gpt-5.4-mini");
});
test("keeps existing project values and unrelated lines, never rewrites the tracked base env", (t) => {
  const f = fixture(t);
  const base =
    "OPENAI_MODEL=existing-desk-model\nBUSINESS_MAIL_GOOGLE_CLIENT_ID=123456-base.apps.googleusercontent.com\n";
  fs.writeFileSync(path.join(f.dir, ".env"), base);
  const project = `# Keep this comment\nUNRELATED=keep\nBUSINESS_MAIL_GOOGLE_CLIENT_ID='${CLIENT}' # existing setting\nBUSINESS_MAIL_GOOGLE_REDIRECT_URI="${CALLBACK}" # existing callback\nBUSINESS_ESTIMATE_AI_MODEL=gpt-custom\n`;
  fs.writeFileSync(f.target, project);
  configure(f.dir, f.home, () => {
    throw Error("Should not need runtime metadata");
  });
  assert.equal(fs.readFileSync(f.target, "utf8"), project);
  assert.equal(fs.readFileSync(path.join(f.dir, ".env"), "utf8"), base);
  assert.equal(fs.statSync(f.target).mode & 0o777, 0o600);
});
test("recovers the saved successful Gmail setup when runtime metadata is unavailable, without copying secrets", (t) => {
  const f = fixture(t),
    saved = path.join(f.home, "savemhq-mail.saved");
  fs.mkdirSync(path.join(saved, "repo/functions"), { recursive: true });
  fs.writeFileSync(
    path.join(f.home, "savemhq-mail-last-dir.txt"),
    saved + "\n",
  );
  fs.writeFileSync(
    path.join(saved, "repo/functions/.env.savemhq"),
    `BUSINESS_MAIL_GOOGLE_CLIENT_ID=${CLIENT}\nBUSINESS_MAIL_GOOGLE_REDIRECT_URI=${CALLBACK}\nDO_NOT_COPY_PRIVATE_VALUE=fixture-only-secret\n`,
  );
  configure(f.dir, f.home, () => {
    throw Error("Permission denied");
  });
  const content = fs.readFileSync(f.target, "utf8");
  assert.equal(readPublic(f.target).BUSINESS_MAIL_GOOGLE_CLIENT_ID, CLIENT);
  assert.equal(content.includes("fixture-only-secret"), false);
  assert.equal(content.includes("DO_NOT_COPY"), false);
});
test("prefers deployed Gmail metadata over stale saved setup, preserves callback URL and is idempotent", (t) => {
  const f = fixture(t);
  const custom = "https://example.test/existing-gmail-callback";
  configure(f.dir, f.home, () => ({
    BUSINESS_MAIL_GOOGLE_CLIENT_ID: CLIENT,
    BUSINESS_MAIL_GOOGLE_REDIRECT_URI: custom,
  }));
  const original = fs.readFileSync(f.target, "utf8");
  configure(f.dir, f.home, () => {
    throw Error("No lookup expected");
  });
  assert.equal(fs.readFileSync(f.target, "utf8"), original);
  assert.equal(readPublic(f.target).BUSINESS_MAIL_GOOGLE_REDIRECT_URI, custom);
});
test("missing/invalid public values stop before modifying the target and never echo their contents", (t) => {
  const f = fixture(t);
  assert.throws(
    () => configure(f.dir, f.home, () => ({})),
    /Could not recover/,
  );
  assert.equal(fs.existsSync(f.target), false);
  fs.writeFileSync(
    f.target,
    'UNRELATED=keep\nBUSINESS_MAIL_GOOGLE_CLIENT_ID="invalid-private-fixture"\n',
  );
  const original = fs.readFileSync(f.target, "utf8");
  assert.throws(
    () => configure(f.dir, f.home, () => ({})),
    (error) =>
      !error.message.includes("invalid-private-fixture") &&
      /valid existing/.test(error.message),
  );
  assert.equal(fs.readFileSync(f.target, "utf8"), original);
});
test("symlinked env files and unexpected saved setup paths are rejected", (t) => {
  const f = fixture(t),
    other = path.join(f.home, "other");
  fs.writeFileSync(other, "UNRELATED=unchanged\n");
  fs.symlinkSync(other, f.target);
  assert.throws(() => configure(f.dir, f.home, () => ({})), /symlink/);
  assert.equal(fs.readFileSync(other, "utf8"), "UNRELATED=unchanged\n");
  fs.unlinkSync(f.target);
  fs.writeFileSync(
    path.join(f.home, "savemhq-mail-last-dir.txt"),
    path.join(f.home, "unexpected"),
  );
  assert.throws(
    () => configure(f.dir, f.home, () => ({})),
    /outside its expected/,
  );
});
test("public configuration validates callback/model and blank project values are replaced effectively", (t) => {
  const f = fixture(t);
  assert.throws(
    () =>
      configure(f.dir, f.home, () => ({
        BUSINESS_MAIL_GOOGLE_CLIENT_ID: CLIENT,
        BUSINESS_MAIL_GOOGLE_REDIRECT_URI: "http://unsafe.test/callback",
      })),
    /HTTPS/,
  );
  fs.writeFileSync(
    f.target,
    'BUSINESS_MAIL_GOOGLE_CLIENT_ID=""\nBUSINESS_ESTIMATE_AI_MODEL="bad model"\n',
  );
  assert.throws(
    () =>
      configure(f.dir, f.home, () => ({
        BUSINESS_MAIL_GOOGLE_CLIENT_ID: CLIENT,
      })),
    /model parameter/,
  );
  fs.writeFileSync(f.target, 'BUSINESS_MAIL_GOOGLE_CLIENT_ID=""\n');
  configure(f.dir, f.home, () => ({ BUSINESS_MAIL_GOOGLE_CLIENT_ID: CLIENT }));
  assert.equal(
    parseStrict(fs.readFileSync(f.target, "utf8"))
      .BUSINESS_MAIL_GOOGLE_CLIENT_ID,
    CLIENT,
  );
});
test("resume reuses the existing checkout/dependencies and prepares explicit env before background launch", async (t) => {
  const f = fixture(t),
    source = path.join(f.home, "savemhq-business-updates.existing"),
    repo = path.join(source, "repo"),
    functions = path.join(repo, "functions"),
    bin = path.join(f.home, "bin");
  for (const dir of [
    path.join(repo, ".git"),
    path.join(repo, "scripts"),
    path.join(functions, "node_modules/firebase-tools/lib/bin"),
    bin,
  ])
    fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(
    path.resolve(__dirname, "../../scripts/configure-business-deploy-env.cjs"),
    path.join(repo, "scripts/configure-business-deploy-env.cjs"),
  );
  fs.writeFileSync(
    path.join(functions, "node_modules/firebase-tools/lib/bin/firebase.js"),
    "",
  );
  fs.writeFileSync(
    path.join(f.home, "savemhq-business-updates-last-dir.txt"),
    source + "\n",
  );
  const stub = (name, body) =>
    fs.writeFileSync(path.join(bin, name), "#!/usr/bin/env bash\n" + body, {
      mode: 0o755,
    });
  stub(
    "git",
    'if [[ "$*" == *"rev-parse"* ]]; then printf "same-lock\\nsame-package\\n"; fi\n',
  );
  stub(
    "gcloud",
    `if [[ "$1" == secrets ]]; then printf 'projects/savemhq/secrets/OPENAI_API_KEY/versions/1\\n'; else printf '%s\\n' '{"serviceConfig":{"environmentVariables":{"BUSINESS_MAIL_GOOGLE_CLIENT_ID":"${CLIENT}","BUSINESS_MAIL_GOOGLE_REDIRECT_URI":"${CALLBACK}"}}}'; fi\n`,
  );
  stub("nohup", 'printf "%s\\n" "$@" > "$HOME/launch-args"\n');
  const ref = "a".repeat(40),
    result = spawnSync(
      "bash",
      [
        path.resolve(__dirname, "../../scripts/deploy-business-updates.sh"),
        "--resume",
        ref,
      ],
      {
        env: {
          ...process.env,
          HOME: f.home,
          PATH: bin + path.delimiter + process.env.PATH,
        },
        encoding: "utf8",
      },
    );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Resuming the existing checkout/);
  assert.equal(
    readPublic(path.join(functions, ".env.savemhq")).BUSINESS_ESTIMATE_AI_MODEL,
    "gpt-5.4-mini",
  );
  for (
    let i = 0;
    i < 100 && !fs.existsSync(path.join(f.home, "launch-args"));
    i++
  )
    await new Promise((r) => setTimeout(r, 10));
  const args = fs
    .readFileSync(path.join(f.home, "launch-args"), "utf8")
    .trim()
    .split("\n");
  assert.equal(args.at(-1), "true");
  assert.ok(args.includes(ref));
  assert.match(
    fs.readFileSync(path.join(source, "run.sh"), "utf8"),
    /Reusing installed dependencies/,
  );
  assert.equal(
    fs
      .readFileSync(
        path.join(f.home, "savemhq-business-updates-last-dir.txt"),
        "utf8",
      )
      .trim(),
    source,
  );
});
