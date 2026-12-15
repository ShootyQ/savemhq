// Exercise the actual pages, replacing only their network boundaries.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const base = "http://localhost:4174/";
const auth = `
export const auth={currentUser:{uid:'owner',displayName:'Alex Rivera'}},db={},ADMIN_EMAIL='admin@example.test';
export const isWorkroomOwner=()=>false;
export const ensureApprovalRecord=async()=>({status:"approved",accessSections:JSON.parse(localStorage.sections||'["desk","business"]')});
`;
const firestore = `
import {ensureApprovalRecord} from '/js/auth-shared.js';
export const doc=(...parts)=>parts.slice(-2).join('/'),collection=(...parts)=>parts.at(-1),query=x=>x,where=()=>null;
export const getDoc=async()=>({exists:()=>true,data:()=>({onboardingComplete:true,enabledModules:["google","tasks"]})});
export const runTransaction=(_,f)=>f({get:async()=>({data:()=>rows.calendarEvents[0]}),update:(ref,v)=>window.moved=v}),addDoc=(ref,t)=>window.task=t,deleteDoc=()=>{},setDoc=()=>{},serverTimestamp=()=>{},updateDoc=(ref,v)=>window.changed=v;
const date=new Date().toLocaleDateString('sv-SE');
const rows={
  tasks:[{id:'t1',title:'Order tile for Johnson',status:'next',priority:'high'},{id:'check1',title:'Confirm delivery',status:'next',source:'room-job',projectId:'j1'},{id:'check2',title:'Call supplier',status:'next',source:'room-job',projectId:'j1'},{id:'check3',title:'Pick up materials',status:'next',source:'room-job',projectId:'j1'}],
  calendarEvents:[{id:'ev1',title:'School drop-off',date,time:'08:00'}],
  visits:[{id:'v1',date,start:'09:00',end:'12:00',version:2,workerIds:['owner'],jobId:'j1'},{id:'v2',date,start:'13:30',jobId:'j2'}],
  clients:[{id:'c1',name:'Johnson Residence'}],jobs:[{id:'j1',clientId:'c1',title:'Johnson bathroom remodel'},{id:'j2',title:'Miller kitchen walkthrough'}],
  documents:[{id:'inv',jobId:'j1',number:'INV-012',contactName:'Johnson Bath',balanceCents:245000,dueDate:'2025-03-10',kind:'invoice'},
    {number:'B-01',balanceCents:82000,dueDate:date,kind:'bill'},{number:'VOID',kind:'invoice',status:'void',balanceCents:500}]
};
export function onSnapshot(ref,send){
  const data={'workroomSummaries/owner':{lastSyncAt:{toDate:()=>new Date()},upcomingEvents:[{id:'g1',title:'Google meeting',start:{toDate:()=>new Date(date+'T13:30:00')}}]},'settings/profile':{active:true},'businessFeatureSettings/owner':{aiEstimates:{enabled:true}},'businessAiConfig/platform':{enabled:true}};
  let live=true;
  const emit=value=>{if(live)send({data:()=>value,docs:(rows[ref]||[]).map(row=>({id:row.id,data:()=>row}))})};
  if(ref==='loginApprovals/owner'){window.revoke=()=>emit({status:'approved',accessSections:['desk']});ensureApprovalRecord().then(emit)}
  else queueMicrotask(()=>emit(data[ref]));
  return ()=>live=false;
}`;
const api = `
export {auth} from '/js/auth-shared.js';
export const session=async()=>true,watchAccess=(uid,fn)=>{queueMicrotask(()=>fn(true));return ()=>{}};
export const record=async(t,id)=>id==='profile'?{name:'Oak Works'}:null;
export const list=async t=>{
 if(location.pathname.endsWith('business.html')){
 const baseline=window.BusinessFinance.estimate({lines:[{description:'Porcelain tile',materialQuantity:10,materialUnitCostCents:700,priceCents:20000}]});
 return ({clients:[{id:'c1',name:'Johnson Residence',phone:'555-0123',followUpDate:'2024-01-01'}],
 jobs:[{id:'j1',clientId:'c1',status:'scheduled',title:'Bathroom remodel',baseline,document:{number:'EST-001'},estimateId:'est'}],
 visits:[{jobId:'j1',date:'2099-12-01',start:'09:00',end:'12:00',workerIds:['owner']}],
 estimates:[{id:'est',clientId:'c1',title:'Bathroom remodel',status:'issued',totals:baseline,lines:baseline.lines}],
 invoices:[{id:'inv',jobId:'j1',clientId:'c1',status:'issued',document:{totalCents:20000,number:'INV-001',dueDate:'2026-10-12'}}]
 })[t]||[];}
 return t==='settings'?[{id:'profile',active:true,startDate:'2025-01-01'}]:[];};
export const aiEstimate=async()=>({enabled:true,remaining:10,used:0,limit:10});
export const upload=()=>{},imageBlob=()=>{},accountingOptions=async()=>({}),syncDesk=()=>{},watchAiAccess=(uid,fn)=>{queueMicrotask(()=>fn(true));return ()=>{}};
let plan;
export const command=async x=>{
 if(x.action.startsWith('schedule')){
  const M=window.BusinessSchedule;
  plan ||= {...M.normalize({startDate:'2099-12-01'}),version:0,publishedVersion:0};
  if(x.action==='scheduleGet'){if(window.resetPlan){plan={...M.normalize(),version:0,publishedVersion:0};window.resetPlan=false;}return {plan,visits:[]};}
  if(x.action==='schedulePreview')return {plan:M.change(plan,x.payload.change),moved:[],conflicts:[],previewHash:'review'};
  if(x.action==='scheduleApply'){
   plan={...M.change(plan,x.payload.change),version:plan.version+1,publishedVersion:0};window.savedPlan=plan;return {};
  }
 }
 window.saved=x;
};
`;
const mocks = {
  "firebase-auth.js":
    "export const onAuthStateChanged=(a,f)=>queueMicrotask(()=>f(a.currentUser)), signInWithPopup=()=>{},signOut=()=>{};export class GoogleAuthProvider{}",
  "firebase-functions.js":
    "export const getFunctions=()=>({}),httpsCallable=()=>async()=>({});",
  "firebase-firestore.js": firestore,
  "/js/teams/api.js":
    'export const watchAssignments=()=>()=>{},completeAssignment=()=>{},taskLink=()=>"";',
  "/js/auth-shared.js": auth,
  "/js/business/api.js": api,
  "/js/accounting/api.js": api,
  "/js/mail/api.js": api,
};
(async () => {
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({
    viewport: { width: 1400, height: 930 },
  });
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  await page.route("**/*", (r) => {
    const url = new URL(r.request().url());
    const mock = mocks[url.pathname] || mocks[path.basename(url.pathname)];
    if (mock) return r.fulfill({ contentType: "text/javascript", body: mock });
    if (url.origin !== new URL(base).origin) return r.abort();
    return r.fulfill({ path: path.join(root, url.pathname) });
  });
  const click = (s) => page.locator(s).first().click();
  const fit = async () =>
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      page.url(),
    );
  try {
    await page.goto(base + "savemroom.html");
    await page.locator(".room-invoice").waitFor();
    assert.match(await page.locator("#room-day").innerText(), /\$2,450/);
    assert.equal(await page.locator(".room-event").count(), 4);
    assert.equal(
      await page
        .locator("#room-side a[title=Business]")
        .evaluate((a) => getComputedStyle(a).color),
      "rgb(228, 238, 249)",
    );
    await page.screenshot({ path: "/tmp/room-office.png" });
    await page.evaluate(
      () => (document.querySelector(".workroom-google-panel").hidden = true),
    );
    assert.equal(await page.locator("[data-kind=Google]").count(), 0);
    await page.evaluate(
      () => (document.querySelector(".workroom-google-panel").hidden = false),
    );
    await page.locator("[data-kind=Google]").waitFor();
    await click("[data-day=week]");
    assert.equal(await page.locator(".room-date h1").innerText(), "This week");
    await click('[data-day="1"]');
    assert.equal(await page.locator(".room-event").count(), 0);
    await click("[data-day=today]");
    assert.equal(await page.locator(".room-event").count(), 4);
    await click("[data-kind=Google]");
    assert.equal(await page.locator("[data-plan=move]").count(), 0);
    await click("[data-kind=Personal]");
    await click("[data-plan=move]");
    await page.fill("#room-edit [name=start]", "07:30");
    await click("#room-edit [type=submit]");
    await page.waitForFunction(() => window.moved?.time === "07:30");
    await click("[data-kind=Visit]");
    assert.match(
      await page.locator(".plan-detail").innerText(),
      /Johnson Residence/,
    );
    await click("[data-plan=task]");
    await page.fill("#room-edit [name=title]", "Pick up tile");
    await click("#room-edit [type=submit]");
    assert.equal(await page.evaluate(() => window.task.projectId), "j1");
    await click(".room-task");
    await page.waitForFunction(() => window.changed?.status === "done");
    await page
      .locator("[data-kind=Visit]")
      .first()
      .dragTo(page.locator(".plan-day").nth(1), {
        targetPosition: { x: 24, y: 130 },
      });
    await page.locator("#room-edit[open]").waitFor();
    assert.equal(
      await page.locator("#room-edit [name=start]").inputValue(),
      "10:00",
    );
    await click("#room-edit [type=submit]");
    await page.waitForFunction(() => window.saved?.id === "v1");
    const saved = await page.evaluate(() => window.saved.payload);
    assert.equal(saved.end, "13:00");
    assert.deepEqual(saved.workerIds, ["owner"]);
    assert.equal(saved.version, 2);
    await click("[data-plan=customize]");
    await click("#room-edit [name=google]");
    await click("#room-edit [type=submit]");
    assert.equal(await page.locator("[data-kind=Google]").count(), 0);
    await click("[data-plan=expand]");
    assert.equal(await page.locator(".plan-detail").count(), 0);
    await click("[data-plan=expand]");
    await click("[data-day=day]");
    await click("[data-day=today]");
    await click("[data-room=Collapse]");
    await page.locator("body.room-slim").waitFor();
    await click("[data-room=Settings]");
    await page.locator("#room-options select").selectOption("Accounting");
    await click("[data-room=Close]");
    await click("[data-room=Alerts]");
    assert.match(await page.locator("#room-results").innerText(), /INV-012/);
    await click("[data-room=Close]");
    await click("[data-room=Search]");
    await page.fill("#room-query", "Miller");
    await page.locator("#room-results a").first().waitFor();
    assert.match(
      await page.locator("#room-results a").first().getAttribute("href"),
      /record=j2/,
    );
    await click("[data-room=Close]");
    await page.setViewportSize({ width: 390, height: 844 });
    await fit();
    await page.screenshot({ path: "/tmp/room-phone.png" });
    await click("[data-room=Menu]");
    await click("#room-ai a");
    await page.locator(".ai-builder").waitFor();
    page.on("dialog", (d) => d.accept());
    await click("[data-close]");
    await fit();
    await click("[data-room=New]");
    await click('#room-results a[href*="create=estimates"]');
    await page.locator("#editor[open]").waitFor();
    await page.selectOption("#editor [name=clientId]", "c1");
    await page.fill("#editor [name=title]", "Demo job");
    await page.fill("#editor [name=notes]", "PRIVATE-NOTE");
    await page.fill("#editor [name=description]", "Paint trim");
    await page.fill("#editor [name=materialUnitCostCents]", "100");
    await page.fill("#editor [name=discountCents]", "5");
    await page.fill("#editor [name=overheadPercent]", "5");
    await page.fill("#hub-margin", "10");
    await click("[data-price-margin]");
    assert.equal(await page.inputValue("#editor [name=priceCents]"), "121.67");
    await click("[data-customer-preview]");
    await page.locator("#preview[open]").waitFor();
    assert.match(await page.innerText("#document"), /116.67/);
    assert.doesNotMatch(
      await page.innerText("#document"),
      /PRIVATE-NOTE|overhead|margin/i,
    );
    await click("#close-preview");
    await click("#cancel-editor");
    await click("#navigation [data-view=Overview]");
    await page.locator(".hub-card").first().waitFor();
    await fit();
    await page.setViewportSize({ width: 1450, height: 950 });
    await page.screenshot({ path: "/tmp/room-hub.png" });
    await click("#navigation [data-view=Clients]");
    await page.fill("[data-filter-customers]", "Johnson");
    await click("[data-client=c1]");
    await click("[data-ai-build]");
    assert.equal(await page.inputValue(".ai-builder [name=clientId]"), "c1");
    await click("[data-close]");
    await click("[data-new=visits]");
    assert.equal(await page.inputValue("#editor [name=jobId]"), "j1");
    await click("#cancel-editor");
    await click("[data-job=j1]");
    await page.locator(".hub-tabs").waitFor();
    for (const section of [
      "Schedule",
      "Materials",
      "Photos",
      "Financials",
      "Documents",
      "Tasks",
    ]) {
      await click("[data-hub-tab=" + section + "]");
      if (section === "Materials") await click("[data-material-line]");
    }
    await page.fill("[data-hub-tasks] input[required]", "Order parts");
    await click("[data-hub-tasks] button");
    await page.waitForFunction(() => window.task?.title === "Order parts");
    await click("[data-schedule=j1]");
    const checklistTask = page.locator("[data-checklist-task=check1]");
    await checklistTask.waitFor();
    const taskTabs = page.locator(".schedule-checklist-tab");
    assert.equal(await taskTabs.count(), 3);
    assert.equal(
      (await taskTabs.first().boundingBox()).y,
      (await taskTabs.last().boundingBox()).y,
    );
    assert.ok(
      (await page.locator(".schedule-checklist").boundingBox()).height < 90,
    );
    await checklistTask.dragTo(page.locator("[data-drop-date='2099-12-05']"));
    await page
      .locator(".schedule-calendar-status")
      .getByText(/Choose a working day/)
      .waitFor();
    await checklistTask.dragTo(page.locator("[data-drop-date='2099-12-02']"));
    await page
      .locator(".schedule-calendar-status")
      .getByText("Task saved to the draft calendar.")
      .waitFor();
    await page.getByRole("button", { name: "Reload schedule" }).click();
    await page
      .locator("[data-drop-date='2099-12-02']")
      .getByText("Confirm delivery")
      .waitFor();
    assert.equal(
      await page.evaluate(() => window.savedPlan.items[0].visible),
      false,
    );
    await page
      .getByRole("button", { name: "Confirm delivery", exact: true })
      .click();
    await page.locator(".schedule-dialog [name=startDay]").fill("3");
    await page.getByRole("button", { name: "Preview move" }).click();
    await page.getByRole("button", { name: "Apply to draft" }).click();
    await page
      .locator("[data-drop-date='2099-12-03']")
      .getByText("Confirm delivery")
      .waitFor();
    assert.equal(await page.evaluate(() => window.savedPlan.items.length), 1);
    await page.evaluate(() => {
      window.resetPlan = true;
    });
    await page.getByRole("button", { name: "Reload schedule" }).click();
    await page.getByRole("heading", { name: /Dates not set/ }).waitFor();
    await checklistTask.dragTo(page.locator("[data-drop-date='2099-12-02']"));
    await page
      .getByRole("heading", { name: "Set the project start" })
      .waitFor();
    assert.equal(
      await page.locator(".schedule-dialog [name=startDate]").inputValue(),
      "2099-12-02",
    );
    await page.getByRole("button", { name: "Review start date" }).click();
    await page.getByRole("button", { name: "Apply to draft" }).click();
    await page
      .locator("[data-drop-date='2099-12-02']")
      .getByText("Confirm delivery")
      .waitFor();
    assert.equal(
      await page.evaluate(() => window.savedPlan.startDate),
      "2099-12-02",
    );

    await click("#schedule-workspace [data-job=j1]");
    await click("[data-hub-tab=Materials]");
    assert(await page.isChecked("[data-material-line]"));
    await page.setViewportSize({ width: 390, height: 844 });
    await fit();

    await page.goto(base + "savemroom.html");
    await page.waitForURL("**/accounting.html?room=1");
    await page.locator(".metrics").waitFor();
    await fit();
    await page.setViewportSize({ width: 1100, height: 820 });
    await page.locator(".room-slim").waitFor();
    await page.screenshot({ path: "/tmp/room-books.png" });
    await click("[data-view=Banking]");
    assert.match(page.url(), /room=1/);
    await page.goto(base + "workroom-control.html?room=1");
    await page.locator(".room-invoice").waitFor();
    assert.equal(await page.locator("[data-kind=Google]").count(), 0);
    await page.evaluate(() => window.revoke());
    assert.equal(await page.locator(".room-invoice").count(), 0);
    assert.equal(await page.locator("#room-side a[title=Business]").count(), 0);
    await page.evaluate(() => (localStorage.sections = '["business"]'));
    await page.goto(base + "business.html?room=1");
    await page.locator("#room-bar").waitFor();
    assert.equal(await page.locator("#room-side a[title=Workroom]").count(), 0);
    await click("[data-room=Settings]");
    await page.getByText("Open original layout").click();
    await page.waitForURL(base + "business.html");
    await page.locator(".cards").waitFor();
    assert.equal(await page.locator("#room-shell").count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      "PASS SaveMRoom dashboard, permissions, mobile, account settings, search, alerts, AI and quick creation",
    );
  } catch (error) {
    console.error(
      page.url(),
      (await page.locator("body").innerText()).slice(0, 450),
    );
    throw error;
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
