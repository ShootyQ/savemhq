"use strict";
const admin = require("firebase-admin"),
  { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https"),
  {
    onDocumentCreated,
    onDocumentWritten,
  } = require("firebase-functions/v2/firestore"),
  { onSchedule } = require("firebase-functions/v2/scheduler"),
  { defineString, defineSecret } = require("firebase-functions/params");
const { createService } = require("./service"),
  { createGoogle } = require("./google"),
  { createWorker } = require("./worker"),
  { createScheduler } = require("./scheduler"),
  { render } = require("./pdf");
const CLIENT_ID = defineString("BUSINESS_MAIL_GOOGLE_CLIENT_ID", {
    default: "",
  }),
  CLIENT_SECRET = defineSecret("BUSINESS_MAIL_GOOGLE_CLIENT_SECRET");
const REDIRECT = defineString("BUSINESS_MAIL_GOOGLE_REDIRECT_URI", {
  default:
    "https://us-central1-savemhq.cloudfunctions.net/businessMailGoogleCallback",
});
const db = admin.firestore(),
  bucket = () => admin.storage().bucket();
const files = {
  pdf: render,
  savePdf: (path, data) =>
    bucket()
      .file(path)
      .save(data, {
        resumable: false,
        metadata: {
          contentType: "application/pdf",
          cacheControl: "private, no-store",
        },
      }),
  readPdf: async (path) => (await bucket().file(path).download())[0],
};
const service = createService(db, {
  ...files,
  configured: () => !!CLIENT_ID.value(),
});
const google = createGoogle(db, service, {
  clientId: () => CLIENT_ID.value(),
  clientSecret: () => CLIENT_SECRET.value(),
  redirectUri: () => REDIRECT.value(),
});
const oauth = require("./oauth").createOAuth(db, service, google);
const worker = createWorker(db, service, {
    ...files,
    accessToken: google.accessToken,
    send: google.send,
  }),
  scheduler = createScheduler(db, service);
exports.businessMailCommand = onCall(
  { maxInstances: 5, timeoutSeconds: 120, memory: "512MiB" },
  async (request) => {
    if (!request.auth)
      throw new HttpsError("unauthenticated", "Sign in to continue.");
    try {
      const uid = request.auth.uid;
      if (request.data?.ownerId && request.data.ownerId !== uid) {
        const owner = require("../accounting/service").id(request.data.ownerId);
        return await service.guestCommand(
          owner,
          uid,
          request.auth.token,
          request.data,
        );
      }
      await service.authorize(uid);
      if (request.data?.action === "connect") return await oauth.start(uid);
      return await service.command(uid, request.data || {});
    } catch (e) {
      if (e instanceof HttpsError) throw e;
      throw new HttpsError(
        /approval/.test(e.message)
          ? "permission-denied"
          : "failed-precondition",
        e.code ? "Unable to complete email action. Try again." : e.message,
      );
    }
  },
);
exports.businessMailGoogleCallback = onRequest(
  { secrets: [CLIENT_SECRET], maxInstances: 3, timeoutSeconds: 120 },
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("Referrer-Policy", "no-referrer");
    try {
      if (!req.query.state || !req.query.code || req.query.error)
        throw Error("Google connection was cancelled or incomplete.");
      await oauth.complete(String(req.query.state), String(req.query.code));
      res.redirect(
        303,
        "https://www.savemhq.com/accounting.html?view=Email&connected=1",
      );
    } catch (e) {
      res
        .status(400)
        .type("html")
        .send(
          '<!doctype html><meta name="viewport" content="width=device-width"><h1>Gmail was not connected</h1><p>' +
            String(
              e.code
                ? "Google connection failed. Please try again."
                : e.message,
            ).replace(
              /[&<>"']/g,
              (c) =>
                ({
                  "&": "&amp;",
                  "<": "&lt;",
                  ">": "&gt;",
                  '"': "&quot;",
                  "'": "&#39;",
                })[c],
            ) +
            '</p><a href="https://www.savemhq.com/accounting.html?view=Email">Return to email settings</a>',
        );
    }
  },
);
exports.businessMailDelivery = onDocumentWritten(
  {
    document: "businesses/{ownerUid}/mailDeliveries/{deliveryId}",
    concurrency: 5,
    secrets: [CLIENT_SECRET],
    maxInstances: 5,
    timeoutSeconds: 120,
    memory: "512MiB",
    retry: true,
  },
  async (event) => {
    const before = event.data?.before.data(),
      after = event.data?.after.data();
    if (after?.status !== "queued" || before?.status === "queued") return;
    try {
      await worker.process(event.params.ownerUid, event.params.deliveryId);
    } catch (e) {
      if (!/approval/.test(e.message)) throw e;
    }
  },
);
exports.businessMailPortalInvoice = onDocumentCreated(
  {
    document: "businesses/{ownerUid}/invoices/{invoiceId}",
    maxInstances: 5,
    timeoutSeconds: 120,
    memory: "512MiB",
    retry: true,
  },
  async (event) => {
    try {
      await scheduler.invoice(
        event.params.ownerUid,
        { type: "invoice", source: "portal", id: event.params.invoiceId },
        event.data.data().createdAt || "",
      );
    } catch (e) {
      if (!/approval|not found|voided|replaced|email address/.test(e.message))
        throw e;
    }
  },
);
exports.businessMailAccountingInvoice = onDocumentCreated(
  {
    document: "accountingBooks/{ownerUid}/documents/{documentId}",
    maxInstances: 5,
    timeoutSeconds: 120,
    memory: "512MiB",
    retry: true,
  },
  async (event) => {
    const d = event.data.data();
    if (
      d.kind !== "invoice" ||
      d.source === "portal" ||
      d.opening ||
      d.replaces ||
      d.skipAutoEmail
    )
      return;
    try {
      await scheduler.invoice(
        event.params.ownerUid,
        { type: "invoice", source: "accounting", id: event.params.documentId },
        d.createdAt || "",
      );
    } catch (e) {
      if (!/approval|not found|voided|replaced|email address/.test(e.message))
        throw e;
    }
  },
);
exports.businessMailSchedule = onSchedule(
  {
    schedule: "every 15 minutes",
    timeZone: "UTC",
    secrets: [CLIENT_SECRET],
    maxInstances: 1,
    timeoutSeconds: 540,
    memory: "512MiB",
  },
  async () => {
    await scheduler.all();
    await worker.sweep();
  },
);
