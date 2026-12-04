import * as API from "./api.js?v=print-all-1";
import {
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
const M = window.MCATuition,
  $ = (s) => document.querySelector(s),
  clone = (x) => JSON.parse(JSON.stringify(x));
const e = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const state = {
  allowed: false,
  epoch: 0,
  view: "families",
  config: clone(M.DEFAULTS),
  settingsVersion: 0,
  families: [],
  family: null,
  dirty: false,
  busy: false,
  query: "",
  grade: "",
  import: null,
  plans: [],
};
const titles = {
  families: "Families",
  editor: "Family tuition",
  settings: "Rates & partners",
  import: "Import spreadsheet",
  scholarships: "Scholarships",
};
const btn = (text, attrs = "", primary = false) =>
  `<button type="button" class="${primary ? "" : "secondary"}" ${attrs}>${e(text)}</button>`;
function input(key, label, value = "", type = "text", attrs = "") {
  return `<label>${e(label)}<input name="${e(key)}" type="${type}" value="${e(value)}" ${attrs}></label>`;
}
function select(key, label, value, options) {
  return `<label>${e(label)}<select name="${e(key)}">${options.map(([v, t]) => `<option value="${e(v)}" ${String(value) === String(v) ? "selected" : ""}>${e(t)}</option>`).join("")}</select></label>`;
}
const yesno = (key, label, value) =>
  select(key, label, value ? "yes" : "no", [
    ["no", "No"],
    ["yes", "Yes"],
  ]);
const area = (key, label, value = "") =>
  `<label class="wide">${e(label)}<textarea name="${e(key)}">${e(value)}</textarea></label>`;
const dollars = (n) => (n / 100).toFixed(2);
function notice(text = "", error = false) {
  $("#notice").textContent = text;
  $("#notice").className = error ? "error" : "";
}
function canLeave() {
  return (
    !state.dirty || confirm("Leave this page and discard unsaved changes?")
  );
}
function newStudent() {
  return {
    id: crypto.randomUUID(),
    name: "",
    grade: "K",
    years: 0,
    sda: false,
    mtka: false,
    conference: false,
    tier: "",
    partnerId: "",
    scholarship: 0,
  };
}
async function reload() {
  const epoch = state.epoch;
  const data = await API.load(state.config.year);
  if (!state.allowed || epoch !== state.epoch) return;
  state.config = data.config?.data || {
    ...clone(M.DEFAULTS),
    year: state.config.year,
  };
  state.settingsVersion = data.config?.version || 0;
  state.families = data.families.map((f) => ({
    ...M.normalizeFamily(f.data),
    id: f.id,
    version: f.version,
  }));
  state.loaded = true;
}
function nav(view) {
  state.view = view;
  $("#page-title").textContent = titles[view];
  document
    .querySelectorAll("[data-view]")
    .forEach((b) => b.toggleAttribute("aria-current", b.dataset.view === view));
  render();
}
function render() {
  if (!state.allowed) return;
  $("#new-family").hidden = state.view === "editor";
  if (state.view === "families") renderFamilies();
  if (state.view === "editor") renderEditor();
  if (state.view === "settings") renderSettings();
  if (state.view === "import") renderImport();
  if (state.view === "scholarships") renderScholarships();
}
function renderFamilies() {
  const results = state.families.map((f) => {
    try {
      return { f, r: M.calculate(f, state.config) };
    } catch {
      return { f, r: null };
    }
  });
  const students = state.families.reduce((a, f) => a + f.students.length, 0);
  $("#content").innerHTML =
    `<p class="muted tagline">Every student, every award, one clear plan. Manage your ${e(state.config.year)} families and prepare their payment agreements here.</p><div class="metrics">${[
      ["Families", state.families.length, "In this school year"],
      ["Students", students, "Across PK–12"],
      [
        "Net annual tuition",
        M.money(results.reduce((a, x) => a + (x.r?.net || 0), 0)),
        "Before full-payment savings",
      ],
    ]
      .map(
        ([label, value, copy]) =>
          `<section class="metric"><span class="eyebrow">${label}</span><strong class="value">${value}</strong><small>${copy}</small></section>`,
      )
      .join(
        "",
      )}</div><section class="panel"><div class="section-head"><h2>Your families</h2><div class="actions"><span class="pill">${e(state.config.year)}</span>${btn("Print all families", `data-print-all ${state.families.length ? "" : "disabled"}`)}</div></div><div class="filters"><label>Find a family or student<input id="family-search" placeholder="Search names…" value="${e(state.query)}"></label><label>Grade<select id="grade-filter"><option value="">All grades</option>${M.GRADES.map((g) => `<option ${g === state.grade ? "selected" : ""}>${g}</option>`).join("")}</select></label></div><div id="family-results"></div></section>`;
  familyResults();
}
function familyResults() {
  const q = state.query.toLowerCase();
  const rows = state.families.filter(
    (f) =>
      (!q ||
        [f.name, f.parents, ...f.students.map((s) => s.name)]
          .join(" ")
          .toLowerCase()
          .includes(q)) &&
      (!state.grade || f.students.some((s) => s.grade === state.grade)),
  );
  $("#family-results").innerHTML = rows.length
    ? `<div class="table-wrap"><table><thead><tr><th>Family</th><th>Students / grades</th><th class="number">Annual tuition</th><th>Payment option</th><th></th></tr></thead><tbody>${rows
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((f) => {
          let result;
          try {
            result = M.calculate(f, state.config);
          } catch {}
          return `<tr><td><strong>${e(f.name)}</strong><span class="muted">${e(f.parents)}</span></td><td>${f.students.map((s) => `${e(s.name)} <span class="muted">/ ${e(s.grade)}</span>`).join("<br>")}</td><td class="number">${result ? M.money(result.net) : "Review needed"}</td><td>${f.months === 1 ? "Full pay" : f.months === 2 ? "Twice a year (semesterly)" : e(f.months) + " months"}</td><td>${btn("Open", `data-open="${e(f.id)}"`)}</td></tr>`;
        })
        .join("")}</tbody></table></div>`
    : `<div class="empty"><h2>${state.families.length ? "No matching families" : "Start with a family"}</h2><p class="muted">${state.families.length ? "Try another name or grade." : "Add students and their grades, or import your existing spreadsheet."}</p>${btn("New family", "data-new-family", true)} ${btn("Import CSV", "data-go-import")}</div>`;
}
const labels = {
  tuition: "Base tuition",
  conference: "Conference employee",
  subsidy: "MCA subsidy",
  sda: "SDA member",
  mtka: "MTKA member",
  partner: "Partner church",
  worthy: "Outreach / Worthy",
  scholarship: "Scholarship",
  sibling: "Sibling",
  loyalty: "Loyalty",
  match: "MCA match",
  pfe: "PFE",
};
function studentCard(s, i) {
  return `<section class="panel student" data-student="${i}"><div class="section-head"><h3>Student ${i + 1}${i === 0 ? " · First child" : ""}</h3><div class="actions">${i > 0 ? btn("Make first child", `data-first="${i}"`) : ""}${btn("Remove", `data-remove="${i}"`)}</div></div><div class="form-grid">${input("name", "Student name", s.name, "text", 'required maxlength="160"')}${select(
    "grade",
    "Grade",
    s.grade,
    M.GRADES.map((g) => [g, g]),
  )}${input("years", "Years attended", s.years, "number", 'min="0" max="30" step="1" required')}${yesno("conference", "Conference employee discount", s.conference)}${yesno("sda", "SDA church member", s.sda)}${yesno("mtka", "MTKA church member", s.mtka)}${select("partnerId", "Partner church", s.partnerId, [["", "None"], ...state.config.partners.map((p) => [p.id, p.name])])}${select("tier", "Outreach / Worthy eligibility", s.tier, [["", "None"], ...M.TIERS.map((t) => [t, t])])}${input("scholarship", "Scholarship ($)", dollars(s.scholarship), "number", 'min="0" step="0.01" required')}<p class="help">MCA subsidy applies automatically. Four or more years earns loyalty aid.${i > 0 ? " This child receives the sibling discount." : ""}</p></div></section>`;
}
function renderEditor() {
  const f = state.family;
  $("#content").innerHTML =
    `<div class="section-head">${btn("All families", "data-back")}<span id="family-record-status" class="muted">${e(state.config.year)} · ${f.version ? "Saved family" : "New family"}</span></div><form id="family-form"><div class="editor-layout"><div class="editor-main"><section class="panel"><div class="section-head"><h2>Family details</h2><span class="pill">Only you</span></div><div class="form-grid">${input("familyName", "Family name", f.name, "text", 'required maxlength="160"')}${input("parents", "Parent / guardian names", f.parents, "text", 'maxlength="240"')}${input("email", "Email", f.email, "email", 'maxlength="240"')}${input("phone", "Phone", f.phone, "tel", 'maxlength="80"')}${select(
      "paymentMethod",
      "Payment method",
      f.paymentMethod || "To be arranged",
      ["To be arranged", "ACH", "Check", "Cash", "Other"].map((x) => [x, x]),
    )}${select("months", "Payment option", f.months, [
      [12, "12 months"],
      [10, "10 months"],
      [9, "9 months"],
      [2, "Twice a year (semesterly)"],
      [1, "Full pay · " + state.config.prepayPercent + "% after aid"],
    ])}${input("startDate", "First payment date", f.startDate, "date", "required")}${area("agreementNotes", "Family-facing agreement notes", f.agreementNotes)}${area("notes", "Private notes — never printed", f.notes)}</div></section><div class="section-head"><h2>Students & aid</h2>${btn("Add student", "data-add-student", true)}</div><div id="students">${f.students.map(studentCard).join("")}</div><section class="panel"><h2>Payment plan history</h2><p class="help">Finalized plans preserve these rates and amounts. Later edits create a new plan; previous plans remain available.</p><div id="plan-history">${state.plans.length ? state.plans.map((p) => `<div class="plan-card section-head"><div><strong>${e(p.createdAt?.toDate?.().toLocaleDateString("en-US") || "Saved plan")}</strong><br><span class="muted">${M.money(p.data.total)} · ${p.data.installments.length === 1 ? "Full pay" : p.data.installments.length === 2 ? "Twice a year (semesterly)" : p.data.installments.length + " payments"}</span></div>${btn("View saved plan", `data-plan="${e(p.id)}"`)}</div>`).join("") : '<p class="muted">No finalized plans yet.</p>'}</div></section></div><aside id="calculation" class="panel summary" aria-live="polite"></aside></div><div class="save-bar"><span id="save-status" class="muted">${state.dirty ? "Unsaved changes" : "Ready to edit"}</span><div class="actions">${btn("Preview payment plan", "data-preview")}${btn("Finalize & save plan", "data-finalize")}<button type="submit" id="save-family">Save family</button></div></div></form>`;
  updateCalculation();
}
function readFamily() {
  const form = $("#family-form");
  if (!form) return;
  const v = (name) => form.elements.namedItem(name)?.value || "";
  Object.assign(state.family, {
    name: v("familyName").trim(),
    parents: v("parents"),
    email: v("email"),
    phone: v("phone"),
    notes: v("notes"),
    agreementNotes: v("agreementNotes"),
    paymentMethod: v("paymentMethod"),
    months: Number(v("months")),
    startDate: v("startDate"),
  });
  document.querySelectorAll("[data-student]").forEach((card) => {
    const s = state.family.students[Number(card.dataset.student)],
      field = (n) => card.querySelector(`[name="${n}"]`).value;
    Object.assign(s, {
      name: field("name").trim(),
      grade: field("grade"),
      years: Number(field("years")),
      sda: field("sda") === "yes",
      mtka: field("mtka") === "yes",
      conference: field("conference") === "yes",
      partnerId: field("partnerId"),
      tier: field("tier"),
      scholarship: M.cents(field("scholarship")),
    });
  });
}
function updateCalculation() {
  try {
    readFamily();
    const r = M.calculate(state.family, state.config),
      f = state.family;
    const installment = M.schedule(
      f.months === 1 ? r.prepay : r.net,
      f.months,
      f.startDate,
    );
    $("#calculation").innerHTML =
      `<span class="eyebrow">ANNUAL FAMILY TUITION</span><div class="value">${M.money(r.net)}</div><dl><div><dt>Base tuition</dt><dd>${M.money(r.tuition)}</dd></div><div><dt>Total aid</dt><dd>−${M.money(r.aid)}</dd></div><div><dt>Full-pay savings</dt><dd>${M.money(r.savings)}</dd></div><div><dt>Full-pay total</dt><dd>${M.money(r.prepay)}</dd></div></dl><hr><h3>${f.months === 1 ? "Full payment" : f.months === 2 ? "Twice a year (semesterly)" : f.months + "-month plan"}</h3><p>${M.money(installment[0].amount)}${f.months === 1 ? "" : f.months === 2 ? " first semester" : " per month"}</p><p class="help">${f.months === 1 ? "Due " + e(f.startDate) : f.months === 2 ? "First payment due " + e(installment[0].due) + ". Second payment " + M.money(installment[1].amount) + " due " + e(installment[1].due) + "." : "Final payment " + M.money(installment.at(-1).amount) + ". Dates begin " + e(f.startDate) + "."}</p>${r.students
        .map(
          (s) =>
            `<div class="plan-card"><strong>${e(s.name)}</strong><p>${M.money(s.net)}</p><details><summary>Tuition &amp; aid breakdown</summary><dl><div><dt>Base tuition</dt><dd>${M.money(s.tuition)}</dd></div>${M.KEYS.filter(
              (k) => s.deductions[k],
            )
              .map(
                (k) =>
                  `<div><dt>${e(labels[k])}</dt><dd>−${M.money(s.deductions[k])}</dd></div>`,
              )
              .join(
                "",
              )}</dl></details><small>${s.worthyLabel}: ${M.money(s.deductions.worthy)} · Paid by ${s.worthyPayer}</small></div>`,
        )
        .join(
          "",
        )}${r.excessAid ? '<p class="warning">Aid exceeds tuition for a student. Net is capped at $0; review before finalizing.</p>' : ""}`;
  } catch (error) {
    $("#calculation").innerHTML =
      `<span class="eyebrow">LIVE CALCULATION</span><h3>Add family details</h3><p>${e(error.message)}</p>`;
  }
}
async function openFamily(f) {
  if (!canLeave()) return;
  state.family = M.normalizeFamily(f);
  state.dirty = false;
  state.plans = [];
  nav("editor");
  if (f.version) {
    const epoch = state.epoch;
    const plans = await API.plans(f.id);
    if (epoch === state.epoch && state.family?.id === f.id) {
      state.plans = plans;
      renderEditor();
    }
  }
}
function createFamily() {
  return openFamily({
    id: crypto.randomUUID(),
    version: 0,
    name: "",
    parents: "",
    email: "",
    phone: "",
    notes: "",
    months: 12,
    startDate: state.config.year.slice(0, 4) + "-07-01",
    students: [newStudent()],
  });
}
async function saveFamily() {
  const form = $("#family-form");
  if (!form.reportValidity()) throw Error("Complete the required fields.");
  readFamily();
  M.calculate(state.family, state.config);
  const version = await API.saveFamily(state.family, state.config);
  state.family.version = version;
  state.dirty = false;
  await reload();
  $("#save-status").textContent = "Saved securely to your workspace.";
  $("#family-record-status").textContent =
    state.config.year + " · Saved family";
  notice("Family saved.");
}
function documentMarkup(plan, id = "") {
  const { family: f, result: r, settings: c, installments } = plan;
  return `<div class="doc-head"><div><span class="eyebrow">${e(c.schoolName)} / ${e(plan.year)}</span><h1>Family payment plan</h1><p>${e(c.contact).replace(/\n/g, "<br>")}</p></div><div><strong>${e(f.name)} family</strong><br>${e(f.parents)}<br>${e(f.email)}<br>${e(f.phone)}</div></div><p>${id ? "Finalized plan · " + e(id) : "DRAFT · Not yet finalized"}</p>${Array.from(
    { length: Math.ceil(r.students.length / 3) },
    (_, i) => {
      const students = r.students.slice(i * 3, i * 3 + 3);
      return `<div class="table-wrap"><table><thead><tr><th>Tuition / aid</th>${students.map((s) => `<th class="number">${e(s.name)}<br>Grade ${e(s.grade)}</th>`).join("")}</tr></thead><tbody><tr><td>Annual tuition</td>${students.map((s) => `<td class="number">${M.money(s.tuition)}</td>`).join("")}</tr>${M.KEYS.filter(
        (k) => students.some((s) => s.deductions[k]),
      )
        .map(
          (k) =>
            `<tr><td>${e(labels[k])}</td>${students.map((s) => `<td class="number">−${M.money(s.deductions[k])}${k === "worthy" && s.deductions[k] ? "<br><small>" + s.worthyLabel + " · " + s.worthyPayer + "</small>" : ""}</td>`).join("")}</tr>`,
        )
        .join(
          "",
        )}<tr><td><strong>Net tuition after aid</strong></td>${students.map((s) => `<td class="number"><strong>${M.money(s.net)}</strong></td>`).join("")}</tr></tbody></table></div>`;
    },
  ).join(
    "",
  )}<div class="doc-total">Family tuition after aid: <strong>${M.money(r.net)}</strong>${installments.length === 1 ? `<br>Full-payment savings (${c.prepayPercent}%): −${M.money(r.savings)}<br>Amount due: <strong>${M.money(plan.total)}</strong>` : ""}</div><p>Payment method: ${e(f.paymentMethod || "To be arranged")}</p><h2>${installments.length === 1 ? "Full payment" : installments.length === 2 ? "Twice-yearly (semester) payment schedule" : installments.length + "-month payment schedule"}</h2><table><thead><tr><th>Payment</th><th>Due date</th><th class="number">Amount</th></tr></thead><tbody>${installments.map((p, i) => `<tr><td>${i + 1}</td><td>${e(p.due)}</td><td class="number">${M.money(p.amount)}</td></tr>`).join("")}</tbody></table><p><strong>Total scheduled: ${M.money(plan.total)}</strong></p><p>${e(c.instructions).replace(/\n/g, "<br>")}</p><p>${e(f.agreementNotes || "").replace(/\n/g, "<br>")}</p><div class="signatures"><span>Parent / guardian signature · Date</span><span>School representative · Date</span></div>`;
}
function showPreview(markup, title) {
  $("#preview-title").textContent = title;
  $("#print-document").innerHTML = markup;
  $("#preview").showModal();
}
function preview(plan, id = "") {
  showPreview(
    `<section class="family-plan">${documentMarkup(plan, id)}</section>`,
    "Family payment plan",
  );
}
async function previewAllFamilies() {
  const epoch = state.epoch;
  await reload();
  if (!state.allowed || epoch !== state.epoch) return;
  if (!state.families.length)
    throw Error("Add a family before printing payment plans.");
  const errors = [],
    plans = [];
  for (const family of [...state.families].sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    try {
      plans.push(M.plan(family, state.config));
    } catch (error) {
      errors.push(family.name + ": " + error.message);
    }
  }
  if (errors.length)
    throw Error(
      "Some families need attention before printing: " + errors.join("; "),
    );
  showPreview(
    plans
      .map(
        (plan) =>
          `<section class="family-plan">${documentMarkup(plan)}</section>`,
      )
      .join(""),
    `All families · ${plans.length} payment plans · ${state.config.year}`,
  );
}
function renderSettings() {
  const c = state.config;
  $("#content").innerHTML =
    `<p class="muted tagline">School-year defaults for new calculations. Finalized payment plans keep the rates they were issued with.</p><form id="settings-form"><section class="panel settings-section"><h2>School details</h2><div class="form-grid">${input("schoolName", "School name", c.schoolName, "text", 'required maxlength="160"')}${area("contact", "School contact details shown on plans", c.contact)}${area("instructions", "Payment instructions shown on plans", c.instructions)}</div></section>${["lower", "high"].map((b) => `<section class="panel settings-section"><h2>${b === "lower" ? "PK–8" : "Grades 9–12"}</h2><div class="form-grid">${["tuition", "subsidy", "sda", "loyalty"].map((k) => input(b + "-" + k, labels[k] + " ($)", dollars(c[b][k]), "number", 'required min="0" step="0.01"')).join("")}${M.TIERS.map((t, i) => input(b + "-worthy-" + i, "Outreach / Worthy · " + t + " ($)", dollars(c[b].worthy[i]), "number", 'required min="0" step="0.01"')).join("")}</div></section>`).join("")}<section class="panel settings-section"><h2>Shared discounts</h2><div class="form-grid">${input("mtka", "MTKA member award ($)", dollars(c.mtka), "number", 'required min="0" step="0.01"')}${input("sibling", "Each child after first ($)", dollars(c.sibling), "number", 'required min="0" step="0.01"')}${input("conferencePercent", "Conference employee (%)", c.conferencePercent, "number", 'required min="0" max="100" step="0.01"')}${input("prepayPercent", "Full payment after aid (%)", c.prepayPercent, "number", 'required min="0" max="100" step="0.01"')}</div></section><section class="panel settings-section"><div class="section-head"><h2>Partner churches</h2>${btn("Add partner church", "data-add-partner")}</div><p class="help">Awards apply per student. Enter a separate amount for each school division.</p><div id="partners">${c.partners.map(partnerRow).join("")}</div></section><div class="save-bar"><span class="help">Rates apply to ${e(c.year)}. Loyalty begins at 4 years.</span><button id="save-settings">Save settings</button></div></form>`;
}
function partnerRow(p) {
  return `<div class="partner-row" data-partner="${e(p.id)}">${input("partnerName", "Church name", p.name, "text", 'required maxlength="160"')}${input("partnerLower", "PK–8 award ($)", dollars(p.lower), "number", 'required min="0" step="0.01"')}${input("partnerHigh", "9–12 award ($)", dollars(p.high), "number", 'required min="0" step="0.01"')}${btn("Remove", "data-remove-partner")}</div>`;
}
function readSettings() {
  const form = $("#settings-form"),
    c = clone(state.config),
    val = (n) => form.elements.namedItem(n).value;
  for (const k of ["schoolName", "contact", "instructions"]) c[k] = val(k);
  for (const b of ["lower", "high"]) {
    for (const k of ["tuition", "subsidy", "sda", "loyalty"])
      c[b][k] = M.cents(val(b + "-" + k));
    c[b].worthy = M.TIERS.map((_, i) => M.cents(val(b + "-worthy-" + i)));
  }
  for (const k of ["mtka", "sibling"]) c[k] = M.cents(val(k));
  for (const k of ["conferencePercent", "prepayPercent"]) c[k] = Number(val(k));
  c.partners = Array.from(document.querySelectorAll("[data-partner]")).map(
    (row) => ({
      id: row.dataset.partner,
      name: row.querySelector('[name="partnerName"]').value.trim(),
      lower: M.cents(row.querySelector('[name="partnerLower"]').value),
      high: M.cents(row.querySelector('[name="partnerHigh"]').value),
    }),
  );
  return M.settings(c);
}
function renderScholarships() {
  const rows = state.families.flatMap((f) =>
    f.students.map((s) => ({
      f,
      s,
      award: s.scholarship || 0,
    })),
  );
  $("#content").innerHTML =
    `<p class="muted tagline">Scholarships are applied per student and combine with all other applicable aid. Open a family to change an award.</p><div class="metrics"><section class="metric"><span class="eyebrow">Scholarships awarded</span><strong class="value">${M.money(rows.reduce((n, r) => n + r.award, 0))}</strong><small>${rows.filter((r) => r.award > 0).length} students receiving scholarships</small></section></div><section class="panel"><h2>Student scholarships</h2>${
      rows.length
        ? `<div class="table-wrap"><table><thead><tr><th>Student</th><th>Family</th><th>Grade</th><th class="number">Annual award</th><th></th></tr></thead><tbody>${rows
            .sort(
              (a, b) => b.award - a.award || a.f.name.localeCompare(b.f.name),
            )
            .map(
              ({ f, s, award }) =>
                `<tr><td>${e(s.name)}</td><td>${e(f.name)}</td><td>${e(s.grade)}</td><td class="number">${M.money(award)}</td><td>${btn("Edit award", `data-open="${e(f.id)}"`)}</td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : '<p class="muted">Add a family to start recording scholarship awards.</p>'
    }</section>`;
}
function renderImport() {
  $("#content").innerHTML =
    `<section class="panel"><h2>Bring your spreadsheet with you</h2><p class="muted tagline">Preview families before importing. All families use the current school-year rates. Review membership, years attended, and partner churches before issuing a plan.</p><label class="upload-box">Detailed by Student CSV<input id="csv-file" type="file" accept=".csv,text/csv"><small>The file is read in your browser. Only selected families are saved to your private Firebase workspace.</small></label><div id="import-preview">${state.import ? importPreview() : ""}</div></section>`;
}
function importPreview() {
  return `<div class="section-head"><h2>${state.import.families.length} families found</h2><span class="muted">Review before importing</span></div><p class="warning">Tuition and aid are calculated automatically. Enter actual years attended and confirm partner churches; spreadsheet totals may differ. Payment dates begin July 1 of the school year by default. Uncheck families you do not want to import.</p>${state.import.warnings.map((w) => `<p class="help">${e(w)}</p>`).join("")}${state.import.families.map((f, i) => `<div class="import-entry"><label class="check-label"><input type="checkbox" data-import-family="${i}" checked>${e(f.name)} · ${f.students.length} students · ${M.money(M.calculate(f, state.config).net)}</label>${state.families.some((old) => old.name.toLowerCase() === f.name.toLowerCase()) ? '<p class="warning">A family with this name already exists. Uncheck this entry to avoid a duplicate.</p>' : ""}${f.warnings.length ? `<details><summary>${f.warnings.length} review notes</summary><ul>${f.warnings.map((w) => `<li>${e(w)}</li>`).join("")}</ul></details>` : ""}</div>`).join("")}<div class="save-bar"><p class="help">Existing records will not be overwritten.</p>${btn("Import selected families", "data-import-confirm", true)}</div>`;
}
async function handleClick(event) {
  const button = event.target.closest("button");
  if (!button || !state.allowed || state.busy) return;
  const d = button.dataset;
  try {
    if (d.view) {
      if (canLeave()) {
        state.dirty = false;
        nav(d.view);
      }
      return;
    }
    if (d.newFamily !== undefined) {
      await createFamily();
      return;
    }
    if (d.goImport !== undefined) {
      if (canLeave()) {
        state.dirty = false;
        nav("import");
      }
      return;
    }
    if (d.open) {
      await openFamily(state.families.find((f) => f.id === d.open));
      return;
    }
    if (d.back !== undefined) {
      if (canLeave()) {
        state.dirty = false;
        nav("families");
      }
      return;
    }
    if (d.addStudent !== undefined) {
      readFamily();
      if (state.family.students.length >= 20)
        throw Error("A family can have at most 20 students.");
      state.family.students.push(newStudent());
      state.dirty = true;
      renderEditor();
      return;
    }
    if (d.remove !== undefined) {
      readFamily();
      if (confirm("Remove this student from the draft?")) {
        state.family.students.splice(Number(d.remove), 1);
        state.dirty = true;
        renderEditor();
      }
      return;
    }
    if (d.first !== undefined) {
      readFamily();
      const [s] = state.family.students.splice(Number(d.first), 1);
      state.family.students.unshift(s);
      state.dirty = true;
      renderEditor();
      return;
    }
    if (d.printAll !== undefined) {
      state.busy = true;
      $("#content").inert = true;
      button.disabled = true;
      await previewAllFamilies();
      return;
    }
    if (d.preview !== undefined) {
      if (!$("#family-form").reportValidity()) return;
      readFamily();
      preview(M.plan(state.family, state.config));
      return;
    }
    if (d.plan) {
      const p = state.plans.find((p) => p.id === d.plan);
      preview(p.data, p.id);
      return;
    }
    if (d.addPartner !== undefined) {
      $("#partners").insertAdjacentHTML(
        "beforeend",
        partnerRow({ id: crypto.randomUUID(), name: "", lower: 0, high: 0 }),
      );
      state.dirty = true;
      return;
    }
    if (d.removePartner !== undefined) {
      const id = button.closest("[data-partner]").dataset.partner;
      if (
        state.families.some((f) => f.students.some((s) => s.partnerId === id))
      )
        throw Error(
          "This church is assigned to a student. Reassign those students before removing it.",
        );
      button.closest("[data-partner]").remove();
      state.dirty = true;
      return;
    }
    if (d.finalize !== undefined) {
      if (!$("#family-form").reportValidity()) return;
      readFamily();
      M.plan(state.family, state.config);
      if (
        !confirm(
          "Save this family and create a finalized payment plan? Current rates and amounts will be preserved.",
        )
      )
        return;
      const reviewedConfig = clone(state.config);
      state.busy = true;
      $("#content").inert = true;
      button.disabled = true;
      await saveFamily();
      const p = await API.finalize(state.family, reviewedConfig);
      state.plans.unshift(p);
      renderEditor();
      preview(p.data, p.id);
      notice("Finalized payment plan saved.");
    }
    if (d.importConfirm !== undefined) {
      const selected = Array.from(
        document.querySelectorAll("[data-import-family]:checked"),
      ).map((el) => state.import.families[Number(el.dataset.importFamily)]);
      if (!selected.length) throw Error("Select at least one family.");
      if (
        !confirm(
          "Import " +
            selected.length +
            " families? Existing records will remain unchanged.",
        )
      )
        return;
      const duplicates = selected.some((f) =>
        state.families.some(
          (old) => old.name.toLowerCase() === f.name.toLowerCase(),
        ),
      );
      if (
        duplicates &&
        !confirm(
          "Some family names already exist. Import these as additional records anyway?",
        )
      )
        return;
      state.busy = true;
      $("#content").inert = true;
      button.disabled = true;
      const ids = selected.map((f) => {
        if (!f.importId) f.importId = crypto.randomUUID();
        return f.importId;
      });
      await API.importFamilies(selected, state.config, ids);
      state.import = null;
      await reload();
      nav("families");
      notice(
        "Selected families imported. Review eligibility and years attended before issuing plans.",
      );
    }
  } catch (error) {
    notice(error.message, true);
  } finally {
    state.busy = false;
    $("#content").inert = false;
    button.disabled = false;
  }
}
document.addEventListener("click", handleClick);
$("#new-family").onclick = () => {
  if (!state.busy) createFamily().catch((err) => notice(err.message, true));
};
document.addEventListener("input", (event) => {
  if (event.target.id === "family-search") {
    state.query = event.target.value;
    familyResults();
    return;
  }
  if (event.target.closest("#family-form")) {
    state.dirty = true;
    $("#save-status").textContent = "Unsaved changes";
    updateCalculation();
  }
  if (event.target.closest("#settings-form")) state.dirty = true;
});
document.addEventListener("change", async (event) => {
  if (event.target.id === "grade-filter") {
    state.grade = event.target.value;
    familyResults();
  }
  if (event.target.closest("#family-form")) {
    state.dirty = true;
    updateCalculation();
  }
  if (event.target.id === "csv-file") {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 2000000) throw Error("Choose a CSV smaller than 2 MB.");
      const text = await file.text();
      state.import = M.importCSV(text, state.config);
      if (!state.import.families.length)
        throw Error("No student families were found.");
      $("#import-preview").innerHTML = importPreview();
      notice("Import preview ready. Nothing has been saved yet.");
    } catch (error) {
      state.import = null;
      $("#import-preview").replaceChildren();
      notice(error.message, true);
    }
  }
});
document.addEventListener("submit", async (event) => {
  if (!["family-form", "settings-form"].includes(event.target.id)) return;
  event.preventDefault();
  if (state.busy || !state.allowed) return;
  state.busy = true;
  const button = event.submitter;
  button.disabled = true;
  try {
    if (event.target.id === "family-form") await saveFamily();
    else {
      const c = readSettings();
      state.settingsVersion = await API.saveSettings(c, state.settingsVersion);
      state.config = c;
      state.dirty = false;
      notice("School-year rates and partner churches saved.");
    }
  } catch (error) {
    notice(error.message + " Your entries are still here.", true);
  } finally {
    state.busy = false;
    $("#content").inert = false;
    button.disabled = false;
  }
});
$("#close-preview").onclick = () => $("#preview").close();
$("#print").onclick = () => window.print();
$("#sign-in").onclick = async () => {
  try {
    await signInWithPopup(API.auth, new GoogleAuthProvider());
  } catch (error) {
    $("#gate-message").textContent = error.message;
  }
};
$("#switch-account").onclick = () =>
  signOut(API.auth).catch(
    (error) => ($("#gate-message").textContent = error.message),
  );
$("#sign-out").onclick = () => {
  if (canLeave()) signOut(API.auth).catch((err) => notice(err.message, true));
};
window.addEventListener("beforeunload", (event) => {
  if (state.dirty) {
    event.preventDefault();
    event.returnValue = "";
  }
});
onAuthStateChanged(API.auth, async (user) => {
  state.allowed = false;
  state.epoch++;
  const epoch = state.epoch;
  state.families = [];
  state.family = null;
  state.import = null;
  state.plans = [];
  state.config = clone(M.DEFAULTS);
  state.settingsVersion = 0;
  state.dirty = false;
  state.busy = false;
  state.query = "";
  state.grade = "";
  $("#app").hidden = true;
  $("#gate").hidden = false;
  $("#content").replaceChildren();
  $("#print-document").replaceChildren();
  $("#preview").close();
  notice();
  $("#sign-in").hidden = Boolean(user);
  $("#switch-account").hidden = !user;
  if (!user) {
    $("#gate-message").textContent =
      "Sign in with your verified Desk owner account.";
    return;
  }
  if (!API.session(user)) {
    $("#gate-message").textContent =
      "MCA Tuition is private to the verified Desk owner.";
    return;
  }
  try {
    state.allowed = true;
    await reload();
    if (epoch !== state.epoch) return;
    $("#gate").hidden = true;
    $("#app").hidden = false;
    nav("families");
  } catch (error) {
    state.allowed = false;
    $("#gate-message").textContent =
      "The private workspace could not be loaded. Firebase access rules may need deployment. " +
      error.message;
  }
});
