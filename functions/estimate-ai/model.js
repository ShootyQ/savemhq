"use strict";
const crypto = require("node:crypto");
const F = require("../business/finance");
const Materials = require("./materials");
const fail = (message) => {
  throw new Error(message);
};
const id = (value) =>
  typeof value === "string" && /^[\w-]{1,100}$/.test(value)
    ? value
    : fail("Invalid record identifier");
const text = (v, max) =>
  typeof v === "string" && v.length <= max
    ? v.trim()
    : fail("Text is missing or too long");
const hash = (value) =>
  crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const approved = (a) =>
  a?.status === "approved" &&
  Array.isArray(a.accessSections) &&
  a.accessSections.includes("business");
function allowance(config) {
  const n = config?.aiEstimates?.monthlyLimit ?? 100;
  if (!Number.isInteger(n) || n < 0 || n > 10000)
    fail("Monthly allowance must be a whole number from 0 to 10000");
  return n;
}
function input(p) {
  id(p.requestId);
  id(p.clientId);
  const description = text(p.description, 8000);
  if (!description) fail("Describe the job first");
  if (!Array.isArray(p.photos || []) || (p.photos || []).length > 2)
    fail("Choose at most two photos");
  const photos = (p.photos || []).map((photo) => {
    if (
      typeof photo !== "string" ||
      photo.length > 1400000 ||
      !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(photo)
    )
      fail("Use JPEG, PNG or WebP photos up to 1 MB after resizing");
    return photo;
  });
  return {
    ...Materials.input(p),
    requestId: p.requestId,
    clientId: p.clientId,
    description,
    measurements: text(p.measurements || "", 2000),
    region: text(p.region || "", 160),
    sourceRequestId: p.sourceRequestId ? id(p.sourceRequestId) : "",
    followUp: text(p.followUp || "", 12000),
    photos,
  };
}
const money = { type: ["integer", "null"], minimum: 0, maximum: 10000000000 };
const properties = {
  templateId: { type: ["string", "null"], maxLength: 100 },
  group: { type: "string", maxLength: 160 },
  description: { type: "string", maxLength: 4000 },
  minutes: { type: ["integer", "null"], minimum: 0, maximum: 100000 },
  materialQuantity: { type: ["number", "null"], minimum: 0, maximum: 1000000 },
  materialUnitCostCents: money,
  subcontractCents: money,
  travelCents: money,
  otherCents: money,
};
const schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string", maxLength: 160 },
    lines: {
      type: "array",
      minItems: 1,
      maxItems: 30,
      items: {
        type: "object",
        additionalProperties: false,
        properties,
        required: Object.keys(properties),
      },
    },
    assumptions: {
      type: "array",
      maxItems: 20,
      items: { type: "string", maxLength: 1000 },
    },
    questions: {
      type: "array",
      maxItems: 20,
      items: { type: "string", maxLength: 1000 },
    },
  },
  required: ["title", "lines", "assumptions", "questions"],
};
const costs = [
  "minutes",
  "materialQuantity",
  "materialUnitCostCents",
  "subcontractCents",
  "travelCents",
  "otherCents",
];
function pricing(settings = {}) {
  return {
    costRateCents: F.integer(settings.costRateCents || 0),
    markupPercent: F.rate(settings.markupPercent || 0),
    overheadPercent: F.rate(settings.overheadPercent || 0),
    taxPercent: F.rate(settings.taxPercent || 0),
  };
}
function catalog(rows) {
  return rows
    .filter((t) => !t.archived)
    .slice(0, 20)
    .map((t) => ({ id: t.id, ...F.line(t) }));
}
function result(raw, context) {
  if (context.mode && context.mode !== "estimate")
    return Materials.result(raw, context, context.sources || [], context.checkedAt);
  if (!raw || Object.keys(raw).some((k) => !schema.required.includes(k)))
    fail("AI returned an invalid estimate. Try a smaller scope.");
  const title = text(raw.title, 160);
  if (!title) fail("AI returned an empty title");
  if (!Array.isArray(raw.lines) || !raw.lines.length || raw.lines.length > 30)
    fail("AI must return 1–30 scope items");
  const lines = raw.lines.map((l) => {
    if (
      !l ||
      Object.keys(l).length !== Object.keys(properties).length ||
      Object.keys(l).some((k) => !Object.hasOwn(properties, k))
    )
      fail("AI returned invalid scope fields");
    if (l.templateId !== null) {
      const template =
        context.catalog.find((t) => t.id === l.templateId) ||
        fail("AI referenced an unavailable saved item");
      return {
        ...F.line(template),
        source: "Saved work item",
        templateId: template.id,
      };
    }
    const line = {
      group: text(l.group, 160),
      description: text(l.description, 4000),
      costRateCents: context.pricing.costRateCents || null,
      taxable: false,
      priceCents: null,
      source: "AI suggestion — verify",
      templateId: "",
    };
    if (!line.description) fail("AI returned an empty scope item");
    for (const key of costs) {
      const v = l[key];
      if (v === null) {
        line[key] = null;
        continue;
      }
      if (key === "materialQuantity") {
        if (!Number.isFinite(v) || v < 0 || v > 1000000)
          fail("AI returned an invalid quantity");
      } else {
        F.integer(v);
        if (key === "minutes" && v > 100000)
          fail("AI returned excessive labor hours");
      }
      line[key] = v;
    }
    return line;
  });
  const notes = (key) => {
    if (!Array.isArray(raw[key]) || raw[key].length > 20)
      fail("AI returned invalid review notes");
    return raw[key].map((v) => text(v, 1000));
  };
  if (context.materialsConfirmed) {
    // Selected products are authoritative: never count the model's material allowances as well.
    for (const line of lines) {
      if (line.templateId && line.materialCents > 0) fail("Choose labor-only saved work items when using the reviewed materials checklist");
      line.materialQuantity = 0;
      line.materialUnitCostCents = 0;
    }
    for (const item of context.chosenMaterials) lines.push({
      group: "Materials", description: `${item.name} (${item.unit})`,
      minutes: 0, costRateCents: 0, materialQuantity: item.quantity,
      materialUnitCostCents: item.unitCostCents, subcontractCents: 0,
      travelCents: 0, otherCents: 0, taxable: false, priceCents: null,
      source: "Owner-selected material — verify package and tax", templateId: "",
    });
    if (lines.length > 30) fail("Too many work and material items. Reduce the scope.");
  }
  return {
    title,
    lines,
    assumptions: notes("assumptions"),
    questions: notes("questions"),
    pricing: context.pricing,
  };
}
function completeLines(lines) {
  if (!Array.isArray(lines) || !lines.length) fail("Add scope items");
  for (const l of lines) {
    for (const key of [...costs, "costRateCents"])
      if (typeof l[key] !== "number" || !Number.isFinite(l[key]))
        fail(
          "Complete every quantity, labor and cost field before saving the AI draft",
        );
  }
}
module.exports = {
  id,
  hash,
  approved,
  allowance,
  input,
  schema,
  pricing,
  catalog,
  result,
  completeLines,
};
