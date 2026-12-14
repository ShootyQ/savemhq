import { scheduleDocument } from "./schedule-document.js?v=schedule-1";
const token = location.hash.slice(1);
// Fragments stay out of HTTP requests and referrers; retain it so refresh works.
async function load() {
  document.querySelector("#refresh").disabled = true;
  document.querySelector("#status").textContent =
    "Loading the latest published schedule…";
  document.querySelector("#schedule").replaceChildren();
  document.querySelector("#print").hidden = true;
  try {
    const response = await fetch(
      "https://us-central1-savemhq.cloudfunctions.net/businessPublicSchedule",
      {
        method: "POST",
        signal: AbortSignal.timeout(20000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
      },
    );
    const result = await response.json();
    if (!response.ok)
      throw new Error(
        result.error ||
          "Schedule unavailable. Ask the business for a current link.",
      );
    document.querySelector("#schedule").innerHTML = scheduleDocument(result);
    document.querySelector("#status").textContent = "";
    document.querySelector("#print").hidden = false;
  } catch (error) {
    document.querySelector("#status").textContent = error.message;
  } finally {
    document.querySelector("#refresh").disabled = false;
  }
}
document.querySelector("#refresh").onclick = load;
document.querySelector("#print").onclick = () => window.print();
load();
