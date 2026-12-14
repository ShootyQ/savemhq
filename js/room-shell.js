import "./business/schedule-model.js";

const paths = {
  Workroom: "M3 10 12 3l9 7v11H3z M9 21v-7h6v7",
  Business: "M3 7h18v14H3z M8 7V3h8v4 M3 12q9 4 18 0 M12 12v4",
  Accounting: "M4 3h16v18H4z M8 7h8 M8 12h1m3 0h1m3 0h.1M8 16h1m3 0h1m3 0h.1",
  AI: "M10 4q0 9 9 9-9 0-9 9 0-9-9-9 9 0 9-9 M19 2v6m-3-3h6",
  Calendar: "M3 5h18v16H3z M7 3v5m10-5v5M3 10h18 M7 14h2m4 0h3",
  Tasks: "M20 12v9H3V4h12 M8 11l4 4L22 4",
  Reports: "M4 20V11m7 9V4m7 16v-6",
  Search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0 M15 15l6 6",
  Alerts: "M4 18h16l-2-4v-4a6 6 0 0 0-12 0v4z M10 21h4 M12 2v2",
  Settings: "M3 6h4m4 0h10M3 18h10m4 0h4M7 4h4v4H7zM13 16h4v4h-4z",
  Menu: "M3 6h18M3 12h18M3 18h18",
  Collapse: "M12 6l-6 6 6 6m6-12-6 6 6 6",
  Previous: "M15 5l-7 7 7 7",
  Next: "M9 5l7 7-7 7",
  Close: "M5 5l14 14M19 5 5 19",
  New: "M12 4v16M4 12h16",
};
const icon = (key) =>
  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const $ = (s) => document.querySelector(s);
const pages = {
  Workroom: "workroom-control.html",
  Business: "business.html",
  Accounting: "accounting.html",
};
export function route(app, view, record, extra = {}) {
  const query = new URLSearchParams({ room: "1", ...extra });
  if (view) query.set("view", view);
  if (record) query.set("record", record);
  return pages[app] + "?" + query;
}
export function preference(uid, key, value) {
  try {
    const id = "savemroom:" + uid + ":" + key;
    if (value !== undefined) localStorage.setItem(id, value);
    return localStorage.getItem(id);
  } catch {
    return null;
  }
}
const money = (cents) =>
  (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 ? 2 : 0,
  });
const day = (date) =>
  [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
function shift(date, n) {
  const d = new Date(date);
  d.setDate(d.getDate() + n);
  return d;
}
const link = (label, url, detail = "") =>
  `<a href="${esc(url)}"><strong>${esc(label)}</strong><small>${esc(detail)}</small></a>`;
const biz = (view, id) => route("Business", view, id);
const desk = (view) => route("Workroom", view);
const books = (view, id) => route("Accounting", view, id);
const documentUrl = (d) =>
  route("Accounting", d.kind === "bill" ? "Purchases" : "Sales", null, {
    document: d.id,
  });

export function mountRoom({ page, user, apps, watch, params }) {
  const work = page === "Workroom",
    business = apps.includes("Business"),
    personal = apps.includes("Workroom");
  const data = {},
    subscriptions = new Map(),
    failures = new Set();
  const signal = new AbortController();
  const listen = (el, event, fn) =>
    el.addEventListener(event, fn, { signal: signal.signal });
  let selected = new Date(),
    week = false,
    panel = "",
    closed = false;
  const pref = (key, v) => preference(user.uid, key, v);
  const name = user.displayName || user.email || "My account";
  const shell = document.createElement("div");
  shell.id = "room-shell";
  const button = (key, label) =>
    `<button type="button" data-room="${key}" title="${label}" aria-label="${label}">${icon(key)}<span>${label}</span></button>`;
  const navLink = (key, label, url, current = false) =>
    `<a href="${esc(url)}" title="${label}" aria-label="${label}" ${current ? 'aria-current="page"' : ""}>${icon(key)}<span>${label}</span></a>`;
  shell.innerHTML = `<div id="room-shade" hidden></div>
    <aside id="room-side" aria-label="SaveMRoom">
      <div class="room-brand"><img src="savemroom.svg" alt=""><strong>SaveMRoom</strong>${button("Collapse", "Collapse sidebar")}</div>
      <nav aria-label="Applications">${apps.map((app) => navLink(app, app, route(app), app === page)).join("")}
        <div id="room-ai" hidden>${navLink("AI", "AI Estimator", route("Business", "Estimates", null, { create: "ai" }))}</div>
      </nav>
      <nav aria-label="Shortcuts">${personal ? navLink("Calendar", "Calendar", desk("calendar")) + navLink("Tasks", "Tasks", desk("work")) : ""}
        ${business ? navLink("Reports", "Reports", page === "Accounting" ? books("Reports") : biz("Reports")) : ""}
      </nav>
      <footer>${button("Settings", "Settings")}<button data-room="Settings" aria-label="My account"><b>${esc(
        name
          .split(/\s+/)
          .slice(0, 2)
          .map((v) => v[0])
          .join("")
          .toUpperCase(),
      )}</b><span>${esc(name)}</span></button></footer>
    </aside>
    <header id="room-bar">${button("Menu", "Menu")}<strong>${page}</strong>
      ${button("Search", "Search workspace")}${button("Alerts", "Notifications")}${button("New", "New")}
    </header>
    <dialog id="room-dialog" aria-labelledby="room-heading"><header><h2 id="room-heading"></h2>${button("Close", "Close")}</header><div id="room-options"></div><div id="room-results"></div></dialog>`;
  document.body.prepend(shell);
  document.body.classList.add("ledger");
  document.title = page + " | SaveMRoom";
  const popup = $("#room-dialog"),
    options = $("#room-options"),
    results = $("#room-results");
  const dashboard = document.createElement("section");
  dashboard.id = "room-day";
  if (work) $('[data-workroom-view-panel="today"]').prepend(dashboard);
  const mobile = matchMedia("(max-width: 760px)");
  const host = $("#app, #workroom-control");
  function menu(open) {
    const slim = !mobile.matches && pref("compact") === "yes";
    document.body.classList.toggle("room-slim", slim);
    const drawer = mobile.matches && open;
    shell.classList.toggle("drawer", drawer);
    host.inert = $("#room-bar").inert = drawer;
    $("#room-shade").hidden = !drawer;
    $("#room-side").inert = mobile.matches && !drawer;
    const toggle = $('[data-room="Collapse"]');
    toggle.title = mobile.matches
      ? "Close navigation"
      : slim
        ? "Expand sidebar"
        : "Collapse sidebar";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.setAttribute(
      "aria-expanded",
      String(!slim && (!mobile.matches || drawer)),
    );
    $('[data-room="Menu"]').setAttribute("aria-expanded", String(drawer));
    if (drawer) toggle.focus();
  }
  menu(false);
  listen(mobile, "change", () => menu(false));
  listen($("#room-shade"), "click", () => menu(false));
  listen(document, "keydown", (event) => {
    if (event.key === "Escape" && shell.classList.contains("drawer"))
      menu(false);
    if (
      (event.ctrlKey || event.metaKey) &&
      event.key.toLowerCase() === "k" &&
      !$("dialog[open]") &&
      !document.body.classList.contains("workroom-dialog-open")
    ) {
      event.preventDefault();
      open("Search");
    }
  });
  function subscribe(key) {
    if (subscriptions.has(key)) return;
    subscriptions.set(
      key,
      watch(
        key,
        (value) => {
          if (closed) return;
          failures.delete(key);
          data[key] = value;
          refresh();
        },
        () => {
          if (!closed) {
            failures.add(key);
            delete data[key];
            refresh();
          }
        },
      ),
    );
  }
  function alerts() {
    const today = day(new Date());
    const list = [];
    for (const t of data.tasks || []) {
      const due = t.dueDate?.toDate?.();
      if (t.status !== "done" && due && day(due) <= today)
        list.push(link(t.title, desk("work"), "Task · " + day(due)));
    }
    for (const d of data.documents || [])
      if (d.status !== "void" && d.dueDate && d.dueDate <= today)
        list.push(
          link(
            d.number + " · " + d.contactName,
            documentUrl(d),
            money(d.balanceCents) + " due " + d.dueDate,
          ),
        );
    return list;
  }
  function refresh() {
    $("#room-ai").hidden = !(
      data.ai?.aiEstimates?.enabled && data.platform?.enabled
    );
    $('[data-room="Alerts"]').classList.toggle("pending", alerts().length > 0);
    if (work) renderDay(dashboard, data, selected, week, failures, business);
    if (popup.open) fill();
  }
  function fill() {
    let rows = [];
    if (panel === "New") {
      if (personal)
        rows.push(
          link("Task", route("Workroom", "work", null, { create: "task" })),
          link(
            "Calendar event",
            route("Workroom", "calendar", null, { create: "event" }),
          ),
        );
      if (business) {
        for (const [title, view, type] of [
          ["Estimate", "Estimates", "estimates"],
          ["Customer", "Clients", "clients"],
          ["Receipt", "Expenses", "expenses"],
          ["Time entry", "Jobs", "timeEntries"],
        ])
          rows.push(
            link(title, route("Business", view, null, { create: type })),
          );
        if (data.books?.active)
          for (const [title, view, type] of [
            ["Invoice", "Sales", "invoice"],
            ["Vendor bill", "Purchases", "bill"],
          ])
            rows.push(
              link(title, route("Accounting", view, null, { create: type })),
            );
        else rows.push(link("Accounting setup", books("Overview")));
      }
    }
    if (panel === "Settings") {
      rows = apps.map((a) =>
        link(
          a + " settings",
          route(a, a === "Workroom" ? "settings" : "Settings"),
        ),
      );
      if (personal) rows.push(link("Open TV display", "workroom.html"));
      rows.push(
        link("Open original layout", pages[page]),
        '<button data-room="logout">Sign out</button>',
      );
    }
    if (panel === "Search") {
      const q = $("#room-query").value.trim().toLowerCase();
      const candidates = apps.map((a) => [a, route(a), "Workspace"]);
      for (const [key, label, view] of [
        ["jobs", "Job", "Jobs"],
        ["clients", "Customer", "Clients"],
        ["estimates", "Estimate", "Estimates"],
        ["vendors", "Vendor", "Vendors"],
        ["tasks", "Task", "work"],
        ["history", "Document", ""],
      ]) {
        for (const r of data[key] || []) {
          const text = [
            r.number || r.document?.number,
            r.name || r.title || r.contactName,
          ]
            .filter(Boolean)
            .join(" · ");
          const url =
            key === "history"
              ? documentUrl(r)
              : key === "tasks"
                ? desk(view)
                : key === "vendors"
                  ? books(view, r.id)
                  : biz(view, r.id);
          candidates.push([text, url, r.kind || label]);
        }
      }
      rows = candidates
        .filter(([title, , kind]) =>
          (title + " " + kind).toLowerCase().includes(q),
        )
        .slice(0, 40)
        .map((x) => link(...x));
    }
    if (panel === "Alerts") rows = alerts();
    const waiting = [...subscriptions.keys()].some(
      (k) => !(k in data) && !failures.has(k),
    );
    results.innerHTML =
      (rows.join("") ||
        `<p>${waiting ? "Loading…" : panel === "Search" ? "No matches found." : "No due tasks or payments."}</p>`) +
      (failures.size
        ? "<p role='status'>Some workspace data is unavailable.</p>"
        : "");
  }
  function open(kind) {
    menu(false);
    panel = kind;
    $("#room-heading").textContent = {
      Search: "Search workspace",
      Settings: "Account & settings",
      Alerts: "Due and overdue",
      New: "Create new",
    }[kind];
    options.innerHTML = "";
    if (kind === "Search") {
      options.innerHTML =
        '<input type="search" id="room-query" aria-label="Search workspace" placeholder="Search by name, title or number">';
      $("#room-query").oninput = fill;
      if (business)
        ["clients", "estimates", "jobs", "vendors", "history"].forEach(
          subscribe,
        );
    }
    if (kind === "Settings") {
      options.innerHTML = `<p>${esc(name)}</p><label>Start page on this device<select>${apps.map((a) => `<option>${a}</option>`).join("")}</select></label><p>Applies when you open SaveMRoom. Direct links still open their own page.</p>`;
      const select = options.querySelector("select");
      select.value = apps.includes(pref("landing")) ? pref("landing") : apps[0];
      select.onchange = () => {
        if (pref("landing", select.value) !== select.value)
          select.after(" Browser storage is unavailable.");
      };
    }
    fill();
    popup.showModal();
    if (kind === "Search") $("#room-query").focus();
  }
  listen(shell, "click", (event) => {
    const action = event.target.closest("[data-room]")?.dataset.room;
    if (!action) return;
    if (action === "Collapse") {
      if (!mobile.matches)
        pref("compact", pref("compact") === "yes" ? "no" : "yes");
      menu(false);
    } else if (action === "Menu") menu(true);
    else if (action === "Close") popup.close();
    else if (action === "logout") {
      popup.close();
      $("#sign-out, #workroom-sign-out").click();
    } else open(action);
  });
  listen(dashboard, "click", (event) => {
    const b = event.target.closest("[data-day]");
    if (!b) return;
    const value = b.dataset.day;
    if (value === "today") {
      selected = new Date();
      week = false;
    } else if (value === "week") week = !week;
    else selected = shift(selected, Number(value) * (week ? 7 : 1));
    refresh();
    dashboard.querySelector('[data-day="' + value + '"]').focus();
  });
  // Preserve the preview when following links between the existing applications.
  listen(document, "click", (event) => {
    const a = event.target.closest("a[href]");
    if (
      !a ||
      shell.contains(a) ||
      a.origin !== location.origin ||
      !Object.values(pages).includes(a.pathname.split("/").pop())
    )
      return;
    const u = new URL(a.href);
    u.searchParams.set("room", "1");
    a.href = u.href;
  });
  if (personal) subscribe("tasks");
  if (business) ["ai", "platform", "books", "documents"].forEach(subscribe);
  if (work) {
    subscribe("calendarEvents");
    if (business) ["jobs", "visits", "schedules"].forEach(subscribe);
  }
  refresh();
  const stopRoute = openRequested(page, params);
  return () => {
    closed = true;
    signal.abort();
    stopRoute();
    subscriptions.forEach((stop) => stop());
    host.inert = false;
    popup.close();
    shell.remove();
    dashboard.remove();
    document.body.classList.remove("ledger", "room-slim");
  };
}

function openRequested(page, params) {
  const view = params.get("view"),
    action = params.get("create"),
    id = params.get("document");
  const work = page === "Workroom";
  if (work && view) {
    const tab = [...document.querySelectorAll(".workroom-view-tab")].find(
      (t) => t.dataset.workroomView === view && !t.hidden,
    );
    tab?.click();
  }
  let target;
  if (work && ["task", "event"].includes(action))
    target = '[data-open-quick-add="' + action + '"]';
  if (
    page === "Business" &&
    ["clients", "timeEntries", "estimates", "expenses"].includes(action)
  )
    target = '[data-new="' + action + '"]';
  if (page === "Business" && action === "ai") target = "[data-ai-build]";
  if (page === "Accounting" && ["invoice", "bill"].includes(action))
    target = '[data-new="' + action + '"]';
  if (page === "Accounting" && id)
    target = '[data-document="' + CSS.escape(id) + '"]';
  if (!target) return () => {};
  const content = $("#content") || $("#workroom-control");
  const observer = new MutationObserver(attempt);
  const timer = setTimeout(stop, 15000);
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
  }
  function attempt() {
    if (content.getAttribute("aria-busy") === "true") return;
    const button = $(target);
    if (!button || button.disabled || (button.closest("[hidden]") && !work))
      return;
    stop();
    const url = new URL(location.href);
    for (const key of ["create", "document"]) {
      params.delete(key);
      url.searchParams.delete(key);
    }
    history.replaceState(history.state, "", url);
    button.click();
  }
  observer.observe(content, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-busy"],
  });
  attempt();
  return stop;
}

function renderDay(root, data, date, week, failures, business) {
  const first = day(date),
    last = day(shift(date, week ? 6 : 0)),
    now = new Date(),
    today = day(now);
  const within = (d) => d >= first && d <= last;
  const jobs = new Map((data.jobs || []).map((j) => [j.id, j.title]));
  const events = (data.calendarEvents || [])
    .filter((e) => within(e.date))
    .map((e) => ({
      date: e.date,
      time: e.allDay ? "" : e.time,
      title: e.title,
      type: "Personal",
      url: desk("calendar"),
    }));
  const visits = (data.visits || []).filter((v) => within(v.date));
  for (const v of visits)
    events.push({
      date: v.date,
      time: v.start,
      title: jobs.get(v.jobId) || "Job visit",
      type: "Visit",
      url: biz("Jobs", v.jobId),
    });
  for (const plan of data.schedules || [])
    for (const item of plan.items || []) {
      for (const d of window.BusinessSchedule.itemDates(plan, item)) {
        if (
          within(d) &&
          !visits.some(
            (v) =>
              v.jobId === plan.jobId &&
              v.scheduleItemId === item.id &&
              v.date === d,
          )
        )
          events.push({
            date: d,
            time: "",
            title: [jobs.get(plan.jobId), item.title]
              .filter(Boolean)
              .join(" · "),
            type: "Project",
            url: biz("Schedule", plan.jobId),
          });
      }
    }
  events.sort((a, b) =>
    (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")),
  );
  const open = (data.documents || [])
    .filter((d) => d.status !== "void" && d.balanceCents > 0)
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  const invoices = open.filter((d) => d.kind === "invoice");
  const bills = open.filter(
    (d) =>
      d.kind === "bill" &&
      d.dueDate >= today &&
      d.dueDate <= day(shift(now, 6)),
  );
  const total = (rows) =>
    data.documents ? money(rows.reduce((n, d) => n + d.balanceCents, 0)) : "—";
  const metric = (title, value, url) =>
    `<a href="${url}"><span>${title}</span><strong>${value}</strong></a>`;
  const tasks = (data.tasks || [])
    .filter((t) => t.status !== "done")
    .sort(
      (a, b) =>
        (a.dueDate?.toMillis?.() ?? Infinity) -
        (b.dueDate?.toMillis?.() ?? Infinity),
    );
  const dateTitle = date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const row = (e) => {
    const d = new Date(e.date + "T" + (e.time || "00:00"));
    const label = e.time
      ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
      : "All day";
    return `<a class="room-event" href="${esc(e.url)}"><time>${week ? d.toLocaleDateString("en-US", { weekday: "short" }) + " " : ""}${label}</time><strong data-kind="${e.type}">${esc(e.title)}<small>${e.type}</small></strong></a>`;
  };
  const missing = [
    "calendarEvents",
    ...(business ? ["visits", "jobs", "schedules"] : []),
  ];
  root.innerHTML = `<div class="room-date"><h1>${week ? "Next 7 days" : first === today ? "Today" : "Agenda"}</h1>
    <div><button data-day="-1" aria-label="Previous">${icon("Previous")}</button>${dateTitle}<button data-day="1" aria-label="Next">${icon("Next")}</button></div>
    <div><button data-day="today" aria-pressed="${!week && first === today}">Today</button><button data-day="week" aria-pressed="${week}">Week</button></div></div>
    ${failures.size ? '<p role="status">Some records could not load. Figures and events may be incomplete.</p>' : ""}
    <div class="room-metrics">${business ? metric(week ? "Visits this week" : "Scheduled visits", data.visits ? visits.length : "—", biz("Calendar")) : ""}
    ${business && data.books?.active ? metric("Outstanding invoices", total(invoices), books("Sales")) + metric("Bills due in 7 days", total(bills), books("Purchases")) : metric("Open tasks", data.tasks ? tasks.length : "—", desk("work"))}</div>
    <div class="room-columns"><article><h2>${icon("Calendar")}Schedule</h2>
      ${events.map(row).join("") || `<p>${missing.some((k) => failures.has(k)) ? "Schedule unavailable." : missing.every((k) => k in data) ? "No events scheduled." : "Loading schedule…"}</p>`}
      <a href="${desk("calendar")}">Personal calendar</a> ${business ? ' · <a href="' + biz("Calendar") + '">Business calendar</a>' : ""}</article>
      <div><article><h2>${icon("Tasks")}Tasks</h2>
      ${
        tasks
          .slice(0, 4)
          .map(
            (t) =>
              `<button class="room-task" data-complete-task="${esc(t.id)}" aria-label="Complete ${esc(t.title)}">${esc(t.title)}</button>`,
          )
          .join("") || `<p>${data.tasks ? "No open tasks." : "—"}</p>`
      }<a href="${desk("work")}">View all tasks</a></article>
      ${
        business && data.books?.active
          ? `<article><h2>${icon("Accounting")}Invoices</h2>${
              invoices
                .slice(0, 3)
                .map(
                  (d) =>
                    `<a class="room-invoice" href="${documentUrl(d)}"><span>${esc(d.contactName || d.number)}</span><strong>${money(d.balanceCents)}</strong><small class="${d.dueDate < today ? "late" : ""}">${d.dueDate < today ? "Overdue" : esc(d.dueDate)}</small></a>`,
                )
                .join("") ||
              `<p>${data.documents ? "No open invoices." : "—"}</p>`
            }<a href="${books("Sales")}">View all invoices</a></article>`
          : ""
      }</div>
    </div>`;
}
