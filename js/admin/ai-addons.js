const e = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
let dialog,
  epoch = 0;
export function hasUnsavedAddons() {
  return Boolean(dialog?.open && dialog.dataset.dirty);
}
export function clearAddons() {
  epoch++;
  dialog?.remove();
  dialog = null;
}
export async function openAddons(uid, email, API) {
  clearAddons();
  const gen = epoch;
  const current = document.createElement("dialog");
  dialog = current;
  current.className = "person-editor ai-addons";
  current.setAttribute("aria-label", "Business add-ons");
  current.innerHTML =
    '<h2>Business add-ons</h2><p role="status">Loading…</p><button type="button" data-close>Close</button>';
  document.body.append(current);
  current.showModal();
  const live = () =>
    epoch === gen &&
    current.isConnected &&
    API.auth.currentUser?.email?.toLowerCase() === API.ADMIN_EMAIL;
  const close = () => {
    if (busy) return;
    if (!current.dataset.dirty || confirm("Discard unsaved add-on changes?"))
      clearAddons();
  };
  current.querySelector("[data-close]").onclick = close;
  current.oncancel = (event) => {
    event.preventDefault();
    close();
  };
  let data,
    busy = false;
  async function load() {
    data = await API.aiConfiguration(uid);
    if (!live()) return;
    current.dataset.dirty = "";
    current.innerHTML = `<h2>Business add-ons</h2><p>${e(email)}</p><p>These options are saved separately from section access. AI also requires account approval and Handyman Business access.</p><fieldset><legend>AI Estimate Builder</legend><label class="access-choice"><input name="enabled" type="checkbox" ${data.feature.aiEstimates.enabled ? "checked" : ""}>Enable AI estimates for this business</label><label class="field-label">Monthly allowance<input name="limit" type="number" min="0" max="10000" step="1" value="${data.feature.aiEstimates.monthlyLimit}"></label><p>${e(data.month)} UTC · ${e(data.usage.used || 0)} / ${e(data.feature.aiEstimates.monthlyLimit)} used · ${e(data.usage.inputTokens || 0)} input / ${e(data.usage.outputTokens || 0)} output tokens</p><button type="button" data-save>Save business add-on</button></fieldset><fieldset><legend>Platform-wide AI switch</legend><p>Controls AI estimate generation for every business. Individual grants are preserved when paused.</p><label class="access-choice"><input name="platform" type="checkbox" ${data.platform.enabled ? "checked" : ""}>Allow AI estimate generation platform-wide</label><button type="button" data-platform>Save platform switch</button></fieldset><p role="status" data-status></p><div class="editor-actions"><button type="button" data-reload>Reload latest</button><button type="button" data-close>Close</button></div>`;
    current.querySelector("[data-close]").onclick = close;
    current.querySelector("[data-reload]").onclick = () => {
      if (
        !current.dataset.dirty ||
        confirm("Reload and discard unsaved changes?")
      )
        load().catch(showError);
    };
    current.oninput = () => {
      current.dataset.dirty = "true";
    };
    current.querySelector("[data-save]").onclick = () => save(false);
    current.querySelector("[data-platform]").onclick = () => save(true);
  }
  const showError = (error) => {
    if (live())
      current.querySelector('[data-status], [role="status"]').textContent =
        error.message;
  };
  async function save(platformOnly) {
    busy = true;
    current.querySelector("[data-status]").textContent = "Saving…";
    current
      .querySelectorAll("button,input")
      .forEach((el) => (el.disabled = true));
    try {
      await API.saveAiConfiguration(
        uid,
        platformOnly ? data.platform : data.feature,
        {
          enabled: current.querySelector(
            `[name="${platformOnly ? "platform" : "enabled"}"]`,
          ).checked,
          monthlyLimit: current.querySelector('[name="limit"]').value,
        },
        platformOnly,
      );
      if (!live()) return;
      await load();
      if (live())
        current.querySelector("[data-status]").textContent =
          "Saved. Current estimates and manual estimation remain available.";
    } catch (error) {
      showError(error);
    } finally {
      busy = false;
      if (live())
        current
          .querySelectorAll("button,input")
          .forEach((el) => (el.disabled = false));
    }
  }
  try {
    await load();
  } catch (error) {
    showError(error);
  }
}
