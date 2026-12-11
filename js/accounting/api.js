import { auth, db } from "../auth-shared.js";
import { getApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getFunctions,
  httpsCallable,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-functions.js";
import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  orderBy,
  limit,
  startAfter,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
const functions = getFunctions(getApp(), "us-central1");
export { auth };
export async function command(input) {
  return (await httpsCallable(functions, "accountingCommand")(input)).data;
}
export async function businessCommand(input) {
  return (await httpsCallable(functions, "businessCommand")(input)).data;
}
export async function list(type, shared = false) {
  if (!auth.currentUser) throw Error("Sign in to continue.");
  const records = [];
  let cursor;
  do {
    const constraints = [orderBy("__name__"), limit(100)];
    if (cursor) constraints.push(startAfter(cursor));
    const page = await getDocs(
      query(
        collection(
          db,
          shared ? "businesses" : "accountingBooks",
          auth.currentUser.uid,
          type,
        ),
        ...constraints,
      ),
    );
    records.push(...page.docs.map((s) => ({ ...s.data(), id: s.id })));
    cursor = page.size === 100 ? page.docs.at(-1) : null;
  } while (cursor);
  return records;
}
export function watchAccess(uid, callback) {
  return onSnapshot(
    doc(db, "loginApprovals", uid),
    (snap) => {
      const p = snap.data();
      callback(
        p?.status === "approved" && p.accessSections?.includes("business"),
      );
    },
    () => callback(false),
  );
}
