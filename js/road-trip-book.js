import {
  doc, getDoc, collection,
  getDocs,
  orderBy,
  query,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db } from "./auth-shared.js";
import {
  getEventTypeMeta,
  getSubjectMeta,
  ROAD_TRIP_ID,
  ROAD_TRIP_ARCHIVE_QUERY,
  ROAD_TRIP_IS_ARCHIVED,
  ROAD_TRIP_ROUTE_POINTS,
  ROAD_TRIP_TITLE,
} from "./road-trip-shared.js?v=20261220";
import { getPhotoProofChallengeMeta, SHARED_STATES_GAME_ID, normalizeSharedStatesGameState } from "./road-trip-games-shared.js?v=atlas";
import { awards } from "./trip-progress.js";

const DEFAULT_ITEMS_PER_PAGE = 10;
const BOOK_FILE_NAME = "carlsons-road-trip-book.pdf";

const elements = {
  form: document.getElementById("road-trip-book-form"),
  titleInput: document.getElementById("book-title-input"),
  itemsPerPageSelect: document.getElementById("book-items-per-page"),
  includePhotoProofInput: document.getElementById("book-include-photo-proof"),
  autoPrintInput: document.getElementById("book-auto-print"),
  status: document.getElementById("book-status"),
  root: document.getElementById("road-trip-book-root"),
  printButton: document.getElementById("book-print-pdf"),
  downloadButton: document.getElementById("book-download-pdf"),
};

let activeBuildToken = 0;

const routeStops = [...new Set(
  ROAD_TRIP_ROUTE_POINTS
    .filter((point) => point.stop)
    .map((point) => String(point.name || "").trim())
    .filter(Boolean)
)];

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

const dateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const shortDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

const parseQueryBoolean = (value) => ["1", "true", "yes"].includes(String(value || "").trim().toLowerCase());

const unique = (items) => items.filter((item, index) => items.indexOf(item) === index);

const formatShortDate = (value) => (value instanceof Date && !Number.isNaN(value.getTime()) ? shortDateFormatter.format(value) : "Undated");

const themeForMomentType = (eventType = "") => {
  const normalized = String(eventType || "").trim().toLowerCase();

  if (normalized === "kid-said") {
    return "quote";
  }

  if (normalized === "song") {
    return "song";
  }

  return "activity";
};

const normalizeRoadTripEvent = (eventDoc) => {
  const data = eventDoc.data();
  const createdAt = data.createdAt?.toDate?.() || null;
  const subjectMeta = getSubjectMeta(data.subject, data.subjectLabel);
  const eventMeta = getEventTypeMeta(data.eventType);
  const photoUrls = Array.isArray(data.photoUrls)
    ? data.photoUrls.map((value) => String(value || "").trim()).filter(Boolean)
    : [];
  const fallbackPhotoUrl = String(data.photoUrl || "").trim();
  const normalizedPhotoUrls = photoUrls.length ? photoUrls : (fallbackPhotoUrl ? [fallbackPhotoUrl] : []);
  const metaParts = [
    String(data.personLabel || "").trim(),
    String(subjectMeta.label || "").trim(),
    String(data.routeLeg || "").trim(),
  ].filter(Boolean);

  return {
    id: eventDoc.id,
    sortTime: createdAt?.getTime?.() || 0,
    createdAt,
    kind: "moment",
    theme: themeForMomentType(data.eventType),
    kicker: eventMeta.label,
    title: subjectMeta.label || eventMeta.label,
    subtitle: String(data.personLabel || "").trim(),
    caption: String(data.content || "").trim(),
    meta: unique(metaParts),
    photos: normalizedPhotoUrls.slice(0, 3),
    dateOnlyLabel: formatShortDate(createdAt),
    pageLabel: createdAt ? dateTimeFormatter.format(createdAt) : "Undated",
  };
};

const normalizePhotoProofEntry = (entryDoc) => {
  const data = entryDoc.data();
  const createdAt = data.createdAt?.toDate?.() || null;
  const challengeMeta = getPhotoProofChallengeMeta(data.challengeId);
  const caption = String(data.caption || "").trim();
  const kicker = "Photo Proof";
  const title = challengeMeta?.label || String(data.challengeLabel || "Photo Challenge").trim() || "Photo Challenge";
  const subtitle = String(data.uploaderLabel || "").trim();
  const meta = [subtitle, title].filter(Boolean);

  return {
    id: entryDoc.id,
    sortTime: createdAt?.getTime?.() || 0,
    createdAt,
    kind: "photo-proof",
    theme: "photo-proof",
    kicker,
    title,
    subtitle,
    caption: caption || "Challenge upload",
    meta: unique(meta),
    photos: [String(data.photoUrl || "").trim()].filter(Boolean),
    dateOnlyLabel: formatShortDate(createdAt),
    pageLabel: createdAt ? dateTimeFormatter.format(createdAt) : "Undated",
  };
};

const chunkItems = (items, size) => {
  const chunks = [];

  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }

  return chunks;
};

const formatDate = (value) => (value instanceof Date && !Number.isNaN(value.getTime()) ? dateFormatter.format(value) : "-");

const collectHeroPhoto = (items) => items.find((item) => item.photos.length)?.photos[0] || "";

const collectCoverPhotos = (items, count = 3) => unique(
  items.flatMap((item) => item.photos || []).filter(Boolean)
).slice(0, count);

const pickCoverQuote = (items) => items.find(item=>item.theme==="quote" && item.caption)?.caption || items.find((item) => item.caption && item.caption.length >= 18)?.caption || "From the back seat of the Carlson family van.";

const createCoverPage = ({ bookTitle, items, totalPages, plates }) => {
  const firstDate = items[0]?.createdAt || null;
  const lastDate = items[items.length - 1]?.createdAt || null;
  const photoCount = items.reduce((total, item) => total + item.photos.length, 0);
  const prizes = awards(plates || []).filter(a=>a.earned).map(a=>a.title);
  const heroPhoto = collectHeroPhoto(items);
  const coverPhotos = collectCoverPhotos(items, 3);
  const coverQuote = pickCoverQuote(items);

  return `
    <article class="book-page book-cover">
      <section class="book-cover-copy">
        <div>
          <p class="book-toolbar-kicker">Road Trip Book</p>
        <h1 class="book-cover-title">${escapeHtml(bookTitle || ROAD_TRIP_TITLE)}</h1>
        <p class="book-cover-subtitle">
          The places we stopped, the songs we sang and the things we said along the way.
        </p>
        </div>
        <div class="book-cover-meta">
          <div class="book-cover-stat-grid">
            <div class="book-cover-stat">
              <span class="book-cover-route">Timeline entries</span>
              <strong>${items.length}</strong>
            </div>
            <div class="book-cover-stat">
              <span class="book-cover-route">Photos used</span>
              <strong>${photoCount}</strong>
            </div>
            <div class="book-cover-stat">
              <span class="book-cover-route">Date range</span>
              <strong>${escapeHtml(`${formatDate(firstDate)} - ${formatDate(lastDate)}`)}</strong>
            </div>
            <div class="book-cover-stat">
              <span class="book-cover-route">Pages</span>
              <strong>${totalPages}</strong>
            </div>
          </div>
          ${routeStops.length ? `<div>
            <p class="book-cover-route">Route</p>
            <div class="book-route-list">
              ${routeStops.map((stop) => `<span class="book-chip">${escapeHtml(stop)}</span>`).join("")}
            </div>
          </div>` : ""}
          <p class="book-cover-note">
            ${plates ? `Family plate hunt · ${plates.length} / 51 · ${prizes.join(" · ")}` : ""}
          </p>
          <div class="book-cover-quote">
            <p>${escapeHtml(coverQuote)}</p>
          </div>
        </div>
      </section>
      <aside class="book-cover-photo-stack">
        <div class="book-cover-photo-grid">
          ${heroPhoto ? `<div class="book-cover-photo"><img src="${escapeHtml(heroPhoto)}" alt="Road trip cover collage" referrerpolicy="no-referrer" /></div>` : ""}
          <div class="book-cover-photo-column">
            ${coverPhotos.slice(1).map((photoUrl, photoIndex) => `
              <div class="book-cover-photo-small">
                <img src="${escapeHtml(photoUrl)}" alt="Road trip detail ${photoIndex + 1}" referrerpolicy="no-referrer" />
              </div>
            `).join("")}
          </div>
        </div>
      </aside>
      <div class="book-footer">Cover</div>
    </article>
  `;
};

const createEntryCard = (item, indexOffset, { cardRole = "standard", styleVariant = "standard" } = {}) => {
  const classNames = [
    "book-entry-card",
    `theme-${String(item.theme || "activity")}`,
    item.photos.length ? `has-${Math.min(item.photos.length, 3)}-photos` : "is-text-only",
    `style-${styleVariant}`,
  ];

  if (cardRole === "featured") {
    classNames.push("is-featured");
  }

  if (cardRole === "secondary") {
    classNames.push("is-secondary");
  }

  const photoMarkup = item.photos.length
    ? `
      <div class="book-entry-photos photo-count-${Math.min(item.photos.length, 3)}">
        ${item.photos.map((photoUrl, photoIndex) => `
          <figure class="book-entry-photo">
            <img
              src="${escapeHtml(photoUrl)}"
              alt="${escapeHtml(`${item.title} photo ${photoIndex + 1}`)}"
              referrerpolicy="no-referrer"
            />
          </figure>
        `).join("")}
      </div>
    `
    : "";

  const tagMarkup = item.meta.length
    ? `
      <div class="book-entry-tags">
        ${item.meta.slice(0, 3).map((tag) => `<span class="book-entry-tag">${escapeHtml(tag)}</span>`).join("")}
      </div>
    `
    : "";

  return `
    <article class="${classNames.join(" ")}">
      <div class="book-entry-topline">
        <span class="book-entry-topline-left">
          <span class="book-entry-pill">${indexOffset}</span>
          <span class="book-entry-kicker">${escapeHtml(item.kicker)}</span>
        </span>
        <span>${escapeHtml(item.pageLabel)}</span>
      </div>
      <div class="book-entry-copy">
        <h3 class="book-entry-title">${escapeHtml(item.title)}</h3>
        ${item.subtitle ? `<p class="book-entry-meta">${escapeHtml(item.subtitle)}</p>` : ""}
        <p class="book-entry-caption">${escapeHtml(item.caption || item.title)}</p>
      </div>
      ${photoMarkup}
      ${tagMarkup}
    </article>
  `;
};

function createContentPage({date, entries, start}, index, pages) {
  return `<article class="book-page atlas-chapter">
    <header><small>Road journal · ${index+2} / ${pages.length+1}</small>
      <h2>${escapeHtml(date)}</h2></header>
    <div class="chapter-cards">${entries.map((item,i)=>createEntryCard(item,start+i+1)).join("")}</div>
  </article>`;
}

const waitForImages = async (root) => {
  const imageElements = Array.from(root.querySelectorAll("img"));

  await Promise.all(imageElements.map((image) => new Promise((resolve) => {
    if (image.complete) {
      resolve();
      return;
    }

    const finish = () => {
      if (image.complete) resolve();
    };
    image.addEventListener("load", finish, { once: true });
    image.addEventListener("error", finish);
  })));
};

const setStatus = (message) => {
  if (elements.status) {
    elements.status.textContent = message;
  }
};

const readControls = () => ({
  bookTitle: String(elements.titleInput?.value || ROAD_TRIP_TITLE).trim() || ROAD_TRIP_TITLE,
  itemsPerPage: Math.max(1, Number.parseInt(String(elements.itemsPerPageSelect?.value || DEFAULT_ITEMS_PER_PAGE), 10) || DEFAULT_ITEMS_PER_PAGE),
  includePhotoProof: Boolean(elements.includePhotoProofInput?.checked),
  autoPrint: Boolean(elements.autoPrintInput?.checked),
});

const fetchRoadTripEvents = async () => {
  const snapshot = await getDocs(query(collection(db, "roadTrips", ROAD_TRIP_ID, "events"), orderBy("createdAt", "asc")));
  return snapshot.docs.map(normalizeRoadTripEvent);
};

const fetchPhotoProofEntries = async () => {
  const snapshot = await getDocs(query(collection(db, "roadTrips", ROAD_TRIP_ID, "photoProofEntries"), orderBy("createdAt", "asc")));
  return snapshot.docs.map(normalizePhotoProofEntry);
};

const buildTimelineItems = async ({ includePhotoProof }) => {
  const [events, photoProofEntries] = await Promise.all([
    fetchRoadTripEvents(),
    includePhotoProof ? fetchPhotoProofEntries() : Promise.resolve([]),
  ]);

  return [...events, ...photoProofEntries]
    .sort((left, right) => {
      if (left.sortTime === right.sortTime) {
        return left.id.localeCompare(right.id);
      }

      return left.sortTime - right.sortTime;
    });
};

function renderDays(items) {
  const days = new Map();
  for (const item of items) {
    const key = item.createdAt ? dateFormatter.format(item.createdAt) : "Undated";
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(item);
  }
  const quotes=items.filter(item=>item.theme==="quote");
  document.getElementById("backseat-quotes").innerHTML=quotes.length?`<details><summary>Backseat quotes · ${quotes.length}</summary>
    ${quotes.map(item=>`<blockquote>“${escapeHtml(item.caption)}” <cite>— ${escapeHtml(item.title)}</cite></blockquote>`).join("")}</details>`:"";
  document.getElementById("daily-highlights").innerHTML = Array.from(days, ([day, entries]) => {
    const count = entries.reduce((sum, item) => sum + item.photos.length, 0);
    const highlight = entries.find(item=>item.photos.length)?.photos[0];
    return `<details>
      <summary>${highlight ? `<img src="${escapeHtml(highlight)}" alt="">`:""}${escapeHtml(day)} · ${entries.length} entries · ${count} photos</summary>
      ${entries.map(item => `<article>
        <strong>${escapeHtml(item.title)}</strong>
        <p>${escapeHtml(item.caption)}</p>
        ${item.photos.map(src => `<img tabindex="0" role="button" loading="lazy" src="${escapeHtml(src)}" alt="${escapeHtml(item.title)}">`).join("")}
      </article>`).join("")}
    </details>`;
  }).join("");
  return days;
}

const renderBook = ({ bookTitle, items, itemsPerPage, plates }) => {
  const days=renderDays(items);
  if (!items.length) {
    elements.root.innerHTML = `
      <article class="book-toolbar-card book-empty-state">
        No road-trip entries were found for this export.
      </article>
    `;
    return { totalPages: 0 };
  }

  const pages=[];
  let start=0;
  for(const [date, dayItems] of days){
    for(const entries of chunkItems(dayItems,itemsPerPage)){
      pages.push({date,entries,start});
      start+=entries.length;
    }
  }
  const totalPages=pages.length+1;
  const pageMarkup=[createCoverPage({bookTitle,items,totalPages,plates}),...pages.map(createContentPage)];
  // Storage allows canvas export on configured origins. Retry display-only
  // if the origin lacks CORS so print and the on-screen album still work.
  const pagesTemplate = document.createElement("template");
  pagesTemplate.innerHTML = pageMarkup.join("");
  for(const photo of pagesTemplate.content.querySelectorAll("img")){
    photo.crossOrigin="anonymous";
    photo.addEventListener("error",()=>{
      photo.dataset.printOnly="true";
      photo.removeAttribute("crossorigin");
      photo.src=photo.src;
    },{once:true});
  }
  elements.root.replaceChildren(pagesTemplate.content);

  return { totalPages };
};

const downloadPdf = async () => {
  // Very long canvases exceed browser limits, particularly on phones.
  if (!window.html2pdf || elements.root.querySelector("[data-print-only]") ||
      elements.root.scrollHeight * 2 > 16000 || window.innerWidth < 960) {
    setStatus("Use Save as PDF in the print dialog to include the full book and photos.");
    window.print();
    return;
  }

  setStatus("Building PDF file...");
  await waitForImages(elements.root);

  await window.html2pdf()
    .set({
      filename: BOOK_FILE_NAME,
      margin: 0,
      pagebreak: { mode: ["css", "legacy"] },
      image: { type: "jpeg", quality: 0.98 },
      html2canvas: {
        scale: 2,
        useCORS: true,
        backgroundColor: "#f4ecdf",
      },
      jsPDF: {
        unit: "in",
        format: "letter",
        orientation: "landscape",
      },
    })
    .from(elements.root)
    .save();

  setStatus(`Downloaded ${BOOK_FILE_NAME}.`);
};

const buildBook = async ({ triggerPrint = false, triggerDownload = false } = {}) => {
  activeBuildToken += 1;
  const buildToken = activeBuildToken;
  activeBuildToken = buildToken;
  const controls = readControls();

  setStatus("Loading trip entries...");

  try {
    const [items, plates] = await Promise.all([
      buildTimelineItems({ includePhotoProof: controls.includePhotoProof }),
      getDoc(doc(db,"roadTrips",ROAD_TRIP_ID,"games",SHARED_STATES_GAME_ID))
        .then(snap=>snap.exists()?normalizeSharedStatesGameState(snap.data()).claimedStates:null)
        .catch(()=>null)
    ]);

    if (activeBuildToken !== buildToken) {
      return;
    }

    const { totalPages } = renderBook({
      plates,
      bookTitle: controls.bookTitle,
      items,
      itemsPerPage: controls.itemsPerPage,
    });

    await waitForImages(elements.root);

    if (activeBuildToken !== buildToken) {
      return;
    }

    setStatus(`Built ${items.length} entries into ${totalPages} pages.`);

    if (triggerDownload) {
      try {
        await downloadPdf();
      } catch {
        setStatus("Direct download unavailable. Use Save as PDF in the print dialog.");
        window.print();
      }
      return;
    }

    if (triggerPrint || controls.autoPrint) {
      window.setTimeout(() => {
        window.print();
      }, 100);
    }
  } catch (error) {
    console.error(error);
    const errorMessage = error && typeof error === "object" && "message" in error ? String(error.message) : "unknown error";
    elements.root.innerHTML = `
      <article class="book-toolbar-card book-empty-state">
        Could not build the road trip book. ${escapeHtml(errorMessage)}
      </article>
    `;
    setStatus(`Could not build the book (${errorMessage}).`);
  }
};

const applyQueryDefaults = () => {
  const params = new URLSearchParams(window.location.search);
  const itemsPerPage = Number.parseInt(String(params.get("items") || ""), 10);
  const title = String(params.get("title") || "").trim();

  if (Number.isFinite(itemsPerPage) && [8, 10, 12].includes(itemsPerPage)) {
    elements.itemsPerPageSelect.value = String(itemsPerPage);
  }

  elements.titleInput.value = title || ROAD_TRIP_TITLE;
  if (ROAD_TRIP_IS_ARCHIVED) {
    document.getElementById("book-trip-link").href = "carlsons-road-trip.html" + ROAD_TRIP_ARCHIVE_QUERY;
  }

  if (params.has("photoProof")) {
    elements.includePhotoProofInput.checked = parseQueryBoolean(params.get("photoProof"));
  }

  if (params.has("autoprint")) {
    elements.autoPrintInput.checked = parseQueryBoolean(params.get("autoprint"));
  }

  return {
    autoPrint: parseQueryBoolean(params.get("autoprint")),
    autoDownload: parseQueryBoolean(params.get("autodownload")),
  };
};

const init = () => {
  const queryDefaults = applyQueryDefaults();

  elements.form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    await buildBook();
  });

  elements.printButton?.addEventListener("click", async () => {
    await buildBook({ triggerPrint: true });
  });

  elements.downloadButton?.addEventListener("click", async () => {
    await buildBook({ triggerDownload: true });
  });

  buildBook({
    triggerPrint: queryDefaults.autoPrint,
    triggerDownload: queryDefaults.autoDownload,
  });
};

init();