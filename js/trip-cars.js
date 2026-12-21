import { initHeaderAuth, hasSectionAccess, getPersonFromEmail } from "./auth-shared.js";
import { mountSiteHeader } from "./header-component.js";
import { initHeaderShell } from "./header-shell.js";
import { brands, matchingBrands } from "./trip-brand-catalog.js";
import { setBrand, watchBrands } from "./trip-brand-store.js";

mountSiteHeader({
  brandHref: "index.html",
  navLinks: [{ label: "Trip home", href: "carlsons-road-trip.html" }],
});
initHeaderShell();
const $ = (id) => document.getElementById(id);
const garage = $("garage"),
  search = $("brand-search"),
  notice = $("hunt-feedback");
const byId = new Map(brands.map((b) => [b.id, b]));
const rare = brands.filter((b) => b.rare);
let found = new Set(),
  allowed = false,
  loaded = false,
  filter = "all",
  timer,
  unsubscribe;
const pending = new Set();
$("total").textContent = "/ " + brands.length;
$("hunt-progress").max = brands.length;
garage.innerHTML = brands
  .map(
    (b) =>
      `<button disabled class="make" data-id="${b.id}"><span>${b.rare ? "<small>★ Rare</small>" : ""}${b.name}</span></button>`,
  )
  .join("");

function render() {
  const n = found.size,
    rareCount = rare.filter((b) => found.has(b.id)).length;
  const canEdit = loaded && allowed && navigator.onLine;
  const filters = {
    all: () => true,
    missing: (b) => !found.has(b.id),
    found: (b) => found.has(b.id),
    rare: (b) => b.rare,
  };
  const visible = new Set(
    matchingBrands(search.value)
      .filter(filters[filter])
      .map((b) => b.id),
  );
  for (const card of garage.children) {
    const { id } = card.dataset;
    card.hidden = !visible.has(id);
    card.disabled = !canEdit || pending.has(id);
    card.setAttribute("aria-pressed", String(found.has(id)));
    card.setAttribute("aria-busy", String(pending.has(id)));
  }
  $("result-count").textContent = visible.size + " shown";
  $("empty").hidden = visible.size > 0;
  $("board-status").textContent = !navigator.onLine
    ? "Offline · Reconnect to save"
    : !loaded
      ? "Connecting to the family collection…"
      : pending.size
        ? "Saving…"
        : allowed
          ? "Tap a brand to collect it. Tap again to review removal."
          : "Live family collection · View only";
  if (!loaded) return;
  $("count").textContent = n;
  $("hunt-progress").value = n;
  $("goal").textContent = n === brands.length ? "Collection complete!" : brands.length - n + " left";
  $("rare-count").textContent = `★ Rare finds · ${rareCount} / ${rare.length}`;
  const last = byId.get([...found].at(-1));
  $("last-find").textContent = last ? "Latest · " + last.name : "";
  const badges = [
    [1, "First sighting", n >= 1],
    [10, "Cruising", n >= 10],
    [Math.ceil(brands.length / 2), "Halfway", n >= Math.ceil(brands.length / 2)],
    ["★", "Rare find", rareCount > 0],
    ["5★", "Eagle eye", rareCount >= 5],
    [brands.length, "Full garage", n === brands.length],
  ];
  $("stamps").innerHTML = badges
    .map(
      ([label, title, earned]) =>
        `<div class="${earned ? "earned" : ""}"><b>${label}</b>${title}${earned ? " ✓" : ""}</div>`,
    )
    .join("");
}

function notify(text, undo) {
  clearTimeout(timer);
  notice.querySelector("span").textContent = text;
  const button = notice.querySelector("button");
  button.hidden = !undo;
  button.onclick = undo || null;
  notice.hidden = false;
  timer = setTimeout(() => (notice.hidden = true), 7000);
}
async function save(brand, collect) {
  if (!loaded || !allowed || !navigator.onLine || pending.has(brand.id)) return;
  pending.add(brand.id);
  notice.hidden = true;
  render();
  try {
    const changed = await setBrand(brand.id, collect);
    if (!changed) notify(brand.name + " already updated.");
    else
      notify(brand.name + (collect ? (brand.rare ? " · Rare find!" : " collected!") : " removed."), () =>
        save(brand, !collect),
      );
  } catch (error) {
    notify(
      error.code === "permission-denied"
        ? "Couldn’t save. Check your trip access and game permissions."
        : "Couldn’t save. Check your connection and retry.",
    );
  } finally {
    pending.delete(brand.id);
    render();
  }
}
garage.onclick = (e) => {
  const brand = byId.get(e.target.closest("button")?.dataset.id);
  if (!brand) return;
  const collect = !found.has(brand.id);
  if (collect || confirm("Remove " + brand.name + " from the family collection?")) save(brand, collect);
};
function select(value) {
  filter = value;
  for (const button of $("brand-filters").children)
    button.setAttribute("aria-pressed", String(button.dataset.filter === value));
  render();
}
$("brand-filters").onclick = (e) => {
  if (e.target.dataset.filter) select(e.target.dataset.filter);
};
$("empty").querySelector("button").onclick = () => {
  search.value = "";
  select("all");
};
search.oninput = render;
initHeaderAuth({
  onStateChange: (state) => {
    const email = state.user?.email;
    allowed =
      !!state.user &&
      hasSectionAccess({ ...state, userEmail: email }, "road-trip") &&
      (state.isAdmin || ["andy", "savannah"].includes(getPersonFromEmail(email) || state.approvalPerson));
    render();
  },
});
function connect() {
  unsubscribe?.();
  unsubscribe = watchBrands(
    (ids) => {
      found = new Set(ids);
      loaded = true;
      render();
    },
    () => {
      loaded = false;
      render();
      $("board-status").textContent = "Board unavailable. Retrying…";
      setTimeout(connect, 5000);
    },
  );
}
window.addEventListener("online", render);
window.addEventListener("offline", render);
render();
connect();
