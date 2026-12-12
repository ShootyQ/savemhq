"use strict";
const { chromium } = require("playwright"),
  http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { Store } = require("./helpers/business-store"),
  { createService: books } = require("../accounting/service"),
  { createService: portal } = require("../business/service"),
  { createService } = require("../mail/service"),
  { createWorker } = require("../mail/worker"),
  { render } = require("../mail/pdf"),
  M = require("../mail/model");
(async () => {
  const db = new Store(),
    artifacts = new Map(),
    sent = [];
  let seq = 0,
    ambiguous = false;
  const now = () => "2027-03-01T15:00:00.000Z";
  db.seed("loginApprovals/owner", {
    status: "approved",
    accessSections: ["business"],
  });
  db.seed("businesses/owner/clients/customer", {
    name: "Example Customer",
    email: "customer@example.test",
    notes: "PRIVATE CUSTOMER NOTE",
  });
  const finance = books(db, now),
    business = portal(db, now),
    book = (action, payload, extra = {}) =>
      finance("owner", {
        action,
        payload,
        requestId: "fixture-" + ++seq,
        ...extra,
      });
  await book("initialize", {
    name: "Example Business",
    startDate: "2027-01-01",
  });
  await book("activate", { confirm: true });
  await book(
    "issueDocument",
    {
      kind: "invoice",
      contactId: "customer",
      title: "Repair invoice",
      date: "2027-02-01",
      dueDate: "2027-02-10",
      lines: [
        {
          accountId: "services",
          description: "Repair work",
          amountCents: 10000,
        },
      ],
      taxPercent: 0,
    },
    { id: "invoice" },
  );
  db.seed("businessMailSettings/owner", {
    ...M.defaults(),
    connected: true,
    sender: "owner@example.test",
    connectionId: "connection",
    version: 1,
  });
  const deps = {
    wait: async () => {},
    now,
    pdf: render,
    configured: () => true,
    savePdf: async (p, b) => artifacts.set(p, b),
    readPdf: async (p) => artifacts.get(p),
    accessToken: async () => "token",
    send: async (token, raw) => {
      sent.push(raw);
      if (ambiguous) throw Error("Response lost");
      return { id: "gmail-" + sent.length };
    },
  };
  const mail = createService(db, deps),
    worker = createWorker(db, mail, deps),
    root = path.resolve(__dirname, "../..");
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, "http://test");
      if (req.method === "POST") {
        let raw = "";
        for await (const c of req) raw += c;
        const input = JSON.parse(raw);
        let data;
        if (u.pathname === "/test-mail") {
          data = await mail.command("owner", input);
          if (["queue", "test"].includes(input.action))
            await worker.process("owner", data.id);
        } else data = await finance("owner", input);
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ data }));
        return;
      }
      if (u.pathname === "/test-list") {
        const prefix =
          (u.searchParams.get("shared") === "true"
            ? "businesses"
            : "accountingBooks") +
          "/owner/" +
          u.searchParams.get("type") +
          "/";
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify(
            [...db.rows]
              .filter(([p]) => p.startsWith(prefix))
              .map(([p, v]) => ({ ...v, id: p.split("/").at(-1) })),
          ),
        );
        return;
      }
      if (u.pathname === "/js/mail/api.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(
          `export const command=async(action,payload={})=>{const r=await fetch('/test-mail',{method:'POST',body:JSON.stringify({action,payload})});const v=await r.json();if(v.error)throw Error(v.error);return v.data;};`,
        );
        return;
      }
      if (u.pathname === "/js/accounting/api.js") {
        res.setHeader("Content-Type", "text/javascript");
        res.end(
          `export const auth={};export const command=async input=>(await(await fetch('/test-books',{method:'POST',body:JSON.stringify(input)})).json()).data;export const businessCommand=command;export const list=async(type,shared=false)=>(await fetch('/test-list?type='+type+'&shared='+shared)).json();export const watchAccess=(uid,cb)=>{window.accessCallback=cb;queueMicrotask(()=>cb(true));return()=>{};};`,
        );
        return;
      }
      const file = path.resolve(root, "." + u.pathname);
      if (!file.startsWith(root + "/")) throw Error("Invalid path");
      res.setHeader(
        "Content-Type",
        file.endsWith(".js")
          ? "text/javascript"
          : file.endsWith(".css")
            ? "text/css"
            : "text/html",
      );
      res.end(fs.readFileSync(file));
    } catch (e) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: e.message }));
    }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
      args: ["--no-sandbox"],
    }),
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
    base = "http://127.0.0.1:" + server.address().port,
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept());
  await page.route(
    "https://www.gstatic.com/firebasejs/**/firebase-auth.js",
    (r) =>
      r.fulfill({
        contentType: "text/javascript",
        body: `export const onAuthStateChanged=(a,cb)=>{queueMicrotask(()=>cb({uid:'owner'}));};export class GoogleAuthProvider{};export const signInWithPopup=async()=>{};export const signOut=async()=>{};`,
      }),
  );
  const modal = () => page.locator(".mail-dialog"),
    openInvoice = async () => {
      await page.locator('#navigation [data-view="Sales"]').click();
      await page.locator("[data-mail-invoice]").click();
      await modal().locator('[name="mailTo0"]').waitFor();
    };
  try {
    await page.clock.setFixedTime(new Date(now()));
    await page.goto(base + "/accounting.html");
    await page.locator("#app").waitFor({ state: "visible" });
    await openInvoice();
    assert.equal(sent.length, 0);
    assert.equal(
      await modal().locator('[name="mailTo0"]').inputValue(),
      "customer@example.test",
    );
    assert.match(await modal().locator("a").getAttribute("href"), /^blob:/);
    await modal().locator('[name="mailTo0"]').fill("alternate@example.test");
    await modal().locator("[data-mail-send]").click();
    await page.waitForFunction(() =>
      document
        .querySelector(".mail-dialog [data-mail-message]")
        .textContent.includes("queued"),
    );
    assert.equal(sent.length, 1);
    assert.equal(
      db.read("businesses/owner/clients/customer").email,
      "customer@example.test",
    );
    await modal().locator("[data-mail-close]").first().click();
    await page.locator("[data-mail-invoice-history]").click();
    await modal().getByText("sent", { exact: true }).waitFor();
    await modal().locator("[data-mail-resend]").click();
    await modal().locator('[name="mailConfirmResend"]').waitFor();
    await modal().locator("[data-mail-send]").click();
    assert.equal(sent.length, 1);
    await modal().locator('[name="mailConfirmResend"]').check();
    await modal().locator("[data-mail-send]").click();
    await page.waitForFunction(() =>
      document
        .querySelector(".mail-dialog [data-mail-message]")
        .textContent.includes("queued"),
    );
    assert.equal(sent.length, 2);
    await modal().locator("[data-mail-close]").first().click();
    await page.locator('#navigation [data-view="Customers"]').click();
    await page.locator('[data-center="customer"]').click();
    await page.locator("[data-mail-statement]").click();
    await modal().locator('[name="mailSubject0"]').waitFor();
    assert.ok(
      (await modal().locator('[name="mailSubject0"]').inputValue()).includes(
        "statement",
      ),
    );
    await modal().locator("[data-mail-close]").first().click();
    await page.locator('#navigation [data-view="Customers"]').click();
    await page.locator('[data-mail-select="customer"]').check();
    await page.locator("[data-mail-batch]").click();
    await modal().locator("[data-mail-send]").waitFor();
    await modal().locator("[data-mail-close]").first().click();
    await page.locator('#navigation [data-view="Email"]').click();
    await page.locator("[data-mail-settings]").waitFor();
    assert.equal(
      await page.locator('[name="autoInvoices"]').isChecked(),
      false,
    );
    for (const n of ["autoInvoices", "monthly", "reminders"])
      await page.locator(`[name="${n}"]`).check();
    await page.locator("[data-mail-save]").click();
    await modal().locator("[data-mail-enable]").click();
    await page.waitForFunction(() =>
      document
        .querySelector("[data-mail-message]")
        .textContent.includes("settings saved"),
    );
    assert.equal(db.read("businessMailSettings/owner").monthly, true);
    await page.locator("[data-mail-test]").click();
    await page.waitForFunction(() =>
      document
        .querySelector("[data-mail-message]")
        .textContent.includes("Test queued"),
    );
    assert.equal(sent.length, 3);
    ambiguous = true;
    await openInvoice();
    await modal().locator('[name="mailConfirmResend"]').check();
    await modal().locator("[data-mail-send]").click();
    await page.waitForFunction(() =>
      document
        .querySelector(".mail-dialog [data-mail-message]")
        .textContent.includes("queued"),
    );
    await modal().locator("[data-mail-close]").first().click();
    await page.locator("[data-mail-invoice-history]").click();
    await modal().getByText("needs-review", { exact: true }).waitFor();
    await modal().locator("[data-mail-confirm]").click();
    await modal().getByText("Confirmed by owner", { exact: true }).waitFor();
    await modal().locator("[data-mail-close]").first().click();
    await page.locator('#navigation [data-view="Email"]').click();
    await page.locator("[data-mail-settings]").waitFor();
    await page.screenshot({
      path: "/tmp/business-mail-settings.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: "/tmp/business-mail-mobile.png",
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
    assert.equal(await page.locator(".mail-dialog").count(), 0);
    assert.equal(await page.locator("#content").innerText(), "");
    assert.deepEqual(errors, []);
    console.log(
      "PASS: real-service Gmail preview, recipient override, queue, history, explicit resend, statement/batch previews, automation review, owner test, uncertain-send confirmation, mobile and access revocation.",
    );
  } catch (e) {
    await page.screenshot({
      path: "/tmp/mail-browser-failure.png",
      fullPage: true,
    });
    console.error(await page.locator("body").innerText());
    throw e;
  } finally {
    await browser.close();
    server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
