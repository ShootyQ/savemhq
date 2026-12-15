import "../auth-shared.js";
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getFunctions,
  httpsCallable,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-functions.js";
const invoke = httpsCallable(
  getFunctions(getApp(), "us-central1"),
  "businessMailCommand",
);
const ownerId =
  location.pathname.endsWith("/accounting.html") &&
  new URLSearchParams(location.search).get("book");
export const command = async (action, payload = {}) =>
  (await invoke({ action, payload, ...(ownerId ? { ownerId } : {}) })).data;
