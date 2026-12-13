"use strict";
const admin = require("firebase-admin");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret, defineString } = require("firebase-functions/params");
const { createService } = require("./service");
const { createProvider } = require("./provider");
const KEY = defineSecret("OPENAI_API_KEY");
const MODEL = defineString("BUSINESS_ESTIMATE_AI_MODEL", {
  default: "gpt-5.4-mini",
});
exports.businessEstimateAi = onCall(
  {
    secrets: [KEY],
    timeoutSeconds: 180,
    maxInstances: 10,
    concurrency: 1,
    memory: "512MiB",
  },
  async (request) => {
    if (!request.auth)
      throw new HttpsError("unauthenticated", "Sign in to continue");
    try {
      const provider = createProvider({
        key: () => KEY.value(),
        model: MODEL.value(),
      });
      return await createService(admin.firestore(), provider)(
        request.auth.uid,
        request.data || {},
      );
    } catch (error) {
      if (/approval/.test(error.message))
        throw new HttpsError("permission-denied", error.message);
      if (error.code)
        throw new HttpsError(
          "unavailable",
          "Unable to confirm the request. Check its status before starting another generation.",
        );
      throw new HttpsError(
        "failed-precondition",
        error.message || "Unable to draft estimate",
      );
    }
  },
);
