"use strict";
const { randomBytes, randomUUID } = require("node:crypto"),
  M = require("./model");
function createOAuth(db, service, google) {
  const clock = () => Date.parse(service.now());
  async function start(uid) {
    await service.authorize(uid);
    if (!google.clientId())
      throw Error(
        "Gmail sending is not configured. Complete the business-mail Google OAuth setup.",
      );
    const nonce = randomBytes(32).toString("hex"),
      ref = db.collection("businessMailOAuthStates").doc(M.hash(nonce));
    await db.runTransaction(async (tx) => {
      await service.authorize(uid, tx);
      const s = await tx.get(service.settingsRef(uid));
      tx.set(ref, {
        uid,
        settingsVersion: s.data()?.version || 0,
        used: false,
        expiresAt: clock() + 10 * 60000,
      });
    });
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    for (const [k, v] of Object.entries({
      client_id: google.clientId(),
      redirect_uri: google.redirectUri(),
      response_type: "code",
      scope: "openid email https://www.googleapis.com/auth/gmail.send",
      access_type: "offline",
      prompt: "consent select_account",
      state: nonce,
    }))
      url.searchParams.set(k, v);
    return { authorizeUrl: url.href };
  }
  async function complete(nonce, code) {
    if (
      !/^[a-f0-9]{64}$/.test(nonce) ||
      typeof code !== "string" ||
      !code ||
      code.length > 4096
    )
      throw Error("Invalid Google connection response.");
    const ref = db.collection("businessMailOAuthStates").doc(M.hash(nonce));
    let state;
    await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      state = s.data();
      if (!state || state.used || state.expiresAt < clock())
        throw Error("This Google connection link expired. Start again.");
      await service.authorize(state.uid, tx);
      const cfg = await tx.get(service.settingsRef(state.uid));
      if ((cfg.data()?.version || 0) !== state.settingsVersion)
        throw Error("Email settings changed. Start the connection again.");
      tx.set(ref, { ...state, used: true });
    });
    const uid = state.uid,
      result = await google.authorizeCode(code),
      connectionId = randomUUID();
    await db.runTransaction(async (tx) => {
      await service.authorize(uid, tx);
      const s = await tx.get(service.settingsRef(uid)),
        business = await tx.get(
          db
            .collection("businesses")
            .doc(uid)
            .collection("settings")
            .doc("profile"),
        ),
        old = {
          ...M.defaults(),
          timezone: business.data()?.timezone || "America/Chicago",
          ...s.data(),
        };
      if (old.version !== state.settingsVersion)
        throw Error("Email settings changed. Reconnect from Settings.");
      tx.set(service.secretRef(uid), {
        connectionId,
        refresh_token: result.tokens.refresh_token,
        access_token: result.tokens.access_token,
        expiresAt: clock() + result.tokens.expires_in * 1000,
      });
      tx.set(service.settingsRef(uid), {
        ...old,
        connected: true,
        sender: result.sender,
        connectionId,
        reconnectRequired: false,
        autoInvoices: false,
        monthly: false,
        reminders: false,
        version: old.version + 1,
        updatedAt: service.now(),
      });
    });
    return { sender: result.sender };
  }
  return { start, complete };
}
module.exports = { createOAuth };
