import {
  auth,
  db,
  ensureApprovalRecord,
  isWorkroomOwner,
} from "./auth-shared.js";
import {
  onAuthStateChanged,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  addDoc,
  serverTimestamp,
  runTransaction,
  updateDoc,
  collection,
  doc,
  onSnapshot,
  query,
  where,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { mountRoom, route, preference } from "./room-shell.js?v=checklist-2";

const entry = document.querySelector("#entry-status");
const page = entry
  ? "entry"
  : document.querySelector("#workroom-control")
    ? "Workroom"
    : document.body.classList.contains("accounting-portal")
      ? "Accounting"
      : "Business";
const host = document.querySelector("#app, #workroom-control");
const params = new URLSearchParams(location.search);
if (!entry) {
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "savemroom.css";
  document.head.append(css);
} else {
  document.querySelector("#login").onclick = () =>
    signInWithPopup(auth, new GoogleAuthProvider()).catch(
      (error) => (entry.textContent = error.message),
    );
  document.querySelector("#switch").onclick = () => signOut(auth);
}

// Attach only after the underlying app has finished its own permission checks.
let release = () => {};
onAuthStateChanged(auth, async (user) => {
  release();
  let gone = false,
    dispose = () => {},
    unwatch = () => {};
  release = () => {
    gone = true;
    unwatch();
    dispose();
  };
  if (entry) {
    document.querySelector("#login").hidden = !!user;
    document.querySelector("#switch").hidden = !user;
    entry.textContent = user
      ? "Opening your workspace…"
      : "Sign in to open your workspace.";
  }
  if (!user) return;
  const uid = user.uid;
  if (entry) {
    try {
      await ensureApprovalRecord(user);
    } catch {
      entry.textContent = "Unable to check your access. Refresh to try again.";
      return;
    }
    if (gone) return;
  }
  let previousAccess;
  function configure(snapshot) {
    if (gone) return;
    const record = snapshot?.data();
    const sections =
      record?.status === "approved" && Array.isArray(record.accessSections)
        ? record.accessSections
        : [];
    const desk = isWorkroomOwner(user) || sections.includes("desk");
    const business = sections.includes("business");
    const apps = [
      ...(desk ? ["Workroom"] : []),
      ...(business ? ["Business", "Accounting"] : []),
    ];
    const access = apps.join(",");
    if (previousAccess === access) return;
    previousAccess = access;
    dispose();
    dispose = () => {};
    if (entry) {
      if (!apps.length) {
        entry.textContent =
          "No workspace is available. Check your account or contact your administrator.";
        return;
      }
      const landing = preference(uid, "landing");
      location.replace(route(apps.includes(landing) ? landing : apps[0]));
      return;
    }
    if (!apps.includes(page)) {
      if (page === "Workroom" && !desk) {
        host.classList.add("hidden");
        document.querySelector("#workroom-gate").classList.remove("hidden");
        document.querySelector("#workroom-gate-message").textContent =
          "Workroom access is unavailable. Refresh to check again.";
      }
      return;
    }
    let stop;
    function sync() {
      if (host.hidden || host.classList.contains("hidden")) {
        stop?.();
        stop = null;
      } else if (!stop) {
        stop = mountRoom({
          page,
          user,
          apps,
          params,
          watch: dataSource(uid),
          actions: plannerActions(uid),
        });
      }
    }
    const observer = new MutationObserver(sync);
    observer.observe(host, {
      attributes: true,
      attributeFilter: ["hidden", "class"],
    });
    dispose = () => {
      observer.disconnect();
      stop?.();
    };
    sync();
  }
  unwatch = onSnapshot(doc(db, "loginApprovals", uid), configure, () =>
    configure(null),
  );
});

function dataSource(uid) {
  return (name, receive, fail) => {
    const single = {
      google: ["workroomSummaries", uid],
      ai: ["businessFeatureSettings", uid],
      platform: ["businessAiConfig", "platform"],
      books: ["accountingBooks", uid, "settings", "profile"],
    }[name];
    if (single)
      return onSnapshot(
        doc(db, ...single),
        (s) => receive(s.data() || {}),
        fail,
      );
    const root = ["tasks", "calendarEvents"].includes(name)
      ? "workrooms"
      : ["documents", "history", "vendors"].includes(name)
        ? "accountingBooks"
        : "businesses";
    const ref = collection(
      db,
      root,
      uid,
      name === "history" ? "documents" : name,
    );
    const source =
      name === "documents" ? query(ref, where("balanceCents", ">", 0)) : ref;
    return onSnapshot(
      source,
      (snap) => receive(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
      fail,
    );
  };
}

function plannerActions(uid) {
  function assertSession() {
    if (auth.currentUser?.uid !== uid)
      throw Error("Your account changed. Reload this page.");
  }
  return {
    async toggleJobTask(task) {
      assertSession();
      const done = task.status !== "done";
      await updateDoc(doc(db, "workrooms", uid, "tasks", task.id), {
        status: done ? "done" : "next",
        completedAt: done ? serverTimestamp() : null,
        updatedAt: serverTimestamp(),
      });
    },
    async addTask(job, title) {
      assertSession();
      await addDoc(collection(db, "workrooms", uid, "tasks"), {
        title,
        projectId: job.id,
        source: "room-job",
        priority: "medium",
        status: "next",
        dueDate: null,
        completedAt: null,
        notes: job.title.slice(0, 1000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    },
    async move(event, date, start, end) {
      assertSession();
      const v = event.record;
      if (event.type === "Visit") {
        const { command } = await import("./business/api.js");
        assertSession();
        return command({
          action: "save",
          collection: "visits",
          id: v.id,
          requestId: crypto.randomUUID(),
          payload: {
            jobId: v.jobId,
            version: v.version || 0,
            notes: v.notes || "",
            workerIds: v.workerIds || [],
            date,
            start,
            end,
          },
        });
      }
      if (event.type !== "Personal")
        throw Error("Open the source calendar to change this event.");
      const ref = doc(db, "workrooms", uid, "calendarEvents", v.id);
      await runTransaction(db, async (tx) => {
        const old = (await tx.get(ref)).data();
        if (
          !old ||
          ["date", "time", "endTime", "allDay"].some((k) => old[k] !== v[k])
        )
          throw Error("The event changed. Close this window and try again.");
        tx.update(ref, {
          date,
          time: start || null,
          endTime: end || null,
          updatedAt: serverTimestamp(),
        });
      });
    },
  };
}
