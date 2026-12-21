import { initHeaderAuth, hasSectionAccess } from "./auth-shared.js";
import { mountSiteHeader } from "./header-component.js";
import { initHeaderShell } from "./header-shell.js";
import { ROAD_TRIP_ID } from "./road-trip-shared.js?v=journal2";
import {
  isRoadTripPlayer,
  subscribeToSharedStatesGame,
  setSharedState,
} from "./road-trip-games-shared.js?v=atlas";
import { shapes } from "./trip-shapes.js";
import { awards, milestones } from "./trip-progress.js";

mountSiteHeader({
  brandHref: "index.html",
  navLinks: [{ label: "Trip home", href: "carlsons-road-trip.html" }],
});
initHeaderShell();
const $ = (id) => document.getElementById(id);
const small = "VT NH MA RI CT NJ DE MD DC".split(" ");
const regions = {
  Northeast: "CT ME MA NH RI VT NJ NY PA",
  Midwest: "IN IL MI OH WI IA KS MN MO NE ND SD",
  South: "DE DC FL GA MD NC SC VA WV AL KY MS TN AR LA OK TX",
  West: "AZ CO ID NM MT UT NV WY AK CA HI OR WA",
};
const names = new Map(shapes.map(([name, code]) => [code, name]));
const recentKey = "trip-hunt-recent-" + ROAD_TRIP_ID;
let claims,
  filter = "all",
  allowed = false,
  live = false,
  pending = false,
  retry,
  timer,
  undo,
  recent = [];
try {
  const data = JSON.parse(localStorage.getItem(recentKey));
  if (Array.isArray(data)) recent = data.filter((s) => shapes.some(([name]) => name === s));
} catch {}
const viewport = $("hunt-viewport"),
  svg = $("hunt-map"),
  rack = $("plate-rack");
svg.innerHTML = shapes
  .map(
    ([name, code, x, y, d]) => `
  <g data-plate="${code}"><title>${name}</title><path d="${d}"></path>
  ${small.includes(code) ? "" : `<text x="${code === "MI" ? 688 : x}" y="${code === "MI" ? 199 : y}">${code}</text>`}
  </g>`,
  )
  .join("");
$("insets").innerHTML = small
  .map((code) => `<button data-plate="${code}" aria-label="${names.get(code)}">${code}</button>`)
  .join("");
rack.innerHTML = shapes
  .map(([name, code]) => `<button data-plate="${code}"><strong>${code}</strong><span>${name}</span></button>`)
  .join("");
let scale = 1;
$("zoom").onclick = (e) => {
  if (!e.target.matches("button")) return;
  scale =
    e.target.textContent === "Fit"
      ? 1
      : Math.min(4, Math.max(1, scale + (e.target.textContent === "+" ? 1 : -1)));
  svg.style.width = scale * 100 + "%";
};
const controls = [...document.querySelectorAll("[data-plate]")];
function render() {
  const total = claims?.size ?? 0;
  const ready = live && allowed && !pending && navigator.onLine;
  const q = $("find-state").value.trim().toLowerCase().replaceAll(".", "");
  const matches = new Set(
    shapes
      .filter(([name, code]) => {
        const text = name.toLowerCase().includes(q) || code.toLowerCase() === q;
        return text && (filter === "all" || claims?.has(name) === (filter === "found"));
      })
      .map((row) => row[1]),
  );
  for (const el of controls) {
    const code = el.dataset.plate,
      name = names.get(code),
      found = claims?.has(name) ?? false;
    const match = matches.has(code);
    el.classList.toggle("collected", found);
    el.classList.toggle("newest", found && recent[0] === name);
    el.classList.toggle("dimmed", !match);
    if (el.matches("button")) {
      el.disabled = !match || !ready;
      el.setAttribute("aria-pressed", String(found));
      if (el.parentNode === rack) el.hidden = !match;
    } else el.classList.toggle("can-edit", ready && match);
  }
  $("results").textContent = matches.size ? matches.size + " shown" : "No matches";
  $("hunt-status").textContent = pending
    ? "Saving…"
    : !navigator.onLine
      ? "Offline · Reconnect to update plates"
      : !live
        ? "Waiting for the family board…"
        : allowed
          ? "Tap to collect. Select a found plate to review removal."
          : "Live family board · View only";
  if (!claims) return;
  $("found-count").textContent = total;
  $("hunt-progress").value = total;
  const next = milestones.find(([n]) => n > total);
  $("goal").textContent = next ? `${51 - total} left · Next goal ${next[0]}` : "All 51 collected!";
  $("recent-plates").textContent = recent.length ? "Recent finds · " + recent.join("  /  ") : "";
  $("regions").innerHTML = Object.entries(regions)
    .map(([title, codes]) => {
      const all = codes.split(" "),
        found = all.filter((code) => claims.has(names.get(code))).length;
      return `<div>${title} <b>${found} / ${all.length}</b><progress aria-label="${title}" value="${found}" max="${all.length}"></progress></div>`;
    })
    .join("");
  $("stamps").innerHTML = awards([...claims])
    .map(
      (a) =>
        `<div class="${a.earned ? "earned" : ""}"><b>${a.label}</b>${a.title}${a.earned ? " ✓" : ""}</div>`,
    )
    .join("");
}

const notice = $("hunt-feedback");
function notify(text, action) {
  clearTimeout(timer);
  undo = action;
  notice.querySelector("span").textContent = text;
  notice.querySelector("button").hidden = !action;
  notice.hidden = false;
  timer = setTimeout(() => (notice.hidden = true), 8000);
}
async function save(name, found) {
  if (!allowed || !live || pending || !navigator.onLine) return;
  pending = true;
  notice.hidden = true;
  render();
  try {
    const changed = await setSharedState({ stateName: name, found });
    if (!changed) notify(name + " was already updated.");
    else notify(name + (found ? " collected!" : " removed."), () => save(name, !found));
  } catch {
    notify("Could not save. Check your connection and try again.");
  } finally {
    pending = false;
    render();
  }
}
notice.querySelector("button").onclick = () => undo?.();
document.querySelector(".hunt-layout").onclick = (e) => {
  const target = e.target.closest("[data-plate]");
  if (!target || target.classList.contains("dimmed") || !live || !allowed || pending) return;
  const name = names.get(target.dataset.plate),
    found = claims.has(name);
  if (!found || confirm("Remove " + name + " from the family collection?")) save(name, !found);
};
$("hunt-filters").onclick = (e) => {
  if (!e.target.dataset.filter) return;
  filter = e.target.dataset.filter;
  for (const b of e.currentTarget.children) b.setAttribute("aria-pressed", String(b === e.target));
  render();
};
$("find-state").oninput = render;
initHeaderAuth({
  onStateChange: ({ user, isAdmin, approvalStatus, approvalPerson, approvalSections }) => {
    allowed =
      !!user &&
      hasSectionAccess({ isAdmin, approvalStatus, approvalSections, userEmail: user.email }, "road-trip") &&
      (isAdmin || isRoadTripPlayer(approvalPerson));
    render();
  },
});
function connect() {
  clearTimeout(retry);
  subscribeToSharedStatesGame({
    onData(state) {
      const next = new Set(state?.claimedStates || []);
      const additions = claims ? [...next].filter((s) => !claims.has(s)) : [];
      recent = [...new Set([...additions, ...recent])].filter((s) => next.has(s)).slice(0, 4);
      try {
        localStorage.setItem(recentKey, JSON.stringify(recent));
      } catch {}
      claims = next;
      live = true;
      render();
    },
    onError() {
      live = false;
      render();
      $("hunt-status").textContent = "Connection interrupted. Retrying…";
      retry = setTimeout(connect, 5000);
    },
  });
}
window.addEventListener("offline", render);
window.addEventListener("online", render);
render();
connect();
