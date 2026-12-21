const hub = document.getElementById("trip-map-section");
const archived =
  new URLSearchParams(location.search).get("trip") === "carlsons-insane-road-trip-2026" &&
  /carlsons-road-trip(-book|-games)?\.html$/.test(location.pathname);
const query = archived ? "?trip=carlsons-insane-road-trip-2026" : "";
const path = "carlsons-road-trip";
const nav = document.createElement("nav");
nav.className = "journal-nav";
nav.setAttribute("aria-label", "Road trip");
const links = [
  ["Home", ".html", "#main-content"],
  ["Map", ".html", "#trip-map-section"],
  ["Memories", ".html", "#memories"],
  ...(archived ? [] : [["+ Log", "-log.html"]]),
  ["Games", "-games.html"],
  ["Book", "-book.html"],
];
for (const [name, suffix, hash = ""] of links) {
  const a = document.createElement("a");
  a.textContent = name;
  a.href = hub && hash ? hash : path + suffix + query + hash;
  if (name === "+ Log") a.className = "add-memory";
  const game = !hub && !location.pathname.endsWith("-book.html") && !location.pathname.endsWith("-log.html");
  if (!hub && (location.pathname.endsWith(path + suffix) || (name === "Games" && game))) {
    a.setAttribute("aria-current", "page");
  }
  nav.append(a);
}
document.querySelector("main").before(nav);
if (hub) {
  const sheet = hub.querySelector(".trip-feed-shell");
  const toggle = document.getElementById("sheet-toggle");
  const mobile = matchMedia("(max-width: 800px)");
  function showSheet(open) {
    sheet.classList.toggle("expanded", open);
    toggle.textContent = open ? "Back to map ↓" : "Memories ↑";
    toggle.setAttribute("aria-expanded", String(open));
    const current = open ? 2 : location.hash === "#trip-map-section" ? 1 : 0;
    [...nav.children].forEach((link, i) =>
      i === current ? link.setAttribute("aria-current", "page") : link.removeAttribute("aria-current"),
    );
    if (open && !mobile.matches) sheet.scrollTop = 0;
  }
  showSheet(location.hash === "#memories");
  window.addEventListener("hashchange", () => showSheet(location.hash === "#memories"));
  function select(open) {
    history.replaceState(null, "", open ? "#memories" : "#trip-map-section");
    showSheet(open);
    (mobile.matches || !open ? hub : sheet).scrollIntoView({ block: "start" });
  }
  nav.onclick = (e) => {
    if (!e.target.hash || e.target.hash === "#main-content") return;
    e.preventDefault();
    select(e.target.hash === "#memories");
  };
  document.getElementById("dash-latest")?.addEventListener("click", (e) => {
    e.preventDefault();
    select(true);
  });
  toggle.onclick = () => select(!sheet.classList.contains("expanded"));
  let swipe;
  sheet.addEventListener("touchstart", (e) => {
    swipe = e.touches[0];
  });
  sheet.addEventListener("touchend", (e) => {
    const end = e.changedTouches[0];
    if (!swipe || Math.abs(end.clientY - swipe.clientY) > 45 || Math.abs(end.clientX - swipe.clientX) < 70)
      return;
    const buttons = [...document.querySelectorAll("#day-strip button")];
    const i = buttons.findIndex((b) => b.getAttribute("aria-pressed") === "true");
    buttons[i + (end.clientX < swipe.clientX ? 1 : -1)]?.click();
    sheet.scrollTop = 0;
  });
  let start;
  toggle.addEventListener("touchstart", (e) => (start = e.touches[0].clientY));
  toggle.addEventListener("touchend", (e) => {
    const dy = e.changedTouches[0].clientY - start;
    if (Math.abs(dy) > 25) {
      e.preventDefault();
      select(dy < 0);
    }
  });
}

const viewer = document.createElement("dialog");
viewer.className = "journal-viewer";
viewer.setAttribute("aria-label", "Full size photo");
viewer.innerHTML = '<button type="button">Close ×</button><img alt="">';
document.body.append(viewer);
viewer.onclick = (e) => {
  if (e.target.tagName !== "IMG") viewer.close();
};
const selector = ".trip-photo-grid img, #daily-highlights article img, .book-page img, .photo-proof-image";
function openPhoto(e) {
  const photo = e.target.closest(selector);
  if (!photo) return;
  const image = viewer.querySelector("img");
  image.src = photo.src;
  image.alt = photo.alt;
  viewer.showModal();
}
document.addEventListener("click", openPhoto, true);
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches(selector)) openPhoto(e);
});
