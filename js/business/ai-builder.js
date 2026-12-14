import { createMaterialPlanner } from "./material-planner.js?v=materials-1";
const e = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
let dialog,
  epoch = 0,
  access = null,
  refreshControls;
export function clearAiBuilder() {
  epoch++;
  dialog?.remove();
  dialog = null;
  refreshControls = null;
  access = null;
}
export function setAiAccess(value) {
  if (
    value &&
    access &&
    ((value.featureVersion || 0) < (access.featureVersion || 0) ||
      (value.platformVersion || 0) < (access.platformVersion || 0))
  )
    return false;
  access = value;
  refreshControls?.();
  return true;
}
async function photoData(file) {
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
    file.size > 10 * 1024 * 1024
  )
    throw new Error(
      "Use JPEG, PNG or WebP photos up to 10 MB; export HEIC as JPEG.",
    );
  const image = await createImageBitmap(file, {
    imageOrientation: "from-image",
  });
  try {
    if (image.width * image.height > 25000000)
      throw new Error("Export a smaller photo (at most 25 megapixels).");
    const scale = Math.min(1, 1536 / Math.max(image.width, image.height)),
      canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    // Always re-encode, including small files, so original EXIF is never submitted.
    const blob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.8),
    );
    if (!blob || blob.size > 1024 * 1024)
      throw new Error(
        "This photo is still too large. Choose a smaller version.",
      );
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () =>
        reject(new Error("Unable to read this photo. Choose another file."));
      reader.readAsDataURL(blob);
    });
  } finally {
    image.close();
  }
}
export function openAiBuilder({
  API,
  clients,
  initialClient,
  onUse,
  isAuthorized,
  onCapabilities,
}) {
  dialog?.remove();
  const gen = ++epoch;
  const current = document.createElement("dialog");
  dialog = current;
  current.className = "ai-builder";
  current.setAttribute("aria-label", "AI Estimate Builder");
  const live = () => epoch === gen && current.isConnected && isAuthorized();
  let busy = false,
    proposal = null,
    lastState = "",
    timer,
    runId = "",
    photoVersion = 0,
    revision = null,
    nextWorkflow = null,
    materialSelection = null;
  const pendingKey = "savemhq-ai-pending-" + API.auth.currentUser.uid;
  const pending = () => {
    try {
      return sessionStorage.getItem(pendingKey) || "";
    } catch {
      return "";
    }
  };
  const remember = (id) => {
    try {
      if (id) sessionStorage.setItem(pendingKey, id);
      else sessionStorage.removeItem(pendingKey);
    } catch {
      /* Recovery still works while the dialog remains open. */
    }
  };
  current.innerHTML = `<header><p class="eyebrow">Optional drafting assistant</p><h2>AI Estimate Builder</h2><p>Describe the job. Review the scope, hours and prices before using anything.</p></header><form data-ai-input><div class="fields"><label>Customer<select name="clientId" aria-label="Customer" required><option value="">Choose a customer</option>${clients
    .filter((c) => !c.archived)
    .map((c) => `<option value="${e(c.id)}">${e(c.name)}</option>`)
    .join(
      "",
    )}</select></label><label>Pricing location (optional city/state)<input name="region" maxlength="160" placeholder="For example, Minneapolis, MN"></label><label class="wide">Job description<textarea name="description" required maxlength="8000" placeholder="What work needs to be done?"></textarea></label><label class="wide">Measurements and specifications (optional)<textarea name="measurements" maxlength="2000" placeholder="Known dimensions, quantities, materials or constraints"></textarea></label><label class="wide">Photos (optional, up to two)<input name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple></label></div><div class="ai-photos"></div><p class="help">Generating sends this job information, selected photos and relevant saved work items/rates to OpenAI. Photos are processed temporarily and are not saved as job photos. No message is sent to the customer.</p><p>Checklist building, store searches and drafts each use one allowance slot. Store searches also incur web-search charges.</p><p data-ai-allowance></p><div class="actions"><button type="submit" data-generate>Generate draft</button><button type="button" class="secondary" data-plan-materials>Build materials checklist</button><button type="button" class="secondary" data-check ${pending() ? "" : "hidden"}>Check last generation</button><button type="button" class="secondary" data-close>Close</button></div></form><p data-ai-status role="status" aria-live="polite"></p><section data-ai-result></section>`;
  if (initialClient && clients.some(c=>!c.archived && c.id===initialClient))
    current.querySelector('[name="clientId"]').value=initialClient;
  document.body.append(current);
  current.showModal();
  const status = (message, error = false) => {
    if (live()) {
      current.querySelector("[data-ai-status]").textContent = message;
      current.querySelector("[data-ai-status]").className = error
        ? "error"
        : "";
    }
  };
  const launch = (mode, payload = {}) => {
    if (busy || !access?.enabled || !access.materialShoppingSupported) return;
    const form = current.querySelector("[data-ai-input]");
    if (!form.reportValidity()) return;
    nextWorkflow = {mode, ...payload};
    form.requestSubmit();
  };
  const shopping = createMaterialPlanner({
    host: () => current.querySelector("[data-ai-result]"), uid: API.auth.currentUser.uid, status,
    request: launch,
    draft: selection => { materialSelection = selection; launch("estimate"); },
  });
  current.querySelector("[data-plan-materials]").onclick = () => launch("checklist");
  const setBusy = (value) => {
    busy = value;
    if (!live()) return;
    current
      .querySelectorAll(
        "[data-ai-input] input,[data-ai-input] textarea,[data-ai-input] select",
      )
      .forEach((el) => (el.disabled = value));
    updateControls();
  };
  function updateControls() {
    if (!live()) return;
    current.querySelector("[data-generate]").disabled =
      busy ||
      ["reserved", "submitted"].includes(lastState) ||
      !access?.enabled ||
      access.remaining <= 0;
    current.querySelector("[data-plan-materials]").disabled = busy || !access?.enabled || !access.materialShoppingSupported || access.remaining <= 0 || ["reserved","submitted"].includes(lastState);
    current.querySelector("[data-check]").disabled = busy;
    current
      .querySelectorAll("[data-ai-review] button, [data-ai-follow-up] button, [data-shopping] button")
      .forEach(
        (button) =>
          (button.disabled =
            busy || ["reserved", "submitted"].includes(lastState)),
      );
    current.querySelectorAll("[data-shopping] button").forEach(button => {
      button.disabled ||= !access?.enabled || !access.materialShoppingSupported || access.remaining <= 0;
    });
    const revise = current.querySelector("[data-revise]");
    if (revise) revise.disabled ||= !access?.enabled || access.remaining <= 0 || !access.followUpSupported;
    const backendNotice = current.querySelector("[data-follow-up-backend]");
    if (backendNotice) backendNotice.hidden = access?.followUpSupported === true;
    current.querySelector("[data-ai-allowance]").textContent = access?.enabled
      ? `${access.used} / ${access.limit} generations used this month (UTC). ${access.remaining} remaining.`
      : "AI generation is disabled. You can still build estimates manually.";
  }
  refreshControls = updateControls;
  updateControls();
  const close = () => {
    if (
      busy &&
      !confirm(
        "Close while generation continues? Reopen AI Builder and check its status to recover it.",
      )
    )
      return;
    if (
      !busy &&
      (proposal || shopping.active()) &&
      !confirm(
        "Close this AI draft? The last result can be recovered, but unsaved checklist choices and edits will be lost.",
      )
    )
      return;
    clearTimeout(timer);
    clearAiBuilder();
  };
  current.querySelector("[data-close]").onclick = close;
  current.oncancel = (event) => {
    event.preventDefault();
    close();
  };
  current.querySelector('[name="photos"]').onchange = async (event) => {
    const version = ++photoVersion;
    const target = current.querySelector(".ai-photos");
    target.replaceChildren();
    if (event.target.files.length > 2) {
      status("Choose at most two photos.", true);
      return;
    }
    try {
      for (const file of event.target.files) {
        const src = await photoData(file);
        if (!live() || version !== photoVersion) return;
        const image = document.createElement("img");
        image.src = src;
        image.alt = "Selected job photo";
        target.append(image);
      }
    } catch (error) {
      status(error.message, true);
    }
  };
  async function capabilities() {
    try {
      const caps = await API.aiEstimate({ action: "capabilities" });
      if (live()) {
        if (!setAiAccess(caps)) return;
        onCapabilities?.(caps);
        if (caps.activeRequestId && caps.activeRequestId !== runId) {
          runId = caps.activeRequestId;
          lastState = "submitted";
          clearTimeout(timer);
          timer = setTimeout(check, 4000);
          remember(caps.activeRequestId);
          current.querySelector("[data-check]").hidden = false;
        }
        updateControls();
      }
    } catch (error) {
      status(error.message, true);
    }
  }
  function receive(run) {
    if (!live()) return;
    runId = run.requestId;
    lastState = run.state;
    current.querySelector("[data-check]").hidden = false;
    if (run.state === "completed") {
      const form = current.querySelector("[data-ai-input]");
      if (!form.elements.description.value && run.job) {
        form.elements.clientId.value = run.clientId;
        for (const field of ["description", "measurements", "region"])
          form.elements[field].value = run.job[field] || "";
      }
      if (run.mode && run.mode !== "estimate") {
        proposal = null;
        if (run.mode === "checklist") materialSelection = null;
        shopping.render(run.result);
        status(run.mode === "checklist" ? "Check the materials you need, then look up prices or enter manual allowances." : "Store search complete. Verify package sizes, prices and local availability before selecting products.");
        return;
      }
      proposal = run;
      status(
        "Draft ready. Review suggested amounts, assumptions and missing information.",
      );
      renderProposal();
    } else if (["submitted", "reserved"].includes(run.state)) {
      status(
        "Generation is running. You can check its status without starting another paid request.",
      );
      timer = setTimeout(check, 4000);
    } else status(run.error || "No draft was generated.", true);
  }
  async function check() {
    if (!live()) return;
    clearTimeout(timer);
    const id = runId || pending();
    if (!id) {
      status("No previous generation in this browser session.");
      return;
    }
    setBusy(true);
    try {
      const run = await API.aiEstimate({ action: "status", requestId: id });
      if (live()) receive(run);
    } catch (error) {
      status(
        error.message + " Check again before generating another draft.",
        true,
      );
    } finally {
      if (live()) {
        setBusy(false);
        await capabilities();
      }
    }
  }
  current.querySelector("[data-check]").onclick = check;
  current.querySelector("[data-ai-input]").onsubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    const followUp = revision;
    revision = null;
    const workflow = nextWorkflow;
    nextWorkflow = null;
    if (shopping.active() && !workflow && !followUp && !proposal)
      return status("Review the materials checklist and use Generate estimate from checked materials.", true);
    if (
      proposal &&
      !confirm(
        followUp
          ? "Update this draft with your answers? This uses another generation and replaces the proposal, including any unsaved line edits."
          : "Replace this AI proposal? This uses another generation from your allowance.",
      )
    )
      return;
    if (
      lastState === "uncertain" &&
      !confirm(
        "The previous outcome is uncertain. Starting again uses another allowance slot. Continue?",
      )
    )
      return;
    const previousId = runId || pending();
    clearTimeout(timer);
    setBusy(true);
    status("Preparing your job information…");
    try {
      const files = workflow?.mode === "prices" ? [] : [...current.querySelector('[name="photos"]').files];
      if (files.length > 2) throw new Error("Choose at most two photos");
      if (followUp && proposal.job?.hadPhotos && !files.length)
        throw new Error("Reselect the original job photos before updating this recovered draft.");
      const photos = await Promise.all(files.map(photoData));
      if (!live()) return;
      const requestId = crypto.randomUUID();
      runId = requestId;
      remember(requestId);
      current.querySelector("[data-check]").hidden = false;
      const input = {
        action: "generate",
        requestId,
        clientId: current.querySelector('[name="clientId"]').value,
        description: current.querySelector('[name="description"]').value,
        measurements: current.querySelector('[name="measurements"]').value,
        region: current.querySelector('[name="region"]').value,
        photos,
        ...(materialSelection || {}),
        ...(workflow || {}),
        ...(followUp ? {
          sourceRequestId: proposal.requestId,
          followUp,
        } : {}),
      };
      status("Building an editable estimate…");
      const run = await API.aiEstimate(input);
      if (live()) receive(run);
    } catch (error) {
      if (
        [
          "functions/failed-precondition",
          "functions/permission-denied",
        ].includes(error.code)
      ) {
        runId = previousId;
        remember(previousId);
      }
      status(
        error.message +
          " If submission started, check its status before generating again.",
        true,
      );
    } finally {
      if (live()) {
        setBusy(false);
        await capabilities();
      }
    }
  };
  function renderProposal() {
    const { result } = proposal;
    if (proposal.job?.materialsConfirmed) materialSelection = {
      materialsConfirmed: true,
      chosenMaterials: proposal.job.chosenMaterials || [],
      materialNotes: proposal.job.materialNotes || "",
    };
    const numeric = (name, label, value, step = "0.01", cents = false) =>
      `<label>${label}<input data-field="${name}" type="number" min="0" step="${step}" value="${value == null ? "" : e(cents ? (value / 100).toFixed(2) : value)}" required></label>`;
    const followUpForm = `<form data-ai-follow-up class="ai-follow-up"><h4>Answer questions and refine this draft</h4><p>Answer what you know. Leave unknowns blank. Earlier answers carry forward. Each update uses one generation and replaces this proposal, including unsaved line edits.</p>${result.questions.map((question, index) => `<label>${e(question)}<textarea data-answer="${index}" maxlength="1000" placeholder="Your answer (optional)"></textarea></label>`).join("")}<label>Corrections to assumptions or other details<textarea name="corrections" maxlength="4000" placeholder="For example: homeowner supplies tile; include hauling away the old toilet."></textarea></label><p>Your answers stay internal. Review the revised scope and prices before using the draft.</p><p data-follow-up-backend hidden>Follow-up updates will be available after the AI backend update is deployed.</p><button type="submit" data-revise>Update draft with answers</button></form>`;
    current.querySelector("[data-ai-result]").innerHTML =
      `<hr><h3>Review AI proposal</h3><p>Generated for ${e(clients.find((c) => c.id === proposal.clientId)?.name || "selected customer")}.</p><div class="ai-review-notes"><h4>Assumptions to check</h4><ul>${result.assumptions.map((v) => `<li>${e(v)}</li>`).join("") || "<li>None supplied</li>"}</ul></div>${followUpForm}<form data-ai-review><label>Estimate title<input name="title" value="${e(result.title)}" maxlength="160" required></label><p>Saved business defaults: labor cost $${(result.pricing.costRateCents / 100).toFixed(2)}/hour · markup ${result.pricing.markupPercent}% · overhead ${result.pricing.overheadPercent}% · tax ${result.pricing.taxPercent}%. Per-item edits below take precedence. Update saved defaults in Business settings.</p><div data-ai-lines>${result.lines.map((line, index) => `<fieldset class="ai-line" data-index="${index}"><legend>Item ${index + 1} · ${e(line.source)}</legend><label class="check"><input type="checkbox" data-include-ai checked>Include this item</label><label class="check"><input type="checkbox" data-no-materials ${line.materialQuantity === 0 && line.materialUnitCostCents === 0 ? "checked" : ""}>No material purchase for this item (labor only or supplied)</label><div class="fields"><label>Work group<input data-field="group" value="${e(line.group)}" maxlength="160"></label><label>Client-visible scope<input data-field="description" value="${e(line.description)}" maxlength="4000" required></label>${numeric("minutes", "Labor minutes", line.minutes, "1")}${numeric("costRateCents", "Labor cost per hour ($)", line.costRateCents, "0.01", true)}${numeric("materialQuantity", "Material quantity", line.materialQuantity)}${numeric("materialUnitCostCents", "Material cost per unit ($)", line.materialUnitCostCents, "0.01", true)}${numeric("subcontractCents", "Subcontract cost ($)", line.subcontractCents, "0.01", true)}${numeric("travelCents", "Travel allowance ($)", line.travelCents, "0.01", true)}${numeric("otherCents", "Other cost ($)", line.otherCents, "0.01", true)}<label>Client selling price ($), blank uses markup<input data-field="priceCents" type="number" min="0" step="0.01" value="${line.priceCents == null ? "" : (line.priceCents / 100).toFixed(2)}"></label><label class="check"><input type="checkbox" data-field="taxable" ${line.taxable ? "checked" : ""}>Taxable line (verify local rules)</label></div><button type="button" class="secondary" data-remove-ai>Remove item</button></fieldset>`).join("")}</div><p>Blank quantities, labor or cost fields are unresolved, not zero. Enter a value (including zero when appropriate) or remove the item.</p><label class="check"><input type="checkbox" name="reviewed" required>I checked the scope, measurements, labor, suggested prices, assumptions and tax choices.</label><div class="actions"><button type="submit">Use this draft</button></div></form>`;
    current.querySelector("[data-ai-follow-up]").onsubmit = (event) => {
      event.preventDefault();
      if (busy || !access?.enabled || access.remaining <= 0 || !access.followUpSupported) return;
      const answers = [...event.target.querySelectorAll("[data-answer]")]
        .filter(field => field.value.trim())
        .map(field => `Question: ${result.questions[Number(field.dataset.answer)]}\nAnswer: ${field.value.trim()}`);
      const corrections = event.target.elements.corrections.value.trim();
      if (corrections) answers.push(`Corrections and additional job facts: ${corrections}`);
      const text = answers.join("\n\n");
      if (!text) return status("Answer a question or add a correction first.", true);
      if (text.length > 12000) return status("Please shorten your answers to 12,000 characters in total.", true);
      const inputForm = current.querySelector("[data-ai-input]");
      if (inputForm.elements.clientId.value !== proposal.clientId)
        return status("Select this draft’s original customer before updating it.", true);
      if (!inputForm.reportValidity()) return;
      revision = text;
      inputForm.requestSubmit();
    };
    updateControls();
    current.querySelectorAll(".ai-line").forEach(node => {
      const noMaterials = node.querySelector("[data-no-materials]");
      const fields = ["materialQuantity", "materialUnitCostCents"].map(name => node.querySelector(`[data-field="${name}"]`));
      let previous = fields.map(field => field.value);
      const apply = () => fields.forEach(field => { if (noMaterials.checked) field.value = "0"; field.readOnly = noMaterials.checked; });
      noMaterials.onchange = () => {
        if (noMaterials.checked) previous = fields.map(field => field.value);
        else fields.forEach((field,index) => field.value = previous[index]);
        apply();
      };
      apply();
      node.querySelector("[data-include-ai]").onchange = event => {
        node.querySelectorAll("input,textarea,select").forEach(field => {
          if (field !== event.target) field.disabled = !event.target.checked;
        });
      };
    });
    current.querySelectorAll("[data-remove-ai]").forEach(
      (button) =>
        (button.onclick = () => {
          if (confirm("Remove this proposed item?"))
            button.closest(".ai-line").remove();
        }),
    );
    current.querySelector("[data-ai-review]").onsubmit = async (event) => {
      event.preventDefault();
      const submit = event.target.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        const lines = [...current.querySelectorAll(".ai-line")].filter(node => node.querySelector("[data-include-ai]").checked).map((node) => {
          const source = result.lines[Number(node.dataset.index)];
          const line = { costRateCents: source.costRateCents };
          node.querySelectorAll("[data-field]").forEach((field) => {
            line[field.dataset.field] =
              field.type === "checkbox"
                ? field.checked
                : field.type === "number"
                  ? field.value === ""
                    ? null
                    : field.dataset.field.endsWith("Cents")
                      ? Math.round(Number(field.value) * 100)
                      : Number(field.value)
                  : field.value;
          });
          return line;
        });
        if (!lines.length) throw new Error("Keep at least one scope item");
        const draft = {
          clientId: proposal.clientId,
          title: event.target.querySelector('[name="title"]').value,
          lines,
          overheadPercent: result.pricing.overheadPercent,
          taxPercent: result.pricing.taxPercent,
          discountCents: 0,
          aiRequestId: proposal.requestId,
          aiResultHash: proposal.resultHash,
          aiReviewed: true,
        };
        const opened = await onUse(draft);
        if (live() && opened) {
          remember("");
          clearTimeout(timer);
          clearAiBuilder();
        } else if (live())
          status(
            "Unable to open the regular estimator. Your reviewed draft is still here.",
            true,
          );
      } catch (error) {
        status(error.message, true);
      } finally {
        submit.disabled = false;
      }
    };
  }
  capabilities();
}
window.addEventListener("beforeunload", (event) => {
  if (dialog?.open) {
    event.preventDefault();
    event.returnValue = "";
  }
});
