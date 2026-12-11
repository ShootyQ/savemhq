/* Deterministic bookkeeping model; mirrored verbatim to js/accounting/model.js. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Accounting = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const TYPES = ["asset", "liability", "equity", "income", "expense"];
  const fail = (message) => {
    throw Error(message);
  };
  const text = (v, max = 2000) =>
    String(v ?? "")
      .trim()
      .slice(0, max);
  function integer(v, min = 0) {
    if (!Number.isSafeInteger(v) || v < min || Math.abs(v) > 10000000000)
      fail("Enter a valid amount in cents.");
    return v;
  }
  function date(v) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(v || "") ||
      Number.isNaN(Date.parse(v)) ||
      new Date(v).toISOString().slice(0, 10) !== v
    )
      fail("Choose a valid date.");
    return v;
  }
  function cents(v) {
    const raw = text(v).replace(/[$,]/g, "");
    if (!/^-?\d+(\.\d{1,2})?$/.test(raw))
      fail("Enter an amount with at most two decimals.");
    const negative = raw[0] === "-",
      s = negative ? raw.slice(1) : raw,
      [a, b = ""] = s.split(".");
    return integer(
      (Number(a) * 100 + Number(b.padEnd(2, "0"))) * (negative ? -1 : 1),
      -10000000000,
    );
  }
  const money = (v) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
    }).format((v || 0) / 100);
  const debitNormal = (a) => ["asset", "expense"].includes(a.type);
  const netLine = (l) => (l.debitCents || 0) - (l.creditCents || 0);
  const CHART = [
    ["checking", "1000", "Business checking", "asset", true],
    ["cash", "1010", "Cash on hand", "asset", true],
    ["undeposited", "1020", "Undeposited funds", "asset", true],
    ["ar", "1100", "Accounts receivable", "asset", false, true],
    ["equipment", "1500", "Tools & equipment", "asset"],
    ["card", "2000", "Business credit card", "liability", true],
    ["ap", "2100", "Accounts payable", "liability", false, true],
    ["tax", "2200", "Sales tax payable", "liability", false, true],
    ["deposits", "2300", "Customer deposits", "liability", false, true],
    ["loan", "2500", "Business loans", "liability"],
    ["opening", "3000", "Opening balance equity", "equity", false, true],
    ["capital", "3100", "Owner contributions", "equity"],
    ["draws", "3200", "Owner draws", "equity"],
    ["services", "4000", "Service income", "income"],
    ["materialsIncome", "4100", "Materials income", "income"],
    ["materials", "5000", "Job materials", "expense"],
    ["subcontractors", "5100", "Subcontractors", "expense"],
    ["tools", "5200", "Small tools & supplies", "expense"],
    ["fuel", "5300", "Vehicle fuel", "expense"],
    ["travel", "5400", "Travel", "expense"],
    ["insurance", "6000", "Insurance", "expense"],
    ["fees", "6100", "Bank & processing fees", "expense"],
    ["other", "6900", "Other operating expenses", "expense"],
  ].map(([id, code, name, type, bank = false, control = false]) => ({
    id,
    code,
    name,
    type,
    bank,
    control,
    archived: false,
    version: 1,
  }));
  function validateJournal(lines) {
    if (!Array.isArray(lines) || lines.length < 2 || lines.length > 80)
      fail("A journal needs 2–80 lines.");
    let debit = 0,
      credit = 0;
    for (const l of lines) {
      integer(l.debitCents || 0);
      integer(l.creditCents || 0);
      if (
        !l.accountId ||
        !(l.debitCents || l.creditCents) ||
        (l.debitCents && l.creditCents)
      )
        fail("Each journal line needs one debit or credit.");
      debit += l.debitCents || 0;
      credit += l.creditCents || 0;
    }
    if (debit !== credit || !debit) fail("Debits and credits must balance.");
    return lines;
  }
  function allocate(total, weights) {
    integer(total);
    weights.forEach((w) => integer(w));
    const sum = weights.reduce((a, b) => a + b, 0);
    if (total > sum) fail("Amount exceeds the available balance.");
    if (!sum) return weights.map(() => 0);
    const amounts = weights.map((w) =>
      Number((BigInt(total) * BigInt(w)) / BigInt(sum)),
    );
    const order = weights
      .map((w, i) => ({ i, r: (BigInt(total) * BigInt(w)) % BigInt(sum) }))
      .sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
    const remainder = total - amounts.reduce((a, b) => a + b, 0);
    for (let i = 0; i < remainder; i++) amounts[order[i].i]++;
    return amounts;
  }
  function takeParts(parts, amount) {
    const values = allocate(
      amount,
      parts.map((p) => p.amountCents),
    );
    return {
      taken: parts
        .map((p, i) => ({ ...p, amountCents: values[i] }))
        .filter((p) => p.amountCents),
      remaining: parts
        .map((p, i) => ({ ...p, amountCents: p.amountCents - values[i] }))
        .filter((p) => p.amountCents),
    };
  }
  function mergeParts(a, b) {
    const map = new Map();
    for (const p of [...a, ...b])
      map.set(p.accountId, (map.get(p.accountId) || 0) + p.amountCents);
    return [...map]
      .map(([accountId, amountCents]) => ({ accountId, amountCents }))
      .filter((p) => p.amountCents);
  }
  function balances(accounts, journals, asOf = "9999-12-31") {
    const map = Object.fromEntries(accounts.map((a) => [a.id, 0]));
    for (const j of journals)
      if (j.date <= asOf)
        for (const l of j.lines)
          map[l.accountId] = (map[l.accountId] || 0) + netLine(l);
    return accounts.map((a) => ({
      ...a,
      debitBalance: map[a.id] || 0,
      balanceCents: (map[a.id] || 0) * (debitNormal(a) ? 1 : -1),
    }));
  }
  function profitLoss(accounts, journals, from, to, basis = "accrual") {
    date(from);
    date(to);
    if (from > to) fail("Report end date must follow its start.");
    if (!["cash", "accrual"].includes(basis))
      fail("Choose cash or accrual reports.");
    const totals = new Map();
    for (const j of journals) {
      const effective = basis === "cash" ? j.cashDate || j.date : j.date;
      if (effective < from || effective > to) continue;
      for (const l of basis === "cash" ? j.cashLines || [] : j.lines) {
        const a = accounts.find((a) => a.id === l.accountId);
        if (!a || !["income", "expense"].includes(a.type)) continue;
        const amount =
          basis === "cash"
            ? l.amountCents
            : netLine(l) * (a.type === "income" ? -1 : 1);
        totals.set(a.id, (totals.get(a.id) || 0) + amount);
      }
    }
    const rows = accounts
      .filter((a) => ["income", "expense"].includes(a.type))
      .map((a) => ({ ...a, amountCents: totals.get(a.id) || 0 }));
    const income = rows
        .filter((a) => a.type === "income")
        .reduce((n, a) => n + a.amountCents, 0),
      expenses = rows
        .filter((a) => a.type === "expense")
        .reduce((n, a) => n + a.amountCents, 0);
    return {
      rows,
      incomeCents: income,
      expenseCents: expenses,
      profitCents: income - expenses,
      basis,
      from,
      to,
    };
  }
  function register(journals, accountId) {
    return journals
      .map((j) => ({
        ...j,
        amountCents: j.lines
          .filter((l) => l.accountId === accountId)
          .reduce((n, l) => n + netLine(l), 0),
      }))
      .filter((j) => j.amountCents)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }
  function aging(documents, settlements, asOf) {
    date(asOf);
    const buckets = [0, 0, 0, 0, 0];
    const rows = [];
    for (const d of documents) {
      if (d.date > asOf) continue;
      const used = settlements
        .filter((s) => s.documentId === d.id && s.date <= asOf)
        .reduce((n, s) => n + s.balanceReductionCents, 0);
      const open = d.totalCents - used;
      if (open === 0 || (open < 0 && d.totalCents >= 0)) continue;
      const days = Math.floor(
          (Date.parse(asOf) - Date.parse(d.dueDate)) / 86400000,
        ),
        i =
          d.totalCents < 0 || days <= 0
            ? 0
            : days <= 30
              ? 1
              : days <= 60
                ? 2
                : days <= 90
                  ? 3
                  : 4;
      buckets[i] += open;
      rows.push({
        ...d,
        openCents: open,
        daysOverdue: d.totalCents < 0 ? 0 : Math.max(0, days),
        bucket: i,
      });
    }
    return {
      rows,
      buckets,
      totalCents: rows.reduce((n, r) => n + r.openCents, 0),
    };
  }
  function csvRows(textValue) {
    const rows = [];
    let row = [],
      cell = "",
      quoted = false;
    const source = String(textValue).replace(/^\uFEFF/, "");
    for (let i = 0; i < source.length; i++) {
      const c = source[i];
      if (c === '"') {
        if (quoted && source[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (!quoted && cell) fail("Invalid CSV quoting.");
        else quoted = !quoted;
      } else if (c === "," && !quoted) {
        row.push(cell);
        cell = "";
      } else if ((c === "\n" || c === "\r") && !quoted) {
        if (c === "\r" && source[i + 1] === "\n") i++;
        row.push(cell);
        if (row.some((v) => v.trim())) rows.push(row);
        row = [];
        cell = "";
      } else cell += c;
    }
    if (quoted) fail("Unclosed CSV quotation.");
    if (cell || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows;
  }
  function importRows(raw, mapping) {
    const rows = csvRows(raw),
      header = rows.shift() || [];
    const index = (name) => header.indexOf(mapping[name]);
    if (
      index("date") < 0 ||
      index("description") < 0 ||
      (index("amount") < 0 && (index("debit") < 0 || index("credit") < 0))
    )
      fail("Map Date, Description and Amount, or Debit and Credit columns.");
    if (rows.length > 200) fail("Import at most 200 statement rows per batch.");
    return rows.map((r, i) => {
      let day = text(r[index("date")]);
      if (mapping.dateFormat === "mdy") {
        const m = day.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if (!m) fail("Row " + (i + 2) + ": use MM/DD/YYYY dates.");
        day = `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
      }
      const amount =
        index("amount") >= 0
          ? cents(r[index("amount")])
          : cents(r[index("credit")] || "0") - cents(r[index("debit")] || "0");
      if (!amount) fail("Row " + (i + 2) + ": amount cannot be zero.");
      const description = text(r[index("description")], 240);
      if (!description) fail("Row " + (i + 2) + ": add a description.");
      return {
        date: date(day),
        description,
        amountCents: amount * (mapping.invert ? -1 : 1),
      };
    });
  }
  function exportCSV(headers, rows) {
    return [headers, ...rows]
      .map((row) =>
        row
          .map((v) => {
            let value = String(v ?? "");
            if (/^[=+@\-]/.test(value) && !/^\-?\d+(\.\d+)?$/.test(value))
              value = "'" + value;
            return '"' + value.replace(/"/g, '""') + '"';
          })
          .join(","),
      )
      .join("\r\n");
  }
  return {
    TYPES,
    CHART,
    fail,
    text,
    integer,
    date,
    cents,
    money,
    debitNormal,
    netLine,
    validateJournal,
    allocate,
    takeParts,
    mergeParts,
    balances,
    profitLoss,
    register,
    aging,
    csvRows,
    importRows,
    exportCSV,
  };
});
