/* Shared, dependency-free tuition calculations. All money is integer cents. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MCATuition = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const GRADES = [
    "PK",
    "K",
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "10",
    "11",
    "12",
  ];
  const DEFAULTS = {
    year: "2027-28",
    schoolName: "MCA",
    contact: "",
    instructions: "",
    lower: {
      tuition: 865300,
      subsidy: 80000,
      sda: 34600,
      loyalty: 35000,
      worthy: [213300, 170700, 128000, 85400, 42700],
    },
    high: {
      tuition: 1081600,
      subsidy: 100000,
      sda: 43300,
      loyalty: 45000,
      worthy: [266700, 213200, 159900, 106600, 53300],
    },
    mtka: 100000,
    sibling: 35000,
    conferencePercent: 35,
    prepayPercent: 5,
    partners: [],
  };
  const TIERS = ["100%", "125%", "150%", "200%", "300%"];
  const KEYS = [
    "conference",
    "subsidy",
    "sda",
    "mtka",
    "partner",
    "worthy",
    "scholarship",
    "sibling",
    "loyalty",
    "match",
    "pfe",
  ];
  function amount(n, label = "Amount") {
    if (!Number.isSafeInteger(n) || n < 0 || n > 100000000)
      throw Error(label + " must be a nonnegative amount up to $1,000,000.");
    return n;
  }
  function cents(v) {
    const s = String(v ?? "")
      .trim()
      .replace(/[$,]/g, "");
    if (!s) return 0;
    if (!/^\d+(\.\d{1,2})?$/.test(s))
      throw Error(
        "Enter a nonnegative amount with at most two decimal places.",
      );
    const [whole, frac = ""] = s.split(".");
    return amount(Number(whole) * 100 + Number(frac.padEnd(2, "0")));
  }
  const money = (n) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
    }).format(n / 100);
  function settings(value = DEFAULTS) {
    const s = JSON.parse(JSON.stringify(value));
    if (!/^20\d{2}-\d{2}$/.test(s.year))
      throw Error("Use a school year such as 2027-28.");
    for (const band of ["lower", "high"]) {
      for (const key of ["tuition", "subsidy", "sda", "loyalty"])
        amount(s[band][key]);
      if (s[band].worthy.length !== 5)
        throw Error("Five Outreach/Worthy awards are required.");
      s[band].worthy.forEach((n) => amount(n));
    }
    amount(s.mtka);
    amount(s.sibling);
    for (const key of ["conferencePercent", "prepayPercent"])
      if (!Number.isFinite(s[key]) || s[key] < 0 || s[key] > 100)
        throw Error("Discount percentage must be between 0 and 100.");
    if (!Array.isArray(s.partners) || s.partners.length > 50)
      throw Error("Up to 50 partner churches are supported.");
    const ids = new Set();
    s.partners.forEach((p) => {
      if (!p.id || !p.name?.trim() || ids.has(p.id))
        throw Error("Partner churches need unique IDs and names.");
      ids.add(p.id);
      amount(p.lower);
      amount(p.high);
    });
    return s;
  }
  // Legacy import metadata is removed on read/save. Eligibility remains editable;
  // old line-item amounts must never pin a live tuition calculation.
  function normalizeFamily(family) {
    const clean = JSON.parse(JSON.stringify(family));
    for (const key of ["source", "expectedTotal", "warnings", "importId"])
      delete clean[key];
    clean.students = clean.students.map((student) => {
      delete student.overrides;
      delete student.overrideReason;
      return student;
    });
    return clean;
  }
  function student(s, index, config) {
    if (!s.name?.trim() || !GRADES.includes(String(s.grade)))
      throw Error("Each student needs a name and valid grade.");
    if (!Number.isInteger(s.years) || s.years < 0 || s.years > 30)
      throw Error("Years attended must be a whole number from 0 to 30.");
    const high = Number(s.grade) >= 9,
      band = high ? config.high : config.lower;
    const partner = config.partners.find((p) => p.id === s.partnerId);
    if (s.partnerId && !partner)
      throw Error(
        "A selected partner church no longer exists. Choose another partner or None.",
      );
    if (s.tier && !TIERS.includes(s.tier))
      throw Error("Choose a valid Outreach/Worthy tier.");
    const deductions = {
      conference: s.conference
        ? Math.round((band.tuition * config.conferencePercent) / 100)
        : 0,
      subsidy: band.subsidy,
      sda: s.sda ? band.sda : 0,
      mtka: s.mtka ? config.mtka : 0,
      partner: partner ? (high ? partner.high : partner.lower) : 0,
      worthy: s.tier ? band.worthy[TIERS.indexOf(s.tier)] : 0,
      scholarship: amount(s.scholarship || 0),
      sibling: index > 0 ? config.sibling : 0,
      loyalty: s.years >= 4 ? band.loyalty : 0,
      match: 0,
      pfe: 0,
    };
    const tuition = band.tuition;
    const totalAid = Object.values(deductions).reduce((a, b) => a + b, 0);
    return {
      name: s.name.trim(),
      grade: s.grade,
      tuition,
      deductions,
      worthyLabel: s.mtka ? "MTKA Worthy" : "Outreach",
      worthyPayer: s.mtka ? "MTKA Church" : "School",
      net: Math.max(0, tuition - totalAid),
      excessAid: Math.max(0, totalAid - tuition),
    };
  }
  function calculate(family, config = DEFAULTS) {
    settings(config);
    if (!family.name?.trim()) throw Error("Enter a family name.");
    if (
      !Array.isArray(family.students) ||
      !family.students.length ||
      family.students.length > 20
    )
      throw Error("Add between 1 and 20 students.");
    const students = family.students.map((s, i) => student(s, i, config));
    const tuition = students.reduce((a, s) => a + s.tuition, 0),
      net = students.reduce((a, s) => a + s.net, 0);
    const savings = Math.round((net * config.prepayPercent) / 100);
    return {
      students,
      tuition,
      aid: tuition - net,
      net,
      savings,
      prepay: net - savings,
      excessAid: students.reduce((a, s) => a + s.excessAid, 0),
    };
  }
  function schedule(total, count, start) {
    amount(total);
    if (![1, 2, 9, 10, 12].includes(count))
      throw Error("Choose full pay, twice a year, or 9, 10, or 12 months.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start))
      throw Error("Choose the first payment date.");
    const date = new Date(start + "T12:00:00Z");
    if (Number.isNaN(+date) || date.toISOString().slice(0, 10) !== start)
      throw Error("Choose a valid first payment date.");
    const y = date.getUTCFullYear(),
      m = date.getUTCMonth(),
      day = date.getUTCDate(),
      base = Math.floor(total / count);
    const interval = count === 2 ? 6 : 1;
    return Array.from({ length: count }, (_, i) => {
      const month = m + i * interval;
      const last = new Date(Date.UTC(y, month + 1, 0)).getUTCDate();
      const due = new Date(Date.UTC(y, month, Math.min(day, last)))
        .toISOString()
        .slice(0, 10);
      return {
        due,
        amount: i === count - 1 ? total - base * (count - 1) : base,
      };
    });
  }
  function plan(family, config) {
    const result = calculate(family, config),
      count = Number(family.months);
    const installments = schedule(
      count === 1 ? result.prepay : result.net,
      count,
      family.startDate,
    );
    return {
      schema: 1,
      year: config.year,
      family: normalizeFamily(family),
      settings: JSON.parse(JSON.stringify(config)),
      result,
      installments,
      total: count === 1 ? result.prepay : result.net,
    };
  }
  // RFC 4180-style parsing; imported cell text is data, never instructions or HTML.
  function parseCSV(text) {
    const rows = [];
    let row = [],
      cell = "",
      quoted = false;
    text = String(text).replace(/^\uFEFF/, "");
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') {
        if (quoted && text[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (!quoted && cell) throw Error("Invalid CSV quoting.");
        else quoted = !quoted;
      } else if (c === "," && !quoted) {
        row.push(cell);
        cell = "";
      } else if ((c === "\n" || c === "\r") && !quoted) {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = "";
      } else cell += c;
    }
    if (quoted) throw Error("The CSV has an unclosed quoted field.");
    if (cell || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows;
  }
  function importCSV(text, config = DEFAULTS) {
    const rows = parseCSV(text),
      header = rows.shift() || [];
    for (const h of [
      "Last Name",
      "First Name",
      "Students",
      "Grade Level",
      "Tuition",
      "Total",
    ])
      if (!header.includes(h))
        throw Error("This CSV is missing the " + h + " column.");
    const families = [],
      warnings = [];
    let family = null;
    const map = {
      tuition: "Tuition",
      conference: "Conference Subsidy",
      subsidy: "MCA Subsidy",
      sda: "SDA Church Member",
      mtka: "Partner - MTKA",
      partner: "Partner",
      worthy: "MTKA Worthy",
      scholarship: "Scholarship",
      sibling: "2nd Child",
      loyalty: "Loyalty",
      match: "MCA Match",
      pfe: "PFE",
    };
    rows.forEach((cells, rowIndex) => {
      const r = Object.fromEntries(
        header.map((h, i) => [h, (cells[i] || "").trim()]),
      );
      if (!cells.some((c) => c.trim())) return;
      if (r["Last Name"] && !r.Students) {
        family = {
          name: r["Last Name"],
          parents: r["First Name"],
          email: "",
          phone: "",
          notes: "",
          months: 12,
          startDate: config.year.slice(0, 4) + "-07-01",
          students: [],
          expectedTotal: null,
          warnings: [],
        };
        families.push(family);
      }
      if (!family) {
        warnings.push("Skipped row " + (rowIndex + 2) + ": no family header.");
        return;
      }
      if (r.How) family.paymentMethod = r.How;
      if (r.Choice) {
        const m = r.Choice.match(/(9|10|12)\s*Month/i);
        family.months =
          /semester|semi[ -]?annual|twice\s*(a|per)?\s*year|\b2\s*payments\b/i.test(
            r.Choice,
          )
            ? 2
            : m
              ? Number(m[1])
              : /prepay|full|5%/i.test(r.Choice)
                ? 1
                : 12;
      }
      const notes = [
        r["Date Confirmed"] && "Prior confirmation: " + r["Date Confirmed"],
        r.How && "Payment method: " + r.How,
        r.Notes,
      ]
        .filter(Boolean)
        .join(" · ");
      if (notes) family.notes += (family.notes ? "\n" : "") + notes;
      if (r.Students === "Family Total") {
        family.expectedTotal = cents(r.Total);
        return;
      }
      if (!r.Students) return;
      if (!GRADES.includes(r["Grade Level"])) {
        warnings.push(
          "Skipped summary or invalid grade at row " + (rowIndex + 2) + ".",
        );
        return;
      }
      try {
        const amounts = Object.fromEntries(
          Object.entries(map).map(([k, h]) => [k, cents(r[h])]),
        );
        amounts.worthy += cents(r.Outreach);
        const high = Number(r["Grade Level"]) >= 9;
        const s = {
          name: r.Students,
          grade: r["Grade Level"],
          years: 0,
          sda: amounts.sda > 0,
          mtka: amounts.mtka > 0,
          conference: amounts.conference > 0,
          partnerId: "",
          tier:
            amounts.worthy > 0
              ? TIERS[
                  (high ? config.high : config.lower).worthy.indexOf(
                    amounts.worthy,
                  )
                ] || ""
              : "",
          scholarship: amounts.scholarship,
        };
        family.students.push(s);
        if (amounts.worthy > 0)
          family.warnings.push(
            s.name + ": confirm MTKA membership and Outreach/Worthy tier.",
          );
        if (amounts.loyalty > 0)
          family.warnings.push(s.name + ": enter actual years attended.");
        if (amounts.partner > 0)
          family.warnings.push(s.name + ": assign a partner church.");
        if (
          r.Total &&
          student(s, family.students.length - 1, config).net !== cents(r.Total)
        )
          family.warnings.push(
            s.name +
              ": automatic tuition differs from the spreadsheet; review eligibility and years attended.",
          );
        if (
          amounts.loyalty !==
            (high ? config.high.loyalty : config.lower.loyalty) &&
          amounts.loyalty > 0
        )
          family.warnings.push(
            s.name +
              ": previous loyalty amount differs from the current school-year rate.",
          );
      } catch (error) {
        family.warnings.push("Row " + (rowIndex + 2) + ": " + error.message);
      }
    });
    for (const f of families.filter((f) => f.students.length)) {
      const total = calculate(f, config).net;
      if (f.expectedTotal !== null && f.expectedTotal !== total)
        f.warnings.push(
          "Family total differs: spreadsheet " +
            money(f.expectedTotal) +
            ", calculated " +
            money(total) +
            ".",
        );
    }
    return { families: families.filter((f) => f.students.length), warnings };
  }
  return {
    DEFAULTS,
    GRADES,
    TIERS,
    KEYS,
    cents,
    money,
    settings,
    normalizeFamily,
    calculate,
    schedule,
    plan,
    parseCSV,
    importCSV,
  };
});
