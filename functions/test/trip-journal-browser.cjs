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
      export const collection=(...a)=>a.at(-1),doc=(...a)=>a.at(-1),deleteDoc=0,getDocs=0,limit=()=>0,
        orderBy=()=>0,query=a=>a,setDoc=0,serverTimestamp=()=>0,addDoc=(_,data)=>window.saved=data;
      window.plates = ["Alabama","Minnesota"];
      window.cars = ["ford"];
      const carSnap=()=>({exists:()=>true,data:()=>({brandIds:window.cars})});
      const snap=()=>({exists:()=>true,data:()=>({claimedStates:window.plates})});
      export async function runTransaction(db,fn) {
        let write;
        let cars=false;
        const tx={get:async id=>(cars=id==="car-brand-collector")?carSnap():snap(),
          set:(id,record)=>{write=cars?record.brandIds:record.claimedStates}};
        let result=await fn(tx);
        // Model a second phone committing between the transaction read and write.
        if(window.concurrent){
          (cars?window.cars:window.plates).push(window.concurrent);
          window.concurrent=null;
          write=null;
          result=await fn(tx);
        }
        if(cars){
          if(write)window.cars=write;
          window.carNotify(carSnap());
          return result;
        }
        if(write)window.plates=write;
        window.notify(snap());
        return result;
      }
      export function onSnapshot(name,cb) {
        if(name==="car-brand-collector"){window.carNotify=cb;cb(carSnap());return ()=>{}}
        if(name==="shared-states-game"){window.notify=cb;cb(snap());return ()=>{}}
        if(name!=="events" && name!=="reactions")return ()=>{};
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
    await page.click("#sheet-toggle");
    await page.waitForSelector("#dash-cars:text('1 / 46')");
    await page.click("#expand-route");
    await page.click("#play-route");
    await page.waitForSelector(".atlas-full .leaflet-popup");
    await page.click("#expand-route");
    await page.goto(origin+"/carlsons-road-trip-states.html");
    await page.waitForSelector("#found-count:text-is('2')");
    assert.equal(await page.locator("#hunt-map g").count(),51);
    assert.equal(await page.locator("#plate-rack button").count(),51);
    await page.fill("#find-state","D.C.");
    assert.equal(await page.locator("#plate-rack button:visible").count(),1);
    await page.click("#plate-rack [data-plate=DC]");
    await page.waitForSelector("#found-count:text-is('3')");
    await page.click("#hunt-feedback button");
    await page.waitForSelector("#found-count:text-is('2')");
    await page.fill("#find-state","");
    await page.evaluate(()=>window.concurrent="Colorado");
    await page.click("#plate-rack [data-plate=CO]");
    assert.equal(await page.textContent("#found-count"),"3");
    assert.equal(await page.evaluate(()=>window.plates.filter(n=>n==="Colorado").length),1);
    await page.evaluate(()=>window.concurrent="Mississippi");
    await page.click("#hunt-map [data-plate=KS] text",{force:true});
    await page.waitForSelector("#found-count:text-is('5')");
    assert.equal(await page.locator("#stamps .earned").count(),1);
    await page.click("[data-filter=missing]");
    assert.equal(await page.locator("#plate-rack button:visible").count(),46);
    assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
    await page.setViewportSize({width:1280,height:900});
    await page.click("[data-filter=all]");
    assert.equal(await page.locator("#plate-rack button:visible").count(),51);
    await page.route("**/js/auth-shared.js*",script(`
      export const app={},db={},getKnownUserProfile=()=>null,getPersonFromEmail=()=>null;
      export const hasSectionAccess=()=>false,initHeaderAuth=({onStateChange})=>onStateChange({user:null});`),{times:1});
    await page.reload();
    await page.waitForSelector("#hunt-status:text('View only')");
    assert.equal(await page.locator("#plate-rack button:enabled").count(),0);
    await page.setViewportSize({width:390,height:844});
    await page.goto(origin+"/carlsons-road-trip-games.html");
    await page.click('[data-game="car-brand-collector"] a');
    await page.waitForSelector("#count:text-is('1')");
    assert.equal(await page.locator("#garage button").count(),46);
    assert.equal(await page.evaluate(()=>document.body.scrollWidth),390);
    await page.fill("#brand-search","Chevy");
    assert.equal(await page.locator("#garage button:visible").count(),1);
    await page.evaluate(()=>window.concurrent="chevrolet");
    await page.click("[data-id=chevrolet]");
    assert.deepEqual(await page.evaluate(()=>window.cars),["ford","chevrolet"]);
    await page.fill("#brand-search","");
    await page.click("[data-filter=rare]");
    await page.evaluate(()=>window.concurrent="volkswagen");
    await page.click("[data-id=ferrari]");
    await page.waitForSelector("#count:text-is('4')");
    await page.click("#hunt-feedback button");
    assert.deepEqual(await page.evaluate(()=>window.cars),["ford","chevrolet","volkswagen"]);
    await page.click("[data-filter=found]");
    assert.equal(await page.locator("#garage button:visible").count(),3);
    await page.route("**/js/auth-shared.js*",script(`
      export const app={},db={},getKnownUserProfile=()=>null,getPersonFromEmail=()=>null;
      export const hasSectionAccess=()=>false,initHeaderAuth=({onStateChange})=>onStateChange({user:null});`),{times:1});
    await page.reload();
    await page.waitForSelector("#board-status:text('View only')");
    assert.equal(await page.locator("#garage button:enabled").count(),0);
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
    console.log("PASS cooperative car and plate collections, concurrent writes, route playback, grouped pins, filters, gallery, mobile memories, GPS, manual and skipped pins");
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
