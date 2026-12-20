// Run with a static server at TRIP_ORIGIN. All Firebase reads and writes are simulated.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const origin = process.env.TRIP_ORIGIN || "http://127.0.0.1:18761";
const script = body => route => route.fulfill({contentType:"application/javascript", body});
async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || "/usr/bin/chromium"});
  try {
    const page = await browser.newPage({viewport:{width:390,height:844}, ignoreHTTPSErrors:true});
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/js/auth-shared.js*",script(`
      export const app={},db={},getKnownUserProfile=()=>null,getPersonFromEmail=()=>"savannah";
      export const hasSectionAccess=()=>true,initHeaderAuth=({onStateChange})=>onStateChange({
        user:{email:"logger@example.test"},approvalPerson:"savannah",approvalStatus:"approved"
      });`));
    await page.route("**/firebase-storage.js",script(`
      export const deleteObject=0,getDownloadURL=0,getStorage=()=>({}),ref=0,uploadBytesResumable=0;`));
    await page.route("**/firebase-firestore.js",script(`
      export const collection=(...a)=>a.at(-1),doc=()=>0,deleteDoc=0,getDocs=0,limit=()=>0,
        orderBy=()=>0,query=a=>a,setDoc=0,serverTimestamp=()=>0,addDoc=(_,data)=>window.saved=data;
      export function onSnapshot(name,cb) {
        const docs = [0,1,2].map(i=>({id:String(i),data:()=>({
          lat:i===2?null:44,lng:i===2?null:-92,subject:"family",person:i===2?"andy":"savannah",
          photoUrl:i===1?"images/family/max.png":"",eventType:"doing",content:"Test "+i,
          createdAt:{toDate:()=>new Date(2026,11,20)}
        })}));
        cb({docs:name==="events"?docs:[]});
        return ()=>{};
      }`));
    await page.route("**/*.tile.openstreetmap.org/**",route=>route.abort());
    await page.goto(origin+"/carlsons-road-trip.html");
    await page.waitForSelector(".journal-pin b");
    assert.equal(await page.locator(".journal-pin").count(),1);
    assert.equal(await page.locator(".journal-pin b").textContent(),"2");
    assert.match(await page.locator(".journal-pin img").last().getAttribute("src"),/max.png/);
    await page.click(".journal-pin");
    assert.equal(await page.locator(".journal-popup .trip-map-note").count(),2);
    await page.click(".journal-popup img.trip-map-note-photo");
    await page.click(".journal-viewer button");
    await page.click(".journal-filters summary");
    await page.selectOption("#trip-author","savannah");
    assert.equal(await page.locator(".trip-feed-item").count(),2);
    await page.selectOption("#trip-person-filter","savannah");
    assert.equal(await page.locator(".trip-feed-item").count(),0);
    await page.selectOption("#trip-person-filter","family");
    await page.fill("#trip-date","2026-12-19");
    assert.equal(await page.locator(".trip-feed-item").count(),0);
    await page.click("#clear-filters");
    await page.click(".journal-filters summary");
    await page.click(".journal-nav a[href='#memories']");
    await page.waitForSelector(".trip-feed-shell.expanded");
    assert.equal(await page.locator(".trip-feed-item").count(),3);
    await page.addInitScript(()=>{
      navigator.geolocation.getCurrentPosition=(ok,fail,options)=>{
        window.cacheAge = options.maximumAge;
        if (window.failure) return fail({code:window.failure});
        ok({timestamp:Date.now()-(window.age || 0),coords:{latitude:window.lat || 44,longitude:-92,accuracy:40}});
      };
    });
    await page.goto(origin+"/carlsons-road-trip-log.html");
    await page.click('#portraits button[value="max"]');
    await page.fill("#trip-log-content","Moment");
    await page.evaluate(()=>window.failure=1);
    await page.click("#trip-log-submit");
    await page.waitForSelector("#gps-status:text('blocked')");
    assert.equal(await page.evaluate(()=>window.saved),undefined);
    await page.evaluate(()=>window.failure=3);
    await page.click("#check-gps");
    assert.match(await page.textContent("#gps-status"),/timed out/);
    await page.click("#choose-pin");
    await page.click("#pin-map");
    await page.click("#trip-log-submit");
    assert.deepEqual(await page.evaluate(()=>[saved.subject,saved.locationSource]),["max","manual"]);
    await page.fill("#trip-log-content","Without GPS");
    await page.click("#skip-pin");
    await page.click("#trip-log-submit");
    assert.equal(await page.evaluate(()=>saved.lat),null);
    await page.evaluate(()=>{window.failure=0; window.age=300000});
    await page.fill("#trip-log-content","With GPS");
    await page.click("#trip-log-submit");
    assert.match(await page.textContent("#gps-status"),/old location/);
    assert.equal(await page.evaluate(()=>saved.locationSource),"skipped");
    assert.equal(await page.evaluate(()=>window.cacheAge),0);
    await page.evaluate(()=>window.age=0);
    await page.click("#trip-log-submit");
    await page.waitForSelector("#pin-map .leaflet-interactive");
    assert.match(await page.textContent("#gps-status"),/40 meters/);
    assert.equal(await page.evaluate(()=>saved.locationSource),"skipped");
    await page.evaluate(()=>{
      const now=Date.now();
      Date.now=()=>now+61000;
      window.lat=43;
    });
    await page.click("#trip-log-submit");
    assert.equal(await page.evaluate(()=>saved.locationSource),"skipped");
    await page.click("#trip-log-submit");
    assert.deepEqual(await page.evaluate(()=>[saved.locationSource,saved.lat]),["gps",43]);
    assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
    assert.deepEqual(errors,[]);
    console.log("PASS grouped pins, filters, gallery, mobile memories, GPS, manual and skipped pins");
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
