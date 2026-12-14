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
export const getDoc=async()=>({exists:()=>true,data:()=>({onboardingComplete:true})});
export const addDoc=()=>{},deleteDoc=()=>{},setDoc=()=>{},serverTimestamp=()=>{},updateDoc=()=>{};
const date=new Date().toLocaleDateString('sv-SE');
const rows={
  tasks:[{id:'t1',title:'Order tile for Johnson',status:'next',priority:'high'}],
  calendarEvents:[{title:'School drop-off',date,time:'08:00'}],
  visits:[{date,start:'09:00',jobId:'j1'},{date,start:'13:30',jobId:'j2'}],
  jobs:[{id:'j1',title:'Johnson bathroom remodel'},{id:'j2',title:'Miller kitchen walkthrough'}],
  documents:[{id:'inv',number:'INV-012',contactName:'Johnson Bath',balanceCents:245000,dueDate:'2025-03-10',kind:'invoice'},
    {number:'B-01',balanceCents:82000,dueDate:date,kind:'bill'},{number:'VOID',kind:'invoice',status:'void',balanceCents:500}]
};
export function onSnapshot(ref,send){
  const data={'settings/profile':{active:true},'businessFeatureSettings/owner':{aiEstimates:{enabled:true}},'businessAiConfig/platform':{enabled:true}};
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
export const list=async t=>t==='settings'?[{id:'profile',active:true,startDate:'2025-01-01'}]:[];
export const aiEstimate=async()=>({enabled:true,remaining:10,used:0,limit:10});
export const upload=()=>{},imageBlob=()=>{},accountingOptions=async()=>({}),syncDesk=()=>{},watchAiAccess=(uid,fn)=>{queueMicrotask(()=>fn(true));return ()=>{}};
export const command=async()=>({});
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
    assert.equal(await page.locator(".room-event").count(), 3);
    assert.equal(
      await page
        .locator("#room-side a[title=Business]")
        .evaluate((a) => getComputedStyle(a).color),
      "rgb(228, 238, 249)",
    );
    await page.screenshot({ path: "/tmp/room-office.png" });
    await click("[data-day=week]");
    assert.equal(await page.locator(".room-date h1").innerText(), "Next 7 days");
    await click('[data-day="1"]');
    assert.equal(await page.locator(".room-event").count(), 0);
    await click("[data-day=today]");
    assert.equal(await page.locator(".room-event").count(), 3);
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
    await click("#cancel-editor");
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
