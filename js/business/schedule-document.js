// Shared owner preview and public renderer. Every interpolated value is escaped.
const e = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export function scheduleDocument(
  snapshot,
  draft = false,
  { internal = false } = {},
) {
  return `<header><p class="eyebrow">${internal ? "INTERNAL DRAFT" : draft ? "DRAFT · Not published" : "Project schedule"}</p><h1>${e(snapshot.project)}</h1><h2>${e(snapshot.business)}</h2><p class="preserve">${e(snapshot.contact)}</p><p>${draft ? "Draft for review" : `Last published: ${e(new Date(snapshot.publishedAt).toLocaleString("en-US", { timeZone: snapshot.timezone || "America/Chicago" }))} · Revision ${e(snapshot.revision)}`}</p><p>Dates and appointment times use ${e(snapshot.timezone)}. ${internal ? "" : "Contact the business with schedule questions."}</p></header><div class="schedule-document">${snapshot.items.map((i) => `<section><p class="eyebrow">Day ${e(i.startDay)}${i.duration > 1 ? `–${e(i.startDay + i.duration - 1)}` : ""} · ${e(i.status.replaceAll("-", " "))}</p><h2>${e(i.title)}</h2><p>${i.dates.length ? `${e(i.dates[0])}${i.dates.length > 1 ? ` through ${e(i.dates.at(-1))}` : ""}` : "Dates to be confirmed"}</p>${i.dates.length > 1 ? `<p class="help">Workdays: ${i.dates.map(e).join(", ")}</p>` : ""}<p class="preserve">${e(i.description)}</p>${i.appointments.map((v) => `<p>Appointment: ${e(v.date)} · ${e(v.start)}–${e(v.end)}</p>`).join("")}</section>`).join("")}</div>`;
}
