export function coordinate(value, limit) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

export function tripDay(date) {
  if (!date) return "";
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,"0"), String(date.getDate()).padStart(2,"0")].join("-");
}

// Keep the newest memory first within each pin, including at maximum zoom.
export function pinGroups(events, project) {
  const groups = [];
  for (const event of events) {
    const { x, y } = project([event.lat, event.lng]);
    const group = groups.find(g => Math.abs(g.x-x) < 50 && Math.abs(g.y-y) < 50);
    if (group) group.events.push(event);
    else groups.push({x, y, events: [event]});
  }
  return groups.map(g => g.events);
}
