// SaveMRoom presentation only. Use the same posted journals and document actions as the standalone books.
export function createBooks({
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
}) {
  const root = document.querySelector("#content");
  const money = M.money;
  const sum = (rows, key) => rows.reduce((n, r) => n + r[key], 0);
  const stamp = (d) => d.toISOString().slice(0, 10);
  const dateLabel = (d) =>
    new Date(d + "T00:00Z").toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
  const reports = [
    "Profit and loss",
    "Balance sheet",
    "Vendor spending",
    "Trial balance",
    "Receivables",
    "Payables",
    "General ledger",
  ];
  let report = 0,
    filter = "all",
    search = "",
    basis = "cash";
  const panel = (name, body, buttons = "") =>
    `<section class="panel">${head(name, buttons)}${body}</section>`;
  function reset() {
    report = 0;
    filter = "all";
    search = "";
    basis = "cash";
  }
  function periods() {
    const end = today(),
      year = Number(end.slice(0, 4)),
      month = Number(end.slice(5, 7)) - 1;
    const start = state.settings.startDate;
    const first = (i) => stamp(new Date(Date.UTC(year, i, 1)));
    const last = (i) => stamp(new Date(Date.UTC(year, i + 1, 0)));
    return {
      start,
      end,
      first,
      last,
      month,
      range: (a, b) => [a < start ? start : a, b],
    };
  }
  function overview() {
    const { start, end, first, last, month, range } = periods();
    const accounts = all("accounts"),
      journals = all("journals");
    const balances = M.balances(accounts, journals, end).filter((a) => a.bank);
    const bank = sum(
      balances.filter((a) => a.type === "asset"),
      "balanceCents",
    );
    const from = range(first(0), end)[0];
    const profit = (a, b) => M.profitLoss(accounts, journals, a, b, basis);
    const ytd = from <= end ? profit(from, end) : null;
    const open = all("documents")
      .filter((d) => d.status !== "void" && d.balanceCents > 0)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const pending = all("statementRows").filter((r) => r.status === "pending");
    const due = (kind) => open.filter((d) => d.kind === kind);
    const metric = (title, value, detail, attrs) =>
      `<button class="secondary book-total" ${attrs}><span>${title}</span><strong>${value}</strong><small>${detail}</small></button>`;
    const outstanding = (kind, title, view) =>
      metric(
        title,
        money(sum(due(kind), "balanceCents")),
        due(kind).filter((d) => d.dueDate < end).length +
          " overdue · " +
          due(kind).length +
          " open",
        `data-books-open="${view}"`,
      );
    const months = [];
    for (let m = month - 5; m <= month; m++) {
      const [a, b] = range(first(m), m === month ? end : last(m));
      if (a <= b) months.push({ ...profit(a, b), a, b });
    }
    const max = Math.max(
      1,
      ...months.flatMap((r) => [
        Math.abs(r.incomeCents),
        Math.abs(r.expenseCents),
      ]),
    );
    const bar = (n) =>
      `<i class="${n < 0 ? "negative" : ""}" style="width:${(Math.abs(n) / max) * 100}%"></i>`;
    const trend = months
      .map(
        (
          r,
        ) => `<button class="secondary book-month" data-range="${r.a},${r.b}" title="Open ${r.a} – ${r.b} profit and loss">
     <span>${dateLabel(r.a).split(" ")[0]}</span><span aria-hidden="true">${bar(r.incomeCents)}${bar(r.expenseCents)}</span>
     <span>${money(r.incomeCents)}</span><span>${money(r.expenseCents)}</span><strong>${money(r.profitCents)}</strong></button>`,
      )
      .join("");
    const queue = (kind, title, view) => {
      const docs = due(kind);
      return panel(
        title,
        docs
          .slice(0, 5)
          .map(
            (
              d,
            ) => `<div class="book-line"><button class="secondary book-link" data-document="${e(d.id)}">${e(d.contactName)}<small>${e(d.number)} · ${e(d.dueDate)}</small></button>
       <div><strong>${money(d.balanceCents)}</strong><small class="${d.dueDate < end ? "book-late" : ""}">${d.dueDate < end ? "Overdue" : d.dueDate === end ? "Due today" : "Upcoming"}</small></div></div>`,
          )
          .join("") || '<p class="help">No open documents.</p>',
        btn("View all", `data-books-open="${view}"`),
      );
    };
    const banks = balances
      .map((a) => {
        const count = pending.filter((r) => r.bankAccountId === a.id).length;
        return `<div class="book-line"><button class="secondary book-link" data-register="${e(a.id)}" ${a.archived ? "disabled" : ""}>${e(a.name)}<small>${a.archived ? "Archived" : count ? count + " to review" : "View register"}</small></button><div><strong>${money(a.balanceCents)}</strong><small>${a.type === "liability" ? "Amount owed" : "Book balance"}</small></div></div>`;
      })
      .join("");
    root.innerHTML = `<div class="book-toolbar"><div><strong>${e(state.settings.name || "Business books")}</strong> · ${dateLabel(end)}</div><div class="actions">${btn("Enter bill", 'data-new="bill"')}${btn("Record deposit", 'data-new="deposit"')}${btn("Financial reports", ytd ? `data-range="${from},${end}"` : 'data-view="Reports"', true)}</div></div>
     <div class="metrics book-totals">
     ${metric("Bank & cash", money(bank), pending.length + " statement rows to review", 'data-view="Banking"')}
     ${outstanding("invoice", "Customer invoices due", "Sales")}
     ${outstanding("bill", "Vendor bills due", "Purchases")}
     ${metric("Profit this year", ytd ? money(ytd.profitCents) : "—", basis + " · from " + from, ytd ? `data-range="${from},${end}"` : "disabled")}</div>
     <div class="accounting-grid">
     ${panel("Income & expenses", trend ? `<p class="help">${dateLabel(months[0].a)} – ${dateLabel(end)} · Select a month to review its report.</p><div class="book-chart"><div class="book-month"><span>Month</span><span></span><span>Income</span><span>Expenses</span><span>Profit</span></div>${trend}</div>` : "<p>Books open on " + e(start) + "</p>", ["cash", "accrual"].map((b) => btn(b === "cash" ? "Cash" : "Accrual", `data-books-basis="${b}" aria-pressed="${basis === b}"`)).join(""))}
     ${panel("Bank & card accounts", banks || "<p>No bank accounts.</p>", btn("Banking", 'data-view="Banking"'))}
     ${queue("invoice", "Invoices to collect", "Sales")}${queue("bill", "Bills to pay", "Purchases")}</div>
     ${panel("Recent activity", activityList(6), '<a href="business.html?room=1">Business Hub</a>')}`;
  }
  function documentTools(kind) {
    const docs = all("documents")
      .filter((d) => d.kind === kind)
      .sort((a, b) => b.date.localeCompare(a.date));
    const wrap = root.querySelector(".scroll-table");
    const filters = [
      ["all", "All"],
      ["open", "Open"],
      ["late", "Overdue"],
      ["settled", "Settled"],
      ["void", "Voided"],
    ];
    wrap.insertAdjacentHTML(
      "beforebegin",
      `<div class="book-toolbar"><input type="search" data-doc-search aria-label="Find document or contact" placeholder="Number or contact" value="${e(search)}"><div class="actions">${filters.map(([k, v]) => btn(v, `data-doc-filter="${k}"`)).join("")}</div></div><p class="help" role="status" data-doc-total></p>`,
    );
    const now = today();
    function update() {
      const shown = docs.filter((d) => {
        const status =
          d.status === "void"
            ? "void"
            : d.balanceCents > 0
              ? "open"
              : "settled";
        return (
          (filter === "all" ||
            status === filter ||
            (filter === "late" && status === "open" && d.dueDate < now)) &&
          (d.number + " " + d.contactName)
            .toLowerCase()
            .includes(search.trim().toLowerCase())
        );
      });
      root.querySelector("[data-doc-total]").textContent =
        shown.length +
        " of " +
        docs.length +
        " · " +
        money(
          sum(
            shown.filter((d) => d.status !== "void"),
            "balanceCents",
          ),
        ) +
        " outstanding";
      wrap.querySelector("tbody").innerHTML =
        shown.map(documentRow).join("") ||
        '<tr><td colspan="7">No matching documents.</td></tr>';
      root
        .querySelectorAll("[data-doc-filter]")
        .forEach((b) =>
          b.setAttribute(
            "aria-pressed",
            String(filter === b.dataset.docFilter),
          ),
        );
    }
    root.querySelector("[data-doc-search]").oninput = (event) => {
      search = event.target.value;
      update();
    };
    root.querySelectorAll("[data-doc-filter]").forEach(
      (b) =>
        (b.onclick = () => {
          filter = b.dataset.docFilter;
          update();
        }),
    );
    update();
  }
  function accountSearch() {
    const table = root.querySelector(".scroll-table");
    const rows = Array.from(table.querySelectorAll("tbody tr")).filter(
      (row) => row.cells.length > 1,
    );
    table.insertAdjacentHTML(
      "beforebegin",
      '<div class="book-toolbar"><input type="search" data-account-search placeholder="Code, account or type" aria-label="Search chart of accounts"><small role="status"></small></div>',
    );
    const input = root.querySelector("[data-account-search]");
    input.oninput = () => {
      const q = input.value.trim().toLowerCase();
      let count = 0;
      for (const row of rows) {
        row.hidden = !Array.from(row.cells)
          .slice(0, 3)
          .some((cell) => cell.textContent.toLowerCase().includes(q));
        if (!row.hidden) count++;
      }
      input.nextElementSibling.textContent =
        count + " of " + rows.length + " accounts";
    };
    input.oninput();
  }
  function bankTools() {
    const table = root.querySelector(".scroll-table");
    const rows = Array.from(table.querySelectorAll("tbody tr")).filter(
      (row) => row.cells.length > 1,
    );
    table.insertAdjacentHTML(
      "beforebegin",
      `<div class="book-toolbar"><input type="search" placeholder="Description or journal" aria-label="Search bank register" data-bank-search><div class="actions">${["All", "Unreconciled", "Reconciled", "Corrected"].map((t) => btn(t, `data-register-filter="${t}"`)).join("")}</div></div><p class="help" data-register-count role="status"></p>`,
    );
    const input = root.querySelector("[data-bank-search]");
    let status = "All";
    function update() {
      const q = input.value.trim().toLowerCase();
      let count = 0;
      for (const row of rows) {
        row.hidden = !(
          row.cells[1].textContent.toLowerCase().includes(q) &&
          (status === "All" || row.cells[3].textContent === status)
        );
        if (!row.hidden) count++;
      }
      root.querySelector("[data-register-count]").textContent =
        count +
        " of " +
        rows.length +
        " transactions · Register balance includes all transactions.";
      root
        .querySelectorAll("[data-register-filter]")
        .forEach((b) =>
          b.setAttribute(
            "aria-pressed",
            String(status === b.dataset.registerFilter),
          ),
        );
    }
    root.querySelectorAll("[data-register-filter]").forEach(
      (b) =>
        (b.onclick = () => {
          status = b.dataset.registerFilter;
          update();
        }),
    );
    input.oninput = update;
    update();
  }
  function previewReport() {
    const source = root.querySelector('[data-book-report="' + report + '"]');
    const dialog = document.querySelector("#preview");
    const label = dialog.querySelector(".preview-actions span");
    const original = label.textContent;
    label.textContent = "Internal financial report";
    const doc = document.querySelector("#document");
    doc.innerHTML = `<p class="eyebrow">${e(state.settings.name)} · Internal financial report</p><h1>${e(source.querySelector("h2").textContent)}</h1><p>${e(periodText())}</p>`;
    for (const child of source.children) {
      if (!child.matches(".section-head")) doc.append(child.cloneNode(true));
    }
    doc.querySelector(".book-aging")?.remove();
    doc.querySelector(".book-print-only")?.classList.remove("book-print-only");
    dialog.addEventListener(
      "close",
      () => {
        label.textContent = original;
        doc.replaceChildren();
      },
      { once: true },
    );
    dialog.showModal();
  }
  function periodText() {
    return (
      ([1, 3, 4, 5].includes(report)
        ? "As of " + state.to
        : state.from + " – " + state.to) +
      " · " +
      ([0, 2].includes(report) ? state.basis : "accrual")
    );
  }
  function reportTools(ar, ap, pnl) {
    root.querySelector('[data-book-report="0"] table').insertAdjacentHTML(
      "beforeend",
      `<tfoot>${[
        ["Total income", pnl.incomeCents],
        ["Total expenses", pnl.expenseCents],
        ["Net profit", pnl.profitCents],
      ]
        .map(
          ([label, value]) =>
            `<tr><th>${label}</th><td class="num"><strong>${money(value)}</strong></td></tr>`,
        )
        .join("")}</tfoot>`,
    );

    const { start, end, first, last, month, range } = periods();
    const choices = [
      ["This month", first(month), end],
      ["Last month", first(month - 1), last(month - 1)],
      ["This quarter", first(month - (month % 3)), end],
      ["Year to date", first(0), end],
      ["Since opening", start, end],
    ];
    root.querySelector(".report-controls").insertAdjacentHTML(
      "beforebegin",
      `<div class="actions book-presets">${choices
        .filter(([, a, b]) => range(a, b)[0] <= b)
        .map(([label, a, b]) =>
          btn(label, `data-period="${range(a, b).join(",")}"`),
        )
        .join("")}</div>`,
    );
    const controls = root.querySelector(".report-controls");
    const options = document.createElement("details");
    options.className = "book-options";
    options.open = !matchMedia("(max-width:700px)").matches;
    options.innerHTML = `<summary>Dates, basis & exports · ${state.basis}</summary>`;
    root.prepend(options);
    options.append(root.querySelector(".book-presets"), controls);
    const metrics = root.querySelector(".metrics");
    metrics.insertAdjacentHTML(
      "beforebegin",
      `<p class="help">Profit and loss · ${state.basis} · ${dateLabel(state.from)} – ${dateLabel(state.to)}</p>`,
    );
    metrics.insertAdjacentHTML(
      "afterend",
      `<nav class="hub-tabs" aria-label="Financial reports">${reports.map((title, i) => btn(title, `data-statement-tab="${i}"`)).join("")}</nav><div class="book-toolbar"><p class="help" data-period-label></p>${btn("Print / save report", "data-print-report")}</div>`,
    );
    for (const [i, aging] of [
      [4, ar],
      [5, ap],
    ]) {
      const section = root.querySelector('[data-book-report="' + i + '"]');
      const max = Math.max(1, ...aging.buckets.map(Math.abs));
      section.querySelector("p").classList.add("book-print-only");
      section
        .querySelector(".scroll-table")
        .insertAdjacentHTML(
          "beforebegin",
          `<div class="book-aging">${aging.buckets.map((n, k) => `<div><small>${["Current", "1–30 days", "31–60 days", "61–90 days", "91+ days"][k]}</small><strong>${money(n)}</strong><i style="width:${(Math.abs(n) * 100) / max}%"></i></div>`).join("")}</div>`,
        );
    }
    selectReport(report);
  }
  function selectReport(index) {
    report = index;
    root
      .querySelectorAll("[data-book-report]")
      .forEach(
        (section) =>
          (section.hidden = Number(section.dataset.bookReport) !== index),
      );
    root
      .querySelectorAll("[data-statement-tab]")
      .forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String(Number(b.dataset.statementTab) === index),
        ),
      );

    root.querySelector("[data-period-label]").textContent = periodText();
  }
  function click(d) {
    if (d.printReport !== undefined) previewReport();
    if (d.booksBasis) {
      basis = d.booksBasis;
      overview();
    }
    if (d.register) {
      state.bankId = d.register;
      setView("Banking");
    }
    if (d.booksOpen) {
      setView(d.booksOpen);
      root.querySelector('[data-doc-filter="open"]')?.click();
    }
    if (d.range) {
      [state.from, state.to] = d.range.split(",");
      state.basis = basis;
      report = 0;
      setView("Reports");
    }
    if (d.period) {
      [state.from, state.to] = d.period.split(",");
      state.basis = root.querySelector('[name="reportBasis"]').value;
      note();
      renderReports();
    }
    if (d.statementTab !== undefined) selectReport(Number(d.statementTab));
  }
  return {
    overview,
    accountSearch,
    bankTools,
    click,
    reset,
    documentTools,
    reportTools,
    clearFilters() {
      filter = "all";
      search = "";
    },
  };
}
