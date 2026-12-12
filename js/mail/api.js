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
export const command = async (action, payload = {}) =>
  (await invoke({ action, payload })).data;
