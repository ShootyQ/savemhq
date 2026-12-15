export function createPreview(ctx) {
  const {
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
  } = ctx;
  const guest = () => API.guest?.(),
    can = (r) => !guest() || find("members", "guest")?.rights.includes(r);
  const action = (label, key, val, primary = false) =>
    btn(label, "data-" + key + '="' + e(val) + '"', primary);
  const entries = () =>
    all("journals")
      .slice()
      .sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
  const amount = (j) => j.lines.reduce((a, l) => a + l.debitCents, 0);
  let indexed = null;
  const byJournal = (t, j) => {
    if (indexed?.journals !== all("journals"))
      indexed = { journals: all("journals"), maps: {} };
    indexed.maps[t] ??= new Map(all(t).map((x) => [x.journalId, x]));
    return indexed.maps[t].get(j.id);
  };
  const kind = (j) =>
    ({
      "manual-journal": "journal",
      "bank-transaction": "bank",
      "document-payment": "pay",
      invoice: "invoice",
      bill: "bill",
      deposit: "deposit",
      transfer: "transfer",
    })[j.kind];
  const label = (j) => j.kind.replaceAll("-", " ");
  const status = (j) => {
    const s = find("journalStatus", j.id);
    if (j.reversesId) return "Reversal";
    if (s?.reversedBy) return "Corrected";
    if (Object.values(s?.reconciliations || {}).some(Boolean))
      return "Reconciled";
    const d = byJournal("documents", j);
    return d
      ? d.balanceCents
        ? d.paidCents
          ? "Partial"
          : "Open"
        : "Paid"
      : "Posted";
  };
  const prefix = () =>
    [
      "savemhq-books",
      API.auth.currentUser?.uid,
      API.book || "owner",
      state.bankId,
    ].join("/");
  function preference(name) {
    try {
      return JSON.parse(localStorage.getItem(prefix() + name) || "null");
    } catch {
      return null;
    }
  }
  const panel = document.createElement("dialog");
  panel.id = "book-detail";
  panel.setAttribute("aria-label", "Transaction details");
  document.body.append(panel);
  const show = (title, html) => {
    panel.innerHTML =
      "<header><h2>" +
      e(title) +
      "</h2>" +
      btn("Close", "data-dismiss-book") +
      '</header><div class="book-body">' +
      html +
      "</div>";
    if (!panel.open) panel.showModal();
    panel.scrollTop = 0;
  };
  let filters = {},
    collapsed = new Set(),
    comparison = "prior",
    report = "Sales by customer";
  function transactions() {
    const choices = (values) => [
      ["", "All"],
      ...[...new Set(values)].sort().map((x) => [x, x]),
    ];
    $("#content").innerHTML =
      '<section class="panel">' +
      head(
        "All transactions",
        btn("New journal", 'data-new="journal"') +
          btn("Export CSV", "data-books-export"),
      ) +
      '<div class="fields" id="book-filter">' +
      input(
        "q",
        "Search records",
        filters.q,
        "search",
        'placeholder="Name, reference, category or amount"',
      ) +
      select("account", "Account", filters.account, [
        ["", "All accounts"],
        ...all("accounts").map((a) => [a.id, a.code + " · " + a.name]),
      ]) +
      select(
        "kind",
        "Type",
        filters.kind,
        choices(all("journals").map(label)),
      ) +
      select(
        "status",
        "Status",
        filters.status,
        choices(all("journals").map(status)),
      ) +
      input("from", "From", filters.from, "date") +
      input("to", "Through", filters.to, "date") +
      "</div>" +
      btn("Clear filters", "data-clear-ledger") +
      '<div id="book-results"></div></section>';
    const group = document.createElement("details");
    group.className = "extra-filters";
    group.innerHTML = "<summary>Filter transactions</summary>";
    group.open = matchMedia("(min-width:701px)").matches;
    if (Object.entries(filters).some(([k, v]) => k !== "q" && v))
      group.querySelector("summary").textContent =
        "Filter transactions · Active";
    for (const field of [...$("#book-filter").children].slice(1))
      group.append(field);
    group.append($("[data-clear-ledger]"));
    $("#book-filter").append(group);
    $("#book-filter").oninput = (ev) => {
      filters[ev.target.name] = ev.target.value;
      results();
    };
    results();
  }
  function results() {
    const account = find("accounts", filters.account);
    let balance = 0;
    const rows = [];
    for (const j of entries()) {
      const lines = j.lines.filter(
        (l) => !account || l.accountId === account.id,
      );
      if (!lines.length) continue;
      const change = account
        ? lines.reduce((t, l) => t + M.netLine(l), 0) *
          (M.debitNormal(account) ? 1 : -1)
        : amount(j);
      balance += change;
      const d =
        byJournal("documents", j) ||
        find("documents", byJournal("settlements", j)?.documentId);
      const detail = [
        d?.title,
        d?.contactName,
        find("vendors", byJournal("transactions", j)?.vendorId)?.name,
        ...j.lines.map((l) => accountName(l.accountId)),
      ]
        .filter(Boolean)
        .join(" · ");
      const searchable = [
        j.number,
        j.date,
        j.description,
        d?.number,
        detail,
        money(change),
        dollars(change),
        ...j.lines.map((l) => dollars(Math.abs(M.netLine(l)))),
      ]
        .join(" ")
        .toLowerCase();
      if (
        (filters.from && j.date < filters.from) ||
        (filters.to && j.date > filters.to) ||
        (filters.status && filters.status !== status(j)) ||
        (filters.kind && filters.kind !== label(j)) ||
        !searchable.includes((filters.q || "").trim().toLowerCase())
      )
        continue;
      rows.push(
        '<tr data-entry="' +
          e(j.id) +
          '"><td>' +
          e(j.date) +
          "</td><td>" +
          action("#" + j.number, "entry", j.id) +
          "</td><td>" +
          e(label(j)) +
          "</td><td>" +
          e(j.description) +
          "<small>" +
          e(detail) +
          "</small></td><td>" +
          status(j) +
          '</td><td class="num">' +
          money(change) +
          "</td>" +
          (account ? '<td class="num">' + money(balance) + "</td>" : "") +
          "</tr>",
      );
    }
    $("#book-results").innerHTML =
      '<p class="help">' +
      rows.length +
      " entries · " +
      (account
        ? "Running balance includes earlier and filtered entries."
        : "Amount shows total debits. Choose an account for signed register balances.") +
      "</p>" +
      table(
        [
          "Date",
          "Journal",
          "Type",
          "Description",
          "Status",
          "Amount",
          ...(account ? ["Balance"] : []),
        ],
        rows.reverse(),
      );
  }
  function lines(j) {
    return table(
      ["Account", "Debit", "Credit"],
      j.lines.map(
        (l) =>
          "<tr><td>" +
          e(accountName(l.accountId)) +
          "</td><td>" +
          money(l.debitCents) +
          "</td><td>" +
          money(l.creditCents) +
          "</td></tr>",
      ),
    );
  }
  function detail(id) {
    const j = find("journals", id);
    if (!j) return;
    const d = byJournal("documents", j),
      s = find("journalStatus", id);
    const blocked =
      kind(j) === "journal" && !can("journal")
        ? "Journal permission required."
        : j.source === "portal"
          ? "Manage this transaction in the handyman portal."
          : s?.reversedBy
            ? "This entry was corrected."
            : !kind(j)
              ? "Use the original source for this entry."
              : status(j) === "Reconciled"
                ? "Reopen the statement in Banking before editing."
                : j.date <= state.settings.closedThrough ||
                    j.cashDate <= state.settings.closedThrough
                  ? "Reopen the period in Month-end before editing."
                  : "";
    const actions =
      (!blocked && can("edit") ? action("Edit", "amend", id, true) : "") +
      (!blocked && can("void") ? action("Void", "cancel-post", id) : "") +
      (kind(j) &&
      j.source !== "portal" &&
      can("create") &&
      kind(j) !== "pay" &&
      (kind(j) !== "journal" || can("journal"))
        ? action("Duplicate", "copy-post", id)
        : "") +
      (can("export") ? action("Print", "print-post", id) : "");
    const links = all("activity").filter(
      (a) =>
        a.journalIds?.includes(id) || a.recordId === id || a.recordId === d?.id,
    );
    const related = new Set([
      j.reversesId,
      s?.reversedBy,
      ...links.flatMap((a) => a.journalIds || []),
    ]);
    show(
      "Journal #" + j.number,
      "<p>" +
        e(j.date + " · " + label(j) + " · " + status(j)) +
        "</p><h3>" +
        e(j.description) +
        "</h3>" +
        (d
          ? "<p>" +
            e(d.title) +
            " · Due " +
            e(d.dueDate) +
            " · Balance " +
            money(d.balanceCents) +
            "</p>"
          : "") +
        '<div class="actions">' +
        actions +
        "</div><p>" +
        e(blocked) +
        "</p>" +
        (j.source === "portal" && !guest()
          ? '<a href="business.html?view=' +
            (d?.jobId
              ? "Jobs&record=" + encodeURIComponent(d.jobId)
              : j.kind === "bank-transaction"
                ? "Expenses"
                : "Jobs") +
            '">Open portal</a>'
          : "") +
        lines(j) +
        "<h3>History</h3><p>Posted " +
        e(j.createdAt) +
        "</p>" +
        links
          .map(
            (a) =>
              "<p>" +
              e(
                [a.createdAt, a.actor || "Owner", a.action, a.reason].join(
                  " · ",
                ),
              ) +
              "</p>",
          )
          .join("") +
        [...related]
          .filter((k) => k && k !== id)
          .map((k) =>
            action("Journal #" + find("journals", k)?.number, "entry", k),
          )
          .join(""),
    );
  }
  function begin(id, mode) {
    const j = find("journals", id),
      type = kind(j),
      d = byJournal("documents", j),
      payment = byJournal("settlements", j),
      bank = byJournal("transactions", j),
      dep = byJournal("deposits", j);
    panel.close();
    edit(
      mode === "void" ? "reverse" : type,
      type === "pay"
        ? find("documents", payment.documentId)
        : d || bank || dep || {},
    );
    const set = (name, val) => {
      const el = $("#editor-form").elements.namedItem(name);
      if (el && val != null) {
        el.value = val;
        if (el.tagName === "SELECT" && el.value !== String(val))
          el.selectedIndex = -1;
      }
    };
    if (mode !== "void") {
      set("date", j.date);
      set("description", j.description);
      if (d) {
        set("title", d.title);
        set("dueDate", d.dueDate);
        set("taxPercent", d.taxPercent);
        $("#document-lines").innerHTML = d.lines
          .map((l) => documentLine(type, l))
          .join("");
      }
      if (bank || dep || payment) {
        const r = bank || dep || payment;
        set("bankAccountId", r.bankAccountId);
        set("amountCents", dollars(Math.abs(r.amountCents)));
        if (bank) {
          set("direction", bank.amountCents > 0 ? "in" : "out");
          $("#splits").innerHTML = j.lines
            .slice(1)
            .map((l) =>
              splitRow({
                ...l,
                amountCents: -Math.sign(bank.amountCents) * M.netLine(l),
              }),
            )
            .join("");
        }
      }
      if (type === "transfer") {
        set("fromAccountId", j.lines.find((l) => l.creditCents).accountId);
        set("toAccountId", j.lines.find((l) => l.debitCents).accountId);
        set("amountCents", dollars(amount(j)));
      }
      if (type === "journal") {
        set("reason", j.description);
        $("#journal-lines").innerHTML = j.lines.map(journalLine).join("");
      }
    } else
      $("#editor-fields").innerHTML =
        '<p class="warning wide">Void ' +
        e(j.description) +
        " on " +
        e(j.date) +
        " and preserve its history.</p>";
    $("#editor-title").textContent =
      (mode === "copy" ? "Duplicate " : mode === "void" ? "Void " : "Edit ") +
      label(j) +
      " #" +
      j.number;
    if (mode !== "copy") {
      state.form.correction = { id, mode, version: d?.version || 0 };
      $("#editor-fields").insertAdjacentHTML(
        "beforeend",
        input(
          "correction",
          "Reason for correction",
          "",
          "text",
          "required maxlength=300",
        ) + '<div class="wide" id="book-review"></div>',
      );
      $("#save-record").textContent = "Review changes";
    }
    refreshFormMath();
  }
  async function submit(f, request) {
    const x = f.correction,
      j = find("journals", x.id);
    const input = {
      action: x.mode,
      id: x.id,
      requestId: f.requestId,
      payload: {
        version: x.version,
        reason: $("[name=correction]").value,
        replacement: x.mode === "void" ? {} : request.payload,
      },
    };
    const key = JSON.stringify(input);
    if (f.review?.key === key)
      return API.command({ ...input, review: f.review.token });
    const preview = await API.command({ ...input, preview: true });
    if (f !== state.form) return null;
    f.review = { key, token: preview.review };
    $("#book-review").innerHTML =
      "<h3>Before · " +
      e(j.date + " · " + j.description) +
      "</h3>" +
      lines(j) +
      (preview.document
        ? "<h3>Replacement " +
          e(preview.document.number) +
          "</h3><p>" +
          e(
            preview.document.title +
              " · " +
              preview.document.contactName +
              " · Due " +
              preview.document.dueDate +
              " · Payments " +
              money(preview.document.paidCents) +
              " · New balance " +
              money(preview.document.balanceCents),
          ) +
          "</p><p>Send the updated invoice manually if needed.</p>"
        : "") +
      "<h3>Proposed entries</h3>" +
      preview.entries
        .map(
          (a) =>
            "<strong>" +
            e(a.date + " · " + a.kind + " · " + a.description) +
            "</strong>" +
            lines(a),
        )
        .join("") +
      "<p>" +
      preview.released +
      " bank matches will return to review. No funds move.</p>";
    $("#save-record").textContent = "Confirm and save";
    $("#form-status").textContent = "Review the entries above before saving.";
    $("#book-review").scrollIntoView();
    return null;
  }
  function hierarchy(rows, parent = "", depth = 0) {
    return rows
      .filter((a) => (a.parentId || "") === parent)
      .flatMap((a) => {
        const children = rows.some((b) => b.parentId === a.id),
          closed = collapsed.has(a.id);
        return [
          {
            ...a,
            indent:
              "&nbsp;".repeat(depth * 4) +
              (children
                ? action(closed ? "Expand" : "Collapse", "branch", a.id)
                : ""),
          },
          ...(closed ? [] : hierarchy(rows, a.id, depth + 1)),
        ];
      });
  }
  function bankTools() {
    const root = $("#content"),
      rows = all("statementRows").filter(
        (r) => r.bankAccountId === state.bankId,
      );
    const rules = all("bankRules").filter(
      (r) => r.bankAccountId === state.bankId && !r.disabled,
    );
    const register = M.register(entries(), state.bankId);
    const matched = new Set(
      all("bankMatches")
        .filter((m) => !m.released && m.accountId === state.bankId)
        .map((m) => m.journalId),
    );
    for (const row of rows.filter((r) => r.status === "pending")) {
      const cell = root.querySelector(
        '[data-match="' + row.id + '"]',
      )?.parentElement;
      const candidates = register.filter(
        (j) =>
          !matched.has(j.id) &&
          !j.reversesId &&
          !find("journalStatus", j.id)?.reversedBy &&
          j.amountCents === row.amountCents &&
          Math.abs(Date.parse(row.date) - Date.parse(j.date)) <= 604800000,
      );
      const rule = rules.find((r) =>
        row.description.toLowerCase().includes(r.pattern.toLowerCase()),
      );
      if (cell)
        cell.insertAdjacentHTML(
          "afterbegin",
          "<small>" +
            e(
              candidates.length
                ? "Possible matches · " +
                    candidates.map((j) => "#" + j.number).join(", ")
                : rule
                  ? "Suggested · " + accountName(rule.accountId)
                  : "",
            ) +
            "</small>",
        );
    }
    const panels = root.querySelectorAll("section.panel");
    panels[1].insertAdjacentHTML(
      "beforebegin",
      '<section class="panel">' +
        head("Statement review") +
        '<div class="actions">' +
        ["Pending", "Matched", "Categorized", "Reconciled"]
          .map((x) => action(x, "statement-view", x))
          .join("") +
        "</div><details><summary>Category rules</summary><p>Suggestions only. Review each row before posting.</p>" +
        rules
          .map(
            (r) =>
              "<p>" +
              e(r.pattern + " → " + accountName(r.accountId)) +
              " " +
              action("Remove", "drop-rule", r.id) +
              "</p>",
          )
          .join("") +
        '<form id="rule-form" class="fields">' +
        input(
          "pattern",
          "Description contains",
          "",
          "text",
          "required maxlength=80",
        ) +
        select(
          "accountId",
          "Use category",
          "",
          accountOptions((a) => !a.bank && !a.control),
        ) +
        "<button>Save rule</button></form></details></section>",
    );
    $("#rule-form").onsubmit = (ev) => {
      ev.preventDefault();
      save("bankRule", {
        ...Object.fromEntries(new FormData(ev.target)),
        bankAccountId: state.bankId,
      });
    };
    function choose(v) {
      panels[1].hidden = v !== "Pending";
      panels[2].hidden = v === "Pending";
      panels[2].querySelector("h2").textContent = v + " statement rows";
      for (const button of panels[2].querySelectorAll("[data-unmatch]")) {
        const r = find("statementRows", button.dataset.unmatch);
        const cleared = find("journalStatus", r.journalId)?.reconciliations?.[
          r.bankAccountId
        ];
        button.closest("tr").hidden =
          v !==
          (cleared ? "Reconciled" : r.categorized ? "Categorized" : "Matched");
      }
      root
        .querySelectorAll("[data-statement-view]")
        .forEach((b) =>
          b.setAttribute("aria-pressed", String(b.dataset.statementView === v)),
        );
    }
    root
      .querySelectorAll("[data-statement-view]")
      .forEach((b) => (b.onclick = () => choose(b.dataset.statementView)));
    choose("Pending");
  }
  function preferences(type, v) {
    if (type === "categorize") {
      const rule = all("bankRules").find(
        (r) =>
          r.bankAccountId === state.bankId &&
          !r.disabled &&
          v.description.toLowerCase().includes(r.pattern.toLowerCase()),
      );
      if (rule) $("[name=splitAccount]").value = rule.accountId;
    }
    if (type === "reconcile") {
      const draft = preference("/draft");
      if (draft) {
        $("[name=date]").value = draft.date;
        $("[name=endingBalanceCents]").value = draft.endingBalanceCents;
        document
          .querySelectorAll("[data-reconcile-journal]")
          .forEach(
            (b) => (b.checked = draft.ids.includes(b.dataset.reconcileJournal)),
          );
      }
      $("#editor-fields").insertAdjacentHTML(
        "beforeend",
        btn("Save draft on this device", "data-save-draft"),
      );
    }
    if (type === "mapping") {
      const saved = preference("/csv") || {};
      for (const el of document.querySelectorAll("#import-mapping [name]")) {
        if (el.type === "checkbox") el.checked = !!saved[el.name];
        else if ([...el.options].some((o) => o.value === saved[el.name]))
          el.value = saved[el.name];
      }
    }
  }
  function committed(type) {
    try {
      if (type === "import")
        localStorage.setItem(
          prefix() + "/csv",
          JSON.stringify(
            Object.fromEntries(
              [...document.querySelectorAll("#import-mapping [name]")].map(
                (el) => [
                  el.name,
                  el.type === "checkbox" ? el.checked : el.value,
                ],
              ),
            ),
          ),
        );
      if (type === "reconcile") localStorage.removeItem(prefix() + "/draft");
    } catch {
      /* A local preference should never interrupt a successful posting. */
    }
  }
  async function save(action, payload, id) {
    if (state.busy) return;
    state.busy = true;
    const generation = state.generation;
    try {
      await API.command({
        action,
        payload,
        id,
        requestId: crypto.randomUUID(),
      });
      if (generation !== state.generation) return;
      await load();
      render();
      note("Saved.");
    } catch (err) {
      if (generation === state.generation) note(err.message, true);
    } finally {
      if (generation === state.generation) state.busy = false;
    }
  }
  function closing() {
    const cfg = state.settings;
    const lastMonth = new Date(today() + "T00:00:00Z");
    lastMonth.setUTCDate(0);
    $("#content").innerHTML =
      '<section class="panel">' +
      head(
        "Month-end review",
        can("reopen") && cfg.closedThrough
          ? btn("Reopen period", 'data-new="reopenPeriod"')
          : "",
      ) +
      "<p>Locked through " +
      e(cfg.closedThrough || "no date") +
      '. Review balances and explain any unfinished work.</p><form id="period">' +
      input(
        "date",
        "Close through",
        lastMonth.toISOString().slice(0, 10),
        "date",
        "required max=" + today(),
      ) +
      btn("Check balances", "data-check-close", true) +
      '<div id="checks"></div></form></section><section class="panel">' +
      head("Sign-offs and reopenings") +
      table(
        ["Date", "Action", "By", "Recorded", "Notes"],
        all("activity")
          .filter((a) => ["closePeriod", "reopenPeriod"].includes(a.action))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(
            (a) =>
              "<tr><td>" +
              e(a.date || "—") +
              "</td><td>" +
              e(a.action) +
              "</td><td>" +
              e(a.actor || "Owner") +
              "</td><td>" +
              e(a.createdAt) +
              "</td><td>" +
              e(a.reason) +
              "</td></tr>",
          ),
      ) +
      "</section>";
    const form = $("#period");
    let review;
    for (const sign of all("closes")) {
      const section = document.createElement("details");
      section.innerHTML =
        "<summary>" +
        e(sign.date + " · Signed by " + sign.actor) +
        "</summary>" +
        table(
          ["Check", "Difference"],
          Object.entries(sign.checks).map(
            ([k, v]) =>
              "<tr><td>" + e(k) + "</td><td>" + money(v) + "</td></tr>",
          ),
        ) +
        sign.warnings.map((w) => "<p>" + e(w) + "</p>").join("") +
        "<p>" +
        e(sign.reason) +
        "</p>";
      form.parentElement.nextElementSibling.append(section);
    }
    form.elements.date.onchange = () => {
      $("#checks").replaceChildren();
      review = null;
    };
    $("[data-check-close]").onclick = async () => {
      const date = form.elements.date.value;
      if (!form.reportValidity()) return;
      try {
        const result = await API.command({
          action: "reviewPeriod",
          requestId: crypto.randomUUID(),
          payload: { date },
        });
        if (!form.isConnected || date !== form.elements.date.value) return;
        review = result.revision;
        $("#checks").innerHTML =
          table(
            ["Required check", "Difference"],
            Object.entries(result.checks).map(
              ([name, value]) =>
                "<tr><td>" +
                e(name) +
                "</td><td>" +
                money(value) +
                "</td></tr>",
            ),
          ) +
          result.warnings
            .map((w) => '<p class="warning">' + e(w) + "</p>")
            .join("") +
          (Object.values(result.checks).some(Boolean)
            ? "Resolve balance differences before closing."
            : input(
                "reason",
                "Exceptions and follow-up",
                "",
                "text",
                result.warnings.length ? "required" : "",
              ) +
              check("confirmed", "I reviewed these balances and exceptions.") +
              "<button>Close and lock period</button>");
      } catch (err) {
        note(err.message, true);
      }
    };
    form.onsubmit = (ev) => {
      ev.preventDefault();
      if (!review || !form.elements.confirmed?.checked)
        return note("Review balances and confirm first.", true);
      save("closePeriod", {
        date: form.elements.date.value,
        reason: form.elements.reason.value,
        confirm: true,
        review,
      });
    };
  }
  function access() {
    if (guest()) return;
    const m = find("members", "guest") || {},
      rights = [
        "view",
        "create",
        "edit",
        "void",
        "export",
        "email",
        "reconcile",
        "journal",
        "close",
        "reopen",
      ];
    const roles = {
      Administrator: rights,
      Bookkeeper: ["view", "create", "edit", "export", "reconcile"],
      Accountant: rights.filter((r) => r !== "email"),
      "Office assistant": ["view", "create", "email"],
      "Read-only": ["view"],
      Custom: ["view"],
    };
    const url = new URL("accounting.html", location.href);
    url.search = new URLSearchParams({
      books: 1,
      book: API.auth.currentUser?.uid,
      join: 1,
    });
    $("#content").innerHTML =
      '<section class="panel">' +
      head("Bookkeeper access") +
      '<p>One guest. Only you can manage access. Changing email replaces the previous guest.</p><form id="access-form"><div class="fields">' +
      input("email", "Verified Google email", m.email, "email", "required") +
      select(
        "role",
        "Permission preset",
        m.role || "Read-only",
        Object.keys(roles).map((k) => [k, k]),
      ) +
      rights
        .map((r) => check(r, r, (m.rights || ["view"]).includes(r)))
        .join("") +
      "</div><p>Export controls the built-in download and print tools. Anyone who can view data can still copy it. Email permits sending to saved customer addresses.</p><button>Save permissions</button> " +
      (m.active ? btn("Revoke access", "data-revoke") : "") +
      "</form>" +
      (m.active
        ? m.uid
          ? "<p>Connected · " + e(m.email) + "</p>"
          : "<p>Share this link with " +
            e(m.email) +
            ". Sign in within seven days.</p>" +
            input("invite", "Invitation link", url.href, "url", "readonly") +
            '<a href="mailto:' +
            encodeURIComponent(m.email) +
            "?subject=Books%20invitation&body=" +
            encodeURIComponent(url.href) +
            '">Open email invitation</a>'
        : "") +
      "</section>";
    const form = $("#access-form");
    form.elements.role.onchange = () =>
      rights.forEach(
        (r) =>
          (form.elements[r].checked =
            roles[form.elements.role.value].includes(r)),
      );
    form.onchange = (ev) => {
      if (ev.target.type === "checkbox") form.elements.role.value = "Custom";
    };
    form.onsubmit = (ev) => {
      ev.preventDefault();
      save("invite", {
        email: form.elements.email.value,
        role: form.elements.role.value,
        rights: rights.filter((r) => form.elements[r].checked),
        active: true,
        version: m.version || 0,
      });
    };
    if (m.active)
      $("[data-revoke]").onclick = () =>
        save("invite", { ...m, active: false });
  }
  function reports() {
    const types = [
      "Profit and loss",
      "Sales by customer",
      "Customer balances",
      "Vendor balances",
      "Expense breakdown",
      "Cash flows",
      "Sales tax liability",
      "Reconciliation history",
      "Audit history",
    ];
    const from = state.from,
      to = state.to;
    const shift = (d, n) =>
      new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
    const prior = (d) => {
      const a = new Date(d);
      a.setUTCFullYear(a.getUTCFullYear() - 1);
      if (a.getUTCMonth() !== new Date(d).getUTCMonth()) a.setUTCDate(0);
      return a.toISOString().slice(0, 10);
    };
    const previous =
      comparison === "prior"
        ? [
            shift(from, -1 - (Date.parse(to) - Date.parse(from)) / 86400000),
            shift(from, -1),
          ]
        : [prior(from), prior(to)];
    const data = new Map();
    const docs = new Map(all("documents").map((d) => [d.journalId, d]));
    const original = (j) => find("journals", j.reversesId) || j;
    const logs = report.endsWith("history");
    let rows = [];
    if (logs) {
      for (const a of all(
        report === "Audit history" ? "activity" : "reconciliations",
      )
        .slice()
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
        const day =
          report === "Audit history" ? a.createdAt.slice(0, 10) : a.date;
        if (day < from || day > to) continue;
        rows.push(
          "<tr><td>" +
            e(day) +
            "</td><td>" +
            e(a.action || accountName(a.bankAccountId)) +
            "</td><td>" +
            e(a.actor || a.status || "Owner") +
            "</td><td>" +
            e(a.reason || "") +
            (a.after
              ? "<details><summary>Changes</summary>" +
                Object.keys(a.after)
                  .filter((k) => k !== "id" && a.before?.[k] !== a.after[k])
                  .map(
                    (k) =>
                      "<p>" +
                      e(
                        k + " · " + (a.before?.[k] ?? "—") + " → " + a.after[k],
                      ) +
                      "</p>",
                  )
                  .join("") +
                "</details>"
              : "") +
            " " +
            (a.endingBalanceCents != null ? money(a.endingBalanceCents) : "") +
            "</td><td>" +
            (a.journalIds || [])
              .map((id) =>
                action("#" + find("journals", id)?.number, "entry", id),
              )
              .join("") +
            "</td></tr>",
        );
      }
    } else {
      for (const j of entries()) {
        const cumulative =
          report.endsWith("balances") || report === "Sales tax liability";
        const within = (a, b) => j.date <= b && (cumulative || j.date >= a);
        const add = (key, title, n) => {
          if (!within(from, to) && !within(...previous)) return;
          if (!data.has(key))
            data.set(key, { title, current: 0, previous: 0, ids: new Set() });
          const r = data.get(key);
          if (within(from, to)) r.current += n;
          if (within(...previous)) r.previous += n;
          r.ids.add(j.id);
        };
        const src = original(j),
          doc = docs.get(src.id);
        const contact =
          j.lines.find((l) => l.contactId)?.contactId || doc?.contactId;
        for (const l of j.lines) {
          const a = find("accounts", l.accountId),
            n = M.netLine(l);
          if (
            report === "Profit and loss" &&
            ["income", "expense"].includes(a?.type)
          )
            add(a.id, a.name, -n);
          if (report === "Sales by customer" && a?.type === "income")
            add(
              contact || "",
              find("clients", contact)?.name ||
                doc?.contactName ||
                "Unassigned",
              -n,
            );
          if (
            report === "Customer balances" &&
            ["ar", "deposits"].includes(l.accountId)
          ) {
            const id =
              l.contactId || byJournal("deposits", src)?.contactId || contact;
            add(id || "", find("clients", id)?.name || "Unassigned", n);
          }
          if (report === "Vendor balances" && l.accountId === "ap")
            add(
              l.contactId,
              find("vendors", l.contactId)?.name || "Unassigned",
              -n,
            );
          if (report === "Expense breakdown" && a?.type === "expense")
            add(a.id, a.name, n);
          if (report === "Sales tax liability" && a?.id === "tax")
            add("tax", "Sales tax payable", -n);
        }
        if (report === "Cash flows") {
          const cash = j.lines
            .filter((l) => {
              const a = find("accounts", l.accountId);
              return a?.bank && a.type === "asset";
            })
            .reduce((s, l) => s + M.netLine(l), 0);
          if (cash) add(src.kind, label(src), cash);
        }
      }
      let cur = 0,
        prev = 0;
      rows = [...data.values()].map((r, i) => {
        cur += r.current;
        prev += r.previous;
        return (
          "<tr><td>" +
          action(r.title, "drill", i) +
          "</td><td>" +
          money(r.current) +
          "</td><td>" +
          money(r.previous) +
          "</td><td>" +
          money(r.current - r.previous) +
          "</td></tr>"
        );
      });
      rows.push(
        "<tr><td>Total</td><td>" +
          money(cur) +
          "</td><td>" +
          money(prev) +
          "</td><td>" +
          money(cur - prev) +
          "</td></tr>",
      );
    }
    $(".report-controls").insertAdjacentHTML(
      "afterend",
      '<section class="panel" id="book-analysis"><div class="fields">' +
        select(
          "analysis",
          "More reports · accrual",
          report,
          types.map((k) => [k, k]),
        ) +
        select("compare", "Compare with", comparison, [
          ["prior", "Previous period"],
          ["year", "Previous year"],
        ]) +
        "</div><p>" +
        e(from + " – " + to) +
        (logs ? "" : " · Compared with " + previous.join(" – ")) +
        '</p><p class="help">' +
        ({
          "Profit and loss":
            "Accrual income less expenses. Expenses are shown as deductions.",
          "Customer balances":
            "Receivables less unapplied deposits and credits at period end.",
          "Vendor balances": "Open bills less available credits at period end.",
          "Cash flows":
            "Net cash movement by transaction type across bank and cash assets. Internal transfers cancel.",
          "Sales tax liability": "Outstanding tax through the end date.",
        }[report] || "") +
        "</p>" +
        table(
          logs
            ? ["Date", "Activity", "User / status", "Notes", "Entries"]
            : ["Select to inspect", "Current", "Previous", "Change"],
          rows,
        ) +
        btn("Export CSV", "data-books-export") +
        btn("Print", "data-analysis-print") +
        "</section>",
    );
    restrict();
    const panel = $("#book-analysis");
    panel.onchange = () => {
      report = panel.querySelector("[name=analysis]").value;
      comparison = panel.querySelector("[name=compare]").value;
      panel.remove();
      reports();
    };
    panel.querySelectorAll("[data-drill]").forEach(
      (b) =>
        (b.onclick = () => {
          const r = [...data.values()][+b.dataset.drill];
          drill(
            r.title,
            entries().filter((j) => r.ids.has(j.id)),
          );
        }),
    );
  }
  function drill(title, records) {
    show(
      title,
      table(
        ["Date", "Entry", "Description", "Debits"],
        records.map(
          (j) =>
            "<tr><td>" +
            e(j.date) +
            "</td><td>" +
            action("#" + j.number, "entry", j.id) +
            "</td><td>" +
            e(j.description) +
            "</td><td>" +
            money(amount(j)) +
            "</td></tr>",
        ),
      ),
    );
  }
  function print(title, html) {
    panel.close();
    $("#document").innerHTML = "<h2>" + e(title) + "</h2>" + html;
    $("#preview").showModal();
  }
  function click(d) {
    if (d.dismissBook !== undefined) panel.close();
    if (d.entry) detail(d.entry);
    if (d.amend) begin(d.amend, "correct");
    if (d.cancelPost) begin(d.cancelPost, "void");
    if (d.copyPost) begin(d.copyPost, "copy");
    if (d.printPost && can("export")) {
      panel.close();
      const j = find("journals", d.printPost),
        doc = byJournal("documents", j);
      if (doc) previewDocument(doc);
      else
        print(
          j.description,
          "<p>" + e(j.date + " · #" + j.number) + "</p>" + lines(j),
        );
    }
    if (d.branch) {
      collapsed.has(d.branch)
        ? collapsed.delete(d.branch)
        : collapsed.add(d.branch);
      render();
    }
    if (d.ledgerAccount) {
      filters = { account: d.ledgerAccount };
      setView("Transactions");
    }
    if (d.clearLedger !== undefined) {
      filters = {};
      transactions();
      restrict();
    }
    if (d.dropRule)
      save(
        "bankRule",
        { ...find("bankRules", d.dropRule), disabled: true },
        d.dropRule,
      );
    if (d.saveDraft !== undefined) {
      localStorage.setItem(
        prefix() + "/draft",
        JSON.stringify({
          date: $("[name=date]").value,
          endingBalanceCents: $("[name=endingBalanceCents]").value,
          ids: [
            ...document.querySelectorAll("[data-reconcile-journal]:checked"),
          ].map((el) => el.dataset.reconcileJournal),
        }),
      );
      state.form.dirty = false;
      $("#form-status").textContent = "Draft saved on this device.";
    }
    if (d.analysisPrint !== undefined && can("export"))
      print(
        report + " · " + state.from + " – " + state.to,
        $("#book-analysis table").outerHTML,
      );
    if (d.booksExport !== undefined && can("export")) {
      const csv = [...$("#book-analysis table, #book-results table").rows]
        .map((r) =>
          [...r.cells]
            .map(
              (c) =>
                '"' +
                c.innerText.replace(/^\s*[=+@-]/, "'$&").replaceAll('"', '""') +
                '"',
            )
            .join(","),
        )
        .join("\r\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
      a.download = "books.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
    if (d.pnlAccount)
      drill(
        accountName(d.pnlAccount),
        entries().filter((j) => {
          const cash = state.basis === "cash",
            date = cash ? j.cashDate : j.date;
          return (
            date >= state.from &&
            date <= state.to &&
            (cash ? j.cashLines : j.lines).some(
              (l) => l.accountId === d.pnlAccount,
            )
          );
        }),
      );
  }
  function restrict() {
    if (!guest()) return;
    const hide = (s) =>
      document.querySelectorAll(s).forEach((b) => (b.hidden = true));
    hide(
      '[data-mail-customer-history],[data-mail-invoice-history],[data-view="Email"],[data-view="Settings"],[data-view="Access"],a[href^="business.html"],a[href^="workroom"]',
    );
    if (!can("export"))
      hide(
        "[data-export],[data-books-export],[data-analysis-print],[data-print-report],#print-document",
      );
    if (!can("email"))
      hide(
        "[data-mail-invoice],[data-mail-statement],[data-mail-select],[data-mail-batch]",
      );
    if (!can("create"))
      hide(
        '.quick-actions,[data-new]:not([data-new="journal"]):not([data-new="reconcile"]),[data-center-new],[data-pay],[data-credit],[data-categorize],[data-refund],[data-retain-credit],[data-apply],[data-apply-vendor-credit],[data-deposit-refund],[data-refund-vendor-credit]',
      );
    if (!can("edit"))
      hide("[data-account],[data-vendor],[data-customer],[data-amend]");
    if (!can("void")) hide("[data-reverse],[data-void-settlement]");
    if (!can("journal")) hide('[data-new="journal"]');
    if (!can("reconcile"))
      hide(
        '[data-new="reconcile"],[data-match],[data-unmatch],#rule-form,[data-drop-rule]',
      );
    if (!can("reopen")) hide("[data-reopen]");
    if (!can("close") && !can("reopen")) hide('[data-view="Month-end"]');
    if (!can("close")) hide("#period");
  }
  function view() {
    if ($("#book-menu")) $("#book-menu").setAttribute("aria-expanded", "false");
    if (state.view === "Transactions") transactions();
    if (state.view === "Access") access();
    if (state.view === "Month-end") closing();
    restrict();
  }
  const menu = document.createElement("button");
  menu.id = "book-menu";
  menu.className = "quiet";
  menu.textContent = "Menu";
  menu.setAttribute("aria-expanded", "false");
  menu.onclick = () =>
    menu.setAttribute(
      "aria-expanded",
      String(menu.getAttribute("aria-expanded") !== "true"),
    );
  $(".sidebar .brand").after(menu);
  document.addEventListener("click", (ev) => {
    if (!state.allowed || ev.target.closest("button,a,input,select")) return;
    const row = ev.target.closest("tr[data-entry]");
    if (row) detail(row.dataset.entry);
  });
  return {
    click,
    view,
    restrict,
    preferences,
    committed,
    hierarchy,
    bankTools,
    reports,
    submit,
    can,
    reset() {
      indexed = null;
      panel.close();
      panel.replaceChildren();
      filters = {};
      collapsed.clear();
    },
  };
}
