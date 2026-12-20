import { captureSubmitLocation } from "./road-trip-shared.js?v=journal2";

export function locationPicker() {
  const gps = document.querySelector("#check-gps");
  const manual = document.querySelector("#choose-pin");
  const skip = document.querySelector("#skip-pin");
  const message = document.querySelector("#gps-status");
  const canvas = document.querySelector("#pin-map");
  const field = document.querySelector("#pin-field");
  let selected, map, marker, editing;

  function reset() {
    selected = null;
    editing = false;
    canvas.hidden = true;
    gps.textContent = "Check GPS";
    message.textContent = "Check GPS to preview your public pin before saving, choose a pin or skip location.";
  }
  reset();

  function mark(point) {
    marker?.remove();
    marker = window.L.circleMarker(point, {color:"#a04424", fillOpacity:1}).addTo(map);
  }

  function showMap(point) {
    canvas.hidden = false;
    if (!map) {
      map = window.L.map(canvas);
      window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "© OpenStreetMap contributors", maxZoom: 18
      }).addTo(map);
      map.on("click", ({latlng}) => {
        if (!editing) return;
        const {lat, lng} = latlng.wrap();
        selected = {lat, lng, locationSource:"manual"};
        mark(latlng);
        message.textContent = "Pin ready. Tap again to move it.";
      });
    }
    marker?.remove();
    map.invalidateSize();
    map.setView(point || [39.8,-98.6], point ? 10 : 4, {animate:false});
    if (point && !editing) mark(point);
  }

  async function check() {
    reset();
    field.disabled = true;
    message.textContent = "Checking location…";
    try {
      const fix = await captureSubmitLocation();
      if (fix.locationSource !== "gps") {
        message.textContent = {
          denied: "Location blocked. Allow location for this site in browser settings and retry.",
          timeout: "GPS timed out. Retry or choose a pin.",
          unavailable: "Location unavailable. Retry or choose a pin.",
          stale: "Your phone returned an old location. Retry or choose a pin.",
        }[fix.locationSource];
        return;
      }
      const accuracy = Number.isFinite(fix.accuracy)
        ? "Reported accuracy within " + Math.ceil(fix.accuracy) + " meters."
        : "Accuracy unknown.";
      const point = [fix.lat, fix.lng];
      if (window.L) showMap(point);
      const preview = window.L ? "Check the pin below." : "Check coordinates " + point.map(n => n.toFixed(4)).join(", ") + ".";
      message.textContent = preview + " " + accuracy + " Save if correct, or use Choose pin to move it.";
      selected = fix;
    } catch {
      message.textContent = "Could not check location. Retry or save without a pin.";
    } finally {
      gps.textContent = "Retry GPS";
      field.disabled = false;
    }
  }

  gps.onclick = check;
  skip.onclick = () => {
    reset();
    selected = {lat:null, lng:null, locationSource:"skipped"};
    message.textContent = "This memory will appear only in the feed and scrapbook.";
  };
  manual.onclick = () => {
    const center = selected?.lat != null ? [selected.lat,selected.lng] : null;
    reset();
    if (!window.L) {
      message.textContent = "Map unavailable. Use GPS or save without a pin.";
      return;
    }
    editing = true;
    message.textContent = "Tap the map to set a pin. Zoom in for accuracy.";
    showMap(center);
  };
  return {
    reset,
    async resolve() {
      if (field.disabled) return null;
      // Even a fresh device reading can be wrong. Never publish an unseen GPS pin.
      if (selected?.locationSource === "gps" && Math.abs(Date.now() - selected.timestamp) > 60000) {
        reset();
      }
      if (selected) return selected;
      if (!editing) await check();
      message.scrollIntoView({block:"center"});
      return null;
    }
  };
}
