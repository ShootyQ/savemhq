"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Store } = require("./helpers/business-store");
const { createService } = require("../estimate-ai/service");
const { createService: businessService } = require("../business/service");
const M = require("../estimate-ai/model");
const rawLine = (extra) => ({
  templateId: null,
  group: "Preparation",
  description: "Protect work area",
  minutes: 60,
  materialQuantity: 1,
  materialUnitCostCents: 1000,
  subcontractCents: 0,
  travelCents: 0,
  otherCents: 0,
  ...extra,
});
const output = (extra) => ({
  title: "Bathroom work",
  lines: [rawLine()],
  assumptions: ["Existing framing is sound"],
  questions: ["Confirm room dimensions"],
  ...extra,
});
const gate = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
function fixture(options = {}) {
  const db = new Store();
  let now = "2026-12-13T12:00:00.000Z",
    calls = 0,
    counter = 0;
  db.seed("loginApprovals/owner", {
    status: "approved",
    accessSections: ["business"],
  });
  db.seed("businessFeatureSettings/owner", {
    version: 1,
    aiEstimates: { enabled: true, monthlyLimit: 100 },
  });
  db.seed("businessAiConfig/platform", { version: 1, enabled: true });
  db.seed("businesses/owner/clients/client", {
    name: "PRIVATE CUSTOMER",
    email: "private@example.test",
  });
  db.seed("businesses/owner/settings/profile", {
    name: "Business",
    costRateCents: 3000,
    markupPercent: 20,
    overheadPercent: 5,
    taxPercent: 7,
  });
  const provider = {
    model: "test-model",
    configured: () => true,
    prepare: async (p) => p,
    generate: async (context) => {
      calls++;
      return options.generate
        ? options.generate(context)
        : { result: output(), usage: { inputTokens: 1000, outputTokens: 500 } };
    },
    ...options.provider,
  };
  const service = createService(db, provider, () => now);
  const send = (action = "generate", p = {}, uid = "owner") =>
    service(uid, {
      action,
      requestId: "r" + ++counter,
      clientId: "client",
      description: "Repair bathroom",
      ...p,
    });
  return {
    db,
    provider,
    service,
    send,
    calls: () => calls,
    setTime: (value) => {
      now = value;
    },
    read: (id) => db.read("businesses/owner/aiEstimateRuns/" + id),
  };
}
test("missing add-on/platform flags default off; approval and business grants remain mandatory", async () => {
  const f = fixture();
  for (const value of [
    { status: "revoked", accessSections: ["business"] },
    { status: "approved", accessSections: ["desk"] },
  ]) {
    f.db.seed("loginApprovals/owner", value);
    await assert.rejects(f.send("generate"), /approval/);
  }
  f.db.seed("loginApprovals/owner", {
    status: "approved",
    accessSections: ["business"],
  });
  f.db.rows.delete("businessFeatureSettings/owner");
  assert.equal((await f.send("capabilities")).enabled, false);
  await assert.rejects(f.send(), /disabled/);
  f.db.seed("businessFeatureSettings/owner", {
    aiEstimates: { enabled: true },
  });
  f.db.rows.delete("businessAiConfig/platform");
  await assert.rejects(f.send(), /disabled/);
  assert.equal(f.calls(), 0);
});
test("generation has a private reviewed proposal, no customer PII in provider context and no estimate side effects", async () => {
  let context;
  const f = fixture({
    generate: async (value) => {
      context = value;
      return {
        result: output(),
        usage: { inputTokens: 100, outputTokens: 20 },
      };
    },
  });
  const r = await f.send();
  assert.equal(r.state, "completed");
  assert.equal(r.clientId, "client");
  assert.equal(r.result.lines[0].costRateCents, 3000);
  assert.equal(r.result.lines[0].priceCents, null);
  assert.match(r.result.lines[0].source, /AI suggestion/);
  assert.equal(JSON.stringify(context).includes("PRIVATE CUSTOMER"), false);
  assert.equal(JSON.stringify(context).includes("private@example.test"), false);
  assert.equal(
    [...f.db.rows.keys()].some(
      (k) => k.includes("/estimates/") || k.includes("/invoices/"),
    ),
    false,
  );
  assert.equal((await f.send("capabilities")).used, 1);
});
test("duplicate and concurrent requests cannot cause duplicate paid calls or reuse an ID with changed input", async () => {
  const g = gate(),
    started = gate();
  const f = fixture({
    generate: async () => {
      started.resolve();
      await g.promise;
      return { result: output() };
    },
  });
  const first = f.send("generate", { requestId: "same" });
  await started.promise;
  const duplicate = await f.send("generate", { requestId: "same" });
  assert.equal(duplicate.state, "submitted");
  assert.equal(f.calls(), 1);
  await assert.rejects(
    f.send("generate", { requestId: "same", description: "Changed input" }),
    /already used/,
  );
  await assert.rejects(
    f.send("generate", { requestId: "another" }),
    /Another generation/,
  );
  g.resolve();
  const done = await first;
  assert.deepEqual(await f.send("generate", { requestId: "same" }), done);
  assert.equal(f.calls(), 1);
});
test("quota reserves atomically and cannot be reset by toggling entitlement", async () => {
  const f = fixture();
  f.db.seed("businessFeatureSettings/owner", {
    version: 1,
    aiEstimates: { enabled: true, monthlyLimit: 1 },
  });
  const results = await Promise.allSettled([f.send(), f.send()]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(f.calls(), 1);
  f.db.seed("businessFeatureSettings/owner", {
    version: 3,
    aiEstimates: { enabled: true, monthlyLimit: 1 },
  });
  await assert.rejects(f.send(), /allowance reached/);
});
test("calendar-month UTC usage resets without moving completed usage to a new month", async () => {
  const f = fixture();
  await f.send();
  f.setTime("2027-01-01T00:00:00.000Z");
  assert.equal((await f.send("capabilities")).used, 0);
  await f.send();
  assert.equal(f.db.read("businesses/owner/aiUsage/2026-12").used, 1);
  assert.equal(f.db.read("businesses/owner/aiUsage/2027-01").used, 1);
});
test("photos and inputs are bounded and photo validation failures release their reserved slot", async () => {
  const f = fixture({
    provider: {
      prepare: async () => {
        throw Error("bad private bytes");
      },
    },
  });
  await assert.rejects(
    f.send("generate", { photos: ["https://private.invalid/image"] }),
    /JPEG/,
  );
  await assert.rejects(
    f.send("generate", { photos: ["a", "b", "c"] }),
    /two photos/,
  );
  const r = await f.send("generate", { requestId: "bad-photo" });
  assert.equal(r.state, "failed");
  assert.equal((await f.send("capabilities")).used, 0);
  assert.equal(f.calls(), 0);
  assert.equal(
    JSON.stringify(f.read("bad-photo")).includes("private bytes"),
    false,
  );
});
test("known provider rejection releases quota; timeout is uncertain and never automatically retried", async () => {
  const f = fixture({
    generate: async () => {
      throw Object.assign(Error("SECRET provider details"), { status: 429 });
    },
  });
  assert.equal((await f.send()).state, "failed");
  assert.equal((await f.send("capabilities")).used, 0);
  const t = fixture({
    generate: async () => {
      throw Error("network timeout");
    },
  });
  const input = { requestId: "timeout" };
  assert.equal((await t.send("generate", input)).state, "uncertain");
  assert.equal((await t.send("generate", input)).state, "uncertain");
  assert.equal(t.calls(), 1);
  assert.equal((await t.send("capabilities")).used, 1);
  assert.equal(
    JSON.stringify(t.read("timeout")).includes("network timeout"),
    false,
  );
});
test("malformed and truncated responses are recorded as consumed failures without changing estimates", async () => {
  const f = fixture({
    generate: async () => ({
      result: { title: "bad", lines: [] },
      usage: { inputTokens: 25, outputTokens: 30 },
    }),
  });
  assert.equal((await f.send()).state, "failed");
  assert.equal((await f.send("capabilities")).used, 1);
  assert.equal(f.db.read("businesses/owner/aiUsage/2026-12").outputTokens, 30);
});
test("disable or approval revocation during preparation prevents external submission and restores quota", async () => {
  const prepared = gate(),
    resume = gate();
  const f = fixture({
    provider: {
      prepare: async () => {
        prepared.resolve();
        await resume.promise;
        return [];
      },
    },
  });
  const running = f.send();
  await prepared.promise;
  f.db.seed("businessFeatureSettings/owner", {
    version: 2,
    aiEstimates: { enabled: false, monthlyLimit: 100 },
  });
  resume.resolve();
  assert.equal((await running).state, "cancelled");
  assert.equal(f.calls(), 0);
  assert.equal((await f.send("capabilities")).used, 0);
});
test("revocation during provider work discards result while recording consumed tokens", async () => {
  const started = gate(),
    finish = gate();
  const f = fixture({
    generate: async () => {
      started.resolve();
      await finish.promise;
      return {
        result: output(),
        usage: { inputTokens: 500, outputTokens: 200 },
      };
    },
  });
  const running = f.send();
  await started.promise;
  f.db.seed("loginApprovals/owner", {
    status: "revoked",
    accessSections: ["business"],
  });
  finish.resolve();
  const result = await running;
  assert.equal(result.state, "cancelled");
  assert.equal(result.result, null);
  assert.equal(f.db.read("businesses/owner/aiUsage/2026-12").used, 1);
  assert.equal(f.db.read("businesses/owner/aiUsage/2026-12").outputTokens, 200);
});
test("status marks abandoned reservations uncertain and never submits them again", async () => {
  const f = fixture();
  f.db.seed("businesses/owner/aiEstimateRuns/abandoned", {
    requestId: "abandoned",
    clientId: "client",
    model: "test",
    state: "submitted",
    expiresAt: "2026-12-13T10:00:00.000Z",
  });
  const r = await f.send("status", { requestId: "abandoned" });
  assert.equal(r.state, "uncertain");
  assert.equal(f.calls(), 0);
  await assert.rejects(
    f.send("status", { requestId: "not-owned" }, "stranger"),
    /approval/,
  );
});
test("saved templates retain exact original amounts and descriptions instead of model price guesses", async () => {
  const f = fixture({
    generate: async () => ({
      result: output({
        lines: [
          rawLine({
            templateId: "saved",
            minutes: 999,
            materialUnitCostCents: 999999,
          }),
        ],
      }),
    }),
  });
  const description = "Known fixed scope. ".repeat(40);
  f.db.seed("businesses/owner/templates/saved", {
    description,
    minutes: 90,
    costRateCents: 2500,
    priceCents: 12000,
    materialCents: 500,
    archived: false,
  });
  const r = await f.send();
  assert.equal(r.result.lines[0].priceCents, 12000);
  assert.equal(r.result.lines[0].minutes, 90);
  assert.equal(r.result.lines[0].description, description);
  assert.equal(r.result.lines[0].source, "Saved work item");
});
test("null costs remain unresolved; invalid quantities, foreign templates and extra fields are rejected", () => {
  const context = { pricing: M.pricing(), catalog: [] };
  assert.equal(
    M.result(
      output({ lines: [rawLine({ materialUnitCostCents: null })] }),
      context,
    ).lines[0].materialUnitCostCents,
    null,
  );
  assert.throws(
    () => M.result(output({ lines: [rawLine({ minutes: -1 })] }), context),
    /integer/,
  );
  assert.throws(
    () =>
      M.result(
        output({ lines: [rawLine({ templateId: "foreign" })] }),
        context,
      ),
    /unavailable/,
  );
  assert.throws(
    () =>
      M.result(output({ lines: [{ ...rawLine(), notes: "inject" }] }), context),
    /invalid scope/,
  );
});
test("AI draft save requires explicit review and completed amounts, preserves private provenance and uses normal finance", async () => {
  const f = fixture();
  const run = await f.send("generate", { requestId: "source" });
  const business = businessService(f.db, () => "2026-12-13T13:00:00.000Z");
  let n = 0;
  const payload = {
    clientId: "client",
    title: run.result.title,
    lines: run.result.lines.map((l) => ({ ...l, markupPercent: 20 })),
    overheadPercent: 5,
    taxPercent: 7,
    aiRequestId: run.requestId,
    aiResultHash: run.resultHash,
  };
  const save = (p) =>
    business("owner", {
      action: "save",
      collection: "estimates",
      id: "draft",
      requestId: "save" + ++n,
      payload: p,
    });
  await assert.rejects(save(payload), /Review/);
  await assert.rejects(
    save({
      ...payload,
      aiReviewed: true,
      lines: [{ ...payload.lines[0], materialUnitCostCents: null }],
    }),
    /Complete every/,
  );
  await save({ ...payload, aiReviewed: true });
  const draft = f.db.read("businesses/owner/estimates/draft");
  assert.equal(draft.status, "draft");
  assert.equal(draft.totals.totalCents, 4800);
  assert.equal(draft.ai.requestId, "source");
  f.db.seed("businessFeatureSettings/owner", {
    version: 2,
    aiEstimates: { enabled: false, monthlyLimit: 100 },
  });
  await save({ ...draft, version: 1, title: "Manual edit after disable" });
  assert.equal(
    f.db.read("businesses/owner/estimates/draft").ai.requestId,
    "source",
  );
  await business("owner", {
    action: "issueEstimate",
    id: "draft",
    requestId: "issue",
    payload: { date: "2026-12-13" },
  });
  const issued = f.db.read("businesses/owner/estimates/draft");
  assert.equal(issued.document.lines[0].source, undefined);
  assert.equal(
    JSON.stringify(issued.document).includes("Existing framing"),
    false,
  );
});
test("persistence failure after provider completion cannot repeat the paid request", async () => {
  const f = fixture({
    generate: async () => {
      const original = f.db.runTransaction.bind(f.db);
      let first = true;
      f.db.runTransaction = async (cb) => {
        if (first) {
          first = false;
          throw new Error("database unavailable");
        }
        return original(cb);
      };
      return { result: output() };
    },
  });
  await assert.rejects(
    f.send("generate", { requestId: "uncertain-save" }),
    /database unavailable/,
  );
  assert.equal(
    (await f.send("generate", { requestId: "uncertain-save" })).state,
    "submitted",
  );
  assert.equal(f.calls(), 1);
});

test("expired pre-submission reservation refunds once and cannot submit later", async () => {
  const f = fixture();
  f.db.seed("businesses/owner/aiEstimateRuns/expired", {
    requestId: "expired",
    state: "reserved",
    month: "2026-12",
    counted: true,
    expiresAt: "2026-12-12T12:00:00.000Z",
  });
  f.db.seed("businesses/owner/aiUsage/2026-12", { used: 1 });
  assert.equal(
    (await f.send("status", { requestId: "expired" })).state,
    "failed",
  );
  await f.send("status", { requestId: "expired" });
  assert.equal((await f.send("capabilities")).used, 0);
  assert.equal(f.calls(), 0);
});

test("provider strips photo metadata, rejects bad image bytes and uses bounded non-stored structured requests", async () => {
  const sharp = require("sharp");
  const { createProvider } = require("../estimate-ai/provider");
  let options, payload;
  const provider = createProvider({
    key: () => "test-secret",
    model: "test-model",
    clientFactory: (value) => {
      options = value;
      return {
        responses: {
          create: async (value) => {
            payload = value;
            return {
              status: "completed",
              output_text: JSON.stringify(output()),
              usage: { input_tokens: 200, output_tokens: 100 },
            };
          },
        },
      };
    },
  });
  const original = await sharp({
    create: { width: 30, height: 20, channels: 3, background: "#f00" },
  })
    .withMetadata({ exif: { IFD0: { Artist: "PRIVATE CAMERA" } } })
    .jpeg()
    .toBuffer();
  const photos = await provider.prepare([
    "data:image/jpeg;base64," + original.toString("base64"),
  ]);
  const metadata = await sharp(
    Buffer.from(photos[0].split(",")[1], "base64"),
  ).metadata();
  assert.equal(metadata.exif, undefined);
  assert.equal(metadata.format, "jpeg");
  await assert.rejects(
    provider.prepare(["data:image/jpeg;base64,bm90YW5pbWFnZQ=="]),
  );
  const reply = await provider.generate(
    { description: "Work", catalog: [], pricing: {} },
    photos,
  );
  assert.equal(reply.usage.inputTokens, 200);
  assert.equal(options.maxRetries, 0);
  assert.equal(options.timeout, 75000);
  assert.equal(payload.store, false);
  assert.equal(payload.text.format.strict, true);
  assert.equal(payload.max_output_tokens, 8000);
  assert.equal(payload.input[0].content[1].type, "input_image");
});

test("unconfigured default labor rate remains blank for explicit owner review", async () => {
  const f = fixture();
  f.db.seed("businesses/owner/settings/profile", {
    name: "New business",
    costRateCents: 0,
  });
  const run = await f.send();
  assert.equal(run.result.lines[0].costRateCents, null);
  assert.throws(() => M.completeLines(run.result.lines), /Complete every/);
});


test("follow-ups carry confirmed facts and prior scope through paid, idempotent revisions", async () => {
  const contexts = [];
  const f = fixture({ generate: async value => {
    contexts.push(value);
    return { result: output(), usage: {inputTokens: 10, outputTokens: 10} };
  }});
  const first = await f.send("generate", {requestId: "original"});
  const revision = {requestId: "revision", sourceRequestId: first.requestId,
    followUp: "Room is 6 by 6 feet; homeowner supplies tile."};
  const revised = await f.send("generate", revision);
  assert.equal(revised.state, "completed");
  assert.deepEqual(contexts[1].previousDraft, first.result);
  assert.match(contexts[1].followUp, /homeowner supplies tile/);
  assert.deepEqual(await f.send("generate", revision), revised);
  assert.equal(f.calls(), 2);
  await f.send("generate", {sourceRequestId: revised.requestId, followUp: "Include hauling."});
  assert.match(contexts[2].followUp, /homeowner supplies tile/);
  assert.match(contexts[2].followUp, /Include hauling/);
  const recovered = await f.send("status", {requestId: revised.requestId});
  assert.equal(recovered.job.description, "Repair bathroom");
  assert.equal(recovered.job.followUp, revision.followUp);
  assert.equal((await f.send("capabilities")).used, 3);
});

test("invalid follow-up sources and oversized answers never consume a generation", async () => {
  const f = fixture();
  await assert.rejects(f.send("generate", {sourceRequestId: "missing", followUp: "Answer"}), /completed/);
  await f.send("generate", {requestId: "original"});
  await assert.rejects(f.send("generate", {sourceRequestId: "original"}), /Answer a question/);
  f.db.seed("businesses/owner/clients/other", {name: "Other"});
  await assert.rejects(f.send("generate", {sourceRequestId: "original", clientId: "other", followUp: "Answer"}), /same customer/);
  await assert.rejects(f.send("generate", {followUp: "x".repeat(12001)}), /too long/);
  f.db.seed("businesses/owner/aiEstimateRuns/long", {
    state: "completed", clientId: "client", job: {followUp: "x".repeat(24000)}
  });
  await assert.rejects(f.send("generate", {sourceRequestId: "long", followUp: "Answer"}), /too many follow-ups/);
  assert.equal(f.calls(), 1);
  assert.equal((await f.send("capabilities")).used, 1);
});

test("materials checklist and store research share bounded usage but are not estimates", async () => {
  const f = fixture({generate:async context => ({result: context.mode === "checklist" ? {items:[{name:"Sand",quantity:null,unit:"bags",notes:"Measure depth"}],questions:["Confirm depth"]} : {items:[]}, usage:{inputTokens:20,outputTokens:10}})});
  const checklist = await f.send("generate", {mode:"checklist"});
  assert.equal(checklist.result.kind,"checklist");
  assert.equal(checklist.result.items[0].quantity,null);
  await assert.rejects(f.send("generate",{mode:"prices",zip:"",shoppingItems:[{name:"Sand",unit:"bags"}]}), /ZIP/);
  const prices = await f.send("generate",{mode:"prices",zip:"55401",stores:["homeDepot"],shoppingItems:[{name:"Sand",unit:"bags"}]});
  assert.equal(prices.result.kind,"prices");
  assert.equal(prices.result.items[0].options.length,0);
  assert.match(prices.result.items[0].note,/No sourced/);
  assert.equal((await f.send("capabilities")).used,2);
  assert.equal((await f.send("capabilities")).materialShoppingSupported,true);
});

test("store options must match allowed cited URLs and an exact price excerpt", () => {
  const S = require("../estimate-ai/materials");
  const context = {...S.input({mode:"prices",zip:"55401",stores:["homeDepot"],shoppingItems:[{name:"Sand",unit:"bag"}]}), evidenceText:"Sand is $7.99 per 50 lb bag."};
  const url = "https://www.homedepot.com/p/sand";
  const option = {name:"Sand",package:"50 lb bag",priceCents:799,url,evidence:context.evidenceText};
  const read = options => S.result({items:[{id:"0",options,note:"Online listing"}]},context,[url],"2026-12-14");
  assert.equal(read([option]).items[0].options.length,1);
  assert.equal(read([{...option,priceCents:999}]).items[0].options.length,0);
  assert.equal(read([{...option,evidence:"Invented $7.99 price"}]).items[0].options.length,0);
  for (const bad of ["javascript:alert(1)","https://homedepot.com.evil.test/p","http://www.homedepot.com/p/sand","https://www.lowes.com/p/sand"]) {
    assert.equal(read([{...option,url:bad}]).items[0].options.length,0);
  }
  assert.throws(()=>S.input({supplierDomain:"localhost"}),/public supplier/);
  assert.throws(()=>S.input({shoppingItems:Array(9).fill({name:"Sand",unit:"bag"})}),/eight/);
});

test("owner-selected package counts and prices replace AI material guesses without duplication", async () => {
  const f = fixture();
  const run = await f.send("generate",{materialsConfirmed:true,chosenMaterials:[{name:"50 lb sand",unit:"bag",quantity:2,unitCostCents:799}],materialNotes:"Customer supplies edging"});
  assert.equal(run.result.lines.length,2);
  assert.equal(run.result.lines[0].materialQuantity,0);
  assert.equal(run.result.lines[0].materialUnitCostCents,0);
  assert.equal(run.result.lines[1].materialQuantity,2);
  assert.equal(run.result.lines[1].materialUnitCostCents,799);
  assert.equal(run.job.materialNotes,"Customer supplies edging");
  const again = await f.send("generate", {sourceRequestId:run.requestId,followUp:"Add hauling"});
  assert.equal(again.result.lines.length,2);
  assert.equal(again.result.lines[1].materialUnitCostCents,799);
  const noPurchases = await f.send("generate",{materialsConfirmed:true,chosenMaterials:[],materialNotes:"All customer supplied"});
  assert.equal(noPurchases.result.lines[0].materialQuantity,0);
});

test("web research is domain-filtered, private, cited, and consumed if extraction fails", async () => {
  const {createProvider} = require("../estimate-ai/provider");
  const S = require("../estimate-ai/materials");
  const context = {...S.input({mode:"prices",zip:"55401",stores:["homeDepot"],shoppingItems:[{name:"Sand",unit:"bag"}]}),catalog:[],description:"PRIVATE DESCRIPTION"};
  const payloads=[];
  const provider = createProvider({key:()=>"test",model:"test",clientFactory:()=>({responses:{create:async payload=>{
    payloads.push(payload);
    if(payloads.length===1) return {output_text:"Sand $7.99 per bag",usage:{input_tokens:30,output_tokens:20},output:[{action:{sources:[{url:"https://www.homedepot.com/p/sand"},{url:"https://evil.test/"}]}}]};
    throw Object.assign(new Error("Provider detail"),{status:429});
  }}})});
  await assert.rejects(provider.generate(context,["data:image/jpeg;base64,bg=="]),error=>error.consumed===true && error.usage.inputTokens===30);
  assert.deepEqual(payloads[0].tools[0].filters.allowed_domains,["homedepot.com"]);
  assert.equal(payloads[0].max_tool_calls,6);
  assert.equal(JSON.stringify(payloads).includes("PRIVATE DESCRIPTION"),false);
  assert.equal(JSON.stringify(payloads).includes("data:image"),false);
  assert.equal(payloads[1].input[0].content.length,1);
  assert.equal(payloads[1].text.format.schema,S.pricesSchema);
  const f = fixture({generate:async()=>{throw Object.assign(Error("PRIVATE"),{status:429,consumed:true,usage:{inputTokens:30,outputTokens:20}})}});
  const run = await f.send();
  assert.equal(run.state,"uncertain");
  assert.equal((await f.send("capabilities")).used,1);
  assert.equal(f.calls(),1);
});


test("checklist provenance cannot be used to save an AI estimate", async () => {
  const f = fixture({generate:async()=>({result:{items:[],questions:[]}})});
  const checklist = await f.send("generate",{mode:"checklist"});
  const business = businessService(f.db);
  await assert.rejects(business("owner",{action:"save",collection:"estimates",id:"draft",requestId:"not-estimate",payload:{clientId:"client",title:"Test",lines:[],aiRequestId:checklist.requestId,aiResultHash:checklist.resultHash,aiReviewed:true}}),/Review/);
});
