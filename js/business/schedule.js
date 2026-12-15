import { scheduleDocument } from "./schedule-document.js?v=schedule-5";
const M = window.BusinessSchedule;
const e = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const button = (label, action, value = "") =>
  `<button type="button" class="secondary" data-s-action="${action}" data-s-value="${e(value)}">${e(label)}</button>`;
const field = (name, label, value = "", type = "text", extra = "") =>
  `<label>${label}<input name="${name}" type="${type}" value="${e(value)}" ${extra}></label>`;
const check = (name, label, value) =>
  `<label class="check"><input type="checkbox" name="${name}" ${value ? "checked" : ""}>${label}</label>`;
let generation = 0,
  dialog;
window.addEventListener("beforeunload", (event) => {
  if (dialog?.open && dialog.dataset.dirty) {
    event.preventDefault();
    event.returnValue = "";
  }
});
export function clearSchedule() {
  generation++;
  dialog?.remove();
  dialog = null;
}
export async function mountSchedule(
  container,
  jobId,
  { API, jobs, workers, settings, authorized },
) {
  clearSchedule();
  const gen = generation;
  const live = () =>
    gen === generation && container.isConnected && authorized();
  const invoke = (action, payload = {}, requestId = crypto.randomUUID()) =>
    API.command({
      action,
      requestId,
      payload: {
        jobId,
        ...(action === "scheduleShare"
          ? { shareVersion: data?.share?.version }
          : {}),
        ...payload,
      },
    });
  const job = jobs.find((j) => j.id === jobId);
  if (!job) {
    container.innerHTML = `<section class="panel"><h2>Project schedules</h2><p>Choose a job to build its day-by-day plan.</p>${jobs.map((j) => `<p><button data-schedule="${e(j.id)}">${e(j.title)}</button></p>`).join("") || "<p>Create a job from an accepted estimate first.</p>"}</section>`;
    return;
  }
  let data,
    month,
    draggedTask,
    savingDrop = false;
  const message = (error) => {
    if (!live()) return;
    container.querySelectorAll("[data-s-status]").forEach((status) => {
      status.textContent = error;
    });
  };
  const version = () => data.plan.version;
  const url = () =>
    data.share
      ? new URL(`project-schedule.html#${data.share.token}`, location.href).href
      : "";
  async function reload() {
    const next = await invoke("scheduleGet");
    if (!live()) return;
    data = next;
    month ||=
      (data.plan.startDate || new Date().toISOString().slice(0, 10)).slice(
        0,
        7,
      ) + "-01";
    render();
  }
  function modal(title, body, submitLabel, handler) {
    dialog?.remove();
    dialog = document.createElement("dialog");
    dialog.className = "schedule-dialog";
    dialog.innerHTML = `<form><header><h2>${e(title)}</h2></header>${body}<p role="status" class="error" data-modal-status></p><footer>${button("Cancel", "close")}<button type="submit">${e(submitLabel)}</button></footer></form>`;
    document.body.append(dialog);
    const current = dialog;
    current.querySelector('[data-s-action="close"]').onclick = () =>
      current.remove();
    current.oninput = () => {
      current.dataset.dirty = "true";
    };
    current.querySelector("form").onsubmit = async (event) => {
      event.preventDefault();
      const submit = current.querySelector('[type="submit"]');
      const status = current.querySelector("[data-modal-status]");
      submit.disabled = true;
      status.textContent = "Working…";
      try {
        await handler(new FormData(event.target), current);
        if (current.isConnected) status.textContent = "";
      } catch (error) {
        if (live() && current.isConnected)
          current.querySelector("[data-modal-status]").textContent =
            error.message;
      } finally {
        submit.disabled = false;
      }
    };
    current.showModal();
    return current;
  }
  const labels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function render() {
    const p = data.plan;
    const first = M.add(month, -new Date(month).getUTCDay());
    const dates = p.items.map((i) => ({ ...i, dates: M.itemDates(p, i) }));
    const share = data.share;
    const internal = p.items.filter((item) => !item.visible);
    const visibleCount = p.items.length - internal.length;
    container.innerHTML = `<div class="section-head"><h2>${e(job.title)}</h2><button data-job="${e(jobId)}" class="secondary">Back to job</button></div><p role="status" data-s-status></p><section class="panel"><div class="section-head"><div><p class="eyebrow">Project plan · Draft workspace</p><h3>${p.startDate ? `Starts ${e(p.startDate)}` : "Day-by-day plan · Dates not set"}</h3></div><div class="actions">${button("Reload schedule", "reload")}${button("Working days & dates", "settings")}${button("Copy a plan", "copy")}${button("Add task", "add")}</div></div><p>${p.workdays.map((n) => labels[n]).join(", ")}${p.daysOff.length ? ` · ${p.daysOff.length} days off` : ""}. Drag planned tasks onto a calendar day or use Move. Parallel tasks are allowed.</p><p class="${version() !== p.publishedVersion ? "schedule-unpublished" : "help"}">${version() !== p.publishedVersion ? "Unpublished changes — the client still sees the last published schedule." : share ? "Draft matches the last published revision. Linked visits and business details are checked again before publishing." : "Not published yet. Review the client preview before creating a link."}</p>${
      dates
        .map(
          (i) =>
            `<article class="schedule-task" draggable="${!M.fixed(i)}" data-task="${e(i.id)}" data-drag-task="${e(i.id)}"><div><p class="eyebrow">Day ${i.startDay}${i.duration > 1 ? `–${i.startDay + i.duration - 1}` : ""} · ${e(i.status)}${i.pinned ? " · Pinned" : ""}${!i.visible ? " · Internal only" : ""}</p><h3>${e(i.title)}</h3><p>${i.dates.length ? `${i.dates[0]} – ${i.dates.at(-1)}` : "Dates to be confirmed"}</p><p class="preserve">${e(i.clientDescription)}</p>${i.privateNotes ? `<details><summary>Private notes</summary><p class="preserve">${e(i.privateNotes)}</p></details>` : ""}${data.visits
              .filter((v) => v.scheduleItemId === i.id)
              .map(
                (v) =>
                  `<p>Visit ${e(v.date)} ${e(v.start)}–${e(v.end)} · ${e(v.workerIds.map((w) => (w === "owner" ? "Owner" : workers.find((x) => x.id === w)?.name || "Helper")).join(", "))} ${button("Edit / unlink", "visit", v.id)}</p>`,
              )
              .join(
                "",
              )}</div><div class="actions">${button("Edit task", "edit", i.id)}${!M.fixed(i) ? button("Move", "move", i.id) + button("Remove", "remove", i.id) : ""}${button("Link / add visit", "link", i.id)}</div></article>`,
        )
        .join("") ||
      "<p>No tasks yet. Start with Day 1 and add the work that follows.</p>"
    }</section><section class="panel"><div class="section-head"><h3>Project calendar · ${e(month.slice(0, 7))}</h3><div class="actions">${button("Previous month", "previous")}${button("Next month", "next")}</div></div><p class="schedule-calendar-status" role="status" data-s-status></p><p class="help">All-day tasks are plans; timed visits reserve crew. Business timezone: ${e(data.timezone || "America/Chicago")}.</p><section class="schedule-checklist" aria-label="Job checklist" hidden data-schedule-checklist="${e(jobId)}"></section><div class="table-scroll"><div class="schedule-calendar">${Array.from(
      { length: 42 },
      (_, index) => {
        const date = M.add(first, index);
        return `<div class="schedule-day ${M.working(p, date) ? "" : "nonworking"}" data-drop-date="${date}"><small>${labels[new Date(date).getUTCDay()]} ${date.slice(5)}</small>${dates
          .filter((i) => i.dates.includes(date))
          .map(
            (i) =>
              `<button class="schedule-plan" draggable="${!M.fixed(i)}" data-drag-task="${e(i.id)}" data-s-action="move" data-s-value="${e(i.id)}">All day · ${e(i.title)}</button>`,
          )
          .join("")}${data.visits
          .filter((v) => v.date === date)
          .map(
            (v) =>
              `<button data-s-action="visit" data-s-value="${e(v.id)}">${e(v.start)}–${e(v.end)} · Visit</button>`,
          )
          .join("")}</div>`;
      },
    ).join(
      "",
    )}</div></div></section><section class="panel" data-client-schedule><h3>Client schedule</h3><p>${visibleCount} client-visible ${visibleCount === 1 ? "task" : "tasks"}. Review and publish to share these with the client.</p><p role="status" data-client-status></p>${internal.length ? `<details ${visibleCount === 0 ? "open" : ""}><summary>Internal tasks (${internal.length})</summary>${internal.map((item) => `<p>${e(item.title)} ${button("Include in client schedule", "include-client", item.id)}</p>`).join("")}</details>` : ""}<div class="actions">${button("Review & publish", "publish")}${visibleCount ? button("Print client draft / Save PDF", "print") : ""}${p.items.length ? button("Print internal draft / Save PDF", "print-internal") : ""}${share?.snapshot ? button("View published version", "published") : ""}</div>${share ? `<p>Link ${share.enabled && share.expiresAt > new Date().toISOString() ? "active" : "inactive"} · Expires ${e(share.expiresAt.slice(0, 10))}</p><label>Client link (anyone with it can view)<input readonly value="${e(url())}" data-share-url></label><div class="actions">${button("Copy link", "copyLink")}${button("Extend / enable link", "extend")}${button("Replace link", "rotate")}${share.enabled ? button("Revoke link", "revoke") : ""}</div>` : "<p>No client link yet. Publish a reviewed schedule to create one.</p>"}</section>`;
  }
  async function review(change, { saveOnDrop = false, afterSave } = {}) {
    const reviewedVersion = version();
    const preview = await invoke("schedulePreview", {
      version: reviewedVersion,
      change,
    });
    if (!live()) return;
    const requestId = crypto.randomUUID();
    const apply = async (overrideConflict = false) => {
      await invoke(
        "scheduleApply",
        {
          version: reviewedVersion,
          change,
          previewHash: preview.previewHash,
          overrideConflict,
        },
        requestId,
      );
      if (live()) await reload();
    };
    if (saveOnDrop && !preview.moved.length && !preview.conflicts.length) {
      await apply();
      message("Task saved to the draft calendar.");
      return;
    }
    dialog?.remove();
    const before = data.plan;
    const changed = preview.plan.items.filter((i) => {
      const old = before.items.find((old) => old.id === i.id);
      return (
        JSON.stringify(i) !== JSON.stringify(old) ||
        JSON.stringify(M.itemDates(preview.plan, i)) !==
          JSON.stringify(M.itemDates(before, old))
      );
    });
    const removed = before.items.filter(
      (i) => !preview.plan.items.some((next) => next.id === i.id),
    );
    modal(
      "Review schedule change",
      `<p>Review before saving. This updates the private draft only.</p><p>Start: ${e(preview.plan.startDate || "Not set")} · ${preview.plan.workdays.map((n) => labels[n]).join(", ")} · Days off: ${e(preview.plan.daysOff.join(", ") || "None")}</p>${changed.map((i) => `<p><strong>${e(i.title)}</strong>: Day ${i.startDay}, ${i.duration} workday(s) · ${e(M.itemDates(preview.plan, i).join(", ") || "Undated")} · ${e(i.status)}${i.pinned ? " · Pinned" : ""}${i.visible ? "" : " · Internal only"}</p>`).join("")}${removed.map((i) => `<p>Remove: ${e(i.title)}</p>`).join("")}<p>${preview.moved.length} linked visits move:</p>${preview.moved.map((v) => `<p>${e(v.from)} → ${e(v.date)} · ${e(v.start)}–${e(v.end)}</p>`).join("")}${preview.conflicts.length ? `<p class="error">${preview.conflicts.length} crew overlaps on ${[...new Set(preview.conflicts.map((c) => c.date))].join(", ")}.</p>${check("override", "I reviewed these overlaps and authorize the crew conflict override", false)}` : "<p>No new linked-visit crew conflicts.</p>"}`,
      "Apply to draft",
      async (form, current) => {
        await apply(form.has("override"));
        if (!live()) return;
        current.remove();
        await afterSave?.();
      },
    );
  }
  function editItem(item) {
    const i = item || {
      id: crypto.randomUUID(),
      title: "",
      startDay: data.plan.items.length
        ? Math.max(...data.plan.items.map((i) => i.startDay + i.duration))
        : 1,
      duration: 1,
      status: "planned",
      visible: true,
    };
    modal(
      item ? "Edit task" : "Add task",
      `<div class="form-grid">${field("title", "Task title", i.title, "text", 'required maxlength="160"')}${field("startDay", "Starting workday", i.startDay, "number", `required min="1" max="1000" ${M.fixed(i) ? "readonly" : ""}`)}${field("duration", i.status === "in-progress" ? "Total workdays (adjust remaining work)" : "Duration in workdays", i.duration, "number", `required min="1" max="365" ${i.status === "complete" ? "readonly" : ""}`)}<label>Status<select name="status">${["planned", "in-progress", "complete"].map((status) => `<option ${status === i.status ? "selected" : ""}>${status}</option>`).join("")}</select></label><label>Client-visible description<textarea name="clientDescription" maxlength="2000">${e(i.clientDescription)}</textarea></label><label>Private notes<textarea name="privateNotes" maxlength="2000">${e(i.privateNotes)}</textarea></label>${check("pinned", "Pin this task (exclude from cascading moves)", i.pinned)}${check("visible", "Visible on client schedule", i.visible)}</div>`,
      "Review change",
      (form) =>
        review({
          type: "item",
          item: {
            id: i.id,
            title: form.get("title"),
            startDay: Number(form.get("startDay")),
            duration: Number(form.get("duration")),
            status: form.get("status"),
            clientDescription: form.get("clientDescription"),
            privateNotes: form.get("privateNotes"),
            pinned: form.has("pinned"),
            visible: form.has("visible"),
          },
        }),
    );
  }
  function placeChecklistTask(row, date) {
    const id = "checklist-" + row.dataset.checklistTask;
    const title = row.dataset.title;
    const scheduleOn = (chosen, saveOnDrop) => {
      const startDay = M.dates(data.plan, 1000).indexOf(chosen) + 1;
      if (!startDay)
        throw Error("Choose a working day on or after the project start.");
      const item = data.plan.items.find((task) => task.id === id);
      return review(
        item
          ? { type: "move", id, startDay, cascade: false }
          : {
              type: "item",
              item: {
                id,
                title,
                startDay,
                duration: 1,
                status: "planned",
                visible: false,
              },
            },
        { saveOnDrop },
      );
    };
    if (!data.plan.startDate) {
      if (date && !M.working(data.plan, date))
        throw Error(
          "Choose a working day. You can change working days in Working days & dates.",
        );
      modal(
        "Set the project start",
        `<p>Set a start date to schedule ${e(title)}.${date ? " Existing Day 1 tasks will use this start date." : ""}</p>${field("startDate", "Project start date", date || "", "date", "required")}`,
        "Review start date",
        (form) => {
          const startDate = form.get("startDate");
          const chosen = date || startDate;
          const datedPlan = { ...data.plan, startDate };
          if (!M.dates(datedPlan, 1000).includes(chosen)) {
            throw Error(
              "Choose a project start that puts the task on a working day.",
            );
          }
          return review(
            { type: "settings", settings: { startDate } },
            {
              afterSave: async () => {
                try {
                  await scheduleOn(chosen, true);
                } catch (error) {
                  message(
                    "Project start saved. Task could not be scheduled. " +
                      error.message,
                  );
                }
              },
            },
          );
        },
      );
      return;
    }
    if (date) return scheduleOn(date, true);
    if (data.plan.items.some((item) => item.id === id)) return move(id);
    modal(
      "Schedule checklist task",
      `<p>${e(title)}</p>${field("date", "Working day", M.dates(data.plan, 1)[0], "date", "required")}<p>This adds an internal task to the draft schedule. The original checklist item stays in Workroom.</p>`,
      "Review change",
      (form) => scheduleOn(form.get("date"), false),
    );
  }

  function move(id, date) {
    const item = data.plan.items.find((i) => i.id === id);
    if (!item || M.fixed(item)) {
      message("Started, completed, and pinned tasks stay fixed.");
      return;
    }
    const dateDay = date ? M.dates(data.plan, 1365).indexOf(date) + 1 : 0;
    if (date && !dateDay) {
      message("Choose a working day on or after the project start.");
      return;
    }
    modal(
      "Move task",
      `<p>${e(item.title)} · currently Day ${item.startDay}</p>${field("startDay", "New starting workday", dateDay || item.startDay, "number", 'required min="1" max="1000"')}<label>Move options<select name="mode"><option value="only">Only this task</option><option value="cascade">This task and later planned work</option></select></label><p>Started, completed, and pinned work stays fixed. Linked visits keep their times and crew.</p>`,
      "Preview move",
      (form) =>
        review({
          type: "move",
          id,
          startDay: Number(form.get("startDay")),
          cascade: form.get("mode") === "cascade",
        }),
    );
  }
  function visitForm(visit, phaseId) {
    if (!data.plan.startDate && phaseId) {
      message("Set a start date before linking timed visits.");
      return;
    }
    const v = visit || {
      date: M.itemDates(
        data.plan,
        data.plan.items.find((i) => i.id === phaseId),
      )[0],
      start: "09:00",
      end: "10:00",
      workerIds: ["owner"],
      scheduleItemId: phaseId,
    };
    const req = crypto.randomUUID();
    modal(
      visit ? "Edit / link visit" : "Add timed visit",
      `<div class="form-grid">${field("date", "Date", v.date, "date", "required")}${field("start", "Start", v.start, "time", "required")}${field("end", "End", v.end, "time", "required")}<label>Linked task<select name="scheduleItemId"><option value="">Unlinked visit</option>${data.plan.items.map((i) => `<option value="${e(i.id)}" ${i.id === v.scheduleItemId ? "selected" : ""}>${e(i.title)}</option>`).join("")}</select></label></div><fieldset><legend>Crew</legend>${[{ id: "owner", name: "Owner" }, ...workers.filter((w) => !w.archived)].map((w) => check("worker-" + w.id, e(w.name), v.workerIds.includes(w.id))).join("")}</fieldset><label>Private visit notes<textarea name="notes">${e(v.notes)}</textarea></label>${check("override", "Allow a crew overlap after reviewing the calendar", false)}<p>Linked visits must fall on the task’s workdays. Unlink to move a visit independently.</p>`,
      "Save visit",
      async (form, current) => {
        const workerIds = [...form.keys()]
          .filter((k) => k.startsWith("worker-"))
          .map((k) => k.slice(7));
        await API.command({
          action: "save",
          collection: "visits",
          id: visit?.id,
          requestId: req,
          payload: {
            version: v.version || 0,
            jobId,
            date: form.get("date"),
            start: form.get("start"),
            end: form.get("end"),
            scheduleItemId: form.get("scheduleItemId"),
            workerIds,
            notes: form.get("notes"),
            overrideConflict: form.has("override"),
          },
        });
        if (!live()) return;
        await reload();
        current.remove();
      },
    );
  }
  function clientStatus(text) {
    if (live())
      container.querySelector("[data-client-status]").textContent = text;
  }
  function printInternal() {
    const plan = {
      ...data.plan,
      items: data.plan.items.map((item) => ({ ...item, visible: true })),
    };
    const snapshot = M.projection(plan, job, settings, data.visits);
    const current = modal(
      "Print internal draft",
      `<article class="client-document">${scheduleDocument(snapshot, true, { internal: true })}</article>${button("Print / Save PDF", "print-modal")}`,
      "Done",
      (_, current) => current.remove(),
    );
    current.querySelector('[data-s-action="print-modal"]').onclick = () =>
      window.print();
  }
  async function clientPreview(publish) {
    if (!data.plan.items.some((item) => item.visible)) {
      clientStatus(
        data.plan.items.length
          ? "All tasks are internal. Choose Include in client schedule beside a task, then review and publish."
          : "Add at least one task before publishing a client schedule.",
      );
      return;
    }
    clientStatus("Preparing client schedule…");
    const reviewedVersion = version();
    const preview = await invoke("scheduleClientPreview", {
      version: reviewedVersion,
    });
    if (!live()) return;
    clientStatus("");
    const requestId = crypto.randomUUID();
    const current = modal(
      publish ? "Review client schedule" : "Print draft schedule",
      `<article class="client-document">${scheduleDocument(preview.snapshot, true)}</article><p>Check the client-facing details above. ${publish ? "Publish updates the stable link for anyone who has it. No email or text is sent." : "The printout will be marked Draft."}</p>${button("Print / Save PDF", "print-modal")}`,
      publish ? "Publish updates" : "Done",
      async (_, current) => {
        if (publish)
          await invoke(
            "schedulePublish",
            { version: reviewedVersion, previewHash: preview.previewHash },
            requestId,
          );
        if (!live()) return;
        await reload();
        if (publish)
          clientStatus("Client schedule published. The link is shown below.");
        current.remove();
      },
    );
    current.querySelector('[data-s-action="print-modal"]').onclick = () =>
      window.print();
  }
  container.onclick = async (event) => {
    const target = event.target.closest("[data-s-action]");
    if (!target || !live()) return;
    const action = target.dataset.sAction,
      value = target.dataset.sValue;
    target.disabled = true;
    try {
      if (action === "reload") await reload();
      if (action === "add") editItem();
      if (action === "edit")
        editItem(data.plan.items.find((i) => i.id === value));
      if (action === "move") move(value);
      if (action === "schedule-checklist")
        await placeChecklistTask(target.closest("[data-checklist-task]"));
      if (action === "remove") await review({ type: "remove", id: value });
      if (action === "settings")
        modal(
          "Working days & dates",
          `<div class="form-grid">${field("startDate", "Project start (leave empty for Day 1 planning)", data.plan.startDate, "date")}<label>Days off (one YYYY-MM-DD per line)<textarea name="daysOff">${e(data.plan.daysOff.join("\n"))}</textarea></label></div><fieldset><legend>Working weekdays</legend>${labels.map((day, n) => check("day-" + n, day, data.plan.workdays.includes(n))).join("")}</fieldset>${check("showTimes", "Include linked appointment times on client schedule", data.plan.showTimes)}<p>Changing working days can move future tasks and linked visits. Review the preview before saving.</p>`,
          "Preview changes",
          (form) =>
            review({
              type: "settings",
              settings: {
                startDate: form.get("startDate"),
                daysOff: String(form.get("daysOff"))
                  .split(/[\n,]+/)
                  .map((s) => s.trim())
                  .filter(Boolean),
                workdays: labels
                  .map((_, n) => n)
                  .filter((n) => form.has("day-" + n)),
                showTimes: form.has("showTimes"),
              },
            }),
        );
      if (action === "copy")
        modal(
          "Copy another project plan",
          `<p>Use an empty schedule. Dates, history, private notes, visits and client links will not be copied.</p><label>Source job<select name="sourceJobId" required><option value="">Choose a job</option>${jobs
            .filter((j) => j.id !== jobId)
            .map((j) => `<option value="${e(j.id)}">${e(j.title)}</option>`)
            .join("")}</select></label>`,
          "Preview copy",
          (form) =>
            review({ type: "copy", sourceJobId: form.get("sourceJobId") }),
        );
      if (action === "link")
        modal(
          "Link or add a timed visit",
          `<label>Existing visit<select name="visit"><option value="">Create a new visit</option>${data.visits.map((v) => `<option value="${e(v.id)}">${e(v.date)} ${e(v.start)}–${e(v.end)}</option>`).join("")}</select></label>`,
          "Continue",
          (form) => {
            const visit = data.visits.find((v) => v.id === form.get("visit"));
            visitForm(
              visit ? { ...visit, scheduleItemId: value } : null,
              value,
            );
          },
        );
      if (action === "visit")
        visitForm(data.visits.find((v) => v.id === value));
      if (action === "include-client") {
        const item = data.plan.items.find((entry) => entry.id === value);
        if (item)
          await review({ type: "item", item: { ...item, visible: true } });
      }
      if (action === "print-internal") printInternal();
      if (action === "publish") await clientPreview(true);
      if (action === "print") await clientPreview(false);
      if (action === "published") {
        const current = modal(
          "Published client schedule",
          `<article class="client-document">${scheduleDocument(data.share.snapshot)}</article>${button("Print / Save PDF", "print-modal")}`,
          "Close",
          (_, current) => current.remove(),
        );
        current.querySelector('[data-s-action="print-modal"]').onclick = () =>
          window.print();
      }
      if (action === "copyLink") {
        try {
          await navigator.clipboard.writeText(url());
          message("Client link copied.");
        } catch {
          container.querySelector("[data-share-url]").select();
          message("Select and copy the link above.");
        }
      }
      if (action === "revoke" || action === "rotate") {
        const req = crypto.randomUUID();
        modal(
          action === "revoke" ? "Revoke client link?" : "Replace client link?",
          `<p>${action === "revoke" ? "The client link will stop working immediately." : "The old link will stop working. A new link will share the last published version for 90 days."}</p>`,
          "Confirm",
          async (_, current) => {
            await invoke(
              "scheduleShare",
              { version: version(), operation: action },
              req,
            );
            if (!live()) return;
            await reload();
            current.remove();
          },
        );
      }
      if (action === "extend") {
        const req = crypto.randomUUID();
        modal(
          "Extend or enable client link",
          `${field("expiresOn", "Expiry date (within one year)", new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10), "date", "required")}<p>Anyone with the existing link can view the last published schedule until this date (end of day UTC).</p>`,
          "Save expiry",
          async (form, current) => {
            await invoke(
              "scheduleShare",
              {
                version: version(),
                operation: "extend",
                expiresOn: form.get("expiresOn"),
              },
              req,
            );
            if (!live()) return;
            await reload();
            current.remove();
          },
        );
      }
      if (action === "previous" || action === "next") {
        const d = new Date(month);
        d.setUTCMonth(d.getUTCMonth() + (action === "next" ? 1 : -1));
        month = d.toISOString().slice(0, 10);
        render();
      }
    } catch (error) {
      if (target.closest("[data-client-schedule]")) clientStatus(error.message);
      else message(error.message);
    } finally {
      target.disabled = false;
    }
  };
  container.ondragstart = (event) => {
    const task = event.target.closest(
      "[data-drag-task], [data-checklist-task]",
    );
    if (!task?.draggable) return;
    draggedTask = task;
    event.dataTransfer.setData(
      "text/plain",
      task.dataset.dragTask || task.dataset.checklistTask,
    );
  };
  container.ondragend = () => {
    draggedTask = null;
  };
  container.ondragover = (event) => {
    if (draggedTask && event.target.closest("[data-drop-date]"))
      event.preventDefault();
  };
  container.ondrop = async (event) => {
    const cell = event.target.closest("[data-drop-date]");
    const task = draggedTask;
    draggedTask = null;
    if (!cell || !task || !container.contains(task) || !live()) return;
    event.preventDefault();
    if (savingDrop) return;
    try {
      if (task.dataset.checklistTask) {
        savingDrop = true;
        message("Scheduling task…");
        await placeChecklistTask(task, cell.dataset.dropDate);
        if (dialog?.open) message("");
      } else move(task.dataset.dragTask, cell.dataset.dropDate);
    } catch (error) {
      message(error.message);
    } finally {
      savingDrop = false;
    }
  };
  try {
    await reload();
  } catch (error) {
    if (live())
      container.innerHTML = `<section class="panel"><h2>Unable to load schedule</h2><p class="error">${e(error.message)}</p><button data-schedule="${e(jobId)}">Retry</button></section>`;
  }
}
