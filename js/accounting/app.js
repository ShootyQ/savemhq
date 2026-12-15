import * as API from "./api.js?v=books-2";
import {
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
const M = window.Accounting,
  $ = (s) => document.querySelector(s),
  e = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const state = {
  allowed: false,
  generation: 0,
  view: "Overview",
  contactId: "",
  centerFilters: {},
  data: {},
  settings: {},
  form: null,
  busy: false,
  bankId: "",
  from: "",
  to: "",
  basis: "accrual",
  rawCSV: "",
  importRows: [],
};
const views = [
  "Overview",
  "Banking",
  "Sales",
  "Purchases",
  "Customers",
  "Vendors",
  "Chart of accounts",
  "Reports",
  "Settings",
  "Email",
];
const collections = [
  "settings",
  "accounts",
  "vendors",
  "vendorCredits",
  "documents",
  "settlements",
  "deposits",
  "journals",
  "journalStatus",
  "transactions",
  "statementRows",
  "bankMatches",
  "reconciliations",
  "activity",
];
const lookups = new WeakMap();
const all = (t) => state.data[t] || [],
  find = (t, id) => {
    const rows = all(t);
    if (!lookups.has(rows))
      lookups.set(rows, new Map(rows.map((r) => [r.id, r])));
    return lookups.get(rows).get(id);
  },
  money = M.money;
const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const dollars = (n) => (n / 100).toFixed(2);
const btn = (text, attrs = "", primary = false) =>
  `<button type="button" class="${primary ? "" : "secondary"}" ${attrs}>${e(text)}</button>`;
const head = (title, actions = "") =>
  `<div class="section-head"><h2>${e(title)}</h2><div class="actions">${actions}</div></div>`;
const empty = (title, copy) =>
  `<div class="empty"><strong>${e(title)}</strong><p>${e(copy)}</p></div>`;
const input = (name, label, value = "", type = "text", attrs = "") =>
  `<label>${e(label)}<input name="${e(name)}" type="${type}" value="${e(value)}" ${attrs}></label>`;
const amountInput = (name, label, n = 0, attrs = "") =>
  input(name, label, dollars(n), "number", `step="0.01" required ${attrs}`);
const select = (name, label, value, options, attrs = "") =>
  `<label>${e(label)}<select name="${e(name)}" ${attrs}>${options.map(([v, label]) => `<option value="${e(v)}" ${String(value) === String(v) ? "selected" : ""}>${e(label)}</option>`).join("")}</select></label>`;
const area = (name, label, value = "") =>
  `<label class="wide">${e(label)}<textarea name="${e(name)}">${e(value)}</textarea></label>`;
const check = (name, label, value = false) =>
  `<label class="check"><input name="${e(name)}" type="checkbox" ${value ? "checked" : ""}>${e(label)}</label>`;
const accounts = (filter) =>
  all("accounts")
    .filter((a) => !a.archived && (!filter || filter(a)))
    .sort((a, b) => a.code.localeCompare(b.code));
const accountOptions = (filter) =>
  accounts(filter).map((a) => [a.id, `${a.code} · ${a.name}`]);
const bankOptions = () => accountOptions((a) => a.bank);
const accountName = (id) => find("accounts", id)?.name || id;
const contactOptions = (kind) =>
  (kind === "invoice" ? all("clients") : all("vendors"))
    .filter((c) => !c.archived)
    .map((c) => [c.id, c.name]);
const note = (text = "", error = false) => {
  $("#notice").textContent = text;
  $("#notice").className = error ? "error" : "";
};
let stopWatch;
function table(headers, rows) {
  return `<div class="scroll-table"><table><thead><tr>${headers.map((h) => `<th>${e(h)}</th>`).join("")}</tr></thead><tbody>${rows.length ? rows.join("") : `<tr><td colspan="${headers.length}">No records yet.</td></tr>`}</tbody></table></div>`;
}
function metric(items) {
  return `<div class="metrics">${items.map(([label, value]) => `<div><span class="help">${e(label)}</span><strong>${e(value)}</strong></div>`).join("")}</div>`;
}
const params = new URLSearchParams(location.search);
const preview =
  params.get("books") === "1" || params.has("book")
    ? (await import("./books-preview.js")).createPreview({
        state,
        API,
        $,
        e,
        all,
        find,
        M,
        money,
        head,
        table,
        btn,
        input,
        select,
        check,
        accountName,
        accountOptions,
        today,
        edit,
        documentLine,
        journalLine,
        splitRow,
        dollars,
        refreshFormMath,
        note,
        load,
        render,
        setView,
        previewDocument,
      })
    : null;
if (preview) {
  views.splice(1, 0, "Transactions");
  views.push("Month-end", "Access");
  collections.push("members", "bankRules", "closes");
  document.body.classList.add("books-preview");
}
function route() {
  const p = new URLSearchParams();
  for (const k of ["room", "books", "book"])
    if (params.has(k)) p.set(k, params.get(k));
  return p;
}
const books =
  new URLSearchParams(location.search).get("room") === "1"
    ? (await import("./workspace.js")).createBooks({
        state,
        M,
        all,
        e,
        today,
        btn,
        head,
        activityList,
        documentRow,
        setView,
        renderReports,
        note,
      })
    : null;

async function load() {
  const g = state.generation;
  const data = await Promise.all([
    ...collections.map((type) => API.list(type)),
    ...["clients", "invoices", "payments", "jobs", "expenses"].map((type) =>
      API.list(type, true),
    ),
  ]);
  if (!state.allowed || g !== state.generation) return;
  [
    ...collections,
    "clients",
    "portalInvoices",
    "portalPayments",
    "jobs",
    "portalExpenses",
  ].forEach((t, i) => (state.data[t] = data[i]));
  state.settings = all("settings").find((s) => s.id === "profile") || {};
  $("#business-label").textContent =
    state.settings.name || "Your business books";
  state.bankId = state.bankId || state.settings.bankAccountId || "checking";
  state.from =
    state.from || state.settings.startDate || today().slice(0, 4) + "-01-01";
  state.to =
    state.to ||
    (state.settings.startDate > today() ? state.settings.startDate : today());
}
function render() {
  if (!state.allowed) return;
  if (API.guest?.() && ["Settings", "Email", "Access"].includes(state.view))
    state.view = "Overview";
  $("#page-title").textContent = state.view;
  $("#navigation").innerHTML = views
    .map(
      (v) =>
        `<button data-view="${e(v)}" ${v === state.view ? 'aria-current="page"' : ""}>${e(v)}</button>`,
    )
    .join("");
  $(".quick-actions").hidden = !state.settings.active;
  if (state.view === "Email") {
    $("#content").innerHTML =
      '<section class="panel">Loading Gmail settings…</section>';
    const mailGeneration = state.generation;
    const show = () => {
      if (
        state.allowed &&
        mailGeneration === state.generation &&
        state.view === "Email"
      )
        window.BusinessMail?.settings($("#content"), all("clients"));
    };
    if (window.BusinessMail) show();
    else
      import("../mail/client.js?v=books-2")
        .then(show)
        .catch((error) => note(error.message, true));
    return;
  }
  if (!state.settings.startDate) {
    $("#content").innerHTML =
      `<section class="panel">${empty("A fresh set of books", "Set a bookkeeping start date and review opening balances before new activity begins posting. Existing job history will not be imported automatically.")}${btn("Set up accounting", 'data-new="initialize"', true)}<p class="help">USD · Private to this business owner · Bank CSV imports and manual entry</p></section>`;
    return;
  }
  if (
    !state.settings.active &&
    ![
      "Settings",
      "Email",
      "Customers",
      "Vendors",
      "Chart of accounts",
    ].includes(state.view)
  ) {
    $("#content").innerHTML =
      `<section class="panel"><h2>Review your starting point</h2><p>Your books start ${e(state.settings.startDate)}. Rename your bank accounts, add contacts, and review bank balances, unpaid invoices/bills and customer deposits.</p><p class="warning">Opening balances are a one-time setup. Confirm them against your existing records before activating.</p>${btn("Review opening balances", 'data-new="activate"', true)} ${btn("Accounts & banks", 'data-view="Chart of accounts"')} ${btn("Customers & vendors", 'data-view="Customers"')}</section>`;
    return;
  }
  if (state.view === "Overview") renderOverview();
  if (state.view === "Banking") renderBanking();
  if (state.view === "Sales") renderDocuments("invoice");
  if (state.view === "Purchases") renderDocuments("bill");
  if (["Customers", "Vendors"].includes(state.view)) renderCenter();
  if (state.view === "Chart of accounts") renderAccounts();
  if (state.view === "Reports") renderReports();
  if (state.view === "Settings") renderSettings();
  preview?.view();
  if (!preview && state.view === "Settings")
    $("#content").insertAdjacentHTML(
      "afterbegin",
      '<p><a href="accounting.html?books=1">Open the new Books preview</a></p>',
    );
}
function renderOverview() {
  if (books) return books.overview();
  const yearStart = today().slice(0, 4) + "-01-01",
    cashFrom =
      state.settings.startDate > yearStart
        ? state.settings.startDate
        : yearStart;
  const balances = M.balances(all("accounts"), all("journals"), today()),
    pnl = M.profitLoss(
      all("accounts"),
      all("journals"),
      cashFrom,
      today(),
      "cash",
    );
  const due = (kind) =>
    all("documents")
      .filter((d) => d.kind === kind && d.status !== "void")
      .reduce((n, d) => n + d.balanceCents, 0);
  $("#content").innerHTML =
    metric([
      [
        "Bank & cash",
        money(
          balances
            .filter((a) => a.bank && a.type === "asset")
            .reduce((n, a) => n + a.balanceCents, 0),
        ),
      ],
      ["Customer invoices due", money(due("invoice"))],
      ["Vendor bills due", money(due("bill"))],
      ["Cash profit since " + cashFrom, money(pnl.profitCents)],
    ]) +
    `<div class="accounting-grid"><section class="panel">${head("Your accounts", btn("Banking", 'data-view="Banking"'))}${table(
      ["Account", "Balance"],
      balances
        .filter((a) => a.bank)
        .map(
          (a) =>
            `<tr><td>${e(a.name)}${a.type === "liability" ? "<br><small>Amount owed</small>" : ""}</td><td class="num">${money(a.balanceCents)}</td></tr>`,
        ),
    )}</section><section class="panel">${head("Recent activity")}${activityList(8)}</section></div><section class="panel"><h2>One business. Two useful views.</h2><p>The handyman portal handles jobs and their invoices. These books handle actual money, unpaid balances, and financial reports. Estimated owner labor, mileage and overhead are not posted as expenses.</p><a href="business.html">Open handyman portal</a></section>`;
}
function documentActions(d) {
  return (
    (preview && d.journalId
      ? btn("Details / edit", `data-entry="${e(d.journalId)}"`)
      : "") +
    btn("View", `data-document="${d.id}"`) +
    (d.kind === "invoice" && d.status !== "void"
      ? btn(
          "Email invoice",
          `data-mail-invoice="${e(d.id)}" data-mail-source="accounting"`,
        ) +
        btn(
          "Email history",
          `data-mail-invoice-history="${e(d.source === "portal" ? "portal:" + d.sourceId : "accounting:" + d.id)}"`,
        )
      : "") +
    (d.source === "portal"
      ? `<a class="secondary" href="business.html?view=Jobs&amp;record=${encodeURIComponent(d.jobId)}">Open source job</a>`
      : d.status !== "void"
        ? (d.balanceCents
            ? btn(
                d.kind === "invoice" ? "Receive payment" : "Pay bill",
                `data-pay="${d.id}"`,
              ) + btn("Credit", `data-credit="${d.id}"`)
            : "") +
          (d.paidCents
            ? btn("Refund", `data-refund="${d.id}"`) +
              btn(
                d.kind === "bill" ? "Vendor credit" : "Retain customer credit",
                `data-retain-credit="${d.id}"`,
              )
            : "")
        : "")
  );
}
function documentRow(d) {
  const actions = documentActions(d);
  return `<tr><td><strong>${e(d.number)}</strong><small>${d.source === "portal" ? "Handyman portal" : "Accounting"}${d.opening ? " · Opening balance" : ""}</small></td><td>${e(d.contactName)}</td><td>${e(d.dueDate)}</td><td class="num">${money(d.totalCents - d.creditedCents)}</td><td class="num">${money(d.balanceCents)}</td><td>${d.status === "void" ? "Voided" : d.balanceCents ? "Unpaid / partial" : "Settled"}</td><td><div class="actions">${actions}</div></td></tr>`;
}
function renderDocuments(kind) {
  const docs = all("documents")
    .filter((d) => d.kind === kind)
    .sort((a, b) => b.date.localeCompare(a.date));
  $("#content").innerHTML =
    `<section class="panel">${head(kind === "invoice" ? "Customer invoices" : "Vendor bills", btn(kind === "invoice" ? "New invoice" : "Enter vendor bill", `data-new="${kind}"`, true) + (kind === "bill" ? btn("Paid expense", 'data-new="expense"') + btn("New vendor", 'data-new="vendor"') : ""))}${table(["Document", "Contact", "Due", "Net total", "Unpaid", "Status", ""], docs.map(documentRow))}</section>`;
  if (kind === "invoice")
    $("#content").innerHTML +=
      `<section class="panel">${head("Customer deposits & credits", btn("Record deposit", 'data-new="deposit"'))}${table(
        ["Customer", "Received", "Unapplied", ""],
        all("deposits")
          .filter((d) => !d.voided)
          .map(
            (d) =>
              `<tr><td>${e(d.contactName)}</td><td>${e(d.date)}</td><td>${money(d.remainingCents)}</td><td>${d.remainingCents && d.source !== "portal" ? btn("Apply to invoice", `data-apply="${d.id}"`) + btn("Refund deposit", `data-deposit-refund="${d.id}"`) : d.source === "portal" ? "Managed by source job" : ""}</td></tr>`,
          ),
      )}</section>`;
  if (kind === "bill")
    $("#content").innerHTML +=
      `<section class="panel">${head("Vendor credits")}${table(
        ["Vendor", "Issued", "Unused credit", ""],
        all("vendorCredits").map(
          (credit) =>
            `<tr><td>${e(credit.contactName)}</td><td>${e(credit.date)}</td><td>${money(credit.remainingCents)}</td><td>${credit.remainingCents ? btn("Apply to bill", `data-apply-vendor-credit="${credit.id}"`) + btn("Record refund", `data-refund-vendor-credit="${credit.id}"`) : "Used / refunded"}</td></tr>`,
        ),
      )}</section>`;
  const payments = all("settlements").filter(
    (s) =>
      s.kind === "payment" && find("documents", s.documentId)?.kind === kind,
  );
  if (payments.length)
    $("#content").innerHTML +=
      `<section class="panel">${head("Payment history")}${table(
        ["Date", "Document", "Amount", "Status", ""],
        payments.map((s) => {
          const d = find("documents", s.documentId);
          return `<tr><td>${e(s.date)}</td><td>${e(d.number)}</td><td>${money(s.amountCents)}</td><td>${s.voided ? "Corrected" : s.depositId ? "Credit / deposit application" : "Recorded payment"}</td><td>${!s.voided && d.source !== "portal" ? btn("Correct payment", `data-void-settlement="${s.id}"`) : d.source === "portal" ? "Managed in handyman portal" : ""}</td></tr>`;
        }),
      )}</section>`;
  books?.documentTools(kind);
}
function centerRole() {
  return state.view === "Vendors" ? "vendor" : "customer";
}
function centerAccount(role = centerRole(), id = state.contactId) {
  return window.AccountingCenters.account(state.data, role, id, today());
}
function centerUrl(role, id) {
  const query = route().toString();
  return `accounting.html?${query ? query + "&" : ""}view=${role === "vendor" ? "Vendors" : "Customers"}&record=${encodeURIComponent(id)}`;
}
function setView(view, id = "", push = true) {
  books?.clearFilters();
  state.view =
    view === "Contacts"
      ? "Customers"
      : views.includes(view)
        ? view
        : "Overview";
  state.contactId = id;
  state.centerFilters = {};
  if (push) {
    const url = new URL(location.href);
    url.search = route().toString();
    url.searchParams.set("view", state.view);
    if (id) url.searchParams.set("record", id);
    history.pushState(null, "", url);
  }
  note();
  render();
}
function restoreRoute() {
  const p = new URLSearchParams(location.search);
  setView(p.get("view"), p.get("record") || "", false);
}
window.addEventListener("popstate", () => {
  if (!state.allowed) return;
  if (
    state.busy ||
    (state.form?.dirty && !confirm("Discard unsaved form changes?"))
  ) {
    const url = new URL(location.href);
    url.search = route().toString();
    url.searchParams.set("view", state.view);
    if (state.contactId) url.searchParams.set("record", state.contactId);
    history.pushState(null, "", url);
    return;
  }
  $("#editor").close();
  state.form = null;
  $("#preview").close();
  restoreRoute();
});
function centerMetrics(a) {
  return metric([
    ["Outstanding", money(a.summary.outstanding)],
    ["Overdue", money(a.summary.overdue)],
    [
      centerRole() === "vendor"
        ? "Available credits"
        : "Available deposits / credits",
      money(a.summary.available),
    ],
    ["Net balance", money(a.summary.net)],
  ]);
}
function renderCenter() {
  const role = centerRole(),
    vendor = role === "vendor",
    type = vendor ? "vendor" : "customer",
    filters = state.centerFilters;
  if (state.contactId) {
    const a = centerAccount();
    if (!a) {
      $("#content").innerHTML =
        `<section class="panel">${empty("Contact unavailable", "This contact does not exist in your business.")}${btn("Back to directory", `data-view="${state.view}"`)}</section>`;
      return;
    }
    const c = a.contact;
    $("#page-title").textContent = c.name;
    const linked = vendor
      ? c.clientId && find("clients", c.clientId)
      : all("vendors").find((v) => v.clientId === c.id);
    const actions =
      btn(`Edit ${type}`, `data-${type}="${e(c.id)}"`) +
      (state.settings.active && !c.archived
        ? vendor
          ? btn("Enter bill", 'data-center-new="bill"', true) +
            btn("Paid purchase", 'data-center-new="expense"')
          : btn("New invoice", 'data-center-new="invoiceChoice"', true) +
            btn("Record deposit", 'data-center-new="deposit"')
        : "") +
      (!vendor && state.settings.active
        ? btn("Print statement", "data-statement", false) +
          btn("Email statement", `data-mail-statement="${e(c.id)}"`) +
          btn("Email history", `data-mail-customer-history="${e(c.id)}"`)
        : "");
    $("#content").innerHTML =
      `<section class="panel">${head(`${vendor ? "Vendor" : "Customer"} account${c.archived ? " · Archived" : ""}`, btn("← Directory", `data-view="${state.view}"`) + actions)}<h2>${e(c.name)}</h2><p>${[c.email, c.phone].filter(Boolean).map(e).join(" · ") || "No email or phone added."}</p><p class="preserve">${e(c.address)}</p>${c.notes ? `<details><summary>Private notes</summary><p class="preserve">${e(c.notes)}</p></details>` : ""}<div class="actions">${!vendor ? `<a href="business.html?view=Clients&amp;record=${encodeURIComponent(c.id)}">Open handyman client file</a>` : ""}${linked ? `<a href="${centerUrl(vendor ? "customer" : "vendor", linked.id)}">View ${vendor ? "customer" : "vendor"} account</a>` : ""}</div></section>${centerMetrics(a)}<section class="panel"><h2>Transaction history</h2><p class="help">Current recorded balances · Books start ${e(state.settings.startDate)}. Earlier portal history remains in the handyman client file. Applications are shown separately from receipts; rows are not added together as a balance.</p><div class="filter-bar">${input("centerFrom", "From", filters.from || "", "date")}${input("centerTo", "Through", filters.to || "", "date")}${select("centerType", "Transaction type", filters.type || "", [["", "All types"], ...[...new Map(a.rows.map((r) => [r.type, r.label])).entries()]])}${select("centerStatus", "Status", filters.status || "", [["", "All statuses"], ...[...new Set(a.rows.map((r) => r.status))].map((s) => [s, s])])}${btn("Apply filters", "data-center-filter")}${btn("Clear", "data-center-clear")}</div><div id="center-transactions"></div></section>`;
    renderCenterRows(a);
    renderCenterFunds(a, vendor);
    if (vendor) {
      const purchases = all("portalExpenses").filter(
        (x) => x.vendorId === c.id,
      );
      if (purchases.length)
        $("#content").insertAdjacentHTML(
          "beforeend",
          `<section class="panel"><h2>Related handyman purchases</h2><p class="help">Source records for reference; their posted amounts are already included in the history above.</p>${table(
            ["Date", "Merchant", "Amount", ""],
            purchases.map(
              (p) =>
                `<tr><td>${e(p.date)}</td><td>${e(p.merchant)}${p.voided ? " · Voided" : ""}</td><td>${money(p.amountCents)}</td><td><a href="business.html?view=Expenses&amp;record=${encodeURIComponent(p.id)}">Open source purchase</a></td></tr>`,
            ),
          )}</section>`,
        );
    }
    return;
  }
  const records = all(vendor ? "vendors" : "clients")
    .map((c) => centerAccount(role, c.id))
    .sort((a, b) => a.contact.name.localeCompare(b.contact.name));
  $("#content").innerHTML =
    `<section class="panel">${head(vendor ? "Vendor Center" : "Customer Center", btn(`Add ${type}`, `data-new="${type}"`, true) + (!vendor && state.settings.active ? btn("Email selected statements", "data-mail-batch") : ""))}<p class="help">${vendor ? "Bills, purchases and vendor credits." : "Shared with the handyman portal. Invoices, receipts and customer credits."}</p><div class="filter-bar">${input("centerSearch", "Search name or contact details", filters.search || "", "search")}${select(
      "centerArchived",
      "Contacts",
      filters.archived || "active",
      [
        ["active", "Active"],
        ["all", "All"],
        ["archived", "Archived"],
      ],
    )}${select("centerBalance", "Balance", filters.balance || "", [
      ["", "All balances"],
      ["outstanding", "Outstanding"],
      ["overdue", "Overdue"],
      ["credit", "Available credits"],
    ])}</div><div id="center-directory"></div></section>`;
  renderCenterDirectory(records);
}
function renderCenterDirectory(records) {
  const role = centerRole(),
    f = state.centerFilters;
  records ||= all(role === "vendor" ? "vendors" : "clients")
    .map((c) => centerAccount(role, c.id))
    .sort((a, b) => a.contact.name.localeCompare(b.contact.name));
  const visible = records.filter(
    (a) =>
      (f.archived === "all" ||
        (f.archived === "archived"
          ? a.contact.archived
          : !a.contact.archived)) &&
      (!f.search ||
        [a.contact.name, a.contact.email, a.contact.phone]
          .join(" ")
          .toLowerCase()
          .includes(f.search.toLowerCase())) &&
      (!f.balance ||
        (f.balance === "overdue"
          ? a.summary.overdue
          : f.balance === "credit"
            ? a.summary.available
            : a.summary.outstanding) > 0),
  );
  $("#center-directory").innerHTML = visible.length
    ? table(
        ["Select / name", "Contact", "Outstanding", "Overdue", "Credits", ""],
        visible.map(
          (a) =>
            `<tr><td>${role === "customer" && state.settings.active ? `<input type="checkbox" data-mail-select="${e(a.contact.id)}" aria-label="Select ${e(a.contact.name)}">` : ""}<strong>${e(a.contact.name)}</strong>${a.contact.archived ? "<small>Archived</small>" : ""}</td><td>${e(a.contact.email || a.contact.phone)}</td><td class="num">${money(a.summary.outstanding)}</td><td class="num">${money(a.summary.overdue)}</td><td class="num">${money(a.summary.available)}</td><td>${btn("Open account", `data-center="${e(a.contact.id)}"`)}</td></tr>`,
        ),
      )
    : empty("No matching contacts", "Add a contact or change the filters.");
}
function centerRowActions(r) {
  const d = r.documentId && find("documents", r.documentId);
  if (r.source === "portal") {
    if (r.type === "purchase" || r.type === "correction")
      return '<a href="business.html?view=Expenses">Manage in handyman purchases</a>';
    const jobId = r.jobId || d?.jobId;
    return jobId
      ? `<a href="business.html?view=Jobs&amp;record=${encodeURIComponent(jobId)}">Open source job</a>`
      : `<a href="business.html?view=Clients&amp;record=${encodeURIComponent(state.contactId)}">Open source client file</a>`;
  }
  if (r.type === "invoice" || r.type === "bill") {
    return documentActions(d);
  }
  if (preview && r.journalId && r.type !== "application")
    return btn("Details / edit", `data-entry="${e(r.journalId)}"`);
  if (r.type === "payment" || r.type === "application")
    return r.status !== "corrected"
      ? btn("Correct payment", `data-void-settlement="${e(r.settlementId)}"`)
      : "";
  if (r.type === "purchase" && r.status !== "corrected")
    return btn("Correct / reverse", `data-reverse="${e(r.journalId)}"`);
  return d ? btn("View document", `data-document="${e(d.id)}"`) : "";
}
function renderCenterRows(a = centerAccount()) {
  const rows = window.AccountingCenters.filterRows(a.rows, state.centerFilters);
  $("#center-transactions").innerHTML = rows.length
    ? table(
        [
          "Date",
          "Type / reference",
          "Description",
          "Amount",
          "Remaining",
          "Status / source",
          "",
        ],
        rows.map(
          (r) =>
            `<tr><td>${e(r.date || "Date unavailable")}</td><td><strong>${e(r.label)}</strong><small>${e(r.reference)}</small></td><td>${e(r.description)}</td><td class="num">${money(r.amount)}</td><td class="num">${r.remaining === undefined ? "—" : money(r.remaining)}</td><td>${e(r.status)}<small>${r.source === "portal" ? "Handyman portal" : "Accounting"}${r.opening ? " · Opening balance" : ""}</small></td><td><div class="actions">${centerRowActions(r)}</div></td></tr>`,
        ),
      )
    : empty(
        "No matching transactions",
        "Record a transaction or change the filters.",
      );
  if (
    (state.centerFilters.from || state.centerFilters.to) &&
    a.rows.some((r) => !r.date)
  )
    $("#center-transactions").insertAdjacentHTML(
      "beforeend",
      '<p class="help">Earlier refunds without stored dates are excluded from date-filtered results. Clear the dates to see their totals.</p>',
    );
}
function renderCenterFunds(a, vendor) {
  if (!a.funds.length) return;
  $("#content").insertAdjacentHTML(
    "beforeend",
    `<section class="panel"><h2>${vendor ? "Available vendor credits" : "Deposits & customer credits"}</h2>${table(
      ["Date", "Type", "Available", ""],
      a.funds.map(
        (f) =>
          `<tr><td>${e(f.date)}</td><td>${vendor ? "Vendor credit" : f.kind === "customer-credit" ? "Customer credit" : "Deposit"}</td><td>${money(f.remainingCents)}</td><td>${f.source === "portal" ? `<a href="business.html?view=Jobs&amp;record=${encodeURIComponent(f.jobId || "")}">Manage in source job</a>` : f.remainingCents && state.settings.active ? (vendor ? btn("Apply to bill", `data-apply-vendor-credit="${e(f.id)}"`) + btn("Record refund", `data-refund-vendor-credit="${e(f.id)}"`) : btn("Apply to invoice", `data-apply="${e(f.id)}"`) + btn("Refund", `data-deposit-refund="${e(f.id)}"`)) : ""}</td></tr>`,
      ),
    )}</section>`,
  );
}
function previewStatement() {
  const a = centerAccount("customer"),
    c = a.contact;
  const rows = a.open
    .slice()
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) || a.number.localeCompare(b.number),
    );
  $("#document").innerHTML =
    `<header class="document-header"><div><p class="eyebrow">${e(state.settings.name)}</p><h1>Customer statement</h1><p class="preserve">${e(state.settings.contact)}</p></div><div><strong>${e(c.name)}</strong><p class="preserve">${e(c.address)}</p><p>${e(c.email)}</p></div></header><p>Generated ${e(today())} · Current open items · USD</p><p>Current recorded balances from books starting ${e(state.settings.startDate)}. This is not a backdated statement.</p>${
      rows.length
        ? table(
            [
              "Invoice / issued",
              "Due",
              "Original amount",
              "Paid / applied",
              "Credits / refunds",
              "Remaining",
            ],
            rows.map(
              (d) =>
                `<tr><td>${e(d.number)}<br>${e(d.date)}${d.opening ? "<br>Reviewed opening balance" : ""}</td><td>${e(d.dueDate)}</td><td class="num">${money(d.totalCents)}</td><td class="num">${money(d.paidCents)}</td><td class="num">${money(d.creditedCents)}</td><td class="num">${money(d.balanceCents)}</td></tr>`,
            ),
          )
        : "<p>No outstanding invoices.</p>"
    }<h2>Outstanding invoices: ${money(a.summary.outstanding)}</h2>${table(["Current", "1–30 days overdue", "31–60", "61–90", "Over 90"], [`<tr>${a.buckets.map((n) => `<td class="num">${money(n)}</td>`).join("")}</tr>`])}<h2>Unapplied deposits & credits</h2>${
      a.funds.filter((f) => f.remainingCents > 0).length
        ? table(
            ["Received", "Type", "Available"],
            a.funds
              .filter((f) => f.remainingCents > 0)
              .map(
                (f) =>
                  `<tr><td>${e(f.date)}</td><td>${f.kind === "customer-credit" ? "Customer credit" : "Deposit"}</td><td class="num">${money(f.remainingCents)}</td></tr>`,
              ),
          )
        : "<p>No unapplied funds.</p>"
    }<p>Available funds: ${money(a.summary.available)}. These funds have not yet been applied to individual invoices.</p><h2>Net balance after available funds: ${money(a.summary.net)}</h2>${a.summary.net < 0 ? "<p>Credit balance available for future invoices or refund.</p>" : ""}<p class="preserve">${e(state.settings.instructions)}</p>`;
  $("#preview").showModal();
}
function renderAccounts() {
  const rows = M.balances(all("accounts"), all("journals")).sort((a, b) =>
    a.code.localeCompare(b.code),
  );
  $("#content").innerHTML =
    `<section class="panel">${head("Chart of accounts", btn("New account", 'data-new="account"', true))}<p class="help">Account types stay fixed once created. Control accounts support invoices, bills, deposits, and opening balances. Archive unused zero-balance accounts instead of deleting history.</p>${table(
      ["Code", "Account", "Type", "Balance", ""],
      (preview ? preview.hierarchy(rows) : rows).map(
        (a) =>
          `<tr><td class="account-code">${a.indent || ""}${e(a.code)}</td><td>${e(a.name)}${a.bank ? "<small>Bank / cash / card register</small>" : ""}${a.control ? "<small>System control account</small>" : ""}</td><td>${e(a.type)}${a.archived ? " · Archived" : ""}</td><td class="num">${money(a.balanceCents)}</td><td>${preview ? btn("Register", `data-ledger-account="${a.id}"`) : ""}${btn("Edit", `data-account="${a.id}"`)}</td></tr>`,
      ),
    )}</section>`;
  books?.accountSearch();
}
function renderBanking() {
  const a =
    accounts((v) => v.bank).find((v) => v.id === state.bankId) ||
    accounts((v) => v.bank)[0];
  if (!a) {
    $("#content").innerHTML = empty(
      "Add a bank account",
      "Create an asset or credit-card liability account in the chart of accounts.",
    );
    return;
  }
  state.bankId = a.id;
  const register = M.register(all("journals"), a.id),
    bal = register.reduce((n, j) => n + j.amountCents, 0),
    pending = all("statementRows").filter(
      (r) => r.bankAccountId === a.id && r.status === "pending",
    ),
    closed = all("reconciliations")
      .filter((r) => r.bankAccountId === a.id && r.status === "closed")
      .sort((a, b) => b.date.localeCompare(a.date));
  let running = 0;
  for (const j of register) j.running = running += j.amountCents;
  $("#content").innerHTML =
    `<section class="panel"><div class="section-head">${select("bankFilter", "Account", a.id, bankOptions())}<div class="actions">${btn("Import statement", 'data-new="import"', true)}${btn("Record transaction", 'data-new="bank"')}${btn("Transfer / pay card", 'data-new="transfer"')}${btn("Reconcile", 'data-new="reconcile"')}</div></div><div class="balance-box">Register balance: <strong>${money(bal)}</strong>${a.type === "liability" ? " · Negative register balance means an amount owed." : ""}<br><small>Latest reconciled statement: ${closed[0] ? e(closed[0].date) + " · " + money(closed[0].endingBalanceCents) : "None"}</small></div>${table(
      [
        "Date",
        "Description",
        "In / out",
        "Status",
        ...(preview ? ["Balance"] : []),
        "",
      ],
      register
        .slice()
        .reverse()
        .map((j) => {
          const status = find("journalStatus", j.id);
          return `<tr><td>${e(j.date)}</td><td><strong>${e(j.description)}</strong><small>Journal ${j.number} · ${e(j.kind)}</small></td><td class="num">${money(j.amountCents)}</td><td>${status?.reconciliations?.[a.id] ? "Reconciled" : status?.reversedBy ? "Corrected" : "Unreconciled"}</td>${preview ? `<td>${money(j.running)}</td>` : ""}<td>${preview ? btn("Details / edit", `data-entry="${j.id}"`) : !status?.reversedBy && ["bank-transaction", "transfer", "manual-journal"].includes(j.kind) && j.source !== "portal" ? btn("Correct / reverse", `data-reverse="${j.id}"`) : ""}</td></tr>`;
        }),
    )}</section><section class="panel">${head("Statement rows to review")}<p class="help">Matching an existing transaction does not post a second income or expense.</p>${table(
      ["Date", "Description", "Amount", ""],
      pending.map(
        (r) =>
          `<tr><td>${e(r.date)}</td><td>${e(r.description)}</td><td>${money(r.amountCents)}</td><td>${btn("Match", `data-match="${r.id}"`)} ${btn("Categorize new", `data-categorize="${r.id}"`)}</td></tr>`,
      ),
    )}</section><section class="panel">${head("Matched statement rows")}${table(
      ["Date", "Description", "Amount", ""],
      all("statementRows")
        .filter((r) => r.bankAccountId === a.id && r.status === "matched")
        .map(
          (r) =>
            `<tr><td>${e(r.date)}</td><td>${e(r.description)}</td><td>${money(r.amountCents)}</td><td>${btn("Unmatch", `data-unmatch="${r.id}"`)}</td></tr>`,
        ),
    )}</section><section class="panel">${head("Reconciliation history")}${table(
      ["Statement date", "Ending balance", "Status", ""],
      all("reconciliations")
        .filter((r) => r.bankAccountId === a.id)
        .sort((a, b) => b.date.localeCompare(a.date))
        .map(
          (r) =>
            `<tr><td>${e(r.date)}</td><td>${money(r.endingBalanceCents)}</td><td>${e(r.status)}</td><td>${r.status === "closed" ? btn("Reopen", `data-reopen="${r.id}"`) : ""}</td></tr>`,
        ),
    )}</section>`;
  books?.bankTools();
  preview?.bankTools();
}
const actionLabels = {
  initialize: "Books set up",
  activate: "Opening balances approved",
  saveAccount: "Account updated",
  saveVendor: "Vendor updated",
  settings: "Settings updated",
  issueDocument: "Document issued",
  payDocument: "Payment recorded",
  creditDocument: "Credit / refund recorded",
  deposit: "Customer deposit received",
  applyDeposit: "Deposit applied",
  refundDeposit: "Deposit refunded",
  bankTransaction: "Bank transaction recorded",
  transfer: "Transfer recorded",
  journal: "Journal adjustment posted",
  reverseTransaction: "Transaction corrected",
  closePeriod: "Period closed",
  reopenPeriod: "Period reopened",
  retainCredit: "Credit retained for future use",
  applyVendorCredit: "Vendor credit applied",
  refundVendorCredit: "Vendor credit refunded",
  voidSettlement: "Entered payment corrected",
  importStatement: "Statement imported",
  matchStatement: "Statement row matched",
  categorizeStatement: "Statement row categorized",
  reconcile: "Statement reconciled",
  reopenReconciliation: "Statement reopened",
  unmatchStatement: "Statement match removed",
  "portal:issueInvoice": "Job invoice posted",
  "portal:recordPayment": "Job payment posted",
  "portal:save": "Job purchase posted",
  "portal:voidEntry": "Job transaction corrected",
};
const activityDate = (iso) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
function activityList(max = 100) {
  return `<div class="audit">${
    all("activity")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, max)
      .map(
        (a) =>
          `<div class="row"><div><strong>${e(actionLabels[a.action] || a.action)}</strong><small>${e(activityDate(a.createdAt))}${a.reason ? " · " + e(a.reason) : ""}</small></div></div>`,
      )
      .join("") || '<p class="help">No activity yet.</p>'
  }</div>`;
}
function renderReports() {
  let pnl;
  try {
    pnl = M.profitLoss(
      all("accounts"),
      all("journals"),
      state.from,
      state.to,
      state.basis,
    );
  } catch (error) {
    note(error.message, true);
    return;
  }
  const balances = M.balances(all("accounts"), all("journals"), state.to),
    ar = M.aging(
      all("documents").filter((d) => d.kind === "invoice"),
      all("settlements"),
      state.to,
    ),
    ap = M.aging(
      all("documents")
        .filter((d) => d.kind === "bill")
        .concat(
          all("vendorCredits").map((c) => ({
            ...c,
            id: c.id,
            number: "Vendor credit",
            dueDate: c.date,
            totalCents: -c.totalCents,
          })),
        ),
      all("settlements"),
      state.to,
    );
  const balanceType = (type) =>
      balances
        .filter((a) => a.type === type)
        .reduce((n, a) => n + a.balanceCents, 0),
    lifetime = M.profitLoss(
      all("accounts"),
      all("journals"),
      state.settings.startDate,
      state.to,
      "accrual",
    ).profitCents;
  const vendorTotals = new Map();
  for (const j of all("journals")) {
    const effective = state.basis === "cash" ? j.cashDate || j.date : j.date;
    if (effective < state.from || effective > state.to) continue;
    for (const l of state.basis === "cash" ? j.cashLines : j.lines) {
      if (!l.vendorId || find("accounts", l.accountId)?.type !== "expense")
        continue;
      vendorTotals.set(
        l.vendorId,
        (vendorTotals.get(l.vendorId) || 0) +
          (state.basis === "cash" ? l.amountCents : M.netLine(l)),
      );
    }
  }
  $("#content").innerHTML =
    `<div class="report-controls">${input("reportFrom", "From", state.from, "date")}${input("reportTo", "Through / as of", state.to, "date")}${select(
      "reportBasis",
      "Profit and loss basis",
      state.basis,
      [
        ["cash", "Cash · when paid"],
        ["accrual", "Accrual · when invoiced / billed"],
      ],
    )}${btn("Apply", "data-report-apply", true)}${btn("Export general ledger CSV", 'data-export="ledger"')}${btn("Export P&L CSV", 'data-export="pnl"')}</div>${metric(
      [
        ["Income", money(pnl.incomeCents)],
        ["Expenses", money(pnl.expenseCents)],
        ["Profit · " + state.basis, money(pnl.profitCents)],
        books
          ? [
              "Net margin",
              pnl.incomeCents > 0
                ? ((100 * pnl.profitCents) / pnl.incomeCents).toFixed(1) + "%"
                : "—",
            ]
          : ["Bank balance ≠ profit", "See Banking"],
      ],
    )}<section class="panel" data-book-report="0">${head("Profit and loss · " + state.basis)}${table(
      ["Account", "Amount"],
      pnl.rows
        .filter((a) => a.amountCents)
        .map(
          (a) =>
            `<tr><td>${preview ? btn(a.name, `data-pnl-account="${a.id}"`) : e(a.name)} <small>${e(a.type)}</small></td><td class="num">${money(a.amountCents)}</td></tr>`,
        ),
    )}</section><div class="${books ? "book-statements" : "accounting-grid"}"><section class="panel" data-book-report="1">${head("Balance sheet · accrual")}<p class="help">As of ${e(state.to)}. Includes current retained profit.</p>${table(
      ["Category", "Balance"],
      [
        ["Assets", balanceType("asset")],
        ["Liabilities", balanceType("liability")],
        ["Equity before retained profit", balanceType("equity")],
        ["Retained profit since opening", lifetime],
        [
          "Balance check (must be $0)",
          balanceType("asset") -
            balanceType("liability") -
            balanceType("equity") -
            lifetime,
        ],
      ].map(
        ([label, n]) =>
          `<tr><td>${label}</td><td class="num">${money(n)}</td></tr>`,
      ),
    )}</section><section class="panel" data-book-report="2">${head("Spending by vendor · " + state.basis)}${table(
      ["Vendor", "Expense"],
      [...vendorTotals].map(
        ([id, n]) =>
          `<tr><td>${e(find("vendors", id)?.name || id)}</td><td>${money(n)}</td></tr>`,
      ),
    )}</section></div><section class="panel" data-book-report="3">${head("Trial balance · accrual")}${table(
      ["Code / account", "Debit", "Credit"],
      balances.map(
        (a) =>
          `<tr><td>${preview ? btn(a.code + " · " + a.name, `data-ledger-account="${a.id}"`) : e(a.code + " · " + a.name)}</td><td class="num">${a.debitBalance > 0 ? money(a.debitBalance) : ""}</td><td class="num">${a.debitBalance < 0 ? money(-a.debitBalance) : ""}</td></tr>`,
      ),
    )}<p>Balance check: ${money(balances.reduce((n, a) => n + a.debitBalance, 0))}</p></section>${[
      ["Receivables aging", ar],
      ["Payables aging", ap],
    ]
      .map(
        ([title, r], i) =>
          `<section class="panel" data-book-report="${4 + i}">${head(title)}${table(
            ["Document", "Contact", "Due", "Days overdue", "Unpaid"],
            r.rows.map(
              (d) =>
                `<tr><td>${preview && d.journalId ? btn(d.number, `data-entry="${e(d.journalId)}"`) : e(d.number)}</td><td>${e(d.contactName)}</td><td>${e(d.dueDate)}</td><td>${d.daysOverdue}</td><td>${money(d.openCents)}</td></tr>`,
            ),
          )}<p>${["Current", "1–30", "31–60", "61–90", "91+"].map((label, i) => label + ": " + money(r.buckets[i])).join(" · ")}</p></section>`,
      )
      .join(
        "",
      )}<section class="panel" data-book-report="6">${head("General ledger · accrual")}${table(
      ["Date", "Journal", "Description", "Account", "Debit", "Credit"],
      all("journals")
        .filter((j) => j.date >= state.from && j.date <= state.to)
        .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number)
        .flatMap((j) =>
          j.lines.map(
            (l) =>
              `<tr><td>${e(j.date)}</td><td>${preview ? btn("#" + j.number, `data-entry="${j.id}"`) : j.number}</td><td>${e(j.description)}</td><td>${e(accountName(l.accountId))}</td><td>${l.debitCents ? money(l.debitCents) : ""}</td><td>${l.creditCents ? money(l.creditCents) : ""}</td></tr>`,
          ),
        ),
    )}</section>`;
  books?.reportTools(ar, ap, pnl);
  preview?.reports();
}
function renderSettings() {
  const c = state.settings;
  $("#content").innerHTML =
    `<section class="panel">${head("Business books", btn("Edit settings", 'data-new="settings"'))}<p><strong>${e(c.name)}</strong> · USD</p><p>Start date: ${e(c.startDate)} · ${c.active ? "Active" : "Opening balances not yet approved"}</p><p>Closed through: ${e(c.closedThrough || "No closed period")}</p><div class="actions">${!c.active ? btn("Review opening balances", 'data-new="activate"', true) : btn("Close a period", 'data-new="closePeriod"')}${c.closedThrough ? btn("Reopen a period", 'data-new="reopenPeriod"') : ""}${c.active ? btn("Advanced journal entry", 'data-new="journal"') : ""}</div><p class="help">Only actual money and issued financial documents post to these books. Correct transactions with a dated reversal or source replacement. CSV bank imports do not connect to a bank or move money.</p></section><section class="panel">${head("Audit history")}${activityList()}</section>`;
}
function splitRow(value = {}) {
  return `<tr data-split><td>${select(
    "splitAccount",
    "Category account",
    value.accountId || state.settings.expenseAccountId,
    accountOptions((a) => !a.bank && (!a.control || a.id === "tax")),
  )}</td><td>${amountInput("splitAmount", "Category amount ($)", value.amountCents || 0)}</td><td>${btn("Remove", "data-remove-row")}</td></tr>`;
}
function documentLine(kind, value = {}) {
  return `<tr data-document-line><td>${input("lineDescription", "Description", value.description || "")}</td><td>${select(
    "lineAccount",
    "Account",
    value.accountId ||
      (kind === "invoice"
        ? state.settings.incomeAccountId
        : state.settings.expenseAccountId),
    accountOptions((a) =>
      kind === "invoice"
        ? a.type === "income"
        : !a.bank && !a.control && ["expense", "asset"].includes(a.type),
    ),
  )}</td><td>${amountInput("lineAmount", "Line amount ($)", value.amountCents || 0, 'min="0.01"')}</td><td>${kind === "invoice" ? check("lineTaxable", "Taxable", value.taxable) : ""}</td><td>${btn("Remove", "data-remove-row")}</td></tr>`;
}
function portalUnpaid(invoice) {
  return Math.max(
    0,
    invoice.totalCents -
      all("portalPayments")
        .filter((p) => p.jobId === invoice.jobId && !p.voided)
        .reduce((n, p) => n + p.amountCents, 0),
  );
}
function portalUnapplied(payment) {
  const job = find("jobs", payment.jobId),
    invoice = job?.invoiceId ? find("portalInvoices", job.invoiceId) : null;
  if (!invoice || invoice.status === "void") return payment.amountCents;
  const payments = all("portalPayments")
    .filter((p) => p.jobId === payment.jobId && !p.voided)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.createdAt || "").localeCompare(b.createdAt || "") ||
        a.id.localeCompare(b.id),
    );
  let previous = 0;
  for (const row of payments) {
    if (row.id === payment.id) break;
    previous += row.amountCents;
  }
  return (
    payment.amountCents -
    Math.min(payment.amountCents, Math.max(0, invoice.totalCents - previous))
  );
}
function fillOpeningInvoice(row, id) {
  const d = find("portalInvoices", id),
    unpaid = portalUnpaid(d),
    parts = M.allocate(unpaid, [
      d.document.subtotalCents - d.document.discountCents,
      d.document.taxCents,
    ]);
  row.querySelector('[name="openingSource"]').value = d.id;
  row.querySelector('[name="openingContact"]').value = "invoice:" + d.clientId;
  row.querySelector('[name="openingAccount"]').value =
    state.settings.incomeAccountId;
  row.querySelector('[name="openingNet"]').value = dollars(parts[0]);
  row.querySelector('[name="openingTax"]').value = dollars(parts[1]);
  row.querySelector('[name="openingDue"]').value = d.document.dueDate;
}
function openingDocumentRow() {
  return `<tr data-opening-document><td>${select(
    "openingContact",
    "Customer / vendor",
    "",
    [
      ["", "Choose contact"],
      ...all("clients")
        .filter((c) => !c.archived)
        .map((c) => ["invoice:" + c.id, "Customer: " + c.name]),
      ...all("vendors")
        .filter((c) => !c.archived)
        .map((c) => ["bill:" + c.id, "Vendor: " + c.name]),
    ],
    "required",
  )}</td><td>${select("openingSource", "Earlier portal invoice", "", [
    ["", "Standalone opening item"],
    ...all("portalInvoices")
      .filter(
        (d) =>
          d.status !== "void" && d.document.date <= state.settings.startDate,
      )
      .map((d) => [d.id, d.document.number]),
  ])}</td><td>${select(
    "openingAccount",
    "Income / expense account",
    state.settings.incomeAccountId,
    accountOptions(
      (a) =>
        !a.bank &&
        !a.control &&
        ["income", "expense", "asset"].includes(a.type),
    ),
  )}</td><td>${amountInput("openingNet", "Unpaid subtotal ($)", 0, 'min="0.01"')}</td><td>${amountInput("openingTax", "Unpaid sales tax ($)", 0, 'min="0"')}</td><td>${input("openingDue", "Original due date", state.settings.startDate, "date", "required")}</td><td>${btn("Remove", "data-remove-row")}</td></tr>`;
}
function openingDepositRow() {
  return `<tr data-opening-deposit><td>${select("openingDepositClient", "Customer", "", [["", "Choose customer"], ...contactOptions("invoice")], "required")}</td><td>${select(
    "openingPayment",
    "Earlier portal deposit",
    "",
    [
      ["", "Standalone deposit"],
      ...all("portalPayments")
        .filter(
          (p) =>
            !p.voided &&
            p.date <= state.settings.startDate &&
            portalUnapplied(p) > 0,
        )
        .map((p) => [
          p.id,
          `${p.date} · ${money(p.amountCents)} · ${find("clients", p.clientId)?.name || p.clientId}`,
        ]),
    ],
  )}</td><td>${amountInput("openingDepositAmount", "Unapplied amount ($)", 0, 'min="0.01"')}</td><td>${check("openingCashReported", "Already included in prior cash-basis income", true)}</td><td>${btn("Remove", "data-remove-row")}</td></tr>`;
}
function edit(type, value = {}) {
  if (!state.allowed || state.busy) return;
  if (preview && type === "closePeriod") return setView("Month-end");
  state.form = {
    type,
    original: value,
    requestId: crypto.randomUUID(),
    dirty: false,
  };
  let fields = "",
    label = type;
  const bankField = () =>
    select(
      "bankAccountId",
      "Bank / cash / credit card",
      state.bankId || state.settings.bankAccountId,
      bankOptions(),
      "required",
    );
  if (type === "initialize") {
    label = "Set up your books";
    fields =
      input("name", "Business name", "", "text", 'required maxlength="120"') +
      input(
        "startDate",
        "Bookkeeping start date",
        today(),
        "date",
        "required",
      ) +
      area("contact", "Contact details shown on invoices") +
      area("instructions", "Payment instructions shown on invoices") +
      '<p class="help wide">This creates an empty chart of accounts, not financial history. You will review opening balances before posting begins.</p>';
  }
  if (type === "activate") {
    label = "Review opening balances";
    fields = `<p class="warning wide">These are balances as of ${e(state.settings.startDate)}, not new income or expenses. Bank/card balances and unpaid documents must agree with your existing books. Opening equity balances the entry. No old history is posted automatically.</p><div class="wide">${head("Bank, equipment, loan & owner balances")}${table(
      ["Account", "Normal balance ($)"],
      accounts(
        (a) => !a.control && !["income", "expense"].includes(a.type),
      ).map(
        (a) =>
          `<tr data-opening-account="${a.id}"><td>${e(a.code + " · " + a.name)}<br><small>${a.type === "liability" ? "Positive = amount owed" : a.type === "equity" ? "Positive = credit / contributed equity" : "Positive = asset balance"}</small></td><td>${amountInput("openingBalance", "Balance ($)", 0)}</td></tr>`,
      ),
    )}${head("Outstanding invoices & vendor bills", btn("Add opening document", "data-add-opening-document") + btn("Add unpaid portal invoices", "data-add-portal-openings"))}<p class="help">Enter only unpaid amounts. Select an earlier portal invoice to link its future payments. Vendor tax belongs in the subtotal.</p><div class="scroll-table"><table class="input-table"><tbody id="opening-documents"></tbody></table></div>${head("Unapplied customer deposits", btn("Add opening deposit", "data-add-opening-deposit"))}<p class="help">Deposits are liabilities, not new income. Confirm whether they were already reported on a prior cash-basis return. Link only the unapplied portion of an earlier portal deposit; confirm it against the customer’s balance.</p><div class="scroll-table"><table class="input-table"><tbody id="opening-deposits"></tbody></table></div><div id="opening-preview" class="balance-box"></div></div>${check("confirm", "I reviewed the balances and outstanding items; activate these books.")}<p class="help wide">You can leave all balances at zero only if that accurately reflects the start of this business’s books.</p>`;
  }
  if (type === "account") {
    label = value.id ? "Edit account" : "New account";
    fields =
      input(
        "code",
        "Account number",
        value.code || "",
        "text",
        'required pattern="[0-9]{3,8}"',
      ) +
      input(
        "name",
        "Account name",
        value.name || "",
        "text",
        'required maxlength="120"',
      ) +
      select(
        "type",
        "Account type",
        value.type || "expense",
        M.TYPES.map((t) => [t, t]),
        value.id ? "disabled" : "",
      ) +
      (preview
        ? select("parentId", "Parent account", value.parentId || "", [
            ["", "Top level"],
            ...accountOptions((a) => !a.control && a.id !== value.id),
          ])
        : "") +
      check("bank", "Bank / cash / credit-card register", value.bank) +
      check("archived", "Archive this account", value.archived) +
      '<p class="help wide">Use an asset account for banks/cash and a liability account for credit cards. Account types cannot change after creation.</p>';
  }
  if (type === "vendor" || type === "customer") {
    label = (value.id ? "Edit " : "New ") + type;
    fields =
      input(
        "name",
        "Name",
        value.name || "",
        "text",
        'required maxlength="120"',
      ) +
      input("email", "Email", value.email || "", "email") +
      input("phone", "Phone", value.phone || "", "tel") +
      area("address", "Address", value.address || "") +
      (API.guest?.() && type === "customer"
        ? ""
        : area("notes", "Private notes", value.notes || "")) +
      (type === "vendor"
        ? select("clientId", "Also a customer", value.clientId || "", [
            ["", "No linked customer"],
            ...contactOptions("invoice"),
          ])
        : "") +
      check("archived", "Archive contact", value.archived);
  }
  if (type === "invoiceChoice") {
    label = "Create customer invoice";
    const jobs = all("jobs").filter(
      (j) => j.clientId === value.contactId && j.status !== "cancelled",
    );
    fields = `<div class="wide"><h3>Standalone invoice</h3><p>For work that does not belong to a handyman job.</p>${btn("Create standalone invoice", `data-standalone="${e(value.contactId)}"`, true)}<h3>Invoice a handyman job</h3><p>Open the job to issue its invoice, or review and replace its existing invoice.</p>${jobs.length ? select("invoiceJob", "Existing job", "", [["", "Choose a job"], ...jobs.map((j) => [j.id, j.title + (j.invoiceId ? " · Has invoice" : "")])]) + '<a id="invoice-job-link" hidden>Open job invoicing</a>' : "<p>No eligible handyman jobs for this customer.</p>"}</div>`;
  }
  if (type === "invoice" || type === "bill") {
    label = type === "invoice" ? "New standalone invoice" : "Enter vendor bill";
    fields =
      select(
        "contactId",
        type === "invoice" ? "Customer" : "Vendor",
        value.contactId || "",
        contactOptions(type),
        "required",
      ) +
      input("title", "Description", "", "text", 'required maxlength="240"') +
      input(
        "date",
        type === "invoice" ? "Invoice date" : "Bill date",
        today(),
        "date",
        "required",
      ) +
      input("dueDate", "Due date", today(), "date", "required") +
      (type === "invoice"
        ? input(
            "taxPercent",
            "Sales tax (%)",
            state.settings.taxPercent || 0,
            "number",
            'min="0" max="100" step="0.001" required',
          )
        : '<p class="help">Include any vendor tax in the line amounts.</p>') +
      `<div class="wide">${head("Line items", btn("Add line", "data-add-document-line"))}<div class="scroll-table"><table class="input-table"><tbody id="document-lines">${documentLine(type)}</tbody></table></div><div id="document-total" class="balance-box"></div></div>`;
  }
  if (
    type === "pay" ||
    type === "credit" ||
    type === "refund" ||
    type === "retainCredit"
  ) {
    label =
      type === "retainCredit"
        ? value.kind === "bill"
          ? "Create vendor credit"
          : "Retain customer credit"
        : type === "pay"
          ? value.kind === "invoice"
            ? "Receive customer payment"
            : "Record bill payment"
          : type === "credit"
            ? "Credit unpaid amount"
            : "Record refund";
    fields =
      `<p class="help wide">${e(value.number)} · ${e(value.contactName)} · ${["refund", "retainCredit"].includes(type) ? "Paid " + money(value.paidCents) : "Unpaid " + money(value.balanceCents)}</p>` +
      input("date", "Transaction date", today(), "date", "required") +
      amountInput(
        "amountCents",
        "Amount ($)",
        ["refund", "retainCredit"].includes(type)
          ? value.paidCents
          : value.balanceCents,
        'min="0.01"',
      ) +
      (["pay", "refund"].includes(type) ? bankField() : "") +
      (type !== "pay" ? area("reason", "Reason") : "");
  }
  if (type === "applyVendorCredit" || type === "refundVendorCredit") {
    label =
      type === "applyVendorCredit"
        ? "Apply vendor credit"
        : "Record vendor credit refund";
    fields =
      `<p class="help wide">${e(value.contactName)} · Unused credit ${money(value.remainingCents)}. This records an existing transaction; it does not move money.</p>` +
      (type === "applyVendorCredit"
        ? select(
            "documentId",
            "Vendor bill",
            "",
            all("documents")
              .filter(
                (d) =>
                  d.kind === "bill" &&
                  d.contactId === value.contactId &&
                  d.balanceCents > 0,
              )
              .map((d) => [d.id, d.number + " · " + money(d.balanceCents)]),
            "required",
          )
        : bankField()) +
      input("date", "Transaction date", today(), "date", "required") +
      amountInput(
        "amountCents",
        "Amount ($)",
        value.remainingCents,
        'min="0.01"',
      ) +
      (type === "refundVendorCredit"
        ? area("reason", "Refund description")
        : "");
  }
  if (type === "voidSettlement") {
    label = "Correct an entered payment";
    fields =
      `<p class="warning wide">Adds a reversal and restores the unpaid balance. This corrects an entered record; it does not send or refund money. Closed or reconciled activity must be reopened first.</p>` +
      input("date", "Correction date", today(), "date", "required") +
      area("reason", "Reason for correction");
  }
  if (type === "deposit") {
    label = "Record customer deposit";
    fields =
      select(
        "contactId",
        "Customer",
        value.contactId || "",
        contactOptions("invoice"),
        "required",
      ) +
      input("date", "Received date", today(), "date", "required") +
      amountInput("amountCents", "Amount received ($)", 0, 'min="0.01"') +
      bankField() +
      '<p class="help wide">The deposit remains a liability until applied to an invoice. This does not send or collect money.</p>';
  }
  if (type === "applyDeposit") {
    label = "Apply deposit to invoice";
    fields =
      `<p class="help wide">${e(value.contactName)} · Unapplied ${money(value.remainingCents)}</p>` +
      select(
        "documentId",
        "Accounting invoice",
        "",
        all("documents")
          .filter(
            (d) =>
              d.kind === "invoice" &&
              d.source !== "portal" &&
              d.contactId === value.contactId &&
              d.balanceCents > 0,
          )
          .map((d) => [d.id, d.number + " · " + money(d.balanceCents)]),
        "required",
      ) +
      input("date", "Application date", today(), "date", "required") +
      amountInput(
        "amountCents",
        "Amount to apply ($)",
        value.remainingCents,
        'min="0.01"',
      );
  }
  if (type === "refundDeposit") {
    label = "Refund unapplied deposit";
    fields =
      input("date", "Refund date", today(), "date", "required") +
      amountInput(
        "amountCents",
        "Refund amount ($)",
        value.remainingCents,
        'min="0.01"',
      ) +
      bankField() +
      area("reason", "Reason");
  }
  if (["bank", "expense", "categorize"].includes(type)) {
    label =
      type === "categorize"
        ? "Categorize statement transaction"
        : "Record bank / paid expense transaction";
    fields =
      (type === "categorize"
        ? `<p class="help wide">${e(value.date)} · ${e(value.description)} · ${money(value.amountCents)}</p>`
        : bankField() +
          select("direction", "Money movement", "out", [
            ["out", "Money out / expense"],
            ["in", "Money in / income"],
          ]) +
          amountInput("amountCents", "Bank amount ($)", 0, 'min="0.01"') +
          input("date", "Transaction date", today(), "date", "required") +
          input(
            "description",
            "Description",
            "",
            "text",
            'required maxlength="300"',
          )) +
      select("vendorId", "Vendor (optional)", value.vendorId || "", [
        ["", "No vendor"],
        ...contactOptions("bill"),
      ]) +
      `<div class="wide">${head("Categories", btn("Add split", "data-add-split"))}<div class="scroll-table"><table class="input-table"><tbody id="splits">${splitRow({ accountId: type === "categorize" && value.amountCents > 0 ? state.settings.incomeAccountId : state.settings.expenseAccountId, amountCents: Math.abs(value.amountCents || 0) })}</tbody></table></div><p class="help">Splits must total the bank amount. For a $97 net deposit with a $3 fee, enter income $100 and fees −$3. Match existing invoice payments or transfers instead of recording them again.</p></div>`;
  }
  if (type === "transfer") {
    label = "Transfer / credit-card payment";
    fields =
      select(
        "fromAccountId",
        "From account",
        state.bankId,
        bankOptions(),
        "required",
      ) +
      select("toAccountId", "To account", "", bankOptions(), "required") +
      amountInput("amountCents", "Transfer amount ($)", 0, 'min="0.01"') +
      input("date", "Transfer date", today(), "date", "required") +
      input("description", "Description", "Transfer / credit-card payment") +
      '<p class="help wide">Moves balances only; does not record income or expense again.</p>';
  }
  if (type === "reverse") {
    label = "Correct / reverse transaction";
    fields =
      `<p class="warning wide">This adds a reversal and preserves the original entry. Enter a corrected transaction separately if needed. Reconciled activity requires reopening its statement first.</p>` +
      input("date", "Correction date", today(), "date", "required") +
      area("reason", "Reason");
  }
  if (type === "match") {
    label = "Match existing bank transaction";
    const candidates = M.register(all("journals"), value.bankAccountId).filter(
      (j) =>
        j.amountCents === value.amountCents &&
        !find("journalStatus", j.id)?.reversedBy &&
        !j.reversesId &&
        !all("bankMatches").some(
          (m) =>
            m.journalId === j.id &&
            m.accountId === value.bankAccountId &&
            !m.released,
        ),
    );
    fields =
      `<p class="help wide">${e(value.description)} · ${money(value.amountCents)}. Matching creates no new journal.</p>` +
      select(
        "journalId",
        "Matching transaction",
        "",
        candidates.map((j) => [
          j.id,
          `${j.date} · ${j.description} · Journal ${j.number}`,
        ]),
        "required",
      );
  }
  if (type === "import") {
    label = "Import bank statement CSV";
    fields =
      bankField() +
      `<label class="wide">Statement CSV<input id="statement-file" type="file" accept=".csv,text/csv"></label><div id="import-mapping" class="wide"><p class="help">Choose a CSV to map its columns. Positive amounts mean money in; negative means money out. Check your card statement’s sign convention.</p></div><div id="statement-preview" class="wide"></div>`;
    state.rawCSV = "";
    state.importRows = [];
  }
  if (type === "reconcile") {
    label = "Reconcile bank statement";
    const closed = all("reconciliations")
        .filter(
          (r) => r.bankAccountId === state.bankId && r.status === "closed",
        )
        .sort((a, b) => b.date.localeCompare(a.date)),
      ids = new Set(closed.flatMap((r) => r.journalIds));
    fields =
      bankField() +
      input("date", "Statement ending date", today(), "date", "required") +
      amountInput(
        "endingBalanceCents",
        "Statement ending balance ($)",
        closed[0]?.endingBalanceCents || 0,
      ) +
      `<p class="help wide">Positive register balances are cash/assets; a credit card balance owed is entered negative. Beginning reconciled balance: ${money(closed[0]?.endingBalanceCents || 0)}.</p><div class="wide">${table(
        ["Cleared", "Date", "Transaction", "Amount"],
        M.register(all("journals"), state.bankId)
          .filter((j) => !ids.has(j.id))
          .map(
            (j) =>
              `<tr><td><input type="checkbox" data-reconcile-journal="${j.id}" aria-label="Clear journal ${j.number}"></td><td>${e(j.date)}</td><td>${e(j.description)}</td><td>${money(j.amountCents)}</td></tr>`,
          ),
      )}<div id="reconcile-difference" class="balance-box"></div></div>`;
  }
  if (type === "reopenReconciliation") {
    label = "Reopen statement";
    fields =
      `<p class="warning wide">Reopen statements in reverse date order. This permits corrections; the audit record remains.</p>` +
      area("reason", "Reason for reopening");
  }
  if (type === "settings") {
    label = "Bookkeeping settings";
    const c = state.settings;
    fields =
      input(
        "name",
        "Business name",
        c.name,
        "text",
        'required maxlength="120"',
      ) +
      (!c.active
        ? input(
            "startDate",
            "Bookkeeping start date",
            c.startDate,
            "date",
            "required",
          )
        : "") +
      select(
        "bankAccountId",
        "Default receiving/payment account",
        c.bankAccountId,
        bankOptions(),
        "required",
      ) +
      select(
        "incomeAccountId",
        "Default portal income account",
        c.incomeAccountId,
        accountOptions((a) => a.type === "income"),
        "required",
      ) +
      select(
        "expenseAccountId",
        "Default portal expense account",
        c.expenseAccountId,
        accountOptions((a) => a.type === "expense"),
        "required",
      ) +
      input(
        "taxPercent",
        "Default sales tax (%)",
        c.taxPercent || 0,
        "number",
        'min="0" max="100" step="0.001" required',
      ) +
      area("contact", "Contact details on new invoices", c.contact) +
      area(
        "instructions",
        "Payment instructions on new invoices",
        c.instructions,
      );
  }
  if (type === "closePeriod" || type === "reopenPeriod") {
    label =
      type === "closePeriod"
        ? "Close bookkeeping period"
        : "Reopen bookkeeping period";
    fields =
      input(
        "date",
        type === "closePeriod"
          ? "Close through date"
          : "New earlier close date (blank opens all)",
        type === "closePeriod" ? today() : "",
        "date",
        type === "closePeriod" ? "required" : "",
      ) +
      area("reason", "Reason / review notes") +
      (type === "closePeriod"
        ? check(
            "confirm",
            "I reviewed and reconciled the books through this date.",
          )
        : "");
  }
  if (type === "journal") {
    label = "Advanced journal entry";
    fields =
      input("date", "Journal date", today(), "date", "required") +
      area("reason", "Purpose of adjustment") +
      `<p class="warning wide">For accounting adjustments between non-bank, non-control accounts. Use the normal banking/document forms for money movements and receivables/payables.</p><div class="wide">${head("Balanced entry", btn("Add journal line", "data-add-journal-line"))}<div class="scroll-table"><table class="input-table"><tbody id="journal-lines">${journalLine()}${journalLine()}</tbody></table></div></div>`;
  }
  $("#save-record").hidden = type === "invoiceChoice";
  $("#editor-title").textContent = label;
  $("#editor-fields").innerHTML = fields;
  $("#form-status").textContent = "";
  $("#form-status").className = "";
  $("#save-record").textContent =
    type === "activate"
      ? "Activate reviewed books"
      : type === "import"
        ? "Import selected rows"
        : "Save";
  $("#save-record").disabled = false;
  preview?.preferences(type, value);
  $("#editor").showModal();
  refreshFormMath();
}
function journalLine(line = {}) {
  return `<tr data-journal-line><td>${select(
    "journalAccount",
    "Account",
    line.accountId || "",
    accountOptions((a) => !a.bank && !a.control),
  )}</td><td>${amountInput("journalDebit", "Debit ($)", line.debitCents || 0)}</td><td>${amountInput("journalCredit", "Credit ($)", line.creditCents || 0)}</td><td>${btn("Remove", "data-remove-row")}</td></tr>`;
}
const value = (name) => $("#editor-form").elements.namedItem(name)?.value || "";
const checked = (name) =>
  Boolean($("#editor-form").elements.namedItem(name)?.checked);
function readRows(selector, reader) {
  return [...document.querySelectorAll(selector)].map((row) =>
    reader((name) => row.querySelector(`[name="${name}"]`).value, row),
  );
}
function activationPayload() {
  const balances = readRows("[data-opening-account]", (v, row) => ({
    accountId: row.dataset.openingAccount,
    balanceCents: M.cents(v("openingBalance")),
  })).filter((r) => r.balanceCents);
  const documents = readRows("[data-opening-document]", (v) => {
    const [kind, contactId] = v("openingContact").split(":");
    return {
      kind,
      contactId,
      date: state.settings.startDate,
      dueDate: v("openingDue"),
      portalSourceId: v("openingSource"),
      lines: [
        {
          description: "Opening unpaid balance",
          accountId: v("openingAccount"),
          amountCents: M.cents(v("openingNet")),
        },
      ],
      taxCents: M.cents(v("openingTax")),
    };
  });
  const deposits = readRows("[data-opening-deposit]", (v, row) => ({
    contactId: v("openingDepositClient"),
    portalPaymentId: v("openingPayment"),
    amountCents: M.cents(v("openingDepositAmount")),
    cashAlreadyReported: row.querySelector('[name="openingCashReported"]')
      .checked,
  }));
  return { balances, documents, deposits, confirm: checked("confirm") };
}
function refreshFormMath() {
  try {
    if (state.form?.type === "activate") {
      const p = activationPayload();
      let debit = 0,
        credit = 0;
      for (const row of p.balances) {
        const a = find("accounts", row.accountId),
          n = row.balanceCents * (M.debitNormal(a) ? 1 : -1);
        if (n > 0) debit += n;
        else credit -= n;
      }
      const net = debit - credit;
      const openingDocuments =
        p.documents.reduce(
          (n, d) =>
            n +
            (d.kind === "invoice" ? 1 : -1) *
              (d.lines[0].amountCents + d.taxCents),
          0,
        ) - p.deposits.reduce((n, d) => n + d.amountCents, 0);
      $("#opening-preview").textContent =
        `Opening bank/asset/equity debits ${money(debit)}, credits ${money(credit)}. Opening equity counterpart: ${money(net)} credit (negative means debit). Unpaid documents/deposits add a net ${money(openingDocuments)} credit to opening equity. Review these totals before activation.`;
    }
    if (["invoice", "bill"].includes(state.form?.type)) {
      const rows = readRows("[data-document-line]", (v, row) => ({
        n: M.cents(v("lineAmount")),
        tax: row.querySelector('[name="lineTaxable"]')?.checked,
      }));
      const base = rows.reduce((n, r) => n + r.n, 0),
        tax = Math.round(
          (rows.filter((r) => r.tax).reduce((n, r) => n + r.n, 0) *
            Number(value("taxPercent") || 0)) /
            100,
        );
      $("#document-total").textContent =
        `Subtotal ${money(base)} · Sales tax ${money(tax)} · Total ${money(base + tax)}`;
    }
    if (state.form?.type === "reconcile") {
      const accountId = value("bankAccountId");
      const closed = all("reconciliations")
        .filter((r) => r.bankAccountId === accountId && r.status === "closed")
        .sort((a, b) => b.date.localeCompare(a.date));
      let cleared = closed[0]?.endingBalanceCents || 0;
      for (const el of document.querySelectorAll(
        "[data-reconcile-journal]:checked",
      )) {
        const j = find("journals", el.dataset.reconcileJournal);
        cleared += j.lines
          .filter((l) => l.accountId === accountId)
          .reduce((n, l) => n + M.netLine(l), 0);
      }
      $("#reconcile-difference").textContent =
        `Cleared balance ${money(cleared)} · Difference ${money(M.cents(value("endingBalanceCents")) - cleared)} (must be $0)`;
    }
  } catch (error) {
    const target =
      $("#opening-preview") ||
      $("#document-total") ||
      $("#reconcile-difference");
    if (target) target.textContent = error.message;
  }
}
function previewDocument(d) {
  const contact =
      d.contactDetails ||
      find(d.kind === "invoice" ? "clients" : "vendors", d.contactId) ||
      {},
    b = d.business || state.settings;
  $("#document").innerHTML =
    `<header class="document-header"><div><p class="eyebrow">${e(b.name)}</p><h1>${d.kind === "invoice" ? "Invoice" : "Vendor bill"} ${e(d.number)}</h1><p>${e(b.contact).replace(/\n/g, "<br>")}</p></div><div><strong>${e(d.contactName)}</strong><p>${e(contact.address || "").replace(/\n/g, "<br>")}<br>${e(contact.email || "")}</p></div></header><p>${e(d.title)}<br>Issued ${e(d.date)} · Due ${e(d.dueDate)}</p>${d.status === "void" ? "<p>VOID · retained for history</p>" : ""}${table(
      ["Description", "Amount"],
      d.lines.map(
        (l) =>
          `<tr><td>${e(l.description)}</td><td class="num">${money(l.amountCents)}</td></tr>`,
      ),
    )}<p>Subtotal ${money(d.subtotalCents)}<br>Sales tax ${money(d.taxCents)}<br>Credits / refunds ${money(d.creditedCents)}<br>Paid ${money(d.paidCents)}</p><h2>Remaining balance ${money(d.balanceCents)}</h2><p>${e(b.instructions || "").replace(/\n/g, "<br>")}</p>`;
  $("#preview").showModal();
}
function exportReport(kind) {
  let headers, rows;
  if (kind === "ledger") {
    headers = [
      "Date",
      "Journal",
      "Description",
      "Account code",
      "Account",
      "Debit USD",
      "Credit USD",
      "Source",
    ];
    rows = all("journals")
      .filter((j) => j.date >= state.from && j.date <= state.to)
      .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number)
      .flatMap((j) =>
        j.lines.map((l) => [
          j.date,
          j.number,
          j.description,
          find("accounts", l.accountId)?.code,
          accountName(l.accountId),
          dollars(l.debitCents),
          dollars(l.creditCents),
          j.source,
        ]),
      );
  } else {
    const r = M.profitLoss(
      all("accounts"),
      all("journals"),
      state.from,
      state.to,
      state.basis,
    );
    headers = [
      "Basis",
      "From",
      "Through",
      "Code",
      "Account",
      "Type",
      "Amount USD",
    ];
    rows = r.rows.map((a) => [
      state.basis,
      state.from,
      state.to,
      a.code,
      a.name,
      a.type,
      dollars(a.amountCents),
    ]);
  }
  const blob = new Blob([M.exportCSV(headers, rows)], {
      type: "text/csv;charset=utf-8",
    }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = `accounting-${kind}-${kind === "ledger" ? "accrual" : state.basis}-${state.from}-${state.to}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function renderImportMapping() {
  const header = M.csvRows(state.rawCSV)[0] || [],
    options = [["", "Not used"], ...header.map((h) => [h, h])],
    guess = (names) =>
      header.find((h) => names.includes(h.toLowerCase().trim())) || "";
  $("#import-mapping").innerHTML =
    `<div class="fields">${select("csvDate", "Date column", guess(["date", "transaction date", "posted date"]), options, "required")}${select("csvDescription", "Description column", guess(["description", "memo", "name", "payee"]), options, "required")}${select("csvAmount", "Signed amount column", guess(["amount", "amount usd"]), options)}${select("csvDebit", "Debit / money out column", guess(["debit", "withdrawal", "withdrawals"]), options)}${select("csvCredit", "Credit / money in column", guess(["credit", "deposit", "deposits"]), options)}${select(
      "csvDateFormat",
      "Date format",
      "iso",
      [
        ["iso", "YYYY-MM-DD"],
        ["mdy", "MM/DD/YYYY"],
      ],
    )}${check("csvInvert", "Reverse signs (use if card purchases are positive)")}</div>${btn("Preview mapped rows", "data-preview-statement")}<p class="help">Use a signed Amount column, or separate Debit and Credit columns. No rows are posted to the ledger until approved.</p>`;
  preview?.preferences("mapping");
}
function statementPreview() {
  const mapping = {
    date: value("csvDate"),
    description: value("csvDescription"),
    amount: value("csvAmount"),
    debit: value("csvDebit"),
    credit: value("csvCredit"),
    dateFormat: value("csvDateFormat"),
    invert: checked("csvInvert"),
  };
  state.importRows = M.importRows(state.rawCSV, mapping);
  const accountId = value("bankAccountId"),
    seen = new Set();
  $("#statement-preview").innerHTML = table(
    ["Import", "Date", "Description", "Amount", "Review"],
    state.importRows.map((r, i) => {
      const key = [r.date, r.amountCents, r.description.toLowerCase()].join(
        "|",
      );
      const duplicate =
        seen.has(key) ||
        all("statementRows").some(
          (old) =>
            old.bankAccountId === accountId &&
            old.date === r.date &&
            old.amountCents === r.amountCents &&
            old.description.toLowerCase() === r.description.toLowerCase(),
        );
      seen.add(key);
      r.suspectedDuplicate = duplicate;
      return `<tr><td><input type="checkbox" data-import-row="${i}" aria-label="Import row ${i + 1}" ${duplicate ? "" : "checked"}></td><td>${e(r.date)}</td><td>${e(r.description)}</td><td>${money(r.amountCents)}</td><td>${duplicate ? "Possible duplicate; unchecked. Select only if this is a separate real transaction." : "Ready for bank review"}</td></tr>`;
    }),
  );
}
function formRequest() {
  const f = state.form,
    type = f.type,
    v = f.original,
    p = {};
  if (type === "initialize")
    return {
      action: "initialize",
      payload: {
        name: value("name"),
        startDate: value("startDate"),
        contact: value("contact"),
        instructions: value("instructions"),
      },
    };
  if (type === "activate")
    return { action: "activate", payload: activationPayload() };
  if (type === "account")
    return {
      action: "saveAccount",
      id: v.id,
      payload: {
        code: value("code"),
        ...(preview ? { parentId: value("parentId") } : {}),
        name: value("name"),
        type: value("type"),
        bank: checked("bank"),
        archived: checked("archived"),
        version: v.version || 0,
      },
    };
  if (type === "vendor" || type === "customer") {
    for (const k of ["name", "email", "phone", "address", "notes"])
      p[k] = value(k);
    p.archived = checked("archived");
    p.version = v.version || 0;
    if (type === "vendor") p.clientId = value("clientId");
    else {
      p.locations = v.locations || "";
      p.followUpDate = v.followUpDate || "";
    }
    if (type === "customer" && API.guest?.())
      return { action: "saveCustomer", id: v.id, payload: p };
    return type === "vendor"
      ? { action: "saveVendor", id: v.id, payload: p }
      : { action: "save", collection: "clients", id: v.id, payload: p };
  }
  if (type === "invoice" || type === "bill")
    return {
      action: "issueDocument",
      payload: {
        kind: type,
        contactId: value("contactId"),
        title: value("title"),
        date: value("date"),
        dueDate: value("dueDate"),
        taxPercent: Number(value("taxPercent") || 0),
        lines: readRows("[data-document-line]", (get, row) => ({
          description: get("lineDescription"),
          accountId: get("lineAccount"),
          amountCents: M.cents(get("lineAmount")),
          taxable: row.querySelector('[name="lineTaxable"]')?.checked || false,
        })),
      },
    };
  if (
    type === "pay" ||
    type === "credit" ||
    type === "refund" ||
    type === "retainCredit"
  )
    return {
      action:
        type === "pay"
          ? "payDocument"
          : type === "retainCredit"
            ? "retainCredit"
            : "creditDocument",
      payload: {
        documentId: v.id,
        amountCents: M.cents(value("amountCents")),
        bankAccountId: value("bankAccountId"),
        date: value("date"),
        reason: value("reason"),
        refund: type === "refund",
      },
    };
  if (type === "applyVendorCredit" || type === "refundVendorCredit")
    return {
      action: type,
      payload: {
        creditId: v.id,
        documentId: value("documentId"),
        date: value("date"),
        amountCents: M.cents(value("amountCents")),
        bankAccountId: value("bankAccountId"),
        reason: value("reason"),
      },
    };
  if (type === "voidSettlement")
    return {
      action: "voidSettlement",
      payload: {
        settlementId: v.id,
        date: value("date"),
        reason: value("reason"),
      },
    };
  if (type === "deposit")
    return {
      action: "deposit",
      payload: {
        contactId: value("contactId"),
        date: value("date"),
        amountCents: M.cents(value("amountCents")),
        bankAccountId: value("bankAccountId"),
      },
    };
  if (type === "applyDeposit" || type === "refundDeposit")
    return {
      action: type,
      payload: {
        depositId: v.id,
        documentId: value("documentId"),
        amountCents: M.cents(value("amountCents")),
        bankAccountId: value("bankAccountId"),
        date: value("date"),
        reason: value("reason"),
      },
    };
  if (["bank", "expense", "categorize"].includes(type))
    return {
      action: type === "categorize" ? "categorizeStatement" : "bankTransaction",
      id: type === "categorize" ? v.id : undefined,
      payload: {
        bankAccountId: value("bankAccountId"),
        vendorId: value("vendorId"),
        date: value("date"),
        amountCents:
          type === "categorize"
            ? v.amountCents
            : M.cents(value("amountCents")) *
              (value("direction") === "in" ? 1 : -1),
        description: value("description"),
        splits: readRows("[data-split]", (get) => ({
          accountId: get("splitAccount"),
          amountCents: M.cents(get("splitAmount")),
        })),
      },
    };
  if (type === "transfer")
    return {
      action: "transfer",
      payload: {
        fromAccountId: value("fromAccountId"),
        toAccountId: value("toAccountId"),
        amountCents: M.cents(value("amountCents")),
        date: value("date"),
        description: value("description"),
      },
    };
  if (type === "reverse")
    return {
      action: "reverseTransaction",
      id: v.id,
      payload: { date: value("date"), reason: value("reason") },
    };
  if (type === "match")
    return {
      action: "matchStatement",
      id: v.id,
      payload: { journalId: value("journalId") },
    };
  if (type === "reconcile")
    return {
      action: "reconcile",
      payload: {
        bankAccountId: value("bankAccountId"),
        date: value("date"),
        endingBalanceCents: M.cents(value("endingBalanceCents")),
        journalIds: [
          ...document.querySelectorAll("[data-reconcile-journal]:checked"),
        ].map((el) => el.dataset.reconcileJournal),
      },
    };
  if (type === "reopenReconciliation")
    return {
      action: "reopenReconciliation",
      id: v.id,
      payload: { reason: value("reason") },
    };
  if (type === "closePeriod" || type === "reopenPeriod")
    return {
      action: type,
      payload: {
        date: value("date"),
        reason: value("reason"),
        confirm: checked("confirm"),
      },
    };
  if (type === "settings") {
    for (const k of [
      "name",
      "contact",
      "instructions",
      "bankAccountId",
      "incomeAccountId",
      "expenseAccountId",
    ])
      p[k] = value(k);
    p.taxPercent = Number(value("taxPercent"));
    p.version = state.settings.version || 0;
    if (!state.settings.active) p.startDate = value("startDate");
    return { action: "settings", payload: p };
  }
  if (type === "journal")
    return {
      action: "journal",
      payload: {
        date: value("date"),
        reason: value("reason"),
        lines: readRows("[data-journal-line]", (get) => ({
          accountId: get("journalAccount"),
          debitCents: M.cents(get("journalDebit")),
          creditCents: M.cents(get("journalCredit")),
        })).filter((l) => l.debitCents || l.creditCents),
      },
    };
  if (type === "import") {
    if (!state.importRows.length)
      throw Error("Preview the mapped rows before importing.");
    const rows = [
      ...document.querySelectorAll("[data-import-row]:checked"),
    ].map((el) => {
      const r = state.importRows[Number(el.dataset.importRow)];
      return { ...r, keepDuplicate: r.suspectedDuplicate === true };
    });
    if (!rows.length) throw Error("Select statement rows to import.");
    return {
      action: "importStatement",
      payload: { bankAccountId: value("bankAccountId"), rows },
    };
  }
  throw Error("Unsupported form.");
}
$("#editor-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.busy || !state.allowed || !state.form) return;
  const f = state.form,
    generation = state.generation;
  if (f.type === "invoiceChoice") return;
  state.busy = true;
  $("#save-record").disabled = true;
  $("#editor-fields").inert = true;
  $("#form-status").textContent = "Saving…";
  $("#form-status").className = "";
  try {
    const request = formRequest(),
      fingerprint = JSON.stringify(request);
    if (f.lastInput && f.lastInput !== fingerprint)
      f.requestId = crypto.randomUUID();
    f.lastInput = fingerprint;
    const command =
      f.type === "customer" && !API.guest?.()
        ? API.businessCommand
        : API.command;
    const scroll = window.scrollY;
    const result = f.correction
      ? await preview.submit(f, request)
      : await command({ ...request, requestId: f.requestId });
    if (!result && f.correction) return;
    if (generation === state.generation) preview?.committed(f.type);
    if (!state.allowed || generation !== state.generation) return;
    await load();
    if (!state.allowed || generation !== state.generation) return;
    if (
      ["customer", "vendor"].includes(f.type) &&
      state.view === (f.type === "vendor" ? "Vendors" : "Customers")
    ) {
      state.contactId = result.id || f.original.id;
      history.replaceState(null, "", centerUrl(f.type, state.contactId));
    }
    render();
    $("#editor").close();
    if (f.correction) window.scrollTo(0, scroll);
    state.form = null;
    note(
      request.action === "importStatement"
        ? `${result.added} statement rows added for review; ${result.duplicates} duplicate rows skipped.`
        : "Saved.",
    );
  } catch (error) {
    if (generation === state.generation) {
      $("#form-status").textContent =
        error.message + " Your entries are still here.";
      $("#form-status").className = "error";
    }
  } finally {
    if (generation === state.generation) {
      state.busy = false;
      $("#save-record").disabled = false;
      $("#editor-fields").inert = false;
    }
  }
});
async function runSimple(action, id) {
  if (state.busy) return;
  state.busy = true;
  $("#content").inert = true;
  const generation = state.generation;
  try {
    await API.command({
      action,
      id,
      requestId: crypto.randomUUID(),
      payload: {},
    });
    await load();
    if (generation !== state.generation) return;
    render();
    note("Match removed; the recorded transaction is unchanged.");
  } catch (error) {
    if (generation === state.generation) note(error.message, true);
  } finally {
    if (generation === state.generation) {
      state.busy = false;
      $("#content").inert = false;
    }
  }
}
document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || state.busy || !state.allowed) return;
  const d = button.dataset;
  try {
    preview?.click(d);
    books?.click(d);
    if (d.view) {
      setView(d.view);
    }
    if (d.new) edit(d.new);
    if (d.center) setView(state.view, d.center);
    if (d.centerNew)
      edit(d.centerNew, {
        contactId: state.contactId,
        vendorId: centerRole() === "vendor" ? state.contactId : "",
      });
    if (d.standalone !== undefined) {
      $("#editor").close();
      edit("invoice", { contactId: d.standalone });
    }
    if (d.statement !== undefined) previewStatement();
    if (d.centerFilter !== undefined) {
      state.centerFilters = {
        from: $('#content [name="centerFrom"]').value,
        to: $('#content [name="centerTo"]').value,
        type: $('#content [name="centerType"]').value,
        status: $('#content [name="centerStatus"]').value,
      };
      if (
        state.centerFilters.from &&
        state.centerFilters.to &&
        state.centerFilters.from > state.centerFilters.to
      )
        throw Error("From date must be on or before Through date.");
      renderCenterRows();
    }
    if (d.centerClear !== undefined) {
      state.centerFilters = {};
      renderCenter();
    }

    const editMap = {
      account: ["account", "accounts"],
      vendor: ["vendor", "vendors"],
      customer: ["customer", "clients"],
      pay: ["pay", "documents"],
      credit: ["credit", "documents"],
      refund: ["refund", "documents"],
      voidSettlement: ["voidSettlement", "settlements"],
      retainCredit: ["retainCredit", "documents"],
      applyVendorCredit: ["applyVendorCredit", "vendorCredits"],
      refundVendorCredit: ["refundVendorCredit", "vendorCredits"],
      apply: ["applyDeposit", "deposits"],
      depositRefund: ["refundDeposit", "deposits"],
      reverse: ["reverse", "journals"],
      match: ["match", "statementRows"],
      categorize: ["categorize", "statementRows"],
      reopen: ["reopenReconciliation", "reconciliations"],
    };
    for (const [key, [type, collection]] of Object.entries(editMap))
      if (d[key]) edit(type, find(collection, d[key]));
    if (d.unmatch) {
      if (confirm("Remove this match? The ledger transaction stays unchanged."))
        runSimple("unmatchStatement", d.unmatch);
    }
    if (d.document) previewDocument(find("documents", d.document));
    if (d.addSplit !== undefined)
      $("#splits").insertAdjacentHTML("beforeend", splitRow());
    if (d.addDocumentLine !== undefined)
      $("#document-lines").insertAdjacentHTML(
        "beforeend",
        documentLine(state.form.type),
      );
    if (d.addPortalOpenings !== undefined) {
      const existing = new Set(
        [...document.querySelectorAll('[name="openingSource"]')].map(
          (el) => el.value,
        ),
      );
      for (const doc of all("portalInvoices").filter(
        (d) =>
          d.status !== "void" &&
          d.document.date <= state.settings.startDate &&
          portalUnpaid(d) > 0 &&
          !existing.has(d.id),
      )) {
        $("#opening-documents").insertAdjacentHTML(
          "beforeend",
          openingDocumentRow(),
        );
        fillOpeningInvoice($("#opening-documents").lastElementChild, doc.id);
      }
      state.form.dirty = true;
      refreshFormMath();
    }
    if (d.addOpeningDocument !== undefined)
      $("#opening-documents").insertAdjacentHTML(
        "beforeend",
        openingDocumentRow(),
      );
    if (d.addOpeningDeposit !== undefined)
      $("#opening-deposits").insertAdjacentHTML(
        "beforeend",
        openingDepositRow(),
      );
    if (d.addJournalLine !== undefined)
      $("#journal-lines").insertAdjacentHTML("beforeend", journalLine());
    if (d.removeRow !== undefined) {
      button.closest("tr").remove();
      state.form.dirty = true;
      refreshFormMath();
    }
    if (d.previewStatement !== undefined) statementPreview();
    if (d.reportApply !== undefined) {
      note();
      const from = $('[name="reportFrom"]').value,
        to = $('[name="reportTo"]').value;
      M.profitLoss(
        all("accounts"),
        all("journals"),
        from,
        to,
        $('[name="reportBasis"]').value,
      );
      state.from = from;
      state.to = to;
      state.basis = $('[name="reportBasis"]').value;
      renderReports();
    }
    if (d.export) exportReport(d.export);
  } catch (error) {
    if ($("#editor").open) {
      $("#form-status").textContent = error.message;
      $("#form-status").className = "error";
    } else note(error.message, true);
  }
});
document.addEventListener("input", (event) => {
  if (event.target.name === "centerSearch") {
    state.centerFilters.search = event.target.value;
    renderCenterDirectory();
    preview?.restrict();
  }

  if (event.target.closest("#editor-form") && state.form) {
    if (state.form.correction) {
      state.form.review = null;
      $("#book-review").replaceChildren();
      $("#save-record").textContent = "Review changes";
    }
    state.form.dirty = true;
    refreshFormMath();
  }
});
document.addEventListener("change", async (event) => {
  const el = event.target;
  if (el.name === "centerArchived" || el.name === "centerBalance") {
    state.centerFilters[el.name === "centerArchived" ? "archived" : "balance"] =
      el.value;
    renderCenterDirectory();
    preview?.restrict();
  }
  if (el.name === "invoiceJob") {
    const link = $("#invoice-job-link");
    link.hidden = !el.value;
    link.href =
      "business.html?view=Jobs&record=" + encodeURIComponent(el.value);
  }
  if (el.name === "bankFilter") {
    state.bankId = el.value;
    renderBanking();
    preview?.restrict();
  }
  if (el.name === "bankAccountId" && state.form?.type === "import") {
    state.bankId = el.value;
    state.importRows = [];
    if (state.rawCSV) renderImportMapping();
  }
  if (el.name === "bankAccountId" && state.form?.type === "reconcile") {
    state.bankId = el.value;
    edit("reconcile");
  }
  if (el.name === "openingSource" && el.value)
    fillOpeningInvoice(el.closest("tr"), el.value);
  if (el.name === "openingContact") {
    const row = el.closest("tr");
    row.querySelector('[name="openingAccount"]').value = el.value.startsWith(
      "bill:",
    )
      ? state.settings.expenseAccountId
      : state.settings.incomeAccountId;
  }
  if (el.name === "openingPayment" && el.value) {
    const row = el.closest("tr"),
      p = find("portalPayments", el.value);
    row.querySelector('[name="openingDepositClient"]').value = p.clientId;
    row.querySelector('[name="openingDepositAmount"]').value = dollars(
      portalUnapplied(p),
    );
  }
  if (el.closest("#editor-form") && state.form) {
    if (state.form.correction) {
      state.form.review = null;
      $("#book-review").replaceChildren();
      $("#save-record").textContent = "Review changes";
    }
    state.form.dirty = true;
    refreshFormMath();
  }
  if (el.id === "statement-file")
    try {
      const file = el.files[0];
      if (!file) return;
      if (file.size > 2000000)
        throw Error(
          "Use a CSV smaller than 2 MB; split larger statements into batches of 200 rows.",
        );
      const raw = await file.text();
      if (!state.allowed || state.form?.type !== "import") return;
      state.rawCSV = raw;
      state.importRows = [];
      $("#statement-preview").replaceChildren();
      renderImportMapping();
    } catch (error) {
      $("#form-status").textContent = error.message;
    }
  if (
    [
      "csvDate",
      "csvDescription",
      "csvAmount",
      "csvDebit",
      "csvCredit",
      "csvDateFormat",
      "csvInvert",
      "bankAccountId",
    ].includes(el.name) &&
    state.form?.type === "import"
  ) {
    state.importRows = [];
    $("#statement-preview").replaceChildren();
  }
});
function closeEditor(event) {
  event?.preventDefault();
  if (state.busy) return;
  if (state.form?.dirty && !confirm("Discard unsaved form changes?")) return;
  $("#editor").close();
  state.form = null;
  state.rawCSV = "";
  state.importRows = [];
}
$("#close-editor").onclick = closeEditor;
$("#cancel-editor").onclick = closeEditor;
$("#editor").addEventListener("cancel", closeEditor);
$("#close-preview").onclick = () => $("#preview").close();
$("#print-document").onclick = () => window.print();
$("#sign-in").onclick = async () => {
  try {
    await signInWithPopup(API.auth, new GoogleAuthProvider());
  } catch (error) {
    $("#gate-message").textContent = error.message;
  }
};
$("#switch-account").onclick = () => signOut(API.auth);
$("#sign-out").onclick = () => {
  if (
    !state.busy &&
    (!state.form?.dirty || confirm("Sign out and discard unsaved changes?"))
  )
    signOut(API.auth).catch((error) => note(error.message, true));
};
window.addEventListener("beforeunload", (event) => {
  if (state.form?.dirty || state.busy) {
    event.preventDefault();
    event.returnValue = "";
  }
});
function clearSession() {
  window.BusinessMail?.clear();
  state.allowed = false;
  state.generation++;
  state.data = {};
  state.settings = {};
  state.form = null;
  state.rawCSV = "";
  state.importRows = [];
  state.busy = false;
  state.bankId = "";
  state.contactId = "";
  state.centerFilters = {};
  books?.reset();
  preview?.reset();
  $("#book-switch")?.remove();
  if (books) state.basis = "accrual";
  state.from = "";
  state.to = "";
  $("#content").replaceChildren();
  $("#page-title").textContent = "Accounting";
  $("#business-label").textContent = "Your business books";
  $("#content").inert = false;
  $("#editor-fields").replaceChildren();
  $("#editor-fields").inert = false;
  $("#save-record").disabled = false;
  $("#document").replaceChildren();
  $("#editor").close();
  $("#preview").close();
  $("#app").hidden = true;
  $("#gate").hidden = false;
  note();
}
onAuthStateChanged(API.auth, (user) => {
  stopWatch?.();
  clearSession();
  $("#sign-in").hidden = Boolean(user);
  $("#switch-account").hidden = !user;
  if (!user) {
    $("#gate-message").textContent =
      "Sign in with your approved business account.";
    return;
  }
  if (preview && API.links) {
    const uid = user.uid;
    API.links()
      .then((links) => {
        if (API.auth.currentUser?.uid !== uid || (!links.length && !API.book))
          return;
        const block = document.createElement("div");
        block.id = "book-switch";
        block.innerHTML = select("bookOwner", "Switch books", API.book || "", [
          ["", "My books"],
          ...links.map((l) => [l.id, l.name]),
        ]);
        block.onchange = (ev) =>
          location.assign(
            "accounting.html?books=1" +
              (ev.target.value
                ? "&book=" + encodeURIComponent(ev.target.value)
                : ""),
          );
        if ($("#app").hidden && !API.book) $("#gate").append(block);
        else $("#navigation").before(block);
      })
      .catch(() => {});
  }
  let started = false;
  stopWatch = API.watchAccess(user.uid, async (allowed) => {
    if (!allowed) {
      const switcher = $("#book-switch");
      clearSession();
      if (switcher) $("#gate").append(switcher);
      started = false;
      $("#gate-message").textContent = API.guest?.()
        ? "Use the verified email on your invitation. Ask the owner to check access or renew the link."
        : "Handyman Business approval is required for these private books.";
      return;
    }
    if (started) return;
    started = true;
    state.allowed = true;
    const g = state.generation;
    try {
      await load();
      if (g !== state.generation || !state.allowed) return;
      $("#gate").hidden = true;
      $("#app").hidden = false;
      if ($("#book-switch")) $("#navigation").before($("#book-switch"));
      restoreRoute();
    } catch (error) {
      clearSession();
      started = false;
      $("#gate-message").textContent =
        "The accounting backend or access rules may need deployment. " +
        error.message;
    }
  });
});
