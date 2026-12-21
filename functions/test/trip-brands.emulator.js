const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { initializeTestEnvironment, assertFails, assertSucceeds } = require("@firebase/rules-unit-testing");
const { doc, setDoc, getDoc, serverTimestamp } = require("firebase/firestore");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
let env;
const tripId = "demo-trip",
  gameId = "car-brand-collector";
const record = (brandIds) => ({ gameId, tripId, brandIds, updatedAt: serverTimestamp() });
const board = (db, trip = tripId) => doc(db, "roadTrips", trip, "games", gameId);
const player = (id) => env.authenticatedContext(id, { email: id + "@example.test" }).firestore();
before(async () => {
  env = await initializeTestEnvironment({
    projectId: "demo-trip-brands",
    firestore: { rules: readFileSync(resolve(__dirname, "../../firestore.rules"), "utf8") },
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const person of ["andy", "savannah", "observer"]) {
      await setDoc(doc(ctx.firestore(), "loginApprovals", person), {
        person,
        status: "approved",
        accessSections: ["road-trip"],
      });
    }
  });
});
after(async () => env?.cleanup());
test("public viewing, player-only writes, strict catalog and trip isolation", async () => {
  const guest = board(env.unauthenticatedContext().firestore());
  const db = player("andy");
  const ref = board(db);
  const { brands } = await import("../../js/trip-brand-catalog.js");
  const ids = brands.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length);
  await assertSucceeds(setDoc(ref, record(ids)));
  assert.deepEqual((await assertSucceeds(getDoc(guest))).data().brandIds, ids);
  await assertFails(setDoc(guest, record([])));
  await assertFails(setDoc(board(player("observer")), record([])));
  await assertFails(setDoc(board(player("unknown")), record([])));
  await assertFails(setDoc(board(db, "other"), record([])));
  await assertFails(setDoc(ref, record(["ford", "ford"])));
  await assertFails(setDoc(ref, record(["unknown"])));
  await assertFails(setDoc(ref, { ...record([]), models: [] }));
  await assertFails(setDoc(ref, { ...record([]), updatedAt: null }));
  await assertSucceeds(setDoc(board(player("savannah")), record([])));
});
