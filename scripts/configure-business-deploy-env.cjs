"use strict";
// Restore only these public parameters. Never copy or query API keys / OAuth secrets.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const KEYS = [
  "BUSINESS_MAIL_GOOGLE_CLIENT_ID",
  "BUSINESS_MAIL_GOOGLE_REDIRECT_URI",
  "BUSINESS_ESTIMATE_AI_MODEL",
];
const CALLBACK =
  "https://us-central1-savemhq.cloudfunctions.net/businessMailGoogleCallback";
function readPublic(file) {
  if (!fs.existsSync(file)) return {};
  if (fs.lstatSync(file).isSymbolicLink())
    throw new Error("Refusing a symlinked deployment env file");
  const values = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*)$/.exec(line);
    if (!match || !KEYS.includes(match[1])) continue;
    let value = match[2].trim();
    const quoted = /^("(?:\\.|[^"\\])*"|'[^']*')\s*(?:#.*)?$/.exec(value);
    if (quoted) value = quoted[1];
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        throw new Error("Invalid quoting in a public deployment parameter");
      }
    } else if (value.startsWith("'") && value.endsWith("'"))
      value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, "").trim();
    values[match[1]] = value;
  }
  return values;
}
function runtimeParameters() {
  const result = JSON.parse(
    execFileSync(
      "gcloud",
      [
        "functions",
        "describe",
        "businessMailCommand",
        "--gen2",
        "--project=savemhq",
        "--region=us-central1",
        "--format=json(serviceConfig.environmentVariables.BUSINESS_MAIL_GOOGLE_CLIENT_ID,serviceConfig.environmentVariables.BUSINESS_MAIL_GOOGLE_REDIRECT_URI)",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000 },
    ),
  );
  const values = result.serviceConfig?.environmentVariables || {};
  return Object.fromEntries(
    KEYS.slice(0, 2)
      .filter((key) => typeof values[key] === "string")
      .map((key) => [key, values[key]]),
  );
}
function configure(functionsDir, homeDir, readRuntime = runtimeParameters) {
  const target = path.join(functionsDir, ".env.savemhq");
  const project = readPublic(target);
  const values = { ...readPublic(path.join(functionsDir, ".env")), ...project };
  if (
    !values.BUSINESS_MAIL_GOOGLE_CLIENT_ID ||
    !values.BUSINESS_MAIL_GOOGLE_REDIRECT_URI
  ) {
    let runtime = {};
    try {
      runtime = readRuntime();
    } catch {
      /* Try the existing successful Gmail checkout below. */
    }
    for (const key of KEYS.slice(0, 2))
      if (!values[key] && runtime[key]) values[key] = runtime[key];
  }
  if (
    !values.BUSINESS_MAIL_GOOGLE_CLIENT_ID ||
    !values.BUSINESS_MAIL_GOOGLE_REDIRECT_URI
  ) {
    const pointer = path.join(homeDir, "savemhq-mail-last-dir.txt");
    if (fs.existsSync(pointer)) {
      const savedDir = path.resolve(fs.readFileSync(pointer, "utf8").trim());
      if (
        !savedDir.startsWith(path.resolve(homeDir) + path.sep + "savemhq-mail.")
      )
        throw new Error(
          "Saved Gmail setup path is outside its expected home directory",
        );
      const saved = {
        ...readPublic(path.join(savedDir, "repo/functions/.env")),
        ...readPublic(path.join(savedDir, "repo/functions/.env.savemhq")),
      };
      for (const key of KEYS.slice(0, 2))
        if (!values[key] && saved[key]) values[key] = saved[key];
    }
  }
  values.BUSINESS_MAIL_GOOGLE_REDIRECT_URI ||= CALLBACK;
  values.BUSINESS_ESTIMATE_AI_MODEL ||= "gpt-5.4-mini";
  if (
    typeof values.BUSINESS_MAIL_GOOGLE_CLIENT_ID !== "string" ||
    !/^\d+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(
      values.BUSINESS_MAIL_GOOGLE_CLIENT_ID,
    )
  )
    throw new Error(
      "Could not recover a valid existing Gmail client ID. Keep this error for diagnosis; no secret values are needed.",
    );
  try {
    const uri = values.BUSINESS_MAIL_GOOGLE_REDIRECT_URI;
    const url = new URL(uri);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      /[\s\r\n]/.test(uri)
    )
      throw new Error();
  } catch {
    throw new Error("Existing Gmail callback must be a valid HTTPS URL");
  }
  if (
    typeof values.BUSINESS_ESTIMATE_AI_MODEL !== "string" ||
    !/^(?:[A-Za-z0-9][A-Za-z0-9._:-]{0,199})$/.test(
      values.BUSINESS_ESTIMATE_AI_MODEL,
    )
  )
    throw new Error("Invalid AI estimate model parameter");
  // Append only public settings absent/blank in the project file; leave other lines untouched.
  const additions = KEYS.filter((key) => !project[key]).map(
    (key) => `${key}=${JSON.stringify(values[key])}`,
  );
  if (additions.length) {
    const exists = fs.existsSync(target);
    const needsNewline =
      exists &&
      fs.statSync(target).size > 0 &&
      !fs.readFileSync(target, "utf8").endsWith("\n");
    fs.appendFileSync(
      target,
      (needsNewline ? "\n" : "") + additions.join("\n") + "\n",
      { mode: 0o600 },
    );
  }
  fs.chmodSync(target, 0o600);
  return { file: target, parameters: KEYS };
}
if (require.main === module) {
  try {
    const result = configure(
      path.resolve(process.argv[2] || "functions"),
      process.env.HOME,
    );
    console.log(
      "Prepared public deployment parameters in " +
        result.file +
        ": " +
        result.parameters.join(", "),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = { configure, readPublic, runtimeParameters, KEYS };
