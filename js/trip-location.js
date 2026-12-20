import { captureSubmitLocation } from "./road-trip-shared.js?v=journal1";

export function locationPicker() {
  const gps = document.querySelector("#check-gps");
  const manual = document.querySelector("#choose-pin");
  const skip = document.querySelector("#skip-pin");
  const message = document.querySelector("#gps-status");
  const canvas = document.querySelector("#pin-map");
  const field = document.querySelector("#pin-field");
  let selected, map, marker;
  function reset() {
    selected = null;
    canvas.hidden = true;
    gps.textContent = "Check GPS";
    message.textContent = "GPS will be checked once when you save. No background tracking.";
  }
  reset();
  async function check() {
    canvas.hidden = true;
    field.disabled = true;
    message.textContent = "Checking location…";
    try {
      selected = await captureSubmitLocation();
      gps.textContent = "Retry GPS";
      message.textContent = {
        gps: "GPS pin ready. Save to share this location.",
        denied: "Location blocked. Allow location for this site in browser settings and retry.",
        timeout: "GPS timed out. Retry or choose a pin.",
        unavailable: "Location unavailable. Retry or choose a pin.",
      }[selected.locationSource];
    } finally {
      field.disabled = false;
    }
  }
  gps.onclick = check;
  skip.onclick = () => {
    selected = {lat:null, lng:null, locationSource:"skipped"};
    canvas.hidden = true;
    message.textContent = "This memory will appear only in the feed and scrapbook.";
  };
  manual.onclick = () => {
    if (!window.L) {
      message.textContent = "Map unavailable. Use GPS or save without a pin.";
      return;
    }
    canvas.hidden = false;
    message.textContent = "Tap the map to set a pin. Zoom in for accuracy.";
    const center = selected?.lat != null ? [selected.lat,selected.lng] : null;
    selected = null;
    if (!map) {
      map = window.L.map(canvas).setView([39.8,-98.6],4);
      window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap contributors", maxZoom: 18
      }).addTo(map);
      map.on("click", ({latlng}) => {
        const {lat, lng} = latlng.wrap();
        selected = {lat, lng, locationSource:"manual"};
        marker?.remove();
        marker = window.L.circleMarker(latlng, {color:"#a04424", fillOpacity:1}).addTo(map);
        message.textContent = "Pin ready. Tap again to move it.";
      });
    }
    marker?.remove();
    map.invalidateSize();
    if (center) map.setView(center,14);
  };
  return {
    reset,
    async resolve() {
      if (field.disabled) return null;
      if (!selected && canvas.hidden) await check();
      if (!selected?.locationSource || selected.lat == null && selected.locationSource !== "skipped") {
        message.scrollIntoView({block:"center"});
        return null;
      }
      return selected;
    }
  };
}
