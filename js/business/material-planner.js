const e = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const money = cents => "$" + (cents / 100).toFixed(2);
export function createMaterialPlanner({host, uid, status, request, draft}) {
  let items = [], searchMap = [], checkedAt = "", zip = "", preferences = {};
  const key = "savemhq-material-stores-" + uid;
  try { preferences = JSON.parse(localStorage.getItem(key) || "{}"); } catch { /* Browser storage is optional. */ }
  let stores = Array.isArray(preferences?.stores) ? preferences.stores.filter(s=>["homeDepot","lowes","menards"].includes(s)) : ["homeDepot", "lowes", "menards"], supplierDomain = typeof preferences?.supplierDomain === "string" ? preferences.supplierDomain : "";
  function render(result) {
    if (result.kind === "checklist") {
      items = result.items.map(item => ({...item, included:false, supply:"buy", options:[], option:"manual", packageQuantity:"", manualPrice:""}));
    } else {
      checkedAt = result.checkedAt;
      zip = result.zip;
      if (!items.length) { items = result.items.map(item => ({...item,included:false,supply:"buy",option:"manual",packageQuantity:"",manualPrice:""})); searchMap = items; }
      for (const found of result.items) {
        const item = searchMap[Number(found.id)];
        if (item) { item.options = found.options; item.note = found.note; item.option = "manual"; }
      }
    }
    const element = host();
    element.innerHTML = `<section data-shopping><h3>Materials checklist</h3><p>Check what this job needs. Mark supplies you already have or the customer provides. Review quantities; AI cannot measure accurately from photos.</p>${result.questions?.length ? `<div class="ai-review-notes"><h4>Confirm before buying</h4><ul>${result.questions.map(q=>`<li>${e(q)}</li>`).join("")}</ul></div>`:""}<form data-shopping-form>${items.map((item,index)=>`<fieldset data-material="${index}"><legend><label class="check"><input type="checkbox" data-value="included" ${item.included?"checked":""}>${e(item.name)}</label></legend><div class="fields"><label>Who supplies this?<select data-value="supply"><option value="buy">Buy for this job</option><option value="have" ${item.supply==="have"?"selected":""}>Already have it</option><option value="customer" ${item.supply==="customer"?"selected":""}>Customer supplies it</option></select></label><label>Required quantity (verify)<input type="number" data-value="quantity" min="0" max="1000000" step="any" value="${e(item.quantity)}"></label><label>Required quantity unit<input data-value="unit" maxlength="100" value="${e(item.unit)}"></label></div><p>${e(item.notes || "")}</p><p>${e(item.note || "")}</p>${item.options?.length ? `<h4>Online product options</h4><p>Listed prices; local availability, delivery, tax and rebates are not confirmed. Checked ${e(checkedAt)} for ZIP ${e(zip)}.</p><div class="material-options">${item.options.map((option,i)=>`<label><input type="radio" name="product-${index}" value="${i}" ${String(item.option)===String(i)?"checked":""}><strong>${e(option.name)} — ${money(option.priceCents)}</strong><br>${e(option.package)}<br><a href="${e(option.url)}" target="_blank" rel="noopener noreferrer">${e(new URL(option.url).hostname)} · View listing</a><br><small>${e(option.evidence)}</small></label>`).join("")}<label><input type="radio" name="product-${index}" value="manual" ${item.option==="manual"?"checked":""}>Use a manual price / allowance</label></div>`:""}<div class="fields"><label>Packages to buy (verify coverage and round up)<input type="number" data-value="packageQuantity" min="0" max="1000000" step="1" value="${e(item.packageQuantity)}" placeholder="Required for purchases"></label><label>Manual price per package ($)<input type="number" data-value="manualPrice" min="0" max="1000000" step="0.01" value="${e(item.manualPrice)}" placeholder="Required when no product selected"></label></div></fieldset>`).join("")}<fieldset><legend>Where to look</legend><div class="fields"><label>Job ZIP code<input name="zip" inputmode="numeric" maxlength="10" value="${e(zip)}" placeholder="US ZIP code"></label><label>Preferred local supplier domain (optional)<input name="supplierDomain" maxlength="200" value="${e(supplierDomain)}" placeholder="supplier.com"></label></div><div class="actions">${[["homeDepot","Home Depot"],["lowes","Lowe’s"],["menards","Menards"]].map(([id,label])=>`<label class="check"><input name="store" type="checkbox" value="${id}" ${stores.includes(id)?"checked":""}>${label}</label>`).join("")}</div><p>Search up to eight checked purchase items at a time. Searches use OpenAI web search and incur search/token charges; each search uses one allowance slot. Search sends material names, quantities and ZIP only, without job photos or customer details.</p><button type="button" data-price-search>Find store prices for checked items</button></fieldset><label class="check"><input type="checkbox" name="reviewed">I reviewed which materials are needed, who supplies them, package coverage, package counts and prices.</label><button type="submit">Generate estimate from checked materials</button></form></section>`;
    element.querySelectorAll("[data-material]").forEach(node => {
      const item = items[Number(node.dataset.material)];
      node.oninput = event => {
        const field = event.target;
        if (field.dataset.value) item[field.dataset.value] = field.type === "checkbox" ? field.checked : field.value;
        if (field.type === "radio") item.option = field.value;
      };
    });
    element.querySelector("[data-price-search]").onclick = () => {
      const form = element.querySelector("form");
      searchMap = items.filter(item=>item.included && item.supply === "buy");
      if (!searchMap.length || searchMap.length > 8) return status("Check between one and eight materials you need to buy.",true);
      zip = form.elements.zip.value.trim();
      stores = [...form.querySelectorAll('[name="store"]:checked')].map(field=>field.value);
      supplierDomain = form.elements.supplierDomain.value.trim();
      if (!/^\d{5}(?:-\d{4})?$/.test(zip)) return status("Enter a US ZIP code for the job.",true);
      if (!stores.length && !supplierDomain) return status("Choose a store or enter a local supplier domain.",true);
      try { localStorage.setItem(key, JSON.stringify({stores,supplierDomain})); } catch { /* Optional preference. */ }
      request("prices", {zip,stores,supplierDomain,shoppingItems:searchMap.map(item=>({name:item.name,unit:item.unit,quantity:item.quantity === "" || item.quantity === null ? null : Number(item.quantity)}))});
    };
    element.querySelector("form").onsubmit = event => {
      event.preventDefault();
      if (!event.target.elements.reviewed.checked) return status("Review the checklist and confirm it before generating an estimate.",true);
      const purchases = items.filter(item=>item.included && item.supply === "buy");
      if (purchases.length > 8) return status("Choose up to eight purchase items for one estimate.",true);
      const chosenMaterials = [];
      for (const item of purchases) {
        const option = item.options?.[Number(item.option)];
        const quantity = Number(item.packageQuantity);
        const price = option ? option.priceCents : Math.round(Number(item.manualPrice)*100);
        if (item.packageQuantity === "" || !Number.isSafeInteger(quantity) || quantity <= 0 || (!option && item.manualPrice === "") || !Number.isSafeInteger(price) || price < 0) return status(`Enter packages to buy and a selected product or manual price for ${item.name}.`,true);
        chosenMaterials.push({name:option?.name || item.name,unit:option?.package || item.unit,quantity,unitCostCents:price});
      }
      draft({materialsConfirmed:true,chosenMaterials,materialNotes:items.filter(item=>item.included).map(item=>`${item.name}: ${item.supply === "buy" ? "purchase" : item.supply === "customer" ? "customer supplied; no material charge" : "already available; no material charge"}`).join("\n")});
    };
  }
  return {render, active:()=>items.length > 0};
}
