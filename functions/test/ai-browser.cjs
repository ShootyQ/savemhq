// Real portal, estimate services and image processing; provider responses and auth are isolated.
const { chromium } = require("playwright"),
  http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  sharp = require("sharp");
const { Store } = require("./helpers/business-store"),
  { createService } = require("../estimate-ai/service"),
  { createProvider } = require("../estimate-ai/provider"),
  { createService: business } = require("../business/service");
const root = path.resolve(__dirname, "../.."),
  db = new Store();
let calls = 0,
  receivedPhotos = 0,
  context;
db.seed("loginApprovals/owner", {
  status: "approved",
  accessSections: ["business"],
});
db.seed("businesses/owner/settings/profile", {
  name: "Copper & Oak",
  costRateCents: 3000,
  markupPercent: 20,
  overheadPercent: 5,
  taxPercent: 7,
  timezone: "America/Chicago",
});
db.seed("businesses/owner/clients/client", {
  name: "Jordan Customer",
  email: "private@example.test",
});
const raw = {
  title: "Bathroom refresh",
  lines: [
    {
      templateId: null,
      group: "Preparation",
      description: "Protect room <img src=x onerror=alert(1)>",
      minutes: 60,
      materialQuantity: 1,
      materialUnitCostCents: null,
      subcontractCents: 0,
      travelCents: 0,
      otherCents: 0,
    },
  ],
  assumptions: ["PRIVATE AI ASSUMPTION"],
  questions: ["Confirm room size"],
};
const real = createProvider({ key: () => "test-only", model: "test" });
const ai = createService(db, {
    model: "test",
    configured: () => true,
    prepare: real.prepare,
    generate: async (value, photos) => {
      calls++;
      context = value;
      receivedPhotos = photos.length;
      if (value.mode === "checklist") return {result:{items:[{name:"Paver sand",quantity:null,unit:"bags",notes:"Confirm base depth"},{name:"Landscape edging",quantity:12,unit:"feet",notes:"Check layout"}],questions:["Confirm patio depth"]},usage:{inputTokens:20,outputTokens:20}};
      if (value.mode === "prices") return {result:{items:[{id:"0",options:[{name:"Paver sand bag",package:"50 lb bag",priceCents:799,url:"https://www.homedepot.com/p/sand",evidence:"Sand is $7.99 per 50 lb bag."}],note:"Online listing"}]},sources:["https://www.homedepot.com/p/sand"],evidenceText:"Sand is $7.99 per 50 lb bag.",usage:{inputTokens:20,outputTokens:20}};
      return { result: raw, usage: { inputTokens: 200, outputTokens: 500 } };
    },
  }),
  service = business(db);
const api = `export const auth={currentUser:{uid:'owner'}};export const session=async()=>true;
async function call(action,input){const r=await fetch('/_test/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});const d=await r.json();if(!r.ok)throw new Error(d.error);return d;}
export const command=input=>call('command',input);export const aiEstimate=input=>call('ai',input);export const list=type=>call('list',{type});export const record=(type,id)=>call('record',{type,id});export const imageBlob=async()=>new Blob();export const upload=async()=>'';
export const watchAccess=(uid,cb)=>{window.__revoke=()=>cb(false);return()=>{};};export const watchAiAccess=(uid,cb)=>{window.__aiRefresh=cb;return()=>{};};`;
const server = http.createServer(async (req, res) => {
  try {
    const name = new URL(req.url, "http://test").pathname;
    if (name.startsWith("/_test/")) {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const p = JSON.parse(raw);
      let result;
      if (name === "/_test/command") result = await service("owner", p);
      if (name === "/_test/ai") result = await ai("owner", p);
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
  page.on("dialog", (d) => d.accept());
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
    modal = () => page.locator(".ai-builder");
  try {
    await page.goto(base + "/business.html?view=Estimates");
    await page
      .getByRole("button", { name: "Build estimate", exact: true })
      .waitFor();
    assert.equal(await page.locator("[data-ai-build]").count(), 0);
    await page
      .getByRole("button", { name: "Build estimate", exact: true })
      .click();
    await page.locator("#editor").waitFor({ state: "visible" });
    await page.locator("#cancel-editor").click();
    assert.equal(calls, 0);
    db.seed("businessFeatureSettings/owner", {
      version: 1,
      aiEstimates: { enabled: true, monthlyLimit: 3 },
    });
    db.seed("businessAiConfig/platform", { version: 1, enabled: true });
    await page.evaluate(() => window.__aiRefresh());
    await page.getByRole("button", { name: "Draft with AI" }).click();
    await modal()
      .getByLabel("Customer", { exact: true })
      .selectOption("client");
    await modal()
      .getByLabel("Job description", { exact: true })
      .fill("Paint and refresh a bathroom");
    await modal()
      .getByLabel("Measurements and specifications")
      .fill("5 by 8 feet");
    await modal().getByLabel("Pricing location").fill("Minneapolis, MN");
    const photo = await sharp({
      create: { width: 100, height: 100, channels: 3, background: "#ffd" },
    })
      .png()
      .toBuffer();
    await modal()
      .getByLabel("Photos (optional")
      .setInputFiles([
        { name: "room.png", mimeType: "image/png", buffer: photo },
        { name: "wall.png", mimeType: "image/png", buffer: photo },
      ]);
    await modal()
      .getByRole("button", { name: "Generate draft", exact: true })
      .click();
    await modal()
      .getByRole("heading", { name: "Review AI proposal" })
      .waitFor();
    assert.equal(calls, 1);
    assert.equal(receivedPhotos, 2);
    assert.equal(
      JSON.stringify(context).includes("private@example.test"),
      false,
    );
    assert.equal(await modal().locator("[data-ai-result] img").count(), 0);
    assert.match(
      await modal().locator("[data-ai-result]").innerText(),
      /AI suggestion/,
    );
    // Answer questions independently of unresolved price fields in the review form.
    await modal().getByRole("button", {name: "Update draft with answers"}).click();
    assert.equal(calls, 1);
    await modal().getByLabel("Confirm room size", {exact: true}).fill("Room is 6 by 6 feet");
    await modal().getByLabel("Corrections to assumptions or other details").fill("Homeowner supplies tile");
    await modal().getByRole("button", {name: "Update draft with answers"}).click();
    await page.waitForFunction(() => document.querySelector("[data-ai-status]").textContent.startsWith("Draft ready"));
    assert.equal(calls, 2);
    assert.equal(receivedPhotos, 2);
    assert.match(context.followUp, /Room is 6 by 6 feet/);
    assert.match(context.followUp, /Homeowner supplies tile/);
    assert.equal(context.previousDraft.title, raw.title);
    assert.equal([...db.rows.keys()].some(k => k.includes("/estimates/")), false);
    await modal()
      .getByRole("button", { name: "Use this draft", exact: true })
      .click();
    assert.equal(await page.locator("#editor").isVisible(), false);
    assert.equal(
      await modal()
        .locator('[data-field="materialUnitCostCents"]')
        .inputValue(),
      "",
    );
    await modal().locator('[data-no-materials]').check();
    assert.equal(await modal().locator('[data-field="materialUnitCostCents"]').inputValue(),"0");
    assert.equal(await modal().locator('[data-field="materialQuantity"]').inputValue(),"0");
    await modal().locator('[data-no-materials]').uncheck();
    assert.equal(await modal().locator('[data-field="materialUnitCostCents"]').inputValue(),"");
    await modal().locator('[data-field="materialUnitCostCents"]').fill("10");
    await modal().getByLabel("I checked the scope").check();
    await page.screenshot({
      path: "/tmp/ai-estimate-desktop.png",
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await modal().evaluate((el) => el.scrollWidth <= el.clientWidth),
      true,
    );
    await page.screenshot({
      path: "/tmp/ai-estimate-mobile.png",
      fullPage: true,
    });
    await modal()
      .getByRole("button", { name: "Use this draft", exact: true })
      .click();
    await modal().waitFor({ state: "detached" });
    await page.locator("#editor").waitFor({ state: "visible" });
    assert.equal(calls, 2);
    await page.locator("#save-record").click();
    await page.waitForFunction(() => !document.querySelector("#editor").open);
    const entries = [...db.rows].filter(([k]) => k.includes("/estimates/"));
    assert.equal(entries.length, 1);
    assert.equal(entries[0][1].status, "draft");
    assert.equal(entries[0][1].totals.totalCents, 4800);
    assert.equal(entries[0][1].ai.model, "test");
    await page.locator("[data-estimate]").first().waitFor();
    await page.locator("[data-estimate]").first().click();
    await page.locator('[data-action="issueEstimate"]').click();
    await page.locator('[data-preview="estimates"]').first().click();
    await page.locator("#preview").waitFor({ state: "visible" });
    assert.equal(
      (await page.locator("#document").innerText()).includes(
        "PRIVATE AI ASSUMPTION",
      ),
      false,
    );
    assert.equal(await page.locator("#document img").count(), 0);
    await page.locator("#close-preview").click();
    await page.locator('#navigation [data-view="Estimates"]').click();
    await page.getByRole("button", { name: "Draft with AI" }).click();
    await modal()
      .getByLabel("Customer", { exact: true })
      .selectOption("client");
    await modal()
      .getByLabel("Job description", { exact: true })
      .fill("Another draft");
    await modal()
      .getByRole("button", { name: "Generate draft", exact: true })
      .click();
    await modal()
      .getByRole("heading", { name: "Review AI proposal" })
      .waitFor();
    await modal().getByRole("button", { name: "Close", exact: true }).click();
    await page.reload();
    await page.getByRole("button", { name: "Draft with AI" }).click();
    await modal()
      .getByRole("button", { name: "Check last generation", exact: true })
      .click();
    await modal()
      .getByRole("heading", { name: "Review AI proposal" })
      .waitFor();
    assert.equal(calls, 3);
    assert.equal(await modal().locator("[data-generate]").isDisabled(), true);
    assert.equal(await modal().locator("[data-revise]").isDisabled(), true);
    assert.equal(await modal().getByLabel("Job description", {exact:true}).inputValue(), "Another draft");
    db.seed("businessFeatureSettings/owner", {
      version: 2,
      aiEstimates: { enabled: false, monthlyLimit: 3 },
    });
    await page.evaluate(() => window.__aiRefresh());
    await page.waitForFunction(
      () => document.querySelector(".ai-builder [data-generate]").disabled,
    );
    assert.equal(await page.locator("[data-ai-build]").count(), 0);
    db.seed("businessFeatureSettings/owner", {version:3,aiEstimates:{enabled:true,monthlyLimit:10}});
    await page.evaluate(() => window.__aiRefresh());
    await modal().getByRole("button",{name:"Build materials checklist"}).click();
    await modal().getByRole("heading",{name:"Materials checklist",exact:true}).waitFor();
    assert.equal(calls,4);
    await modal().getByRole("button",{name:"Close",exact:true}).click();
    await page.reload();
    await page.getByRole("button",{name:"Draft with AI"}).click();
    await modal().getByRole("button",{name:"Check last generation",exact:true}).click();
    await modal().getByRole("heading",{name:"Materials checklist",exact:true}).waitFor();
    assert.equal(await modal().getByLabel("Job description",{exact:true}).inputValue(),"Another draft");
    assert.equal(calls,4);
    const material = index => modal().locator(`[data-material="${index}"]`);
    await material(0).locator('[data-value="included"]').check();
    await material(1).locator('[data-value="included"]').check();
    await material(1).locator('[data-value="supply"]').selectOption("customer");
    await modal().getByLabel("Job ZIP code",{exact:true}).fill("55401");
    await modal().locator('[name="store"][value="lowes"]').uncheck();
    await modal().locator('[name="store"][value="menards"]').uncheck();
    await modal().getByRole("button",{name:"Find store prices for checked items"}).click();
    await modal().getByRole("heading",{name:"Online product options"}).waitFor();
    assert.equal(calls,5);
    assert.equal(receivedPhotos,0);
    assert.equal(context.shoppingItems.length,1);
    assert.deepEqual(context.domains,["homedepot.com"]);
    await material(0).locator('input[type="radio"][value="0"]').check();
    await material(0).locator('[data-value="packageQuantity"]').fill("2");
    await modal().getByLabel("I reviewed which materials").check();
    await page.setViewportSize({width:390,height:844});
    assert.equal(await modal().evaluate(el=>el.scrollWidth <= el.clientWidth),true);
    await page.screenshot({path:"/tmp/material-prices-mobile.png",fullPage:true});
    await modal().getByRole("button",{name:"Generate estimate from checked materials"}).click();
    await modal().getByRole("heading",{name:"Review AI proposal"}).waitFor();
    assert.equal(calls,6);
    assert.equal(context.materialsConfirmed,true);
    assert.equal(context.chosenMaterials.length,1);
    assert.match(context.materialNotes,/customer supplied/);
    const aiLines = modal().locator(".ai-line");
    assert.equal(await aiLines.count(),2);
    assert.equal(await aiLines.nth(0).locator('[data-field="materialQuantity"]').inputValue(),"0");
    assert.equal(await aiLines.nth(1).locator('[data-field="materialUnitCostCents"]').inputValue(),"7.99");
    assert.equal(await aiLines.nth(1).locator('[data-field="materialQuantity"]').inputValue(),"2");
    assert.equal(await aiLines.nth(0).locator('[data-no-materials]').isChecked(),true);
    await aiLines.nth(0).locator('[data-include-ai]').uncheck();
    assert.equal(await aiLines.nth(0).locator('[data-field="minutes"]').isDisabled(),true);
    await aiLines.nth(0).locator('[data-include-ai]').check();
    await modal().getByLabel("I checked the scope").check();
    await modal().getByRole("button",{name:"Use this draft",exact:true}).click();
    await modal().waitFor({state:"detached"});
    await page.locator("#editor").waitFor({state:"visible"});
    assert.equal([...db.rows.keys()].filter(k=>k.includes("/estimates/") && k.split("/").length === 4).length,1);
    await page.locator("#cancel-editor").click();
    await page.getByRole("button",{name:"Draft with AI"}).click();
    await page.evaluate(() => window.__revoke());
    assert.equal(await modal().count(), 0);
    assert.equal(await page.locator("#app").isVisible(), false);
    assert.equal(await page.locator(".ai-photos img").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS: manual fallback, add-on grant, two photos, unknown-price review, editable normal draft, private provenance, issue/print isolation, reload recovery, mobile, materials checklist, sourced package prices, no material duplication and live revocation",
    );
  } catch (error) {
    await page.screenshot({
      path: "/tmp/ai-estimate-failure.png",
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
