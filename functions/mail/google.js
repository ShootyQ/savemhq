"use strict";
const M = require("./model");
function createGoogle(
  db,
  service,
  { clientId, clientSecret, redirectUri, fetcher = fetch },
) {
  async function json(url, options) {
    let response;
    try {
      response = await fetcher(url, {
        ...options,
        signal: AbortSignal.timeout(25000),
      });
    } catch {
      const e = Error("Google could not be reached.");
      e.retryable = true;
      e.rejected = true;
      throw e;
    }
    const value = await response.json().catch(() => ({}));
    if (!response.ok) {
      const e = Error("Google authorization failed. Reconnect Gmail.");
      e.reconnect = response.status === 400 || response.status === 401;
      e.rejected = true;
      e.retryable = response.status === 429 || response.status >= 500;
      throw e;
    }
    return value;
  }
  const exchange = (body) =>
    json("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        ...body,
        client_id: clientId(),
        client_secret: clientSecret(),
      }),
    });
  async function accessToken(uid, connectionId) {
    await service.authorize(uid);
    const ref = service.secretRef(uid),
      s = await ref.get(),
      token = s.data();
    if (!token?.refresh_token || token.connectionId !== connectionId) {
      const e = Error("Reconnect Gmail before sending.");
      e.reconnect = true;
      throw e;
    }
    if (token.expiresAt > Date.parse(service.now()) + 60000)
      return token.access_token;
    const fresh = await exchange({
      grant_type: "refresh_token",
      refresh_token: token.refresh_token,
    });
    await db.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (current.data()?.connectionId !== connectionId)
        throw Error("Gmail connection changed.");
      tx.set(ref, {
        ...current.data(),
        access_token: fresh.access_token,
        expiresAt: Date.parse(service.now()) + fresh.expires_in * 1000,
      });
    });
    return fresh.access_token;
  }
  async function authorizeCode(code) {
    const t = await exchange({
      code,
      redirect_uri: redirectUri(),
      grant_type: "authorization_code",
    });
    if (
      !t.refresh_token ||
      !String(t.scope || "")
        .split(" ")
        .includes("https://www.googleapis.com/auth/gmail.send")
    )
      throw Error(
        "Google did not grant offline Gmail sending. Reconnect and allow sending.",
      );
    const user = await json(
      "https://openidconnect.googleapis.com/v1/userinfo",
      { headers: { Authorization: "Bearer " + t.access_token } },
    );
    if (user.email_verified !== true)
      throw Error("Google email must be verified.");
    return { tokens: t, sender: M.email(user.email) };
  }
  async function send(token, raw) {
    let response;
    try {
      response = await fetcher(
        "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ raw }),
          signal: AbortSignal.timeout(25000),
        },
      );
    } catch {
      throw Error("Gmail did not return a confirmed result.");
    }
    if (!response.ok) {
      const e = Error(
        `Gmail rejected the message (${response.status}). Check sending limits and account permissions.`,
      );
      e.rejected = response.status < 500;
      e.retryable = response.status === 429;
      e.reconnect = response.status === 401;
      throw e;
    }
    return response.json();
  }
  return { accessToken, authorizeCode, send, clientId, redirectUri };
}
module.exports = { createGoogle };
