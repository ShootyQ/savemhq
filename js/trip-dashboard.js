import {
  subscribeToAlphabetGame,
  subscribeToKidsSaidItBingo,
  subscribeToScavengerHunt,
  subscribeToSharedStatesGame,
} from "./road-trip-games-shared.js?v=atlas";
import { watchBrands } from "./trip-brand-store.js";
import { brands } from "./trip-brand-catalog.js";
import { tripDay } from "./trip-journal.js";
const $ = (id) => document.getElementById(id);

export function dashboard(archive) {
  if (archive) return;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const { year, month, day } = Object.fromEntries(today.map((p) => [p.type, p.value]));
  const number = 1 + (Date.UTC(year, month - 1, day) - Date.UTC(2026, 11, 20)) / 86400000;
  $("trip-tagline").textContent = number > 0 ? "Day " + number + " · On the road" : "Departing December 20";
  function score(id, listen, format) {
    listen({
      onData: (s) => ($(id).textContent = format(s || {})),
      onError: () => ($(id).textContent = "Unavailable"),
    });
  }
  score("dash-plates", subscribeToSharedStatesGame, (s) => {
    const n = s.uniqueStateCount || 0;
    $("dash-progress").value = n;
    return n + " / 51 · " + (51 - n) + " left";
  });
  watchBrands(
    (ids) => {
      $("dash-car-progress").max = brands.length;
      $("dash-car-progress").value = ids.length;
      $("dash-cars").textContent = ids.length + " / " + brands.length + " · " + (brands.length - ids.length) + " left";
    },
    () => ($("dash-cars").textContent = "Unavailable"),
  );
  const wins = (s) => (s.andyWins || 0) + " – " + (s.savannahWins || 0);
  score("dash-bingo", subscribeToKidsSaidItBingo, wins);
  score("dash-alphabet", subscribeToAlphabetGame, wins);
  score(
    "dash-hunt",
    subscribeToScavengerHunt,
    (s) => (s.andyFoundCount || 0) + " – " + (s.savannahFoundCount || 0),
  );
}

export function latest(events) {
  const card = $("dash-latest");
  if (!card) return;
  const event = events[0];
  $("dash-count").textContent =
    events.length + " memories · " + events.reduce((n, e) => n + e.photoUrls.length, 0) + " photos";
  $("dash-caption").textContent = event?.content || "Waiting for our first memory";
  const img = card.querySelector("img");
  img.hidden = !event?.photoUrl;
  if (event?.photoUrl) img.src = event.photoUrl;
}

export function journey(map, popup) {
  const expand = $("expand-route"),
    play = $("play-route"),
    day = $("route-day");
  let pins = [],
    index = -1,
    timer,
    marker;
  function stop() {
    clearTimeout(timer);
    timer = null;
    play.textContent = "▶ Play";
  }
  function clear() {
    stop();
    marker?.remove();
    index = -1;
    $("route-position").textContent = pins.length + " stops";
    for (const b of $("route-controls").querySelectorAll("button:not(#expand-route)"))
      b.disabled = !pins.length;
  }
  function show(n) {
    if (!pins.length) return;
    marker?.remove();
    index = (n + pins.length) % pins.length;
    const event = pins[index],
      point = [event.lat, event.lng];
    map.setView(point, Math.max(9, map.getZoom()), { animate: false });
    marker = window.L.circleMarker(point, { radius: 26, color: "#cf5924", weight: 4 }).addTo(map);
    marker
      .bindPopup('<div class="journal-popup">' + popup(event) + "</div>", { maxWidth: 240, autoPan: true })
      .openPopup();
    $("route-position").textContent = index + 1 + " / " + pins.length;
  }
  function step() {
    show(index + 1);
    if (index === pins.length - 1) return stop();
    play.textContent = "Pause";
    timer = setTimeout(step, 4000);
  }
  play.onclick = () => {
    if (timer) return stop();
    if (index === pins.length - 1) index = -1;
    step();
  };
  $("prev-stop").onclick = () => {
    stop();
    show(index < 0 ? -1 : index - 1);
  };
  $("next-stop").onclick = () => {
    stop();
    show(index + 1);
  };
  function fullscreen(on) {
    document.body.classList.toggle("atlas-full", on);
    expand.textContent = on ? "Exit" : "Full map";
    map.invalidateSize();
    if (!on) stop();
  }
  expand.onclick = () => fullscreen(!document.body.classList.contains("atlas-full"));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") fullscreen(false);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
  });
  map.on("dragstart", stop);
  day.onchange = () => {
    $("trip-date").value = day.value;
    $("trip-date").dispatchEvent(new Event("change"));
  };
  $("trip-feed-list").addEventListener("click", (e) => {
    const id = e.target.closest("[data-stop]")?.dataset.stop;
    if (!id) return;
    const pos = pins.findIndex((item) => item.id === id);
    if (pos < 0) return;
    stop();
    document.querySelector('.journal-nav a[href="#trip-map-section"]').click();
    show(pos);
  });
  return (events, all) => {
    pins = events.filter((e) => Number.isFinite(e.lat) && Number.isFinite(e.lng)).reverse();
    clear();
    const days = Array.from(new Set(all.map((e) => tripDay(e.createdAt)).filter(Boolean)));
    const chosen = $("trip-date").value;
    if (chosen && !days.includes(chosen)) days.push(chosen);
    day.replaceChildren(new Option("All days", ""), ...days.sort().map((d) => new Option(d, d)));
    day.value = chosen;
  };
}
