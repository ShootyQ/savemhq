import { auth, db, ADMIN_EMAIL } from "../auth-shared.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
export { auth };
const M = window.MCATuition;
export const session = (user) =>
  Boolean(user?.email === ADMIN_EMAIL && user.emailVerified);
function ref(type, id) {
  if (!session(auth.currentUser))
    throw Error("This workspace is private to the verified Desk owner.");
  return doc(db, "tuitionWorkspaces", auth.currentUser.uid, type, id);
}
export async function load(year) {
  const config = await getDoc(ref("settings", year));
  const records = await getDocs(
    collection(db, "tuitionWorkspaces", auth.currentUser.uid, "families"),
  );
  return {
    config: config.exists() ? config.data() : null,
    families: records.docs
      .map((d) => ({ ...d.data(), id: d.id }))
      .filter((f) => f.year === year),
  };
}
export async function save(type, id, payload, version = 0) {
  const target = ref(type, id);
  await runTransaction(db, async (tx) => {
    const old = await tx.get(target);
    if ((old.exists() ? old.data().version : 0) !== version)
      throw Error("This record changed in another tab. Reload before saving.");
    tx.set(target, {
      ...payload,
      version: version + 1,
      updatedAt: serverTimestamp(),
    });
  });
  return version + 1;
}
export async function saveFamily(family, config) {
  M.calculate(family, config);
  return save(
    "families",
    family.id,
    { year: config.year, data: M.normalizeFamily(family) },
    family.version || 0,
  );
}
export async function saveSettings(config, version) {
  M.settings(config);
  return save(
    "settings",
    config.year,
    { year: config.year, data: config },
    version,
  );
}
export async function finalize(family, config) {
  const id = crypto.randomUUID(),
    data = M.plan(family, config);
  const batch = writeBatch(db);
  batch.set(ref("plans", id), {
    year: config.year,
    familyId: family.id,
    data,
    createdAt: serverTimestamp(),
  });
  await batch.commit();
  return { id, data };
}
export async function plans(familyId) {
  const snapshot = await getDocs(
    collection(db, "tuitionWorkspaces", auth.currentUser.uid, "plans"),
  );
  return snapshot.docs
    .map((d) => ({ ...d.data(), id: d.id }))
    .filter((p) => p.familyId === familyId)
    .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
}
export async function importFamilies(families, config, ids) {
  if (families.length > 400)
    throw Error("Import at most 400 families at a time.");
  const batch = writeBatch(db);
  families.forEach((f, i) => {
    M.calculate(f, config);
    const id = ids[i];
    batch.set(ref("families", id), {
      year: config.year,
      data: { ...M.normalizeFamily(f), id },
      version: 1,
      updatedAt: serverTimestamp(),
    });
  });
  await batch.commit();
}
