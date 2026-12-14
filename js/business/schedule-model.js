/* Calendar arithmetic uses date-only UTC values: daylight saving cannot move a workday. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.BusinessSchedule = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const fail = (message) => {
    throw new Error(message);
  };
  const date = (value) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value || "") &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
      ? value
      : fail("Choose a valid date");
  const integer = (n, min, max) =>
    Number.isInteger(n) && n >= min && n <= max
      ? n
      : fail(`Use a whole number from ${min} to ${max}`);
  const text = (v, max) =>
    String(v || "")
      .trim()
      .slice(0, max);
  const key = (v) =>
    /^[\w-]{1,100}$/.test(v || "") ? v : fail("Invalid task identifier");
  const add = (value, days) =>
    new Date(Date.parse(date(value)) + days * 86400000)
      .toISOString()
      .slice(0, 10);
  function normalize(p = {}) {
    const workdays = [...new Set(p.workdays || [1, 2, 3, 4, 5])].sort();
    if (
      !workdays.length ||
      workdays.some((n) => !Number.isInteger(n) || n < 0 || n > 6)
    )
      fail("Choose at least one working weekday");
    if (!Array.isArray(p.daysOff || []) || (p.daysOff || []).length > 100)
      fail("Use at most 100 days off");
    const daysOff = [...new Set((p.daysOff || []).map(date))].sort();
    if (!Array.isArray(p.items || []) || (p.items || []).length > 100)
      fail("Use at most 100 tasks per project");
    const items = (p.items || []).map((i) => ({
      id: key(i.id),
      title: text(i.title, 160) || fail("Task title is required"),
      clientDescription: text(i.clientDescription, 2000),
      privateNotes: text(i.privateNotes, 2000),
      startDay: integer(i.startDay, 1, 1000),
      duration: integer(i.duration, 1, 365),
      status: ["planned", "in-progress", "complete"].includes(i.status)
        ? i.status
        : fail("Choose a task status"),
      pinned: i.pinned === true,
      visible: i.visible !== false,
    }));
    if (new Set(items.map((i) => i.id)).size !== items.length)
      fail("Duplicate task identifier");
    const plan = {
      startDate: p.startDate ? date(p.startDate) : "",
      workdays,
      daysOff,
      showTimes: p.showTimes === true,
      items: items.sort(
        (a, b) => a.startDay - b.startDay || a.id.localeCompare(b.id),
      ),
    };
    if (new TextEncoder().encode(JSON.stringify(plan)).length > 700000)
      fail(
        "Schedule is too large. Shorten task descriptions or private notes.",
      );
    if (plan.startDate)
      dates(
        plan,
        Math.max(1, ...items.map((i) => i.startDay + i.duration - 1)),
      );
    return plan;
  }
  function working(p, d) {
    return (
      p.workdays.includes(new Date(date(d)).getUTCDay()) &&
      !p.daysOff.includes(d)
    );
  }
  function dates(p, count) {
    if (!p.startDate) return [];
    const result = [];
    let d = p.startDate;
    for (
      let tries = 0;
      result.length < count && tries < 12000;
      tries++, d = add(d, 1)
    )
      if (working(p, d)) result.push(d);
    if (result.length !== count) fail("Schedule exceeds supported date range");
    return result;
  }
  function itemDates(p, item) {
    return dates(p, item.startDay + item.duration - 1).slice(item.startDay - 1);
  }
  const fixed = (i) => i.pinned || i.status !== "planned";
  function change(current, c, source) {
    let p = normalize(current);
    if (c.type === "settings")
      p = normalize({ ...p, ...c.settings, items: p.items });
    else if (c.type === "item") {
      const old = p.items.find((i) => i.id === c.item.id);
      if (
        old &&
        (old.status !== "planned" || old.pinned) &&
        old.startDay !== c.item.startDay
      )
        fail("Started, completed, and pinned tasks stay fixed");
      if (old?.status === "complete" && old.duration !== c.item.duration)
        fail("Completed work stays fixed");
      p = normalize({
        ...p,
        items: [...p.items.filter((i) => i.id !== c.item.id), c.item],
      });
    } else if (c.type === "move") {
      const selected =
        p.items.find((i) => i.id === c.id) || fail("Task not found");
      if (fixed(selected))
        fail("Started, completed, and pinned tasks stay fixed");
      const delta = integer(c.startDay, 1, 1000) - selected.startDay;
      p = normalize({
        ...p,
        items: p.items.map((i) =>
          i.id === c.id ||
          (c.cascade && i.startDay >= selected.startDay && !fixed(i))
            ? { ...i, startDay: i.startDay + delta }
            : i,
        ),
      });
    } else if (c.type === "remove") {
      const item = p.items.find((i) => i.id === c.id) || fail("Task not found");
      if (fixed(item)) fail("Started, completed, and pinned tasks stay fixed");
      p.items = p.items.filter((i) => i.id !== c.id);
    } else if (c.type === "copy") {
      if (p.items.length) fail("Copy into an empty schedule");
      p = normalize({
        ...source,
        startDate: "",
        daysOff: [],
        items: (source?.items || []).map((i, index) => ({
          ...i,
          id: `task-${index + 1}`,
          privateNotes: "",
          status: "planned",
          pinned: false,
        })),
      });
    } else fail("Unsupported schedule change");
    // Calendar changes cannot silently move completed, started or pinned work.
    for (const old of current.items || []) {
      const next = p.items.find((i) => i.id === old.id);
      if (
        fixed(old) &&
        (!next ||
          itemDates(current, old)[0] !== itemDates(p, next)[0] ||
          (old.status === "complete" &&
            JSON.stringify(itemDates(current, old)) !==
              JSON.stringify(itemDates(p, next))))
      )
        fail("Calendar change would move fixed work");
    }
    return p;
  }
  function projection(p, job, settings, visits) {
    return {
      business: text(settings.name, 120),
      contact: text(settings.contact, 1000),
      timezone: text(settings.timezone || "America/Chicago", 80),
      project: text(job.title, 160),
      items: p.items
        .filter((i) => i.visible)
        .map((i) => ({
          title: i.title,
          description: i.clientDescription,
          startDay: i.startDay,
          duration: i.duration,
          status: i.status,
          dates: itemDates(p, i),
          appointments: p.showTimes
            ? visits
                .filter((v) => v.scheduleItemId === i.id)
                .map((v) => ({ date: v.date, start: v.start, end: v.end }))
                .sort((a, b) =>
                  (a.date + a.start).localeCompare(b.date + b.start),
                )
            : [],
        })),
    };
  }
  return {
    date,
    add,
    normalize,
    working,
    dates,
    itemDates,
    fixed,
    change,
    projection,
  };
});
