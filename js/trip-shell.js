const hub = document.getElementById("trip-map-section");
const archived = new URLSearchParams(location.search).get("trip") === "carlsons-insane-road-trip-2026"
  && /carlsons-road-trip(-book|-games)?\.html$/.test(location.pathname);
const query = archived ? "?trip=carlsons-insane-road-trip-2026" : "";
const path = "carlsons-road-trip";
const nav = document.createElement("nav");
nav.className = "journal-nav";
nav.setAttribute("aria-label", "Road trip");
const links = [
  ["Map", ".html", "#trip-map-section"],
  ["Memories", ".html", "#memories"],
  ...(archived ? [] : [["+ Log", "-log.html"]]),
  ["Games", "-games.html"],
  ["Scrapbook", "-book.html"],
];
for (const [name, suffix, hash = ""] of links) {
  const a = document.createElement("a");
  a.textContent = name;
  a.href = hub && hash ? hash : path + suffix + query + hash;
  if (name === "+ Log") a.className = "add-memory";
  if (!hub && (location.pathname.endsWith(path + suffix) || name === "Games" && !location.pathname.includes("-book.") && !location.pathname.includes("-log."))) {
    a.setAttribute("aria-current","page");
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
    nav.children[Number(open)].setAttribute("aria-current","page");
    nav.children[Number(!open)].removeAttribute("aria-current");
    if (open && !mobile.matches) sheet.scrollTop = 0;
  }
  showSheet(location.hash === "#memories");
  window.addEventListener("hashchange", () => showSheet(location.hash === "#memories"));
  function select(open) {
    history.replaceState(null, "", open ? "#memories" : "#trip-map-section");
    showSheet(open);
    (mobile.matches || !open ? hub : sheet).scrollIntoView({block:"start"});
  }
  nav.onclick = e => {
    if (!e.target.hash) return;
    e.preventDefault();
    select(e.target.hash === "#memories");
  };
  toggle.onclick = () => select(!sheet.classList.contains("expanded"));
  let start;
  toggle.addEventListener("touchstart", e => start = e.touches[0].clientY);
  toggle.addEventListener("touchend", e => {
    const dy = e.changedTouches[0].clientY - start;
    if (Math.abs(dy) > 25) {
      e.preventDefault();
      select(dy < 0);
    }
  });
}

const viewer = document.createElement("dialog");
viewer.className = "journal-viewer";
viewer.setAttribute("aria-label","Full size photo");
viewer.innerHTML = '<button type="button">Close ×</button><img alt="">';
document.body.append(viewer);
viewer.onclick = e => { if (e.target.tagName !== "IMG") viewer.close(); };
const selector = ".trip-photo-grid img, #daily-highlights img, .book-page img";
function openPhoto(e) {
  const photo = e.target.closest(selector);
  if (!photo) return;
  const image = viewer.querySelector("img");
  image.src = photo.src;
  image.alt = photo.alt;
  viewer.showModal();
}
document.addEventListener("click", openPhoto, true);
document.addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.matches(selector)) openPhoto(e);
});
