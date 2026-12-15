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
export const book = new URLSearchParams(location.search).get("book");
export const guest = () => book && auth.currentUser?.uid !== book;
export async function links() {
  const rows = await getDocs(
    collection(db, "bookLinks", auth.currentUser.uid, "books"),
  );
  return rows.docs
    .map((d) => ({ ...d.data(), id: d.id }))
    .filter((x) => x.active);
}

export async function command(input) {
  return (
    await httpsCallable(
      functions,
      "accountingCommand",
    )({ ...input, ...(guest() ? { ownerId: book } : {}) })
  ).data;
}
export async function businessCommand(input) {
  if (guest()) throw Error("Only the owner edits portal contacts.");
  return (await httpsCallable(functions, "businessCommand")(input)).data;
}
export async function list(type, shared = false) {
  if (!auth.currentUser) throw Error("Sign in to continue.");
  if (shared && guest())
    return type === "clients"
      ? (await command({ action: "contacts", requestId: crypto.randomUUID() }))
          .clients
      : [];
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
          book || auth.currentUser.uid,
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
  if (guest()) {
    let unsubscribe,
      stopped = false;
    const join = async () => {
      if (new URLSearchParams(location.search).has("join")) {
        await command({
          action: "acceptInvite",
          requestId: crypto.randomUUID(),
        });
        const url = new URL(location.href);
        url.searchParams.delete("join");
        history.replaceState(null, "", url);
      }
      if (stopped) return;
      let version;
      unsubscribe = onSnapshot(
        doc(db, "accountingBooks", book, "members", "guest"),
        (snap) => {
          const m = snap.data();
          if (version && version !== m?.version) callback(false);
          version = m?.version;
          callback(m?.active && m.uid === uid);
        },
        () => callback(false),
      );
    };
    join().catch(() => {
      if (!stopped) callback(false);
    });
    return () => {
      stopped = true;
      unsubscribe?.();
    };
  }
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
