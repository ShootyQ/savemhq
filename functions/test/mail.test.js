"use strict";
const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
const { Store } = require("./helpers/business-store"),
  { createService: books } = require("../accounting/service"),
  { createService: portalService } = require("../business/service"),
  { createService } = require("../mail/service"),
  { createWorker } = require("../mail/worker"),
  { createScheduler } = require("../mail/scheduler"),
  M = require("../mail/model"),
  D = require("../mail/documents"),
  { render } = require("../mail/pdf"),
  { createGoogle } = require("../mail/google");
class MailStore extends Store {
  collectionGroup(name) {
    let field,
      val,
      max = Infinity;
    const self = this,
      q = {
        where(k, op, v) {
          assert.equal(op, "==");
          field = k;
          val = v;
          return q;
        },
        limit(n) {
          max = n;
          return q;
        },
        async get() {
          return {
            docs: [...self.rows]
              .filter(
                ([p, d]) => p.split("/").at(-2) === name && d[field] === val,
              )
              .slice(0, max)
              .map(([p, d]) => ({
                id: p.split("/").at(-1),
                ref: self
                  .collection(p.split("/")[0])
                  .doc(p.split("/")[1])
                  .collection(name)
                  .doc(p.split("/").at(-1)),
                data: () => structuredClone(d),
              })),
          };
        },
      };
    return q;
  }
}
async function fixture() {
  const db = new MailStore(),
    files = new Map(),
    sent = [];
  let date = "2027-03-01T15:00:00.000Z",
    n = 0,
    send = async (token, raw) => {
      sent.push(raw);
      return { id: "gmail-" + sent.length };
    };
  db.seed("loginApprovals/owner", {
    status: "approved",
    accessSections: ["business"],
  });
  db.seed("businesses/owner/clients/customer", {
    name: "Example Customer",
    email: "customer@example.test",
    address: "Test address",
    notes: "PRIVATE CUSTOMER",
  });
  db.seed("businesses/other/clients/customer", {
    name: "Other tenant",
    email: "other@example.test",
  });
  const book = books(db, () => date),
    portal = portalService(db, () => date);
  const financial = (action, payload = {}, extra = {}) =>
    book("owner", { action, payload, requestId: "financial-" + ++n, ...extra });
  await financial("initialize", {
    name: "Example Business",
    contact: "Public contact",
    startDate: "2027-01-01",
  });
  await financial("activate", { confirm: true });
  db.seed("businessMailSettings/owner", {
    ...M.defaults(),
    connected: true,
    sender: "owner@example.test",
    connectionId: "connection",
    version: 1,
  });
  db.seed("businessMailSecrets/owner", {
    refresh_token: "PRIVATE TOKEN",
    connectionId: "connection",
  });
  const deps = {
    wait: async () => {},
    now: () => date,
    pdf: async () => Buffer.from("%PDF-test"),
    savePdf: async (p, b) => files.set(p, b),
    readPdf: async (p) => files.get(p),
    accessToken: async () => "fake-token",
    send: (...args) => send(...args),
    configured: () => true,
  };
  const service = createService(db, deps),
    worker = createWorker(db, service, deps),
    scheduler = createScheduler(db, service);
  const command = (action, payload = {}) =>
    service.command("owner", { action, payload });
  const invoice = async (extra = {}) => {
    const result = await financial("issueDocument", {
      kind: "invoice",
      contactId: "customer",
      title: "Repair service",
      date: "2027-02-01",
      dueDate: "2027-02-10",
      taxPercent: 0,
      lines: [
        {
          accountId: "services",
          description: "Public service line",
          amountCents: 10000,
        },
      ],
      ...extra,
    });
    return { type: "invoice", source: "accounting", id: result.id };
  };
  const enable = async (p) => {
    const current = await service.getSettings("owner"),
      full = { ...current, ...p },
      review = await command("scheduleReview", full);
    await command("saveSettings", { ...full, reviewToken: review.reviewToken });
  };
  return {
    db,
    deps,
    files,
    sent,
    service,
    worker,
    scheduler,
    financial,
    portal,
    command,
    invoice,
    enable,
    setDay: (d) => (date = d),
    setSend: (f) => (send = f),
    rows: () => service.deliveries("owner"),
  };
}
async function queued(f, pointer) {
  const p = await f.command("preview", { pointer });
  await f.command("queue", { ...p, confirmResend: true });
  return p.deliveryId;
}
test("send-only mail API binds every operation to the approved owner and hides tokens", async () => {
  const f = await fixture();
  await assert.rejects(
    f.service.command("other", { action: "state" }),
    /approval/,
  );
  const state = await f.command("state");
  assert.ok(!JSON.stringify(state).includes("PRIVATE TOKEN"));
  assert.ok(!JSON.stringify(state).includes("refresh_token"));
  await assert.rejects(
    f.command("preview", {
      pointer: { type: "invoice", source: "accounting", id: "not-owned" },
    }),
    /not found/,
  );
});
test("manual invoice preview queues once; concurrent workers submit once with correct MIME", async () => {
  const f = await fixture(),
    pointer = await f.invoice(),
    p = await f.command("preview", { pointer });
  assert.equal(p.to, "customer@example.test");
  await Promise.all([f.command("queue", p), f.command("queue", p)]);
  await Promise.all([
    f.worker.process("owner", p.deliveryId),
    f.worker.process("owner", p.deliveryId),
  ]);
  assert.equal(f.sent.length, 1);
  const raw = Buffer.from(f.sent[0], "base64url").toString();
  assert.match(raw, /To: customer@example.test/);
  assert.match(raw, /application\/pdf/);
  assert.ok(!raw.includes("PRIVATE"));
  assert.equal((await f.rows())[0].status, "sent");
  assert.equal((await f.rows())[0].providerMessageId, "gmail-1");
});
test("stale payment previews require review and queued stale manual mail is cancelled", async () => {
  const f = await fixture(),
    pointer = await f.invoice(),
    p = await f.command("preview", { pointer });
  await f.financial("payDocument", {
    documentId: pointer.id,
    amountCents: 1000,
    date: "2027-02-11",
    bankAccountId: "checking",
  });
  await assert.rejects(f.command("queue", p), /changed/);
  const key = await queued(f, pointer);
  await f.financial("payDocument", {
    documentId: pointer.id,
    amountCents: 1000,
    date: "2027-02-12",
    bankAccountId: "checking",
  });
  await f.worker.process("owner", key);
  assert.equal(f.sent.length, 0);
  assert.equal((await f.rows()).find((d) => d.id === key).status, "cancelled");
});
test("Gmail timeouts become needs-review and never retry blindly", async () => {
  const f = await fixture(),
    key = await queued(f, await f.invoice());
  f.setSend(async () => {
    throw Error("timeout");
  });
  await f.worker.process("owner", key);
  assert.equal(
    (await f.rows()).find((d) => d.id === key).status,
    "needs-review",
  );
  await f.worker.process("owner", key);
  await f.command("confirmSent", { deliveryId: key });
  assert.match(
    (await f.rows()).find((d) => d.id === key).confirmation,
    /Owner checked/,
  );
});
test("known Gmail quota rejection retries with backoff, while disconnect cancels pending work", async () => {
  const f = await fixture(),
    key = await queued(f, await f.invoice());
  let count = 0;
  f.setSend(async () => {
    count++;
    const e = Error("Quota rejected");
    e.rejected = true;
    e.retryable = true;
    throw e;
  });
  await f.worker.process("owner", key);
  assert.equal((await f.rows()).find((d) => d.id === key).status, "queued");
  await f.worker.process("owner", key);
  assert.equal(count, 1);
  await f.command("disconnect");
  assert.equal((await f.rows()).find((d) => d.id === key).status, "cancelled");
  assert.deepEqual(f.db.read("businessMailSecrets/owner"), {});
  assert.equal((await f.service.getSettings("owner")).autoInvoices, false);
});
test("authentication loss pauses sending and exposes reconnect state", async () => {
  const f = await fixture(),
    key = await queued(f, await f.invoice());
  f.setSend(async () => {
    const e = Error("Reconnect Gmail");
    e.rejected = true;
    e.reconnect = true;
    throw e;
  });
  await f.worker.process("owner", key);
  assert.equal((await f.service.getSettings("owner")).connected, false);
  assert.equal((await f.service.getSettings("owner")).reconnectRequired, true);
  assert.equal((await f.rows())[0].status, "failed");
});
test("settings default off and enabling requires current reviewed recipients", async () => {
  const f = await fixture();
  await f.invoice();
  assert.equal((await f.command("state")).settings.monthly, false);
  await assert.rejects(
    f.command("saveSettings", {
      ...(await f.service.getSettings("owner")),
      monthly: true,
    }),
    /Review/,
  );
  await f.enable({ monthly: true });
  assert.equal((await f.service.getSettings("owner")).monthly, true);
  await assert.rejects(f.enable({ timezone: "not/timezone" }), /timezone/);
  await assert.rejects(f.enable({ reminderDays: [0] }), /reminder/);
});
test("monthly statements take precedence, deduplicate, and skip covered/archived/excluded customers", async () => {
  const f = await fixture();
  await f.invoice();
  await f.enable({ monthly: true, reminders: true });
  await f.scheduler.business("owner");
  await f.scheduler.business("owner");
  let jobs = await f.rows();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].rule, "monthly");
  await f.worker.process("owner", jobs[0].id);
  f.setDay("2027-03-02T15:00:00Z");
  await f.financial("deposit", {
    contactId: "customer",
    date: "2027-03-02",
    amountCents: 10000,
    bankAccountId: "checking",
  });
  await f.scheduler.business("owner");
  assert.equal((await f.rows()).length, 1);
});
test("reminders consolidate the latest overdue stage and do not repeat handled stages", async () => {
  const f = await fixture();
  await f.invoice();
  await f.invoice({ dueDate: "2027-02-15" });
  await f.enable({ reminders: true });
  await f.scheduler.business("owner");
  let jobs = await f.rows();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].stages.length, 2);
  assert.ok(jobs[0].stages.every((s) => s.stage === 14));
  await f.worker.process("owner", jobs[0].id);
  f.setDay("2027-03-02T15:00:00Z");
  await f.scheduler.business("owner");
  assert.equal((await f.rows()).length, 1);
});
test("automatic invoice events ignore old records and mirrored portal invoices share a canonical source", async () => {
  const f = await fixture(),
    pointer = await f.invoice();
  await f.enable({ autoInvoices: true });
  await f.scheduler.invoice("owner", pointer, "2027-02-01T12:00:00Z");
  assert.equal((await f.rows()).length, 0);
  await f.scheduler.invoice("owner", pointer, "2027-03-01T15:00:00.000Z");
  await f.scheduler.invoice("owner", pointer, "2027-03-01T15:00:00.000Z");
  assert.equal((await f.rows()).length, 1);
});
test("automatic queued messages refresh balances and stop for fully paid invoices", async () => {
  const f = await fixture(),
    pointer = await f.invoice();
  await f.enable({ autoInvoices: true });
  await f.scheduler.invoice("owner", pointer, "2027-03-01T15:00:00.000Z");
  const job = (await f.rows())[0];
  await f.financial("payDocument", {
    documentId: pointer.id,
    amountCents: 10000,
    date: "2027-03-01",
    bankAccountId: "checking",
  });
  await f.worker.process("owner", job.id);
  assert.equal(f.sent.length, 0);
  assert.equal((await f.rows())[0].status, "cancelled");
});
test("revoked owners cannot queue, download, confirm, or continue scheduled sending", async () => {
  const f = await fixture(),
    key = await queued(f, await f.invoice());
  f.db.seed("loginApprovals/owner", {
    status: "revoked",
    accessSections: ["business"],
  });
  for (const action of ["queue", "download", "confirmSent"])
    await assert.rejects(f.command(action, { deliveryId: key }), /approval/);
  await assert.rejects(f.worker.process("owner", key), /approval/);
  await f.worker.sweep();
  assert.equal((await f.rows())[0].status, "cancelled");
});
test("expired worker leases become needs-review rather than a second submission", async () => {
  const f = await fixture(),
    key = await queued(f, await f.invoice()),
    ref = f.service.deliveryRef("owner", key);
  f.db.seed(ref.path, {
    ...f.db.read(ref.path),
    status: "sending",
    attemptId: "crashed",
    leaseUntil: "2027-02-01T12:00:00Z",
  });
  await f.worker.sweep();
  assert.equal((await f.rows())[0].status, "needs-review");
  assert.equal(f.sent.length, 0);
});
test("PDFs contain public amounts and exclude private notes; statements span pages", async () => {
  const f = await fixture(),
    cfg = await f.service.getSettings("owner");
  for (let i = 0; i < 22; i++) await f.invoice();
  const s = await D.snapshot(
    f.db,
    "owner",
    { type: "statement", customerId: "customer" },
    cfg,
    "2027-03-01T15:00:00Z",
  );
  assert.equal(s.balance, 220000);
  assert.ok(!JSON.stringify(s).includes("PRIVATE"));
  const pdf = await render(s);
  assert.match(pdf.subarray(0, 5).toString(), /%PDF-/);
  fs.writeFileSync("/tmp/business-mail-statement.pdf", pdf);
  assert.equal(
    fs.readFileSync(require.resolve("../accounting/centers"), "utf8"),
    fs.readFileSync(require.resolve("../../js/accounting/centers"), "utf8"),
  );
});
test("Google transport treats timeouts as uncertain and explicit 429 as safely rejected", async () => {
  const f = await fixture(),
    g = createGoogle(f.db, f.service, {
      clientId: () => "",
      clientSecret: () => "",
      redirectUri: () => "",
      fetcher: async () => {
        throw Error("network");
      },
    });
  await assert.rejects(g.send("t", "raw"), (e) => !e.rejected);
  const h = createGoogle(f.db, f.service, {
    clientId: () => "",
    clientSecret: () => "",
    redirectUri: () => "",
    fetcher: async () => ({ ok: false, status: 429 }),
  });
  await assert.rejects(h.send("t", "raw"), (e) => e.rejected && e.retryable);
});
test("email headers reject injected recipients and MIME contains the declared sender", () => {
  assert.throws(
    () => M.email("a@example.test\r\nBcc: bad@example.test"),
    /email/,
  );
  assert.throws(
    () =>
      M.mime({
        sender: "s@example.test",
        to: "r@example.test",
        subject: "Hi\r\nBcc: x",
        body: "Hi",
        business: "Example",
        id: "x",
        pdf: Buffer.from("x"),
      }),
    /subject/,
  );
});
test("portal invoice and Accounting mirror share one sending identity and refuse stale job changes", async () => {
  const f = await fixture();
  let seq = 0;
  const portal = (action, payload = {}, extra = {}) =>
    f.portal("owner", {
      action,
      payload,
      requestId: "portal-mail-" + ++seq,
      ...extra,
    });
  await portal("settings", { name: "Handyman", contact: "Public phone" });
  await portal(
    "save",
    {
      clientId: "customer",
      title: "Portal repair",
      notes: "PRIVATE JOB NOTE",
      lines: [
        {
          description: "Public repair",
          priceCents: 5000,
          costRateCents: 99999,
        },
      ],
    },
    { collection: "estimates", id: "estimate" },
  );
  await portal("issueEstimate", { date: "2027-02-01" }, { id: "estimate" });
  await portal(
    "estimateDecision",
    { date: "2027-02-01", status: "accepted" },
    { id: "estimate" },
  );
  const job = (await portal("convertJob", {}, { id: "estimate" })).id;
  const invoice = (
    await portal(
      "issueInvoice",
      { date: "2027-02-01", dueDate: "2027-02-15" },
      { id: job },
    )
  ).id;
  const mirrored = (await D.rows(f.db, "owner", "documents", true)).find(
    (d) => d.sourceId === invoice,
  );
  assert.ok(mirrored);
  const cfg = await f.service.getSettings("owner"),
    a = await D.snapshot(
      f.db,
      "owner",
      { type: "invoice", source: "portal", id: invoice },
      cfg,
      "2027-03-01T15:00:00Z",
    ),
    b = await D.snapshot(
      f.db,
      "owner",
      { type: "invoice", source: "accounting", id: mirrored.id },
      cfg,
      "2027-03-01T15:00:00Z",
    );
  assert.equal(a.fingerprint, b.fingerprint);
  assert.ok(!JSON.stringify(a).includes("PRIVATE"));
  assert.equal(a.document.lines[0].amountCents, 5000);
  const key = await queued(f, {
    type: "invoice",
    source: "accounting",
    id: mirrored.id,
  });
  f.db.seed("businesses/owner/jobs/" + job, {
    ...f.db.read("businesses/owner/jobs/" + job),
    needsInvoiceReplacement: true,
  });
  await f.worker.process("owner", key);
  assert.equal(f.sent.length, 0);
});
test("excluded and archived customers never receive automatic messages; manual review remains available", async () => {
  const f = await fixture(),
    pointer = await f.invoice();
  await f.enable({ monthly: true, autoInvoices: true, excluded: ["customer"] });
  await f.scheduler.business("owner");
  await f.scheduler.invoice("owner", pointer, "2027-03-01T15:00:00.000Z");
  assert.equal((await f.rows()).length, 0);
  assert.ok((await f.command("preview", { pointer })).deliveryId);
});
test("reminders use the configured local hour including daylight-saving offsets", async () => {
  const f = await fixture();
  await f.invoice();
  await f.enable({ reminders: true });
  f.setDay("2027-03-15T13:59:00Z");
  await f.scheduler.business("owner");
  assert.equal((await f.rows()).length, 0);
  f.setDay("2027-03-15T14:00:00Z");
  await f.scheduler.business("owner");
  assert.equal((await f.rows()).length, 1);
});
test("partial automatic payments refresh the attachment rather than demanding the old balance", async () => {
  const f = await fixture(),
    pointer = await f.invoice();
  await f.enable({ autoInvoices: true });
  await f.scheduler.invoice("owner", pointer, "2027-03-01T15:00:00.000Z");
  const key = (await f.rows())[0].id;
  await f.financial("payDocument", {
    documentId: pointer.id,
    date: "2027-03-01",
    bankAccountId: "checking",
    amountCents: 2500,
  });
  await f.worker.process("owner", key);
  const job = (await f.rows())[0];
  assert.equal(job.status, "sent");
  assert.equal(job.snapshot.balance, 7500);
  assert.match(job.body, /75\.00/);
});
test("uncertain original is explicitly resolved when the owner reviews and queues a resend", async () => {
  const f = await fixture(),
    key = await queued(f, await f.invoice());
  f.setSend(async () => {
    throw Error("ambiguous");
  });
  await f.worker.process("owner", key);
  const p = await f.command("resend", { deliveryId: key });
  await assert.rejects(f.command("queue", p), /confirm resending/);
  await f.command("queue", { ...p, confirmResend: true });
  assert.equal(
    (await f.rows()).find((d) => d.id === key).status,
    "review-resolved",
  );
});
test("Google refresh validates connection ownership and stores replacement access tokens only server-side", async () => {
  const f = await fixture();
  let requests = 0;
  const google = createGoogle(f.db, f.service, {
    clientId: () => "client",
    clientSecret: () => "secret",
    redirectUri: () => "https://example.test/callback",
    fetcher: async () => {
      requests++;
      return {
        ok: true,
        json: async () => ({
          access_token: "new-private-token",
          expires_in: 3600,
        }),
      };
    },
  });
  assert.equal(
    await google.accessToken("owner", "connection"),
    "new-private-token",
  );
  assert.equal(
    await google.accessToken("owner", "connection"),
    "new-private-token",
  );
  assert.equal(requests, 1);
  assert.ok(
    !JSON.stringify(await f.command("state")).includes("new-private-token"),
  );
  await assert.rejects(
    google.accessToken("owner", "not-the-connection"),
    /Reconnect/,
  );
});
test("Google callback exchange requires offline send access and verified identity", async () => {
  const f = await fixture();
  const make = (
    verified,
    scope = "https://www.googleapis.com/auth/gmail.send",
  ) => {
    let n = 0;
    return createGoogle(f.db, f.service, {
      clientId: () => "id",
      clientSecret: () => "secret",
      redirectUri: () => "https://example.test/cb",
      fetcher: async () => ({
        ok: true,
        json: async () =>
          ++n === 1
            ? {
                access_token: "access",
                refresh_token: "refresh",
                expires_in: 3600,
                scope,
              }
            : { email: "owner@example.test", email_verified: verified },
      }),
    });
  };
  assert.equal(
    (await make(true).authorizeCode("code")).sender,
    "owner@example.test",
  );
  await assert.rejects(make(false).authorizeCode("code"), /verified/);
  await assert.rejects(
    make(true, "openid email").authorizeCode("code"),
    /offline/,
  );
});
test("OAuth state is send-only, owner-bound, one-use, expiring, and version protected", async () => {
  const f = await fixture(),
    google = {
      clientId: () => "new-mail-client",
      redirectUri: () => "https://example.test/callback",
      authorizeCode: async () => ({
        sender: "connected@example.test",
        tokens: {
          refresh_token: "new-refresh",
          access_token: "new-access",
          expires_in: 3600,
        },
      }),
    },
    oauth = require("../mail/oauth").createOAuth(f.db, f.service, google);
  const first = await oauth.start("owner"),
    url = new URL(first.authorizeUrl),
    nonce = url.searchParams.get("state");
  assert.equal(
    url.searchParams.get("scope"),
    "openid email https://www.googleapis.com/auth/gmail.send",
  );
  assert.ok(!url.searchParams.has("include_granted_scopes"));
  await oauth.complete(nonce, "code");
  assert.equal(
    (await f.service.getSettings("owner")).sender,
    "connected@example.test",
  );
  await assert.rejects(oauth.complete(nonce, "code"), /expired/);
  const second = new URL(
    (await oauth.start("owner")).authorizeUrl,
  ).searchParams.get("state");
  await f.command("disconnect");
  await assert.rejects(oauth.complete(second, "code"), /settings changed/);
  const third = new URL(
    (await oauth.start("owner")).authorizeUrl,
  ).searchParams.get("state");
  f.setDay("2027-03-01T16:00:00Z");
  await assert.rejects(oauth.complete(third, "code"), /expired/);
  await assert.rejects(oauth.start("other"), /approval/);
});
test("automation recipient review changes when the identities change even if counts stay the same", async () => {
  const f = await fixture();
  await f.invoice();
  const cfg = { ...(await f.service.getSettings("owner")), monthly: true },
    review = await f.command("scheduleReview", cfg);
  f.db.seed("businesses/owner/clients/customer", {
    name: "Changed recipient",
    email: "different@example.test",
  });
  await assert.rejects(
    f.command("saveSettings", { ...cfg, reviewToken: review.reviewToken }),
    /Review/,
  );
});
test("monthly-only schedules do not scan invoice data on other days", async () => {
  const f = await fixture();
  await f.enable({ monthly: true });
  f.setDay("2027-03-02T15:00:00Z");
  let n = 0;
  const original = f.db.collection.bind(f.db);
  f.db.collection = (p) => {
    if (p === "accountingBooks") n++;
    return original(p);
  };
  await f.scheduler.business("owner");
  assert.equal(n, 0);
});
test("OAuth finalization rechecks approval after the external Google exchange", async () => {
  const f = await fixture(),
    oauth = require("../mail/oauth").createOAuth(f.db, f.service, {
      clientId: () => "client",
      redirectUri: () => "https://example.test/callback",
      authorizeCode: async () => {
        f.db.seed("loginApprovals/owner", {
          status: "revoked",
          accessSections: ["business"],
        });
        return {
          sender: "new@example.test",
          tokens: {
            refresh_token: "must-not-store",
            access_token: "access",
            expires_in: 3600,
          },
        };
      },
    }),
    nonce = new URL((await oauth.start("owner")).authorizeUrl).searchParams.get(
      "state",
    );
  await assert.rejects(oauth.complete(nonce, "code"), /approval/);
  assert.notEqual(
    f.db.read("businessMailSecrets/owner").refresh_token,
    "must-not-store",
  );
});
test("explicit quota rejections are bounded to three attempts", async () => {
  const f = await fixture(),
    key = await queued(f, await f.invoice());
  let count = 0;
  f.setSend(async () => {
    count++;
    const e = Error("Rate limit");
    e.rejected = true;
    e.retryable = true;
    throw e;
  });
  for (const time of [
    "2027-03-01T15:00:00Z",
    "2027-03-01T15:16:00Z",
    "2027-03-01T15:32:00Z",
    "2027-03-01T16:00:00Z",
  ]) {
    f.setDay(time);
    await f.worker.process("owner", key);
  }
  assert.equal(count, 3);
  assert.equal((await f.rows()).find((d) => d.id === key).status, "failed");
});
test("Gmail acceptance followed by a persistence failure is uncertain, never submitted twice", async () => {
  const f = await fixture(),
    key = await queued(f, await f.invoice());
  let fail = false,
    count = 0;
  const original = f.db.runTransaction.bind(f.db);
  f.db.runTransaction = async (fn) => {
    if (fail) {
      fail = false;
      throw Error("Database unavailable after Gmail acceptance");
    }
    return original(fn);
  };
  f.setSend(async () => {
    count++;
    fail = true;
    return { id: "accepted" };
  });
  await f.worker.process("owner", key);
  assert.equal(
    (await f.rows()).find((d) => d.id === key).status,
    "needs-review",
  );
  await f.worker.process("owner", key);
  assert.equal(count, 1);
});
test("different drafts in two tabs cannot race past the canonical send lock", async () => {
  const f = await fixture(),
    pointer = await f.invoice(),
    a = await f.command("preview", { pointer }),
    b = await f.command("preview", { pointer });
  const results = await Promise.allSettled([
    f.command("queue", a),
    f.command("queue", b),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal((await f.rows()).filter((r) => r.status === "queued").length, 1);
});
test("manual sending and issued-invoice automation share the same transactional send lock", async () => {
  const f = await fixture(),
    pointer = await f.invoice();
  await f.enable({ autoInvoices: true });
  const draft = await f.command("preview", { pointer });
  await Promise.allSettled([
    f.command("queue", draft),
    f.scheduler.invoice("owner", pointer, "2027-03-01T15:00:00.000Z"),
  ]);
  assert.equal((await f.rows()).filter((r) => r.status === "queued").length, 1);
});
test("a worker that loses its claim during preflight cannot submit to Gmail", async () => {
  const f = await fixture(),
    key = await queued(f, await f.invoice());
  f.deps.accessToken = async () => {
    const ref = f.service.deliveryRef("owner", key);
    f.db.seed(ref.path, { ...f.db.read(ref.path), status: "needs-review" });
    return "token";
  };
  await f.worker.process("owner", key);
  assert.equal(f.sent.length, 0);
  assert.equal(
    (await f.rows()).find((d) => d.id === key).status,
    "needs-review",
  );
});
test("payment during token refresh is checked before the external Gmail submission", async () => {
  const f = await fixture(),
    pointer = await f.invoice(),
    key = await queued(f, pointer);
  f.deps.accessToken = async () => {
    await f.financial("payDocument", {
      documentId: pointer.id,
      amountCents: 10000,
      bankAccountId: "checking",
      date: "2027-03-01",
    });
    return "token";
  };
  await f.worker.process("owner", key);
  assert.equal(f.sent.length, 0);
  assert.equal((await f.rows()).find((d) => d.id === key).status, "cancelled");
});
test("per-business submissions reserve spaced slots without affecting another invoice balance", async () => {
  const f = await fixture(),
    a = await queued(f, await f.invoice()),
    b = await queued(f, await f.invoice()),
    waits = [];
  f.deps.wait = async (n) => waits.push(n);
  await f.worker.process("owner", a);
  await f.worker.process("owner", b);
  assert.deepEqual(waits, [1000]);
  assert.equal(f.sent.length, 2);
  assert.equal(
    f.db.read("businessMailRates/owner").nextSlotAt,
    Date.parse("2027-03-01T15:00:00.000Z") + 2000,
  );
});
test("guest send is limited to saved recipients, own drafts and current permission", async () => {
  const f = await fixture(),
    pointer = await f.invoice(),
    token = { email: "guest@example.org", email_verified: true };
  const set = (rights) =>
    f.db.seed("accountingBooks/owner/members/guest", {
      uid: "guest",
      active: true,
      email: token.email,
      rights,
    });
  const command = (action, payload) =>
    f.service.guestCommand("owner", "guest", token, { action, payload });
  set(["view", "email"]);
  await assert.rejects(command("disconnect"), /Only the owner/);
  const draft = await command("preview", { pointer });
  await assert.rejects(
    command("queue", { ...draft, to: "other@example.org" }),
    /address/,
  );
  set(["view"]);
  await assert.rejects(command("queue", draft), /permission/);
  set(["view", "email"]);
  await command("queue", draft);
  assert.equal((await f.rows())[0].status, "queued");
});
