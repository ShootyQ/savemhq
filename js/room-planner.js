const minutes = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
const pad = (n) => String(n).padStart(2, "0");
const clock = (n) => pad(Math.floor(n / 60)) + ":" + pad(n % 60);
const time = (d) => clock(d.getHours() * 60 + d.getMinutes());
const label = (n) =>
  (Math.floor(n / 60) % 12 || 12) +
  (n % 60 ? ":" + pad(n % 60) : "") +
  (n < 720 ? " AM" : " PM");
const format = (d, opts = { month: "short", day: "numeric" }) =>
  d.toLocaleDateString("en-US", opts);
const valid = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);

// A connected group of overlapping appointments shares the day column.
function lanes(events) {
  let group = [],
    ends = [],
    until = 0;
  function finish() {
    for (const e of group) e.width = 100 / ends.length;
    group = [];
    ends = [];
  }
  for (const e of events) {
    if (e.from >= until) finish();
    let index = ends.findIndex((v) => v <= e.from);
    if (index < 0) index = ends.length;
    e.lane = index;
    ends[index] = e.to;
    group.push(e);
    until = Math.max(until, e.to);
  }
  finish();
}

export function createPlanner({
  root,
  data,
  failures,
  business,
  pref,
  actions,
  listen,
  esc,
  icon,
  day,
  shift,
  money,
  desk,
  biz,
  books,
  documentUrl,
}) {
  let selected = new Date(),
    week = pref("view")
      ? pref("view") === "week"
      : !matchMedia("(max-width:760px)").matches;
  let expanded = false,
    selection = "",
    manual = false,
    events = [],
    drag = null,
    hourStart,
    notice = "";
  const modal = document.createElement("dialog");
  modal.id = "room-edit";
  modal.setAttribute("aria-labelledby", "room-edit-title");
  document.body.append(modal);
  const widgets = {
    metrics: "Summary cards",
    tasks: "Tasks",
    ...(business ? { invoices: "Open invoices" } : {}),
    google: "Google Calendar",
    weekends: "Always show weekends",
  };
  const show = (k) =>
    pref("show-" + k) !== "off" &&
    (k !== "weekends" || pref("show-" + k) === "on");
  function collect(first, last) {
    const rows = [];
    function add(type, record, date, start, end, title, jobId) {
      if (!date || date < first || date > last) return;
      const timed = valid(start),
        from = timed ? minutes(start) : 0;
      const to =
        valid(end) && minutes(end) > from
          ? minutes(end)
          : Math.min(from + 60, 1440);
      rows.push({
        type,
        record,
        date,
        from,
        to,
        timed,
        title,
        jobId,
        key: type + ":" + record.id + ":" + date,
        editable: type === "Visit" || type === "Personal",
        range: timed
          ? label(from) +
            (valid(end) || to === 1440 ? " – " + label(to % 1440) : "")
          : "All day",
      });
    }
    for (const r of data.calendarEvents || [])
      add("Personal", r, r.date, r.allDay ? "" : r.time, r.endTime, r.title);
    if (show("google"))
      for (const r of data.google?.upcomingEvents || []) {
        const start = r.start?.toDate(),
          end = r.end?.toDate();
        if (!start) {
          add("Google", r, r.date, "", "", r.title);
          continue;
        }
        for (let d = start; day(d) <= last; d = shift(d, 1)) {
          const date = day(d);
          if (
            end &&
            (date > day(end) ||
              (date === day(end) &&
                time(end) === "00:00" &&
                date !== day(start)))
          )
            break;
          add(
            "Google",
            r,
            date,
            date === day(start) ? time(start) : "00:00",
            end ? (date === day(end) ? time(end) : "23:59") : "",
            r.title,
          );
          if (!end) break;
        }
      }
    const names = new Map((data.jobs || []).map((j) => [j.id, j.title]));
    const linked = new Set();
    for (const v of data.visits || []) {
      add(
        "Visit",
        v,
        v.date,
        v.start,
        v.end,
        names.get(v.jobId) || "Job visit",
        v.jobId,
      );
      if (v.scheduleItemId)
        linked.add(JSON.stringify([v.jobId, v.scheduleItemId, v.date]));
    }
    for (const plan of data.schedules || [])
      for (const item of plan.items || []) {
        for (const d of window.BusinessSchedule.itemDates(plan, item)) {
          if (!linked.has(JSON.stringify([plan.jobId, item.id, d])))
            add(
              "Project",
              { ...item, id: plan.jobId + ":" + item.id },
              d,
              "",
              "",
              item.title,
              plan.jobId,
            );
        }
      }
    return rows.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        Number(a.timed) - Number(b.timed) ||
        a.from - b.from,
    );
  }
  function block(e) {
    const pos = e.timed
      ? 'style="top:' +
        ((e.from - hourStart) / 60) * 64 +
        "px;height:" +
        Math.max(20, ((e.to - e.from) / 60) * 64 - 3) +
        "px;width:calc(" +
        e.width +
        "% - 4px);left:calc(" +
        e.lane * e.width +
        '% + 2px)"'
      : "";
    return `<button class="room-event" data-kind="${e.type}" data-slot="${events.indexOf(e)}" draggable="${e.editable}" aria-pressed="${selection === e.key}" title="${esc(e.title + " · " + e.range)}" ${pos}><strong>${esc(e.title)}</strong><small>${e.range}</small></button>`;
  }
  function grid(days) {
    const timed = events.filter((e) => e.timed);
    hourStart =
      Math.floor(Math.min(480, ...timed.map((e) => e.from)) / 60) * 60;
    const until =
      Math.ceil(Math.max(1020, ...timed.map((e) => e.to)) / 60) * 60;
    const hours = Array.from(
      { length: (until - hourStart) / 60 },
      (_, i) => hourStart + 60 * i,
    );
    const columns = days.map((d) => {
      const rows = events.filter((e) => e.date === day(d));
      const slots = rows.filter((e) => e.timed);
      lanes(slots);
      return {
        date: day(d),
        head: format(d, { weekday: "short" }) + " " + d.getDate(),
        slots,
        all: rows.filter((e) => !e.timed),
      };
    });
    return `<div class="plan-scroll"><div class="plan-grid" style="--days:${days.length};--hours:${hours.length}">
     <span></span>${columns.map((c) => `<b class="${c.date === day(new Date()) ? "current" : ""}">${c.head}</b>`).join("")}
     ${columns.some((c) => c.all.length) ? "<small>All day</small>" + columns.map((c) => `<div data-drop="${c.date}">${c.all.map(block).join("")}</div>`).join("") : ""}
     <div class="plan-hours">${hours.map((h) => "<small>" + label(h) + "</small>").join("")}</div>
     ${columns.map((c) => `<div class="plan-day" data-drop="${c.date}">${c.slots.map(block).join("")}</div>`).join("")}</div></div>`;
  }
  function task(t) {
    return `<button class="room-task" data-complete-task="${esc(t.id)}" aria-pressed="${t.status === "done"}">${esc(t.title)}</button>`;
  }
  function detail(e, invoices, tasks) {
    const job = e?.jobId && data.jobs?.find((j) => j.id === e.jobId);
    const client = job && data.clients?.find((c) => c.id === job.clientId);
    const checks = job
      ? (data.tasks || []).filter(
          (t) => t.source === "room-job" && t.projectId === job.id,
        )
      : [];
    const bills = job
      ? invoices.filter(
          (d) =>
            d.jobId === job.id ||
            (job.clientId && d.contactId === job.clientId),
        )
      : invoices;
    const linked = job ? bills.reduce((n, d) => n + d.balanceCents, 0) : 0;
    return `${
      e
        ? `<article class="plan-detail"><small>${job ? "Job details" : e.type}</small>
   <h2>${esc(e.title)}</h2>${esc(client?.name || e.record.location || "")}
   <p>${format(new Date(e.date + "T12:00"), { weekday: "short", month: "short", day: "numeric" })} · ${e.range}</p>
   ${job && show("tasks") ? checks.map(task).join("") + '<button data-plan="task">＋ Add job task</button>' : ""}
   <div class="plan-actions">${e.editable ? '<button data-plan="move">Reschedule</button>' : ""}
   ${job ? `<a href="${biz("Jobs", job.id)}">Open job</a>` : ""}
   ${e.type === "Project" ? `<a href="${biz("Schedule", e.jobId)}">Edit schedule</a>` : e.type === "Google" ? '<a href="https://calendar.google.com/" target="_blank" rel="noopener">Open Google Calendar</a>' : ""}</div></article>`
        : ""
    }
   ${
     business && show("invoices") && data.books?.active
       ? `<article><h2>${icon("Accounting")}${job ? "Customer invoices" : "Open invoices"}</h2>
   ${job && data.documents ? `<p>Outstanding · <strong>${money(linked)}</strong></p>` : ""}
   ${
     bills
       .slice(0, 3)
       .map(
         (d) =>
           `<a class="room-invoice" href="${documentUrl(d)}"><span>${esc(d.number)}<br>${esc(d.contactName)}</span><strong>${money(d.balanceCents)}</strong>${d.dueDate && d.dueDate < day(new Date()) ? '<small class="late">Overdue</small>' : ""}</a>`,
       )
       .join("") ||
     `<p>${data.documents ? "No open invoices." : "Balance unavailable."}</p>`
   }
   <a href="${job?.clientId ? books("Customers", job.clientId) : books("Sales")}">${job?.clientId ? "Customer center" : "View all invoices"}</a></article>`
       : ""
   }
   ${
     show("tasks")
       ? `<article><h2>${icon("Tasks")}Tasks</h2>${tasks
           .filter((t) => !checks.includes(t))
           .slice(0, 4)
           .map(task)
           .join("")}<a href="${desk("work")}">View all tasks</a></article>`
       : ""
   }`;
  }
  function render() {
    const scroll = root.querySelector(".plan-scroll");
    const today = day(new Date());
    const start = week
      ? shift(selected, -((selected.getDay() + 6) % 7))
      : selected;
    const days = Array.from({ length: week ? 7 : 1 }, (_, i) =>
      shift(start, i),
    );
    events = collect(day(start), day(days.at(-1)));
    if (
      week &&
      !show("weekends") &&
      ![0, 6].includes(selected.getDay()) &&
      !events.some((e) => e.date >= day(days[5]))
    )
      days.length = 5;
    const visits = events.filter((e) => e.type === "Visit");
    const picked =
      (manual && events.find((e) => e.key === selection)) ||
      visits[0] ||
      events[0];
    if (picked) selection = picked.key;
    const open = (data.documents || [])
      .filter((d) => d.status !== "void" && d.balanceCents > 0)
      .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
    const invoices = open.filter((d) => d.kind === "invoice"),
      bills = open.filter(
        (d) =>
          d.kind === "bill" &&
          d.dueDate >= today &&
          d.dueDate <= day(shift(new Date(), 6)),
      );
    const tasks = (data.tasks || [])
      .filter((t) => t.status !== "done")
      .sort(
        (a, b) =>
          (a.dueDate?.toMillis?.() ?? Infinity) -
          (b.dueDate?.toMillis?.() ?? Infinity),
      );
    const total = (rows) =>
      data.documents
        ? money(rows.reduce((n, d) => n + d.balanceCents, 0))
        : "—";
    const metric = (title, value, url) =>
      `<a href="${url}"><span>${title}</span><strong>${value}</strong></a>`;
    const connected = !document.querySelector(".workroom-google-panel")?.hidden;
    const sync = data.google?.lastSyncAt?.toDate();
    const google = !connected
      ? "Enable Google Calendar"
      : data.google?.syncError
        ? "Google sync needs attention"
        : sync
          ? "Google · synced " + format(sync) + " " + label(minutes(time(sync)))
          : "Google Calendar";
    const todayInView = day(start) <= today && today <= day(days.at(-1));
    const side = detail(picked, invoices, tasks);
    root.innerHTML = `<div class="room-date"><h1>${week ? (todayInView ? "This week" : "Week") : day(selected) === today ? "Today" : "Day"}</h1>
   <div><button data-day="-1" aria-label="Previous">${icon("Previous")}</button>${format(start)}${week ? " – " + format(days.at(-1)) : ""}, ${days.at(-1).getFullYear()}<button data-day="1" aria-label="Next">${icon("Next")}</button><button data-day="today">Today</button></div>
   <div><button data-day="day" aria-pressed="${!week}">Day</button><button data-day="week" aria-pressed="${week}">Week</button><button data-plan="customize">${icon("Settings")} Customize</button></div></div>
   <p role="status">${esc(notice)} ${failures.size ? "Some records could not load. Figures and events may be incomplete." : ""}</p>
   ${
     show("metrics") && !expanded
       ? `<div class="room-metrics">${business ? metric("Scheduled visits", data.visits ? visits.length : "—", biz("Calendar")) : ""}
   ${business && data.books?.active ? metric("Outstanding invoices", total(invoices), books("Sales")) + metric("Bills due in 7 days", total(bills), books("Purchases")) : metric("Open tasks", data.tasks ? tasks.length : "—", desk("work"))}</div>`
       : ""
   }
   <div class="room-columns ${expanded || !side.trim() ? "plan-wide" : ""}"><article class="plan-calendar">
   <header><h2>${icon("Calendar")}${week ? "Weekly" : "Daily"} schedule</h2>
   ${show("google") ? `<a href="${desk(connected ? "automations" : "settings")}">${esc(google)}</a>` : ""}
   <button data-plan="expand" aria-label="${expanded ? "Restore" : "Expand"} calendar">${expanded ? "↙" : "⛶"}</button></header>
   ${grid(days)}
   <div class="plan-key">${business ? '<a href="' + biz("Calendar") + '">Business</a>' : ""}<a href="${desk("calendar")}">Personal</a>${show("google") ? "<span>Google</span>" : ""}</div>
   </article>${!expanded && side.trim() ? "<div>" + side + "</div>" : ""}</div>`;
    const next = root.querySelector(".plan-scroll");
    next.scrollLeft =
      scroll?.scrollLeft ??
      Math.max(0, (days.findIndex((d) => day(d) === day(selected)) - 1) * 96);
    next.scrollTop = scroll?.scrollTop || 0;
  }
  function edit(title, fields, save) {
    modal.innerHTML = `<form><h2 id="room-edit-title">${esc(title)}</h2>${fields}<p role="alert"></p><div><button type="button">Cancel</button><button type="submit">Save</button></div></form>`;
    const form = modal.querySelector("form");
    form.querySelector("button").onclick = () => modal.close();
    modal.oncancel = (e) => {
      if (form.querySelector("[type=submit]").disabled) e.preventDefault();
    };
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const submit = form.querySelector("[type=submit]");
      if (submit.disabled) return;
      form.querySelector("button").disabled = submit.disabled = true;
      try {
        await save(new FormData(form));
        if (modal.isConnected) {
          modal.close();
          render();
        }
      } catch (error) {
        form.querySelector("p[role]").textContent =
          error.message || "Unable to save. Try again.";
      } finally {
        form.querySelector("button").disabled = submit.disabled = false;
      }
    };
    modal.showModal();
  }
  function move(e, date = e.date, from = e.from) {
    if (!e.editable) return;
    const end = from + e.to - e.from;
    const hasEnd = e.type === "Visit" || valid(e.record.endTime);
    edit(
      "Reschedule",
      `<p>${esc(e.title)} · ${e.date} · ${e.range}</p><label>New date<input required type="date" name="date" value="${esc(date)}"></label>
   ${e.timed ? `<label>Start<input type="time" name="start" required value="${clock(from)}"></label><label>End<input type="time" name="end" ${hasEnd ? "required" : ""} value="${hasEnd && end < 1440 ? clock(end) : ""}"></label>` : ""}`,
      async (f) => {
        const start = f.get("start"),
          finish = f.get("end");
        if (finish && finish <= start)
          throw Error("End must be later on the same day.");
        await actions.move(e, f.get("date"), start, finish);
        selected = new Date(f.get("date") + "T12:00");
        manual = true;
        selection = e.type + ":" + e.record.id + ":" + day(selected);
        notice = "Schedule updated.";
      },
    );
  }
  listen(root, "click", (ev) => {
    const b = ev.target.closest("button");
    if (!b || b.hasAttribute("data-complete-task")) return;
    const { day: value, plan, slot } = b.dataset;
    const picked = events.find((e) => e.key === selection);
    notice = "";
    if (value) {
      if (value === "today") selected = new Date();
      else if (["day", "week"].includes(value)) {
        week = value === "week";
        pref("view", value);
        if (!week && picked) selected = new Date(picked.date + "T12:00");
      } else selected = shift(selected, Number(value) * (week ? 7 : 1));
      selection = "";
      manual = false;
    } else if (slot !== undefined) {
      manual = true;
      selection = events[slot].key;
      expanded = false;
    } else if (plan === "expand") expanded = !expanded;
    else if (plan === "move") return move(picked);
    else if (plan === "task") {
      const job = data.jobs.find((j) => j.id === picked.jobId);
      return edit(
        "Add job task",
        `<p>${esc(job.title)}</p><label>Task<input name="title" required maxlength="180"></label>`,
        async (f) => {
          const title = f.get("title").trim();
          if (!title) throw Error("Enter a task.");
          await actions.addTask(job, title);
          notice = "Job task added.";
        },
      );
    } else if (plan === "customize")
      return edit(
        "Customize Workroom",
        Object.entries(widgets)
          .map(
            ([k, v]) =>
              `<label><input type="checkbox" name="${k}" ${show(k) ? "checked" : ""}>${v}</label>`,
          )
          .join(""),
        (f) => {
          for (const k of Object.keys(widgets))
            pref("show-" + k, f.has(k) ? "on" : "off");
        },
      );
    else return;
    render();
    if (slot !== undefined && matchMedia("(max-width:1050px)").matches)
      root.querySelector(".plan-detail")?.scrollIntoView({ block: "center" });
    else
      root
        .querySelector(
          value
            ? '[data-day="' + value + '"]'
            : slot !== undefined
              ? '[data-slot="' + slot + '"]'
              : '[data-plan="expand"]',
        )
        ?.focus({ preventScroll: true });
  });
  listen(root, "dragstart", (ev) => {
    const button = ev.target.closest("[data-slot]");
    if (!button) return;
    drag = events[button.dataset.slot];
    if (!drag.editable) {
      ev.preventDefault();
      drag = null;
      return;
    }
    ev.dataTransfer.effectAllowed = "move";
    ev.dataTransfer.setData("text/plain", drag.type);
  });
  listen(root, "dragend", () => (drag = null));
  listen(root, "dragover", (ev) => {
    if (drag && ev.target.closest("[data-drop]")) ev.preventDefault();
  });
  listen(root, "drop", (ev) => {
    const target = ev.target.closest("[data-drop]");
    if (!target || !drag) return;
    ev.preventDefault();
    const from =
      drag.timed && target.matches(".plan-day")
        ? Math.min(
            1425,
            hourStart +
              15 *
                Math.floor(
                  (ev.clientY - target.getBoundingClientRect().top) / 16,
                ),
          )
        : drag.from;
    move(drag, target.dataset.drop, from);
    drag = null;
  });
  return { render, destroy: () => modal.remove() };
}
