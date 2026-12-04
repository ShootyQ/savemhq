const { test } = require("node:test");
const assert = require("node:assert/strict");
const M = require("../../js/tuition/model");
const c = () => structuredClone(M.DEFAULTS);
const s = (extra = {}) => ({
  name: "Student",
  grade: "5",
  years: 0,
  sda: false,
  mtka: false,
  conference: false,
  partnerId: "",
  tier: "",
  scholarship: 0,
  overrides: {},
  ...extra,
});
const f = (students = [s()]) => ({
  name: "Example",
  students,
  months: 12,
  startDate: "2027-07-31",
});
test("both divisions always receive subsidy; PK and K use lower school", () => {
  for (const grade of ["PK", "K", "8", "9", "12"]) {
    const r = M.calculate(f([s({ grade })]));
    assert.equal(r.net, Number(grade) >= 9 ? 981600 : 785300);
  }
});
test("all aid stacks; conference is based on gross; worthy payer follows membership", () => {
  const config = c();
  config.partners = [
    { id: "church", name: "Example church", lower: 20000, high: 30000 },
  ];
  const family = f([
    s({
      name: "Lower",
      sda: true,
      mtka: true,
      conference: true,
      years: 4,
      partnerId: "church",
      tier: "300%",
      scholarship: 10000,
    }),
    s({
      name: "High",
      grade: "9",
      sda: true,
      mtka: false,
      years: 4,
      tier: "125%",
    }),
  ]);
  const r = M.calculate(family, config);
  assert.equal(r.students[0].deductions.conference, 302855);
  assert.equal(r.students[0].net, 240145);
  assert.equal(r.students[0].worthyLabel, "MTKA Worthy");
  assert.equal(r.students[0].worthyPayer, "MTKA Church");
  assert.equal(r.students[1].deductions.worthy, 213200);
  assert.equal(r.students[1].deductions.sibling, 35000);
  assert.equal(r.students[1].deductions.loyalty, 45000);
  assert.equal(r.students[1].worthyPayer, "School");
  assert.equal(r.students[1].net, 645100);
});
test("sibling applies to every child after first regardless of grade; loyalty starts at four", () => {
  const r = M.calculate(
    f([s({ years: 3 }), s({ years: 4, grade: "12" }), s({ years: 4 })]),
  );
  assert.deepEqual(
    r.students.map((s) => s.deductions.sibling),
    [0, 35000, 35000],
  );
  assert.deepEqual(
    r.students.map((s) => s.deductions.loyalty),
    [0, 45000, 35000],
  );
});
test("all chart tiers for both divisions are award amounts, not percentages of tuition", () => {
  for (const [i, tier] of M.TIERS.entries())
    for (const grade of ["4", "10"]) {
      assert.equal(
        M.calculate(f([s({ grade, tier })])).students[0].deductions.worthy,
        M.DEFAULTS[grade === "4" ? "lower" : "high"].worthy[i],
      );
    }
});
test("full pay discounts net after aid and installment pennies sum exactly", () => {
  const family = f([s({ sda: true, mtka: true, years: 4 })]);
  family.months = 1;
  const p = M.plan(family, M.DEFAULTS);
  assert.equal(p.result.net, 615700);
  assert.equal(p.total, 584915);
  assert.equal(p.installments[0].amount, 584915);
  for (const count of [9, 10, 12]) {
    const rows = M.schedule(1234567, count, "2027-01-31");
    assert.equal(
      rows.reduce((n, r) => n + r.amount, 0),
      1234567,
    );
    assert.equal(rows[1].due, "2027-02-28");
    assert.equal(rows[2].due, "2027-03-31");
  }
  assert.equal(M.schedule(100, 12, "2027-07-01").at(-1).due, "2028-06-01");
});
test("special arrangements require a reason; net cannot become negative", () => {
  assert.throws(
    () => M.calculate(f([s({ overrides: { tuition: 1 } })])),
    /Explain/,
  );
  const r = M.calculate(f([s({ scholarship: 900000 })]));
  assert.equal(r.net, 0);
  assert.equal(r.excessAid, 114700);
  const imported = s({
    overrides: { mtka: 60000, loyalty: 30000 },
    overrideReason: "Prior arrangement",
  });
  assert.equal(M.calculate(f([imported])).net, 695300);
  assert.throws(() => M.cents("-1"));
  assert.throws(() => M.cents("12.345"));
  assert.throws(() => M.schedule(100, 9, "2027-02-30"));
});
test("snapshots are independent of later family/rate edits", () => {
  const family = f(),
    config = c(),
    p = M.plan(family, config);
  family.students[0].name = "Changed";
  config.lower.tuition = 1;
  assert.equal(p.family.students[0].name, "Student");
  assert.equal(p.settings.lower.tuition, 865300);
});
test("CSV honors family headers, quoted cells, totals, notes and explicit overrides", () => {
  const csv =
    'Last Name,First Name,Students,Grade Level,Tuition,MCA Subsidy,Partner - MTKA,Total,Notes\r\nExample,"Parent, Guardian",,,,,,,\r\n,,Student,4,"$8,653.00",$800.00,$600.00,"$7,253.00","Monthly, on the 5th"\r\n,,Family Total,,,,,"$7,253.00",\r\n,,Grand Total,83,,,,,\r\n';
  const result = M.importCSV(csv);
  assert.equal(result.families.length, 1);
  const family = result.families[0];
  assert.equal(family.students.length, 1);
  assert.equal(family.parents, "Parent, Guardian");
  assert.equal(family.students[0].overrides.mtka, 60000);
  assert.equal(M.calculate(family).net, 725300);
  assert.equal(family.expectedTotal, 725300);
  assert.match(family.notes, /Monthly, on the 5th/);
  assert.equal(result.warnings.length, 1);
  assert.throws(() => M.importCSV("bad,headers\nx,y"), /missing/);
  assert.throws(() => M.parseCSV('"unclosed'), /unclosed/);
});
