const { chromium } = require("playwright"),
  http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = path.resolve(__dirname, "../..");
const stub = `export const auth={};const families=[{id:'legacy',version:1,name:'Legacy Example',source:'CSV import',months:12,startDate:'2027-07-01',students:[{name:'Legacy Student',grade:'8',years:5,sda:true,mtka:true,conference:false,partnerId:'',tier:'',scholarship:0,overrides:{tuition:865300,subsidy:80000,sda:34600,mtka:100000,loyalty:0},overrideReason:'Old import'}]}],history=[];let config=null;export const session=u=>u?.email==='andrewpcarlson85@gmail.com'&&u.emailVerified;
window.addInvalidFamily=()=>families.push({id:'invalid',version:1,name:'Invalid Example',months:12,startDate:'2027-07-01',students:[]});
export const load=async()=>({config:config?{data:config,version:1}:null,families:families.map(f=>({id:f.id,version:f.version,data:structuredClone(f)}))});
export const saveFamily=async(f)=>{if(window.failSave)throw Error('Simulated save failure');const old=families.find(x=>x.id===f.id),v=(old?.version||0)+1,data=structuredClone({...f,version:v});if(old)families.splice(families.indexOf(old),1,data);else families.push(data);return v;};
export const saveSettings=async(c)=>{config=structuredClone(c);return 1;};export const plans=async id=>history.filter(p=>p.familyId===id);
export const finalize=async(f,c)=>{const p={id:crypto.randomUUID(),familyId:f.id,data:window.MCATuition.plan(f,c)};history.push(p);return p;};
export const importFamilies=async(rows,c,ids)=>rows.forEach((f,i)=>families.push(structuredClone({...f,id:ids[i],version:1})));`;
const server = http.createServer((req, res) => {
  try {
    const pathname = new URL(req.url, "http://test").pathname,
      file = path.resolve(root, "." + pathname);
    if (!file.startsWith(root + path.sep)) throw Error();
    res.setHeader(
      "Content-Type",
      file.endsWith(".js")
        ? "text/javascript"
        : file.endsWith(".css")
          ? "text/css"
          : "text/html",
    );
    res.end(pathname === "/js/tuition/api.js" ? stub : fs.readFileSync(file));
  } catch {
    res.statusCode = 404;
    res.end("Not found");
  }
});
const auth = (email = "andrewpcarlson85@gmail.com", verified = true) =>
  `export const onAuthStateChanged=(a,cb)=>{window.authCallback=cb;queueMicrotask(()=>cb({uid:'owner',email:'${email}',emailVerified:${verified}}));};export class GoogleAuthProvider{};export const signInWithPopup=async()=>{};export const signOut=async()=>window.authCallback(null);`;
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
  await page.route(
    "https://www.gstatic.com/firebasejs/**/firebase-auth.js",
    (r) => r.fulfill({ contentType: "text/javascript", body: auth() }),
  );
  const base = "http://127.0.0.1:" + server.address().port;
  const fill = async (n, v, scope = page) =>
      scope.locator(`[name="${n}"]`).fill(v),
    saved = () =>
      page.waitForFunction(() =>
        document
          .querySelector("#save-status")
          .textContent.includes("Saved securely"),
      );
  try {
    await page.goto(base + "/tuition.html");
    await page.locator("#app").waitFor({ state: "visible" });
    assert.equal(await page.getByText("Imported", { exact: true }).count(), 0);
    await page.locator('[data-open="legacy"]').click();
    assert.equal(await page.locator('[name^="override-"]').count(), 0);
    assert.ok(
      (await page.locator("#calculation").innerText()).includes("$6,157.00"),
    );
    await fill("years", "0", page.locator('[data-student="0"]'));
    assert.ok(
      (await page.locator("#calculation").innerText()).includes("$6,507.00"),
    );
    await page.locator("#save-family").click();
    await saved();
    await page.locator("[data-back]").click();
    await page.locator('[data-open="legacy"]').click();
    assert.equal(
      await page.locator('[data-student="0"] [name="years"]').inputValue(),
      "0",
    );
    assert.ok(
      (await page.locator("#calculation").innerText()).includes("$6,507.00"),
    );
    await page.locator("[data-back]").click();
    await page.locator('[data-view="settings"]').click();
    await fill("schoolName", "Example Academy");
    await page.locator("[data-add-partner]").click();
    await fill("partnerName", "Example Church");
    await fill("partnerLower", "500");
    await fill("partnerHigh", "700");
    await page.locator("#save-settings").click();
    await page.waitForFunction(() =>
      document
        .querySelector("#notice")
        .textContent.includes("partner churches saved"),
    );
    await page.locator("#new-family").click();
    await fill("familyName", "Example Family");
    await fill("parents", "Example Parent");
    await fill("notes", "PRIVATE NOTE MUST NOT PRINT");
    await fill("agreementNotes", "Family-facing agreement");
    await page.locator('[name="paymentMethod"]').selectOption("ACH");
    let student = page.locator('[data-student="0"]');
    await fill("name", "First Student", student);
    await fill("years", "4", student);
    await student.locator('[name="sda"]').selectOption("yes");
    await student.locator('[name="mtka"]').selectOption("yes");
    await student.locator('[name="tier"]').selectOption("300%");
    await fill("scholarship", "100", student);
    await page.locator("[data-add-student]").click();
    student = page.locator('[data-student="1"]');
    await fill("name", "Second Student", student);
    await student.locator('[name="grade"]').selectOption("10");
    await fill("years", "4", student);
    await student.locator('[name="tier"]').selectOption("125%");
    await page.locator("#save-family").click();
    await saved();
    await page.screenshot({
      path: "/tmp/mca-editor-desktop.png",
      fullPage: true,
    });
    await page.locator("[data-preview]").click();
    await page.locator("#preview").waitFor({ state: "visible" });
    let text = await page.locator("#print-document").innerText();
    assert.ok(
      text.includes("MTKA Worthy") &&
        text.includes("Outreach") &&
        text.includes("School"),
    );
    assert.ok(!text.includes("PRIVATE NOTE"));
    assert.ok(
      text.includes("Payment method: ACH") &&
        text.includes("Family-facing agreement"),
    );
    await page.screenshot({
      path: "/tmp/mca-plan-desktop.png",
      fullPage: true,
    });
    await page.pdf({
      path: "/tmp/mca-plan.pdf",
      format: "Letter",
      printBackground: true,
    });
    await page.locator("#close-preview").click();
    await page.locator("[data-finalize]").click();
    await page.locator("#preview").waitFor({ state: "visible" });
    const old = await page.locator("#print-document").innerText();
    assert.ok(old.includes("Finalized plan"));
    await page.locator("#close-preview").click();
    await fill("scholarship", "500", page.locator('[data-student="0"]'));
    await page.locator("#save-family").click();
    await saved();
    await page.locator("[data-plan]").click();
    assert.equal(await page.locator("#print-document").innerText(), old);
    await page.locator("#close-preview").click();
    await page.locator('[name="months"]').selectOption("2");
    await fill("startDate", "2027-08-31");
    assert.ok(
      (await page.locator("#calculation").innerText()).includes(
        "Twice a year (semesterly)",
      ),
    );
    assert.ok(
      (await page.locator("#calculation").innerText()).includes("2028-02-29"),
    );
    assert.ok(
      !(await page.locator("#calculation").innerText()).includes("per month"),
    );
    await page.locator("[data-finalize]").click();
    await page.locator("#preview").waitFor({ state: "visible" });
    const semester = await page.locator("#print-document").innerText();
    assert.ok(semester.includes("Twice-yearly (semester) payment schedule"));
    assert.ok(
      semester.includes("2027-08-31") && semester.includes("2028-02-29"),
    );
    assert.ok(semester.includes("Total scheduled: $12,114.00"));
    assert.ok(!semester.includes("Full-payment savings"));
    assert.equal(
      await page
        .locator("#print-document table")
        .last()
        .locator("tbody tr")
        .count(),
      2,
    );
    await page.pdf({
      path: "/tmp/mca-semester-plan.pdf",
      format: "Letter",
      printBackground: true,
    });
    await page.locator("#close-preview").click();
    await page.evaluate(() => (window.failSave = true));
    await fill("parents", "Edited Parent");
    await page.locator("#save-family").click();
    await page.waitForFunction(() =>
      document.querySelector("#notice").textContent.includes("Simulated"),
    );
    assert.equal(
      await page.locator('[name="parents"]').inputValue(),
      "Edited Parent",
    );
    await page.evaluate(() => (window.failSave = false));
    await page.locator("#save-family").click();
    await saved();
    await page.locator('[data-view="families"]').click();
    await page.locator("#family-search").fill("Second Student");
    assert.equal(await page.locator("#family-results tbody tr").count(), 1);
    assert.ok(
      (await page.locator("#family-results").innerText()).includes(
        "Twice a year (semesterly)",
      ),
    );
    await page.locator("[data-open]").click();
    assert.equal(await page.locator('[name="months"]').inputValue(), "2");
    assert.ok(
      (await page.locator("#calculation").innerText()).includes("2028-02-29"),
    );
    await page.locator("[data-back]").click();
    await page.locator("#grade-filter").selectOption("PK");
    assert.equal(await page.locator("#family-results tbody tr").count(), 0);
    await page.locator("#grade-filter").selectOption("");
    await page.locator('[data-view="scholarships"]').click();
    assert.ok((await page.locator("#content").innerText()).includes("$500.00"));
    await page.locator('[data-view="import"]').click();
    const csv =
      'Last Name,First Name,Students,Grade Level,Tuition,MCA Subsidy,Total\nImport Example,Parent,,,,,\n,,Imported Student,K,"$8,653.00",$800.00,"$7,853.00"\n,,Family Total,,,,"$7,853.00"\n';
    await page.locator("#csv-file").setInputFiles({
      name: "synthetic.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    await page.locator("[data-import-confirm]").waitFor();
    await page.locator("[data-import-confirm]").click();
    await page.locator("#family-search").waitFor();
    await page.locator("#family-search").fill("Import Example");
    await page.locator("[data-open]").click();
    assert.equal(await page.locator('[name^="override-"]').count(), 0);
    assert.ok(
      (await page.locator("#calculation").innerText()).includes("$7,853.00"),
    );
    await fill("years", "4", page.locator('[data-student="0"]'));
    assert.ok(
      (await page.locator("#calculation").innerText()).includes("$7,503.00"),
    );
    await page.locator("#save-family").click();
    await saved();
    await page.locator("[data-back]").click();
    await page.locator("[data-print-all]").click();
    await page.locator("#preview").waitFor({ state: "visible" });
    assert.equal(await page.locator("#print-document .family-plan").count(), 3);
    assert.deepEqual(
      await page
        .locator(
          "#print-document .family-plan .doc-head > div:last-child strong",
        )
        .allTextContents(),
      [
        "Example Family family",
        "Import Example family",
        "Legacy Example family",
      ],
    );
    const bulk = await page.locator("#print-document").innerText();
    assert.ok(!bulk.includes("PRIVATE NOTE"));
    assert.ok(bulk.includes("Twice-yearly (semester) payment schedule"));
    assert.ok(bulk.includes("DRAFT"));
    assert.ok(
      (await page.locator(".print-help").innerText()).includes(
        "Headers and footers",
      ),
    );
    await page.pdf({
      path: "/tmp/mca-all-families.pdf",
      format: "Letter",
      printBackground: true,
      displayHeaderFooter: false,
    });
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.locator(".print-help").isVisible(), false);
    assert.equal(await page.locator(".preview-actions").isVisible(), false);
    const breaks = await page
      .locator("#print-document .family-plan")
      .evaluateAll((nodes) =>
        nodes.slice(1).map((node) => getComputedStyle(node).breakBefore),
      );
    assert.deepEqual(breaks, ["page", "page"]);
    await page.emulateMedia({ media: "screen" });
    await page.locator("#close-preview").click();
    await page.evaluate(() => window.addInvalidFamily());
    await page.locator("[data-print-all]").click();
    await page.waitForFunction(() =>
      document.querySelector("#notice").textContent.includes("Invalid Example"),
    );
    assert.equal(await page.locator("#preview").isVisible(), false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: "/tmp/mca-families-mobile.png",
      fullPage: true,
    });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page.locator("#new-family").click();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
    );
    await page.screenshot({
      path: "/tmp/mca-editor-mobile.png",
      fullPage: true,
    });
    await page.evaluate(() => window.authCallback(null));
    await page.locator("#gate").waitFor({ state: "visible" });
    assert.equal(await page.locator("#content").innerText(), "");
    assert.equal(await page.locator("#print-document").innerText(), "");
    for (const [email, verified] of [
      ["other@example.test", true],
      ["andrewpcarlson85@gmail.com", false],
    ]) {
      const denied = await browser.newPage();
      await denied.route(
        "https://www.gstatic.com/firebasejs/**/firebase-auth.js",
        (r) =>
          r.fulfill({
            contentType: "text/javascript",
            body: auth(email, verified),
          }),
      );
      await denied.goto(base + "/tuition.html");
      await denied.waitForFunction(() =>
        document.querySelector("#gate-message").textContent.includes("private"),
      );
      assert.equal(await denied.locator("#app").isVisible(), false);
      await denied.close();
    }
    assert.deepEqual(errors, []);
    console.log(
      "PASS: family editor, combined aid, partner settings, immutable plan history, PDF/private notes, failed save retention, name/grade search, scholarships, automatic legacy/CSV families without badges or overrides, mobile layout, sign-out clearing, owner-only gate.",
    );
  } catch (error) {
    await page.screenshot({
      path: "/tmp/mca-browser-failure.png",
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
