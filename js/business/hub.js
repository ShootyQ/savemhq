// The opt-in Business Hub shares the portal's records, forms and command handlers.
export function createHub({
  state,
  API,
  F,
  e,
  money,
  day,
  active,
  all,
  find,
  clientName,
  jobName,
  report,
  invoiceBalance,
  heading,
  row,
  btn,
  empty,
  preview,
  readForm,
  updateEstimatePreview,
  render,
  notice,
}) {
  let tab = "Overview";
  const tabs = [
    "Overview",
    "Schedule",
    "Tasks",
    "Materials",
    "Photos",
    "Financials",
    "Documents",
  ];
  const content = document.querySelector("#content");
  const sum = (records, amount) => F.sum(records.map(amount));
  const card = (name, value, caption, view) =>
    `<button class="hub-card secondary" data-view="${view}"><span>${name}</span><strong>${e(value)}</strong><small>${e(caption)}</small></button>`;
  const section = (title, body, action = "") =>
    `<section class="panel">${heading(title, action)}${body}</section>`;
  const openInvoice = (i) =>
    row(
      i.document.number,
      clientName(i.clientId) +
        " · " +
        money(invoiceBalance(i).balanceCents) +
        " due " +
        (i.document.dueDate || ""),
      btn("View", `data-job="${e(i.jobId)}" data-project-section="Financials"`),
    );
  function dashboard() {
    const today = day();
    const jobs = active("jobs").filter((j) => j.status !== "cancelled");
    const live = jobs.filter((j) => j.status !== "completed");
    const reports = jobs.map(report);
    const unpaid = all("invoices")
      .filter((i) => i.status !== "void" && invoiceBalance(i).balanceCents > 0)
      .sort((a, b) => a.document.dueDate.localeCompare(b.document.dueDate));
    const issued = all("estimates").filter((x) => x.status === "issued");
    const visits = all("visits")
      .filter((v) => v.date >= today && live.some((j) => j.id === v.jobId))
      .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    const follow = [...active("clients"), ...active("opportunities")]
      .filter((r) => r.followUpDate && r.followUpDate <= today)
      .sort((a, b) => a.followUpDate.localeCompare(b.followUpDate));
    const visit = (v) =>
      row(
        jobName(v.jobId),
        (v.date === today ? "Today" : v.date) + " · " + v.start + " – " + v.end,
        btn("Open", `data-job="${e(v.jobId)}"`),
      );
    return `<div class="hub-hero"><div><small>${e(state.settings.name)} · ${e(today)}</small><h2>${live.length} active job${live.length === 1 ? "" : "s"}</h2></div><div class="actions">${btn("Customers", 'data-view="Clients"')}${btn("New estimate", 'data-new="estimates"', false)}</div></div>
   <div class="hub-cards">${card("Contract revenue", money(sum(reports, (r) => r.revenueCents)), "Pretax · all noncancelled jobs", "Reports")}
   ${card("Recorded expenses", money(sum(active("expenses"), (r) => r.amountCents)), "All receipts · excludes time", "Expenses")}
   ${card("Projected profit", money(sum(reports, (r) => r.revenueCents - r.revisedCostCents)), "Contracts less revised estimates", "Reports")}
   ${card("Unpaid invoices", money(sum(unpaid, (i) => invoiceBalance(i).balanceCents)), unpaid.length + " open · business invoices", "Jobs")}</div>
   <div class="grid"><div>
   ${section(
     "Today’s visits",
     visits
       .filter((v) => v.date === today)
       .map(visit)
       .join("") || empty("No visits today", "See Calendar to schedule work."),
     btn("Calendar", 'data-view="Calendar"'),
   )}
   ${section(
     "Coming up",
     visits
       .filter((v) => v.date > today)
       .slice(0, 6)
       .map(visit)
       .join("") || empty("No upcoming visits", ""),
   )}
   ${section("Follow-ups", follow.map((x) => row(x.title || x.name, x.followUpDate, btn("Customer", `data-client="${e(x.clientId || x.id)}"`))).join("") || empty("All caught up", ""))}</div><div>
   ${section("Awaiting a decision · " + issued.length, issued.map((x) => row(x.title, clientName(x.clientId) + " · " + money(x.totals.totalCents), btn("Review", `data-estimate="${e(x.id)}"`))).join("") || empty("No pending estimates", ""), btn("Estimates", 'data-view="Estimates"'))}
   ${section("Unpaid invoices", unpaid.map(openInvoice).join("") || empty("No outstanding invoices", ""), '<a href="accounting.html?room=1&view=Sales">Accounting</a>')}
   </div></div>`;
  }
  function directory() {
    return section(
      "Customer Center",
      '<label class="hub-filter">Search customers<input type="search" placeholder="Name, phone, email or address" data-filter-customers></label><div id="customer-results">' +
        customers("") +
        "</div>",
      btn("Add customer", 'data-new="clients"', false),
    );
  }
  function customers(filter) {
    return (
      [...all("clients")]
        .filter((c) =>
          [c.name, c.email, c.phone, c.address]
            .join(" ")
            .toLowerCase()
            .includes(filter.toLowerCase()),
        )
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => {
          const jobs = all("jobs").filter((j) => j.clientId === c.id);
          return row(
            c.name,
            [
              c.email || c.phone,
              jobs.length + " jobs",
              c.archived
                ? "Archived"
                : c.followUpDate && "Follow up " + c.followUpDate,
            ]
              .filter(Boolean)
              .join(" · "),
            btn("Open customer", `data-client="${e(c.id)}"`),
          );
        })
        .join("") ||
      empty("No customers found", "Try another name or add a customer.")
    );
  }
  function customerTools(c, ai) {
    const jobs = all("jobs").filter((j) => j.clientId === c.id);
    const visits = all("visits")
      .filter((v) => jobs.some((j) => j.id === v.jobId) && v.date >= day())
      .sort((a, b) => a.date.localeCompare(b.date));
    const photos = all("photos").filter((p) =>
      jobs.some((j) => j.id === p.jobId),
    );
    return `<div class="actions">${c.archived ? "" : "<span data-ai-entry>" + ai + "</span>"}${btn("Email history", `data-mail-customer-history="${e(c.id)}"`)}${btn("Email statement", `data-mail-statement="${e(c.id)}"`)}${btn("Conversation note", `data-new="opportunities" data-client-id="${e(c.id)}"`)}</div>
   <div class="grid">${section(
     "Schedule work",
     jobs
       .filter((j) => !["completed", "cancelled"].includes(j.status))
       .map((j) =>
         row(
           j.title,
           j.status,
           btn("Schedule visit", `data-new="visits" data-job-id="${e(j.id)}"`),
         ),
       )
       .join("") ||
       empty(
         "No active jobs",
         "Convert an accepted estimate to schedule a visit.",
       ),
   )}
   ${section("Upcoming visits", visits.map((v) => row(jobName(v.jobId), v.date + " · " + v.start, btn("Open job", `data-job="${e(v.jobId)}"`))).join("") || empty("No scheduled visits", ""))}</div>
   ${photos.length ? section("Project photos", photos.map((p) => row(jobName(p.jobId), p.caption, btn("View photo", `data-image="${e(p.path)}"`))).join("")) : ""}`;
  }
  function materialKey(id, index) {
    return ["room-material", API.auth.currentUser.uid, id, index].join(":");
  }
  function materials(j) {
    const lines = j.baseline.lines
      .map((l, i) => {
        if (!l.materialCents) return "";
        let checked = false;
        try {
          checked = localStorage.getItem(materialKey(j.id, i)) === "1";
        } catch {}
        return `<label class="hub-material"><input type="checkbox" data-material-line="${i}" ${checked ? "checked" : ""}><span>${e(l.description)}<small>${e(l.materialQuantity)} × ${money(l.materialUnitCostCents)}</small></span><strong>${money(l.materialCents)}</strong></label>`;
      })
      .join("");
    return section(
      "Materials",
      lines
        ? lines +
            '<p class="help">Mark supplies picked up on this device. Record actual purchases separately to update job costs.</p>'
        : empty("No priced materials", "This estimate has no material costs."),
      btn("Record purchase", `data-new="expenses" data-job-id="${e(j.id)}"`),
    );
  }
  function project(j, parts) {
    const plan =
      find("schedules", j.id) || all("schedules").find((p) => p.jobId === j.id);
    const tasks = (plan?.items || [])
      .map((i) =>
        row(i.title, window.BusinessSchedule.itemDates(plan, i).join(", ")),
      )
      .join("");
    const docs = section(
      "Project documents",
      row(
        j.document?.number || "Estimate",
        j.title,
        btn("Open estimate", `data-estimate="${e(j.estimateId)}"`),
      ) +
        all("invoices")
          .filter((i) => i.jobId === j.id)
          .map((i) =>
            row(
              i.document.number,
              i.status,
              btn(
                "Preview / PDF",
                `data-preview="invoices" data-id="${e(i.id)}"`,
              ),
            ),
          )
          .join("") +
        all("changes")
          .filter((c) => c.jobId === j.id && c.evidencePath)
          .map((c) =>
            row(
              c.description,
              c.status,
              btn("Approval", `data-image="${e(c.evidencePath)}"`),
            ),
          )
          .join(""),
    );
    const panels = {
      Overview: parts.summary + parts.lessons,
      Schedule: parts.schedule,
      Tasks:
        section(
          "Scheduled tasks",
          tasks ||
            empty("No scheduled tasks", "Open the project schedule to place tasks from the job checklist."),
          btn("Manage schedule", `data-schedule="${e(j.id)}"`),
        ) +
        `<section class="panel" hidden data-hub-tasks="${e(j.id)}" data-title="${e(j.title)}"></section>`,
      Materials: materials(j),
      Photos: parts.photos,
      Financials: parts.finances + parts.receipts,
      Documents: docs,
    };
    return (
      parts.actions +
      `<div class="hub-hero"><div><small>${e(clientName(j.clientId))} · ${e(j.status)}</small><h2>${e(j.title)}</h2></div>${btn("Customer profile", `data-client="${e(j.clientId)}"`)}</div>
   <nav aria-label="Project sections" class="hub-tabs">${tabs.map((name) => `<button class="secondary" data-hub-tab="${name}" aria-pressed="${tab === name}">${name}</button>`).join("")}</nav>${panels[tab]}`
    );
  }
  content.addEventListener("input", (ev) => {
    if (ev.target.matches("[data-filter-customers]"))
      document.querySelector("#customer-results").innerHTML = customers(
        ev.target.value,
      );
    if (ev.target.matches("[data-material-line]")) {
      try {
        localStorage.setItem(
          materialKey(state.selected, ev.target.dataset.materialLine),
          ev.target.checked ? "1" : "0",
        );
      } catch {
        notice("Unable to save checklist on this device.", true);
      }
    }
  });
  content.addEventListener("click", (ev) => {
    const name = ev.target.closest("[data-hub-tab]")?.dataset.hubTab;
    if (tabs.includes(name)) {
      tab = name;
      render();
      content
        .querySelector("[aria-pressed=true][data-hub-tab]")
        .focus({ preventScroll: true });
    }
  });
  function estimateStart(ai) {
    return `<div class="hub-hero"><div><small>Estimator</small><h2>Build a proposal</h2><p>Start with scope and rates. Review costs and customer pricing before issuing.</p></div><div class="actions">${btn("Manual estimate", 'data-new="estimates"', false)}<span data-ai-entry>${ai}</span></div></div>`;
  }
  function estimator() {
    const fields = document.querySelector("#editor-fields");
    const lines = fields.querySelector("#scope-lines");
    const live = fields.querySelector("#estimate-live");
    lines.before(live);
    live.insertAdjacentHTML(
      "beforebegin",
      `<div class="hub-pricing"><h3>Internal pricing</h3><label>Target margin (%)<input id="hub-margin" type="number" min="0" max="99.99" step="0.01" placeholder="10"></label>${btn("Apply margin", "data-price-margin")}${btn("Customer preview", "data-customer-preview", false)}
   <small>Reprices every line by direct cost, including overhead and discount recovery. Tax is added afterward.</small><span role="alert"></span></div>`,
    );
    lines.insertAdjacentHTML(
      "beforebegin",
      '<div id="hub-costs"></div><h3>Scope & materials</h3>',
    );
    const error = fields.querySelector(".hub-pricing [role=alert]");
    fields.querySelector("[data-price-margin]").onclick = () => {
      try {
        error.textContent = "";
        const target = fields.querySelector("#hub-margin");
        if (!target.value || !target.checkValidity())
          throw Error("Enter a margin from 0 to 99.99%.");
        const raw = readForm();
        const t = F.estimate({ ...raw, discountCents: 0 });
        if (!t.directCents)
          throw Error("Enter direct costs before applying a margin.");
        const amount = F.integer(
          Math.round(t.costCents / (1 - target.valueAsNumber / 100)) +
            (raw.discountCents || 0),
        );
        if (!confirm("Replace all line selling prices to reach this margin?"))
          return;
        // Cumulative rounding leaves the exact requested subtotal on the last line.
        let cumulative = 0,
          allocated = 0;
        const prices = fields.querySelectorAll(".scope-line [name=priceCents]");
        t.lines.forEach((l, i) => {
          cumulative += l.directCents;
          const through = Math.round(amount * (cumulative / t.directCents));
          prices[i].value = ((through - allocated) / 100).toFixed(2);
          allocated = through;
        });
        target.value = "";
        updateEstimatePreview();
      } catch (err) {
        error.textContent = err.message;
      }
    };
    fields.querySelector("[data-customer-preview]").onclick = async () => {
      try {
        error.textContent = "";
        const raw = readForm(),
          t = F.estimate(raw);
        const client = find("clients", raw.clientId);
        if (!client) throw Error("Choose a customer to preview the proposal.");
        const settings = state.settings;
        await preview({
          document: {
            kind: "Estimate",
            number: "DRAFT",
            date: day(),
            dueDate: raw.expiresDate,
            business: { name: settings.name, contact: settings.contact },
            client: {
              name: client.name,
              email: client.email,
              address: client.address,
            },
            title: raw.title,
            location: raw.location,
            terms: raw.terms,
            lines: t.lines.map(({ group, description, priceCents }) => ({
              group,
              description,
              priceCents,
            })),
            subtotalCents: t.subtotalCents,
            discountCents: t.discountCents,
            taxCents: t.taxCents,
            totalCents: t.totalCents,
          },
        });
      } catch (err) {
        error.textContent = err.message;
      }
    };
  }
  function estimateSummary(t) {
    const node = document.querySelector("#hub-costs");
    if (!node) return;
    node.innerHTML = t
      ? ["labor", "material", "travel", "subcontract", "other"]
          .map(
            (k) =>
              `<span>${k} <strong>${money(sum(t.lines, (l) => l[k + "Cents"]))}</strong></span>`,
          )
          .join("")
      : "";
  }
  return {
    estimateStart,
    estimator,
    estimateSummary,
    dashboard,
    directory,
    customerTools,
    project,
    setTab: (name) => (tab = tabs.includes(name) ? name : "Overview"),
  };
}
