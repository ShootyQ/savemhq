// Real portal + service; isolated HTTP/auth transport.
const { chromium } = require("playwright"),
  http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { Store } = require("./helpers/business-store"),
  { createService } = require("../business/service"),
  { publicSchedule } = require("../business/schedule-service");
const root = path.resolve(__dirname, "../.."),
  db = new Store(),
  service = createService(db);
db.seed("loginApprovals/owner", {
  status: "approved",
  accessSections: ["business"],
});
db.seed("businesses/owner/settings/profile", {
  name: "Copper & Oak",
  timezone: "America/Chicago",
  contact: "hello@example.test",
});
db.seed("businesses/owner/jobs/job", {
  title: "Bathroom refresh",
  clientId: "client",
  status: "scheduled",
});
const api = `export const auth={currentUser:{uid:'owner'}};export const session=async()=>true;
async function call(action,input){const r=await fetch('/_test/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});const data=await r.json();if(!r.ok)throw new Error(data.error);return data;}
export const command=input=>call('command',input);export const list=type=>call('list',{type});export const record=(type,id)=>call('record',{type,id});export const imageBlob=async()=>new Blob();export const upload=async()=>'';`;
const server = http.createServer(async (req, res) => {
  try {
    const name = new URL(req.url, "http://test").pathname;
    if (name.startsWith("/_test/")) {
      let raw = "";
      for await (const c of req) raw += c;
      const p = JSON.parse(raw);
      let result;
      if (name === "/_test/command") result = await service("owner", p);
      if (name === "/_test/list")
        result = [...db.rows]
          .filter(
            ([k]) =>
              k.startsWith("businesses/owner/" + p.type + "/") &&
              k.split("/").length === 4,
          )
          .map(([k, v]) => ({ ...v, id: k.split("/").at(-1) }));
      if (name === "/_test/record")
        result = db.read(`businesses/owner/${p.type}/${p.id}`) || null;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(result));
      return;
    }
    if (name === "/js/business/api.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(api);
      return;
    }
    const file = path.resolve(root, "." + name);
    if (!file.startsWith(root + path.sep)) throw Error("Invalid path");
    res.setHeader(
      "Content-Type",
      file.endsWith(".js")
        ? "text/javascript"
        : file.endsWith(".css")
          ? "text/css"
          : "text/html",
    );
    res.end(fs.readFileSync(file));
  } catch (error) {
    res.statusCode = 400;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: error.message }));
  }
});
(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    }),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(
    "https://www.gstatic.com/firebasejs/**/firebase-auth.js",
    (r) =>
      r.fulfill({
        contentType: "text/javascript",
        body: "export const onAuthStateChanged=(a,c)=>queueMicrotask(()=>c({uid:'owner'}));export class GoogleAuthProvider{};export const signInWithPopup=async()=>{};export const signOut=async()=>{};",
      }),
  );
  await page.route("**/js/mail/api.js*", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: "export const command=async()=>({settings:{connected:false},configured:false,deliveries:[]});",
    }),
  );
  const base = `http://127.0.0.1:${server.address().port}`,
    modal = () => page.locator(".schedule-dialog");
  const submit = async (label) =>
    modal().getByRole("button", { name: label, exact: true }).click();
  const apply = async () => {
    await submit("Apply to draft");
    await modal().waitFor({ state: "detached" });
  };
  try {
    await page.goto(base + "/business.html?view=Schedule&record=job");
    await page.getByRole("button", { name: "Add task", exact: true }).click();
    await modal().getByLabel("Task title").fill("Demolition & prep");
    await modal().getByLabel("Duration in workdays").fill("2");
    await modal()
      .getByLabel("Client-visible description")
      .fill("Prepare the room for new fixtures.");
    await modal().getByLabel("Private notes").fill("PRIVATE CREW NOTE");
    await modal().getByLabel("Visible on client schedule").uncheck();
    await submit("Review change");
    await apply();
    await page.getByRole("button", { name: "Review & publish" }).click();
    await page
      .locator("[data-client-status]")
      .getByText(/All tasks are internal/)
      .waitFor();
    await page
      .getByRole("button", { name: "Print internal draft / Save PDF" })
      .click();
    assert.match(
      await modal().innerText(),
      /INTERNAL DRAFT.*Demolition & prep/s,
    );
    assert.doesNotMatch(await modal().innerText(), /PRIVATE CREW NOTE/);
    await submit("Done");
    await page
      .getByRole("button", { name: "Include in client schedule" })
      .click();
    await apply();
    assert.match(
      await page.locator("[data-client-schedule]").innerText(),
      /1 client-visible task/,
    );
    await page.getByRole("button", { name: "Working days & dates" }).click();
    await modal().getByLabel("Project start").fill("2026-12-14");
    await submit("Preview changes");
    await apply();
    await page.getByRole("button", { name: "Link / add visit" }).click();
    await submit("Continue");
    await submit("Save visit");
    await modal().waitFor({ state: "detached" });
    assert.equal(
      [...db.rows].filter(([k]) => k.includes("/visits/")).length,
      1,
    );
    await page.getByRole("button", { name: "Move", exact: true }).click();
    await modal().getByLabel("New starting workday").fill("3");
    await modal().getByLabel("Move options").selectOption("cascade");
    await submit("Preview move");
    await modal()
      .getByRole("heading", { name: "Review schedule change" })
      .waitFor();
    assert.match(await modal().innerText(), /2026-12-14 → 2026-12-16/);
    await apply();
    const dragSource = page.locator("article[data-drag-task]");
    await dragSource.hover();
    const box = await dragSource.boundingBox();
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + 30,
      box.y + box.height / 2 + 10,
      { steps: 5 },
    );
    await page.locator('[data-drop-date="2026-12-17"]').hover();
    await page.locator('[data-drop-date="2026-12-17"]').hover();
    await page.mouse.up();
    await submit("Preview move");
    await apply();
    await page.getByRole("button", { name: "Review & publish" }).click();
    assert.equal(
      (await modal().innerText()).includes("PRIVATE CREW NOTE"),
      false,
    );
    assert.match(await modal().innerText(), /DRAFT/);
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.locator("#app").isVisible(), false);
    assert.equal(await page.locator("#preview").isVisible(), false);
    assert.equal(await modal().locator(".client-document").isVisible(), true);
    await page.pdf({
      path: "/tmp/project-schedule-draft.pdf",
      format: "Letter",
    });
    await page.emulateMedia({ media: "screen" });
    await submit("Publish updates");
    await modal().waitFor({ state: "detached" });
    await page
      .locator("[data-client-status]")
      .getByText(/Client schedule published/)
      .waitFor();
    const link = await page.locator("[data-share-url]").inputValue();
    assert.match(link, /project-schedule.html#[a-f0-9]{64}$/);
    await page.screenshot({
      path: "/tmp/project-schedule-desktop.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await page.getByRole("button", { name: "Edit task", exact: true }).click();
    await modal().getByLabel("Task title").fill("Unpublished new title");
    await submit("Review change");
    await apply();
    await page.screenshot({
      path: "/tmp/project-schedule-mobile.png",
      fullPage: true,
    });
    const client = await browser.newPage({
      viewport: { width: 390, height: 844 },
    });
    client.on("pageerror", (e) => errors.push(e.message));
    await client.route(
      "https://us-central1-savemhq.cloudfunctions.net/businessPublicSchedule",
      async (r) => {
        const snapshot = await publicSchedule(
          db,
          r.request().postDataJSON().token,
        );
        await r.fulfill({
          status: snapshot ? 200 : 404,
          json: snapshot || {
            error: "Schedule unavailable. Ask the business for a current link.",
          },
        });
      },
    );
    await client.goto(link);
    await client.locator("#print").waitFor({ state: "visible" });
    assert.match(
      await client.locator("#schedule").innerText(),
      /Demolition & prep/,
    );
    for (const excluded of [
      "PRIVATE",
      "Unpublished new title",
      "Owner",
      "invoice",
    ])
      assert.equal(
        (await client.locator("#schedule").innerText()).includes(excluded),
        false,
      );
    await client.reload();
    await client.locator("#print").waitFor({ state: "visible" });
    assert.equal(
      await client.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await client.screenshot({
      path: "/tmp/project-schedule-client.png",
      fullPage: true,
    });
    await client.pdf({
      path: "/tmp/project-schedule-client.pdf",
      format: "A4",
    });
    await page
      .getByRole("button", { name: "Revoke link", exact: true })
      .click();
    await submit("Confirm");
    await modal().waitFor({ state: "detached" });
    await client.getByRole("button", { name: "Refresh", exact: true }).click();
    await client
      .getByText("Schedule unavailable. Ask the business for a current link.")
      .waitFor();
    assert.equal(await client.locator("#schedule").innerText(), "");
    assert.deepEqual(errors, []);
    console.log(
      "PASS: tasks, workdays, linked visits, reviewed move/drag, publication privacy, Letter/A4 print, mobile, stable refresh and revocation",
    );
  } catch (error) {
    await page.screenshot({
      path: "/tmp/project-schedule-failure.png",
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
