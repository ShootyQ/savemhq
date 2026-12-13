"use strict";
const crypto = require("node:crypto");
const hash = (v) =>
  crypto
    .createHash("sha256")
    .update(typeof v === "string" ? v : JSON.stringify(v))
    .digest("hex");
const clean = (v, max = 2000) =>
  String(v ?? "")
    .trim()
    .slice(0, max);
const email = (v) => {
  const s = clean(v, 254);
  if (!/^[^\s<>@,;\r\n]+@[^\s<>@,;\r\n]+\.[^\s<>@,;\r\n]+$/.test(s))
    throw Error("Enter one valid email address.");
  return s;
};
const id = (v) => {
  if (!/^[\w-]{1,150}$/.test(String(v || "")))
    throw Error("Invalid record reference.");
  return v;
};
const defaults = () => ({
  connected: false,
  sender: "",
  connectionId: "",
  version: 0,
  autoInvoices: false,
  monthly: false,
  reminders: false,
  monthlyDay: 1,
  hour: 9,
  reminderDays: [7, 14],
  timezone: "America/Chicago",
  excluded: [],
  invoiceSubject: "Invoice {number} from {business}",
  invoiceBody:
    "Hello {customer},\n\nYour invoice is attached. Current invoice balance: {balance}.\n\nThank you,\n{business}",
  statementSubject: "Your statement from {business}",
  statementBody:
    "Hello {customer},\n\nYour current statement is attached. Net amount due after available credits/deposits: {balance}.\n\nThank you,\n{business}",
  reminderSubject: "Payment reminder from {business}",
  reminderBody:
    "Hello {customer},\n\nOur records show an overdue balance. Your current statement is attached, including payments and available credits. Please contact us if you have a question.\n\nThank you,\n{business}",
});
function settings(input, old) {
  const s = { ...defaults(), ...old };
  for (const k of ["autoInvoices", "monthly", "reminders"])
    s[k] = input[k] === true;
  for (const [k, min, max] of [
    ["monthlyDay", 1, 28],
    ["hour", 0, 23],
  ]) {
    const v = Number(input[k] ?? s[k]);
    if (!Number.isInteger(v) || v < min || v > max)
      throw Error("Invalid email schedule.");
    s[k] = v;
  }
  s.timezone = clean(input.timezone || s.timezone, 80);
  try {
    new Intl.DateTimeFormat("en", { timeZone: s.timezone });
  } catch {
    throw Error("Choose a valid business timezone.");
  }
  const days = input.reminderDays ?? s.reminderDays;
  if (
    !Array.isArray(days) ||
    !days.length ||
    days.length > 4 ||
    days.some((d) => !Number.isInteger(d) || d < 1 || d > 365)
  )
    throw Error("Enter 1–4 reminder days between 1 and 365.");
  s.reminderDays = [...new Set(days)].sort((a, b) => a - b);
  s.excluded = [...new Set((input.excluded ?? s.excluded).map(id))];
  if (s.excluded.length > 1000) throw Error("Too many customer exclusions.");
  for (const k of [
    "invoiceSubject",
    "invoiceBody",
    "statementSubject",
    "statementBody",
    "reminderSubject",
    "reminderBody",
  ]) {
    s[k] = clean(input[k] ?? s[k], k.endsWith("Subject") ? 200 : 4000);
    if (!s[k] || (k.endsWith("Subject") && /[\r\n]/.test(s[k])))
      throw Error("Enter a valid subject and message.");
    if (
      [...s[k].matchAll(/\{([^}]+)\}/g)].some(
        (m) =>
          !["customer", "business", "number", "balance", "dueDate"].includes(
            m[1],
          ),
      )
    )
      throw Error("Use only the documented template fields.");
  }
  return s;
}
const template = (v, vars) =>
  v.replace(
    /\{(customer|business|number|balance|dueDate)\}/g,
    (_, k) => vars[k] || "",
  );
function local(now, zone) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value]),
  );
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
function overdueStage(d, day, days) {
  const n = Math.floor((Date.parse(day) - Date.parse(d.dueDate)) / 86400000);
  return [...days].reverse().find((v) => n >= v) || 0;
}
function mime({ sender, business, to, subject, body, id: deliveryId, pdf }) {
  for (const v of [sender, to]) email(v);
  if (/[\r\n]/.test(subject)) throw Error("Invalid email subject.");
  const b = "savemhq-" + deliveryId;
  const enc = (v) => "=?UTF-8?B?" + Buffer.from(v).toString("base64") + "?=";
  return Buffer.from(
    [
      `From: ${enc(clean(business, 120))} <${sender}>`,
      `To: ${to}`,
      `Subject: ${enc(subject)}`,
      `Message-ID: <${deliveryId}@savemhq.com>`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/mixed; boundary="${b}"`,
      "",
      `--${b}`,
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(body)
        .toString("base64")
        .match(/.{1,76}/g)
        .join("\r\n"),
      `--${b}`,
      'Content-Type: application/pdf; name="document.pdf"',
      'Content-Disposition: attachment; filename="document.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      pdf
        .toString("base64")
        .match(/.{1,76}/g)
        .join("\r\n"),
      `--${b}--`,
      "",
    ].join("\r\n"),
  ).toString("base64url");
}
module.exports = {
  hash,
  clean,
  email,
  id,
  defaults,
  settings,
  template,
  local,
  overdueStage,
  mime,
};
