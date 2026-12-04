const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const {
  doc,
  setDoc,
  getDoc,
  getDocs,
  collection,
  updateDoc,
  deleteDoc,
  serverTimestamp,
} = require("firebase/firestore");
let env;
const owner = () =>
  env
    .authenticatedContext("owner", {
      email: "andrewpcarlson85@gmail.com",
      email_verified: true,
    })
    .firestore();
const target = (db, type = "families", id = "example", uid = "owner") =>
  doc(db, "tuitionWorkspaces", uid, type, id);
const record = (version = 1) => ({
  year: "2027-28",
  data: { name: "Synthetic family" },
  version,
  updatedAt: serverTimestamp(),
});
before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-tuition",
    firestore: {
      rules: readFileSync(resolve(__dirname, "../../firestore.rules"), "utf8"),
    },
  });
});
beforeEach(async () => env.clearFirestore());
after(async () => env?.cleanup());
test("verified owner can save families and settings, list records and update with version", async () => {
  const db = owner();
  await assertSucceeds(setDoc(target(db), record()));
  await assertSucceeds(
    getDocs(collection(db, "tuitionWorkspaces", "owner", "families")),
  );
  await assertSucceeds(setDoc(target(db), record(2)));
  await assertFails(setDoc(target(db), record(2)));
  await assertSucceeds(setDoc(target(db, "settings", "2027-28"), record()));
  await assertFails(setDoc(target(db, "settings", "wrong-year"), record()));
  await assertFails(setDoc(target(db, "unknown"), record()));
});
test("signed-out, other Desk users, other UIDs and unverified owner cannot access tuition", async () => {
  await setDoc(target(owner()), record());
  const dbs = [
    env.unauthenticatedContext().firestore(),
    env
      .authenticatedContext("other", {
        email: "other@example.test",
        email_verified: true,
      })
      .firestore(),
    env
      .authenticatedContext("owner", {
        email: "andrewpcarlson85@gmail.com",
        email_verified: false,
      })
      .firestore(),
  ];
  for (const db of dbs) {
    await assertFails(getDoc(target(db)));
    await assertFails(
      getDocs(collection(db, "tuitionWorkspaces", "owner", "families")),
    );
    await assertFails(setDoc(target(db), record(2)));
  }
  await assertFails(
    setDoc(target(owner(), "families", "example", "other"), record()),
  );
});
test("finalized plans are immutable and isolated from family updates", async () => {
  const db = owner(),
    ref = target(db, "plans");
  await assertSucceeds(
    setDoc(ref, {
      year: "2027-28",
      familyId: "example",
      data: { total: 100 },
      createdAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(getDoc(ref));
  await assertFails(updateDoc(ref, { data: { total: 0 } }));
  await assertFails(deleteDoc(ref));
  await assertSucceeds(setDoc(target(db), record()));
  assert.equal((await getDoc(ref)).data().data.total, 100);
});
test("malformed records, stale revisions, changed years and client timestamps are denied", async () => {
  const db = owner();
  await assertFails(setDoc(target(db), { ...record(), secret: "unexpected" }));
  await assertFails(
    setDoc(target(db), { ...record(), updatedAt: new Date(0) }),
  );
  await assertFails(setDoc(target(db), { ...record(), data: "bad" }));
  await assertSucceeds(setDoc(target(db), record()));
  await assertFails(setDoc(target(db), { ...record(2), year: "2028-29" }));
  await assertFails(deleteDoc(target(db)));
});
