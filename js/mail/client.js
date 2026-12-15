import { command } from "./api.js?v=books-2";
const e = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
let pendingSettings = null;
let epoch = 0,
  dialog = null,
  drafts = [],
  busy = false,
  urls = [],
  currentHistory = [],
  settings = null,
  mount = null,
  customers = [];
const button = (text, attr) =>
  `<button type="button" class="secondary" ${attr}>${e(text)}</button>`;
const field = (name, label, value = "", type = "text") =>
  `<label>${e(label)}<input name="${name}" type="${type}" value="${e(value)}" required></label>`;
const area = (name, label, value) =>
  `<label class="wide">${e(label)}<textarea name="${name}" rows="5" required>${e(value)}</textarea></label>`;
const check = (name, label, value) =>
  `<label class="mail-check"><input name="${name}" type="checkbox" ${value ? "checked" : ""}>${e(label)}</label>`;
function clear() {
  epoch++;
  pendingSettings = null;
  busy = false;
  drafts = [];
  currentHistory = [];
  settings = null;
  mount = null;
  customers = [];
  if (dialog) {
    dialog.close();
    dialog.remove();
    dialog = null;
  }
  for (const u of urls) URL.revokeObjectURL(u);
  urls = [];
}
function message(text, error = false) {
  const target = dialog?.open
    ? dialog.querySelector("[data-mail-message]")
    : mount?.querySelector("[data-mail-message]");
  if (target) {
    target.textContent = text;
    target.className = error ? "error" : "help";
  }
}
function modal(title) {
  if (dialog) {
    dialog.remove();
  }
  dialog = document.createElement("dialog");
  dialog.className = "mail-dialog";
  dialog.innerHTML = `<header><h2>${e(title)}</h2>${button("Close", "data-mail-close")}</header><p data-mail-message role="status">Loading…</p><div data-mail-body></div><footer data-mail-footer></footer>`;
  document.body.append(dialog);
  dialog.addEventListener("cancel", (event) => {
    if (busy) event.preventDefault();
  });
  dialog.showModal();
  return dialog;
}
function pdfUrl(base64) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
    url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  urls.push(url);
  return url;
}
function displayDrafts() {
  const body = dialog.querySelector("[data-mail-body]");
  body.innerHTML = drafts
    .map(
      (d, i) =>
        `<section class="mail-draft"><h3>${e(d.customerName || "Customer")} · ${e(d.label || "Document")}</h3><p>From: ${e(d.sender)}</p>${field("mailTo" + i, "To", d.to, "email")}${field("mailSubject" + i, "Subject", d.subject)}${area("mailBody" + i, "Message", d.body)}<p><a href="${pdfUrl(d.pdfBase64)}" target="_blank" rel="noopener">Preview attached PDF</a></p>${d.recent.length ? `<p class="warning">Previous email activity: ${d.recent.map((r) => e(r.status + " · " + r.at)).join(", ")}. Check Gmail Sent before resending an uncertain message.</p>` : ""}</section>`,
    )
    .join("");
  dialog.querySelector("[data-mail-footer]").innerHTML =
    (drafts.some((d) => d.recent.length)
      ? check(
          "mailConfirmResend",
          "I reviewed the previous activity and intend to send again.",
          false,
        )
      : "") +
    button(
      drafts.length > 1 ? "Send selected emails" : "Send email",
      "data-mail-send",
    );
  message(
    "Review each recipient and attachment before sending. No payment is taken.",
  );
}
async function prepare(pointers, resendId) {
  const g = epoch;
  modal(resendId ? "Review resend" : "Review email");
  drafts = [];
  try {
    for (const pointer of pointers) {
      const d = resendId
        ? await command("resend", { deliveryId: resendId })
        : await command("preview", { pointer });
      if (g !== epoch) return;
      drafts.push(d);
    }
    displayDrafts();
  } catch (error) {
    if (g === epoch) message(error.message, true);
  }
}
async function send() {
  if (busy) return;
  const confirmResend =
    dialog.querySelector('[name="mailConfirmResend"]')?.checked || false;
  if (drafts.some((d) => d.recent.length) && !confirmResend) {
    message("Confirm that you reviewed the previous sending activity.", true);
    return;
  }
  const payloads = drafts.map((d, i) => ({
    deliveryId: d.deliveryId,
    to: dialog.querySelector(`[name="mailTo${i}"]`).value,
    subject: dialog.querySelector(`[name="mailSubject${i}"]`).value,
    body: dialog.querySelector(`[name="mailBody${i}"]`).value,
    confirmResend,
  }));
  for (const input of dialog.querySelectorAll("input,textarea"))
    if (!input.reportValidity()) return;
  busy = true;
  dialog.querySelector("[data-mail-body]").inert = true;
  const g = epoch;
  let count = 0;
  try {
    for (const p of payloads) {
      await command("queue", p);
      if (g !== epoch) return;
      count++;
    }
    message(
      `${count} email${count === 1 ? "" : "s"} queued. Check Email history for Sent or Needs review.`,
    );
    dialog.querySelector("[data-mail-footer]").innerHTML = button(
      "Close",
      "data-mail-close",
    );
  } catch (error) {
    if (g === epoch)
      message(
        `${count} queued. ${error.message} Your remaining entries are still here.`,
        true,
      );
  } finally {
    if (g === epoch) {
      busy = false;
      dialog.querySelector("[data-mail-body]").inert = false;
    }
  }
}
function settingsInput() {
  const f = mount.querySelector("[data-mail-settings]"),
    v = (name) => f.elements.namedItem(name).value;
  const p = {
    version: settings.version,
    monthlyDay: Number(v("monthlyDay")),
    hour: Number(v("hour")),
    timezone: v("timezone"),
    reminderDays: v("reminderDays")
      .split(",")
      .map((s) => Number(s.trim())),
    excluded: [...f.querySelectorAll('[name="excluded"]:checked')].map(
      (x) => x.value,
    ),
  };
  for (const k of ["autoInvoices", "monthly", "reminders"])
    p[k] = f.elements.namedItem(k).checked;
  for (const k of [
    "invoiceSubject",
    "invoiceBody",
    "statementSubject",
    "statementBody",
    "reminderSubject",
    "reminderBody",
  ])
    p[k] = v(k);
  return p;
}
async function saveSettings() {
  if (busy) return;
  const f = mount.querySelector("[data-mail-settings]");
  if (!f.reportValidity()) return;
  const p = settingsInput(),
    g = epoch;
  busy = true;
  try {
    const review = await command("scheduleReview", p);
    if (g !== epoch) return;
    const enables = ["autoInvoices", "monthly", "reminders"].some(
      (k) => p[k] && !settings[k],
    );
    if (enables) {
      pendingSettings = { ...p, reviewToken: review.reviewToken };
      modal("Review automation recipients");
      dialog.querySelector("[data-mail-body]").innerHTML =
        `<p>${review.monthlyCustomers} customers have a net amount due; ${review.overdueCustomers} currently qualify for overdue reminders.</p><p>Monthly day ${review.monthlyDay}, sending hour ${e(review.nextLocalTime)} (${e(review.timezone)}). Reminder ages: ${review.reminderDays.join(", ")} days.</p><p>Invoice automation sends newly issued invoices only. There is no historical invoice blast. Monthly statements and overdue reminders use the customer balances below, rechecked at sending.</p><div class="scroll-table"><table><thead><tr><th>Customer</th><th>Email</th><th>Net amount due</th><th>Reminder eligible now</th></tr></thead><tbody>${review.recipients.map((c) => `<tr><td>${e(c.name)}</td><td>${e(c.email)}</td><td>${(c.netBalance / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })}</td><td>${c.reminderEligible ? "Yes" : "No"}</td></tr>`).join("") || '<tr><td colspan="4">No current recipients with a net amount due.</td></tr>'}</tbody></table></div>`;
      dialog.querySelector("[data-mail-footer]").innerHTML = button(
        "Enable reviewed rules",
        "data-mail-enable",
      );
      message(
        "Review the selected settings and recipients, then enable the rules.",
      );
    } else {
      await command("saveSettings", { ...p, reviewToken: review.reviewToken });
      if (g === epoch) {
        await renderSettings(mount, customers);
        message("Email settings saved.");
      }
    }
  } catch (error) {
    if (g === epoch)
      message(error.message + " Your entries are still here.", true);
  } finally {
    if (g === epoch) busy = false;
  }
}
async function applySettings() {
  if (busy || !pendingSettings) return;
  busy = true;
  const g = epoch;
  try {
    await command("saveSettings", pendingSettings);
    if (g !== epoch) return;
    pendingSettings = null;
    dialog.close();
    await renderSettings(mount, customers);
    message("Email settings saved.");
  } catch (error) {
    if (g === epoch)
      message(
        error.message +
          " Close this review and review settings again if the recipients changed.",
        true,
      );
  } finally {
    if (g === epoch) busy = false;
  }
}
function historyHtml(rows) {
  return `<div class="scroll-table mail-history"><table><thead><tr><th>Created / sent</th><th>Recipient / subject</th><th>Document</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows.map((d) => `<tr><td>${e(d.sentAt || d.createdAt)}</td><td>${e(d.to)}<br>${e(d.subject)}</td><td>${e(d.label || "Document")}</td><td><strong>${e(d.status)}</strong>${d.error ? `<small>${e(d.error)}</small>` : ""}${d.confirmation ? `<small>${e(d.confirmation)}</small>` : ""}</td><td>${d.status === "needs-review" ? button("I checked Gmail Sent; it was sent", `data-mail-confirm="${d.id}"`) : ""}${["draft", "queued"].includes(d.status) ? button("Cancel", `data-mail-cancel="${d.id}"`) : ""}${d.pointer?.type !== "test" ? button("Review resend", `data-mail-resend="${d.id}"`) : ""}${button("PDF", `data-mail-download="${d.id}"`)}</td></tr>`).join("") || '<tr><td colspan="5">No email activity yet.</td></tr>'}</tbody></table></div>`;
}
async function history(customerId, pointer) {
  const g = epoch;
  modal("Email history");
  try {
    const result = await command("state");
    if (g !== epoch) return;
    currentHistory = result.deliveries.filter((d) =>
      customerId
        ? d.customerId === customerId
        : !pointer || d.canonical === pointer,
    );
    dialog.querySelector("[data-mail-body]").innerHTML =
      historyHtml(currentHistory);
    message(
      "Sent means Gmail accepted the message. Delivery and reading are not tracked.",
    );
  } catch (error) {
    if (g === epoch) message(error.message, true);
  }
}
async function renderSettings(container, clientList = []) {
  mount = container;
  customers = clientList;
  const g = epoch;
  container.innerHTML =
    '<section class="panel mail-settings"><h2>Gmail & customer emails</h2><p data-mail-message role="status">Loading email settings…</p></section>';
  try {
    const result = await command("state");
    if (g !== epoch || !container.isConnected) return;
    settings = result.settings;
    currentHistory = result.deliveries;
    const s = settings;
    container.innerHTML = `<section class="panel mail-settings"><h2>Gmail & customer emails</h2><p data-mail-message role="status"></p><p>${s.connected ? "Connected sender: <strong>" + e(s.sender) + "</strong>" : s.reconnectRequired ? "Reconnect Gmail to resume sending." : "No Gmail mailbox connected. Automation is off until enabled."}</p><p class="help">Only Gmail sending access is requested. Your Desk inbox-reading connection is separate.</p>${result.configured ? button(s.connected ? "Connect a different Gmail" : "Connect Gmail", "data-mail-connect") : '<p class="warning">Business email OAuth must be configured on the server before connecting.</p>'}${s.connected ? button("Disconnect", "data-mail-disconnect") + button("Send test to connected mailbox", "data-mail-test") : ""}<form data-mail-settings><h3>Automation</h3><p class="help">Statements and overdue reminders require active, reviewed Accounting books.</p>${check("autoInvoices", "Email new invoices automatically (including revised replacements)", s.autoInvoices)}${check("monthly", "Email monthly statements to customers with a net amount due", s.monthly)}${check("reminders", "Send overdue reminders at the selected ages", s.reminders)}<div class="fields">${field("monthlyDay", "Monthly day (1–28)", s.monthlyDay, "number")}${field("hour", "Local sending hour (0–23)", s.hour, "number")}${field("timezone", "Business timezone", s.timezone)}${field("reminderDays", "Days overdue, separated by commas", s.reminderDays.join(", "))}</div><h3>Customer exclusions</h3><p>Excluded customers can still be emailed manually.</p><div class="mail-exclusions">${customers.map((c) => `<label class="mail-check"><input type="checkbox" name="excluded" value="${e(c.id)}" ${s.excluded.includes(c.id) ? "checked" : ""}>${e(c.name)}</label>`).join("") || "<p>Add customers in the Customer Center.</p>"}</div><details><summary>Email templates</summary><p>Fields: {customer}, {business}, {number}, {balance}, {dueDate}.</p>${["invoice", "statement", "reminder"].map((t) => field(t + "Subject", t + " subject", s[t + "Subject"]) + area(t + "Body", t + " message", s[t + "Body"])).join("")}</details>${button("Review and save settings", "data-mail-save")}</form></section><section class="panel"><h2>Email history</h2>${button("Refresh history", "data-mail-refresh")}<p class="help">Sent means Gmail accepted the message. Messages can also be checked in the connected mailbox’s Sent folder.</p>${historyHtml(currentHistory)}</section>`;
  } catch (error) {
    if (g === epoch && container.isConnected)
      container.innerHTML = `<section class="panel"><h2>Gmail & customer emails</h2><p data-mail-message class="error">${e(error.message)}</p><p>The business email backend may need deployment.</p></section>`;
  }
}
document.addEventListener("submit", (event) => {
  if (event.target.matches("[data-mail-settings]")) {
    event.preventDefault();
    saveSettings();
  }
});
document.addEventListener("click", async (event) => {
  const target = event.target.closest("button");
  if (!target) return;
  const d = target.dataset,
    g = epoch;
  try {
    if (d.mailClose !== undefined && !busy) {
      dialog.close();
      return;
    }
    if (busy) return;
    if (d.mailInvoice) {
      await prepare([
        { type: "invoice", source: d.mailSource, id: d.mailInvoice },
      ]);
      return;
    }
    if (d.mailStatement) {
      await prepare([{ type: "statement", customerId: d.mailStatement }]);
      return;
    }
    if (d.mailBatch !== undefined) {
      const ids = [
        ...document.querySelectorAll("[data-mail-select]:checked"),
      ].map((el) => el.dataset.mailSelect);
      if (!ids.length) {
        alert("Select customers to email.");
        return;
      }
      if (ids.length > 25) {
        alert("Review up to 25 statements per batch.");
        return;
      }
      await prepare(
        ids.map((customerId) => ({ type: "statement", customerId })),
      );
      return;
    }
    if (d.mailCustomerHistory) {
      await history(d.mailCustomerHistory);
      return;
    }
    if (d.mailInvoiceHistory) {
      await history(null, d.mailInvoiceHistory);
      return;
    }
    if (d.mailSend !== undefined) {
      await send();
      return;
    }
    if (d.mailEnable !== undefined) {
      await applySettings();
      return;
    }
    if (d.mailSave !== undefined) {
      await saveSettings();
      return;
    }
    if (d.mailRefresh !== undefined) {
      await renderSettings(mount, customers);
      return;
    }
    if (d.mailConnect !== undefined) {
      const r = await command("connect");
      if (g !== epoch) return;
      const url = new URL(r.authorizeUrl);
      if (url.origin !== "https://accounts.google.com")
        throw Error("Invalid Google sign-in link.");
      location.assign(url);
      return;
    }
    if (d.mailDisconnect !== undefined) {
      if (
        confirm(
          "Disconnect Gmail, disable automation, and cancel pending email?",
        )
      ) {
        await command("disconnect");
        await renderSettings(mount, customers);
      }
      return;
    }
    if (d.mailTest !== undefined) {
      await command("test");
      message(
        "Test queued to " +
          settings.sender +
          ". Refresh email history for the result.",
      );
      return;
    }
    if (d.mailConfirm) {
      if (
        confirm("Confirm that you checked Gmail Sent and found this message?")
      ) {
        await command("confirmSent", { deliveryId: d.mailConfirm });
        target.disabled = true;
        target.textContent = "Confirmed by owner";
      }
      return;
    }
    if (d.mailCancel) {
      await command("cancel", { deliveryId: d.mailCancel });
      target.disabled = true;
      target.textContent = "Cancelled";
      return;
    }
    if (d.mailResend) {
      await prepare([{}], d.mailResend);
      return;
    }
    if (d.mailDownload) {
      const r = await command("download", { deliveryId: d.mailDownload });
      if (g !== epoch) return;
      const link = document.createElement("a");
      link.href = pdfUrl(r.pdfBase64);
      link.download = "document.pdf";
      link.click();
    }
  } catch (error) {
    message(error.message, true);
  }
});
window.BusinessMail = { clear, settings: renderSettings, history };
