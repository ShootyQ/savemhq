import {
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db } from "./auth-shared.js";
import { ROAD_TRIP_ID, ROAD_TRIP_IS_ARCHIVED } from "./road-trip-shared.js?v=journal2";
import { brands } from "./trip-brand-catalog.js";

const gameId = "car-brand-collector";
const board = doc(db, "roadTrips", ROAD_TRIP_ID, "games", gameId);
const valid = new Set(brands.map((brand) => brand.id));
export const brandGame = {
  id: gameId,
  title: "Car Brand Collector",
  href: "carlsons-road-trip-cars.html",
  badge: "Family collection",
  isLive: true,
  description: "Collect brands sold in the U.S. together and earn badges for rare finds.",
};

export function watchBrands(onData, onError) {
  if (ROAD_TRIP_IS_ARCHIVED) return;
  return onSnapshot(
    board,
    (snapshot) => {
      const ids = snapshot.data()?.brandIds || [];
      onData(ids.filter((id) => valid.has(id)));
    },
    onError,
  );
}

export function setBrand(id, found) {
  if (ROAD_TRIP_IS_ARCHIVED || !valid.has(id) || typeof found !== "boolean") throw new Error("Invalid brand");
  return runTransaction(db, async (tx) => {
    const snapshot = await tx.get(board);
    const ids = snapshot.data()?.brandIds || [];
    if (ids.includes(id) === found) return false;
    tx.set(board, {
      tripId: ROAD_TRIP_ID,
      gameId,
      brandIds: found ? [...ids, id] : ids.filter((other) => other !== id),
      updatedAt: serverTimestamp(),
    });
    return true;
  });
}
