const { chromium } = require("playwright"),
  http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { Store } = require("./helpers/business-store"),
  { createService } = require("../accounting/service"),
  { createService: createBusiness } = require("../business/service");
const root = path.resolve(__dirname, "../.."),
  db = new Store();
db.seed("loginApprovals/owner", {
  status: "approved",
  accessSections: ["business"],
  email: "owner@example.test",
});
const service = createService(db),
  business = createBusiness(db);
const records = (type, shared) =>
  [...db.rows]
    .filter(([p]) =>
      p.startsWith(
        (shared ? "businesses" : "accountingBooks") + "/owner/" + type + "/",
      ),
    )
    .map(([, v]) => v);
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://test");
    if (url.pathname === "/test-command") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const input = JSON.parse(body);
      const data = await (input.business ? business : service)("owner", input);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ data }));
      return;
    }
    if (url.pathname === "/test-list") {
      res.setHeader("Content-Type", "application/json");
      const type = url.searchParams.get("type");
      const rows = [...db.rows]
        .filter(([p]) =>
          p.startsWith(
            (url.searchParams.get("shared") === "true"
              ? "businesses"
              : "accountingBooks") +
              "/owner/" +
              type +
              "/",
          ),
        )
        .map(([p, v]) => ({ ...v, id: p.split("/").at(-1) }));
      res.end(JSON.stringify(rows));
      return;
    }
    const file = path.resolve(root, "." + url.pathname);
    if (!file.startsWith(root + path.sep)) throw Error("Bad path");
    res.setHeader(
      "Content-Type",
      file.endsWith(".js")
        ? "text/javascript"
        : file.endsWith(".css")
          ? "text/css"
          : "text/html",
    );
    if (url.pathname === "/js/accounting/api.js") {
      res.end(
        `export const auth={};async function send(input){const r=await fetch('/test-command',{method:'POST',body:JSON.stringify(input)});const v=await r.json();if(v.error)throw Error(v.error);return v.data;}export const command=send;export const businessCommand=v=>send({...v,business:true});export const list=async(type,shared=false)=>(await fetch('/test-list?type='+type+'&shared='+shared)).json();export const watchAccess=(uid,cb)=>{window.accessCallback=cb;queueMicrotask(()=>cb(uid==='owner'));return()=>{};};`,
      );
      return;
    }
    if (url.pathname === "/js/business/api.js") {
      res.end(
        `export const auth={currentUser:{uid:'owner'}};async function send(input){const r=await fetch('/test-command',{method:'POST',body:JSON.stringify({...input,business:true})});const v=await r.json();if(v.error)throw Error(v.error);return v.data;}export const session=async()=>true;export const command=send;export const list=async type=>(await fetch('/test-list?type='+type+'&shared=true')).json();export const record=async(type,id)=>(await list(type)).find(r=>r.id===id)||null;export const accountingOptions=async()=>{const settings=(await(await fetch('/test-list?type=settings&shared=false')).json()).find(s=>s.id==='profile');const accounts=await(await fetch('/test-list?type=accounts&shared=false')).json();return settings?.active?{settings,accounts:accounts.filter(a=>a.bank&&!a.archived)}:null;};export const watchAccess=(uid,cb)=>{queueMicrotask(()=>cb(true));return()=>{};};export const syncDesk=async()=>({});export const imageBlob=async()=>new Blob();export const upload=async()=>'';`,
      );
      return;
    }
    res.end(fs.readFileSync(file));
  } catch (error) {
    res.setHeader("Content-Type", "application/json");
    res.statusCode = 400;
    res.end(JSON.stringify({ error: error.message }));
  }
});
(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  const auth = (uid = "owner") =>
    `export const onAuthStateChanged=(a,cb)=>{window.authCallback=cb;queueMicrotask(()=>cb({uid:'${uid}'}));};export class GoogleAuthProvider{};export const signInWithPopup=async()=>{};export const signOut=async()=>window.authCallback(null);`;
  await page.route(
    "https://www.gstatic.com/firebasejs/**/firebase-auth.js",
    (r) => r.fulfill({ contentType: "text/javascript", body: auth() }),
  );
  const base = "http://127.0.0.1:" + server.address().port;
  const fill = async (name, value, scope = page) =>
      scope.locator(`[name="${name}"]`).fill(value),
    choose = async (type) =>
      page.locator(`[data-new="${type}"]`).first().click(),
    view = async (name) =>
      page.locator(`#navigation [data-view="${name}"]`).click(),
    save = async () => {
      await page.locator("#save-record").click();
      await page.waitForFunction(() => !document.querySelector("#editor").open);
    };
  const now = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  try {
    await page.goto(base + "/accounting.html");
    await page.locator("#app").waitFor({ state: "visible" });
    await choose("initialize");
    await fill("name", "Example Handyman Books");
    await fill("startDate", now.slice(0, 4) + "-01-01");
    await save();
    await view("Contacts");
    await choose("customer");
    await fill("name", "Example Customer");
    await fill("notes", "PRIVATE CUSTOMER NOTE");
    await save();
    await choose("vendor");
    await fill("name", "Example Supply");
    await fill("notes", "PRIVATE VENDOR NOTE");
    await save();
    await view("Overview");
    await choose("activate");
    await fill(
      "openingBalance",
      "1000",
      page.locator('[data-opening-account="checking"]'),
    );
    await fill(
      "openingBalance",
      "100",
      page.locator('[data-opening-account="card"]'),
    );
    await page.locator('[name="confirm"]').check();
    await save();
    await page.locator(".metrics").waitFor();
    await view("Sales");
    await choose("invoice");
    await fill("title", "Repair service");
    await fill("taxPercent", "10");
    await fill("lineDescription", "Home repair");
    await fill("lineAmount", "100");
    await page.locator('[name="lineTaxable"]').check();
    await save();
    await page.locator("[data-pay]").click();
    await fill("amountCents", "55");
    await save();
    await page.locator("[data-document]").click();
    await page.locator("#preview").waitFor({ state: "visible" });
    let document = await page.locator("#document").innerText();
    assert.ok(document.includes("$55.00"));
    assert.ok(!document.includes("PRIVATE"));
    await page.pdf({
      path: "/tmp/accounting-invoice.pdf",
      format: "Letter",
      printBackground: true,
    });
    await page.locator("#close-preview").click();
    await view("Purchases");
    await choose("bill");
    await fill("title", "Job supplies");
    await fill("lineDescription", "Hardware");
    await fill("lineAmount", "60");
    await save();
    await page.locator("[data-pay]").click();
    await fill("amountCents", "30");
    await page.locator('[name="bankAccountId"]').selectOption("card");
    await save();
    await view("Banking");
    await choose("import");
    const csv = `Date,Description,Amount\n${now},Customer payment,55.00\n${now},Shop purchase,-10.00\n`;
    await page.locator("#statement-file").setInputFiles({
      name: "statement.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    await page.locator("[data-preview-statement]").waitFor();
    await page.locator("[data-preview-statement]").click();
    assert.equal(await page.locator("[data-import-row]:checked").count(), 2);
    await save();
    const before = records("journals").length;
    await page.locator("[data-match]").first().click();
    await save();
    assert.equal(records("journals").length, before);
    await page.locator("[data-categorize]").click();
    await page.locator('[name="splitAccount"]').selectOption("materials");
    await page
      .locator('[name="vendorId"]')
      .selectOption({ label: "Example Supply" });
    await save();
    assert.equal(records("journals").length, before + 1);
    await choose("transfer");
    await page.locator('[name="fromAccountId"]').selectOption("checking");
    await page.locator('[name="toAccountId"]').selectOption("card");
    await fill("amountCents", "10");
    await save();
    await choose("reconcile");
    await fill("endingBalanceCents", "1035");
    for (const box of await page.locator("[data-reconcile-journal]").all())
      await box.check();
    assert.ok(
      (await page.locator("#reconcile-difference").innerText()).includes(
        "Difference $0.00",
      ),
    );
    await save();
    await page
      .locator("tr")
      .filter({ hasText: "Shop purchase" })
      .locator("[data-reverse]")
      .click();
    await fill("reason", "Correct purchase");
    await page.locator("#save-record").click();
    await page.waitForFunction(() =>
      document.querySelector("#form-status").textContent.includes("Reopen"),
    );
    assert.equal(
      await page.locator('[name="reason"]').inputValue(),
      "Correct purchase",
    );
    await page.locator("#cancel-editor").click();
    await page.locator("[data-reopen]").click();
    await fill("reason", "Fix purchase");
    await save();
    await page
      .locator("tr")
      .filter({ hasText: "Shop purchase" })
      .locator("[data-reverse]")
      .click();
    await fill("reason", "Reverse incorrect amount");
    await save();
    await view("Reports");
    await page.locator('[name="reportBasis"]').selectOption("cash");
    await page.locator("[data-report-apply]").click();
    assert.ok((await page.locator("#content").innerText()).includes("$50.00"));
    await page.locator('[name="reportBasis"]').selectOption("accrual");
    await page.locator("[data-report-apply]").click();
    assert.ok((await page.locator("#content").innerText()).includes("$100.00"));
    await page.screenshot({
      path: "/tmp/accounting-reports-desktop.png",
      fullPage: true,
    });
    const download = page.waitForEvent("download");
    await page.locator('[data-export="ledger"]').click();
    const exported = await download;
    const csvText = fs.readFileSync(await exported.path(), "utf8");
    assert.ok(
      csvText.includes("Journal") && !csvText.includes("PRIVATE CUSTOMER NOTE"),
    );
    await view("Settings");
    await choose("closePeriod");
    await page.locator('[name="confirm"]').check();
    await fill("reason", "Reviewed period");
    await save();
    await view("Banking");
    await choose("bank");
    await fill("amountCents", "20");
    await fill("description", "Owner contribution");
    await page.locator('[name="direction"]').selectOption("in");
    await page.locator('[name="splitAccount"]').selectOption("capital");
    await fill("splitAmount", "20");
    await page.locator("#save-record").click();
    await page.waitForFunction(() =>
      document.querySelector("#form-status").textContent.includes("closed"),
    );
    assert.equal(
      await page.locator('[name="description"]').inputValue(),
      "Owner contribution",
    );
    await page.locator("#cancel-editor").click();
    await view("Settings");
    await choose("reopenPeriod");
    await fill("reason", "Bookkeeping review");
    await save();
    await view("Sales");
    const originalSale = records("documents").find(
      (d) => d.kind === "invoice" && d.source === "accounting",
    );
    await page.locator(`[data-retain-credit="${originalSale.id}"]`).click();
    await fill("amountCents", "10");
    await fill("reason", "Credit toward future work");
    await save();
    const customerCredit = records("deposits").find(
      (d) => d.kind === "customer-credit",
    );
    assert.ok(customerCredit);
    await choose("invoice");
    await fill("title", "Future service");
    await fill("taxPercent", "0");
    await fill("lineDescription", "Next repair");
    await fill("lineAmount", "10");
    await save();
    const futureSale = records("documents").find(
      (d) => d.title === "Future service",
    );
    await page.locator(`[data-apply="${customerCredit.id}"]`).click();
    await page.locator('[name="documentId"]').selectOption(futureSale.id);
    await save();
    assert.equal(
      records("documents").find((d) => d.id === futureSale.id).balanceCents,
      0,
    );
    await view("Purchases");
    const originalBill = records("documents").find((d) => d.kind === "bill");
    await page.locator(`[data-retain-credit="${originalBill.id}"]`).click();
    await fill("amountCents", "10");
    await fill("reason", "Store credit");
    await save();
    const vendorCredit = records("vendorCredits")[0];
    assert.ok(vendorCredit);
    await choose("bill");
    await fill("title", "Later supplies");
    await fill("lineDescription", "New materials");
    await fill("lineAmount", "10");
    await save();
    const futureBill = records("documents").find(
      (d) => d.title === "Later supplies",
    );
    await page
      .locator(`[data-apply-vendor-credit="${vendorCredit.id}"]`)
      .click();
    await page.locator('[name="documentId"]').selectOption(futureBill.id);
    await save();
    assert.equal(
      records("documents").find((d) => d.id === futureBill.id).balanceCents,
      0,
    );
    const customer = [...db.rows]
      .find(([key]) => key.startsWith("businesses/owner/clients/"))[0]
      .split("/")
      .at(-1);
    let seq = 0;
    const portal = (action, payload, extra = {}) =>
      business("owner", {
        action,
        payload,
        requestId: "portal-ui-" + ++seq,
        ...extra,
      });
    await portal("settings", { name: "Example Handyman" });
    await portal(
      "save",
      {
        clientId: customer,
        title: "Linked repair job",
        lines: [{ description: "Actual repair", priceCents: 10000 }],
      },
      { collection: "estimates", id: "portal-estimate" },
    );
    await portal("issueEstimate", { date: now }, { id: "portal-estimate" });
    await portal(
      "estimateDecision",
      { status: "accepted", date: now },
      { id: "portal-estimate" },
    );
    const job = (await portal("convertJob", {}, { id: "portal-estimate" })).id;
    await portal("issueInvoice", { date: now, dueDate: now }, { id: job });
    const portalPage = await browser.newPage();
    await portalPage.route(
      "https://www.gstatic.com/firebasejs/**/firebase-auth.js",
      (r) => r.fulfill({ contentType: "text/javascript", body: auth() }),
    );
    portalPage.on("dialog", (d) => d.accept());
    portalPage.on("pageerror", (error) => errors.push(error.message));
    await portalPage.goto(base + "/business.html?view=Jobs&record=" + job);
    await portalPage.locator('[data-new="payments"]').waitFor();
    await portalPage.locator('[data-new="payments"]').click();
    await portalPage
      .getByLabel("Accounting bank / cash / credit card")
      .selectOption("cash");
    await portalPage.getByLabel("Amount received ($)").fill("10");
    await portalPage.locator("#save-record").click();
    await portalPage.waitForFunction(
      () => !document.querySelector("#editor").open,
    );
    assert.equal(
      [...db.rows].filter(
        ([key, value]) =>
          key.startsWith("businesses/owner/payments/") &&
          value.bankAccountId === "cash",
      ).length,
      1,
    );
    assert.ok(
      records("journals").some(
        (j) =>
          j.source === "portal" &&
          j.lines.some((l) => l.accountId === "cash" && l.debitCents === 1000),
      ),
    );
    await portalPage.close();
    await page.reload();
    await page.locator("#app").waitFor({ state: "visible" });
    await view("Overview");
    await page.screenshot({
      path: "/tmp/accounting-overview-desktop.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: "/tmp/accounting-overview-mobile.png",
      fullPage: true,
    });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page.evaluate(() => window.accessCallback(false));
    await page.locator("#gate").waitFor({ state: "visible" });
    assert.equal(await page.locator("#content").innerText(), "");
    assert.equal(await page.locator("#document").innerText(), "");
    assert.equal(await page.locator("#editor-fields").innerText(), "");
    const denied = await browser.newPage();
    await denied.route(
      "https://www.gstatic.com/firebasejs/**/firebase-auth.js",
      (r) => r.fulfill({ contentType: "text/javascript", body: auth("other") }),
    );
    await denied.goto(base + "/accounting.html");
    await denied.waitForFunction(() =>
      document.querySelector("#gate-message").textContent.includes("approval"),
    );
    assert.equal(await denied.locator("#app").isVisible(), false);
    await denied.close();
    assert.deepEqual(errors, []);
    console.log(
      "PASS: real-service setup/opening, shared customers/vendors, invoice/partial receipt, vendor bill/card payment, CSV mapping/import/match/categorization, transfer, reconciliation/reopen/reversal, cash/accrual reports, export, private PDF, period lock and retained form, mobile layout, access revocation and denied owner.",
    );
  } catch (error) {
    await page.screenshot({
      path: "/tmp/accounting-browser-failure.png",
      fullPage: true,
    });
    console.error(await page.locator("body").innerText());
    throw error;
  } finally {
    await browser.close();
    server.close();
  }
})().catch((error) => {
  console.error(error);
  server.close();
  process.exitCode = 1;
});
