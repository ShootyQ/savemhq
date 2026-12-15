"use strict";
const admin = require("firebase-admin"),
  { onCall, HttpsError } = require("firebase-functions/v2/https");
const service = require("./service").createService(admin.firestore());
exports.accountingCommand = onCall(
  { maxInstances: 10, timeoutSeconds: 120 },
  async (request) => {
    if (!request.auth)
      throw new HttpsError("unauthenticated", "Sign in to continue.");
    try {
      return await service(
        request.auth.uid,
        request.data || {},
        request.auth.token,
      );
    } catch (error) {
      if (/approval/.test(error.message))
        throw new HttpsError("permission-denied", error.message);
      if (error.code) {
        console.error("Accounting command failed", { code: error.code });
        throw new HttpsError(
          "internal",
          "Unable to save the transaction. Retry the same request.",
        );
      }
      throw new HttpsError(
        "failed-precondition",
        error.message || "Unable to save.",
      );
    }
  },
);
