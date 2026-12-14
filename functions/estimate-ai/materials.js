"use strict";
const fail = message => { throw new Error(message); };
const text = (value, max = 300) => typeof value === "string" && value.trim().length <= max ? value.trim() : fail("Invalid material text");
const number = (value, max = 1000000) => Number.isFinite(value) && value >= 0 && value <= max ? value : fail("Invalid material quantity");
const stores = {homeDepot: "homedepot.com", lowes: "lowes.com", menards: "menards.com"};
function domain(value) {
  const host = text(value, 200).toLowerCase().replace(/^www\./, "");
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host) || /(^|\.)(localhost|local|internal|test|example)$/.test(host)) fail("Enter a public supplier domain, such as supplier.com");
  return host;
}
function input(p) {
  const mode = p.mode || "estimate";
  if (!["estimate", "checklist", "prices"].includes(mode)) fail("Invalid AI workflow");
  const items = (p.shoppingItems || []);
  if (!Array.isArray(items) || items.length > 8) fail("Search up to eight materials at a time");
  const shoppingItems = items.map((item, i) => ({id: String(i), name: text(item.name), unit: text(item.unit, 100), quantity: item.quantity == null ? null : number(item.quantity)}));
  const selectedStores = p.stores || ["homeDepot", "lowes", "menards"];
  if (!Array.isArray(selectedStores) || selectedStores.length > 3 || selectedStores.some(s => !stores[s])) fail("Choose supported stores");
  const domains = [...new Set(selectedStores.map(s => stores[s]))];
  if (p.supplierDomain) domains.push(domain(p.supplierDomain));
  const zip = text(p.zip || "", 10);
  if (mode === "prices" && (!/^\d{5}(?:-\d{4})?$/.test(zip) || !shoppingItems.length || !domains.length)) fail("Choose materials, stores and a US ZIP code before searching");
  const chosen = p.chosenMaterials || [];
  if (!Array.isArray(chosen) || chosen.length > 8) fail("Choose up to eight material products");
  const chosenMaterials = chosen.map(m => {
    if (!Number.isSafeInteger(m.unitCostCents) || m.unitCostCents < 0 || m.unitCostCents > 100000000) fail("Enter a material package price");
    return {name: text(m.name), unit: text(m.unit, 100), quantity: number(m.quantity), unitCostCents: m.unitCostCents};
  });
  return {mode, shoppingItems, domains, zip, chosenMaterials, materialsConfirmed: p.materialsConfirmed === true, materialNotes:text(p.materialNotes || "", 8000)};
}
const str = maxLength => ({type:"string", maxLength});
const obj = properties => ({type:"object", additionalProperties:false, properties, required:Object.keys(properties)});
const qty = {type:["number","null"], minimum:0, maximum:1000000};
const checklistSchema = obj({items:{type:"array", maxItems:20, items:obj({name:str(300), quantity:qty, unit:str(100), notes:str(1000)})}, questions:{type:"array", maxItems:10, items:str(1000)}});
const pricesSchema = obj({items:{type:"array", maxItems:8, items:obj({id:str(20), options:{type:"array", maxItems:3, items:obj({name:str(300), package:str(300), priceCents:{type:"integer", minimum:0, maximum:100000000}, url:str(2000), evidence:str(1000)})}, note:str(1000)})}});
function allowedUrl(value, domains) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
    return domains.some(d => url.hostname === d || url.hostname.endsWith("." + d));
  } catch { return false; }
}
function result(raw, context, sources = [], checkedAt) {
  if (context.mode === "checklist") {
    if (!Array.isArray(raw?.items) || raw.items.length > 20 || !Array.isArray(raw.questions) || raw.questions.length > 10) fail("Invalid materials checklist");
    return {kind:"checklist", items:raw.items.map((item, i) => ({id:String(i), name:text(item.name), unit:text(item.unit,100), quantity:item.quantity === null ? null : number(item.quantity), notes:text(item.notes,1000)})), questions:raw.questions.map(q => text(q,1000))};
  }
  if (!Array.isArray(raw?.items) || raw.items.length > 8) fail("Invalid store results");
  const found = new Map();
  for (const item of raw.items) {
    if (!context.shoppingItems.some(m => m.id === item.id) || found.has(item.id) || !Array.isArray(item.options) || item.options.length > 3) fail("Invalid material product references");
    const options = item.options.filter(o => allowedUrl(o.url,context.domains) && sources.includes(o.url) && typeof o.evidence === "string" && o.evidence.length > 0 && (context.evidenceText || "").includes(o.evidence) && [...o.evidence.matchAll(/\$\s?([0-9,]+(?:\.[0-9]{1,2})?)/g)].some(m => Math.round(Number(m[1].replace(/,/g,""))*100) === o.priceCents)).map(o => {
      if (!Number.isSafeInteger(o.priceCents) || o.priceCents < 0 || o.priceCents > 100000000) fail("Invalid listing price");
      return {name:text(o.name), package:text(o.package), priceCents:o.priceCents, url:text(o.url,2000), evidence:text(o.evidence,1000)};
    });
    found.set(item.id,{options,note:options.length ? text(item.note,1000) : "No sourced online price found. Check the store or enter a manual allowance."});
  }
  return {kind:"prices", zip:context.zip, checkedAt, items:context.shoppingItems.map(item => ({...item, ...(found.get(item.id) || {options:[],note:"No sourced online price found. Enter a manual allowance or check with the store."})}))};
}
module.exports = {input, result, checklistSchema, pricesSchema, allowedUrl};
