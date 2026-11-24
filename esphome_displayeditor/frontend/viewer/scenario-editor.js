// @ts-check

import {
  countSuggestedScenarios,
  markActiveScenario,
  renderViewerScenarioButtons,
  viewerScenarioSet,
  viewerScenarioTemplate,
  viewerShortcut,
} from "./scenarios.js";

/** @typedef {(key: string, params?: Record<string, unknown>) => string} Translate */

/**
 * The Viewer's scenarios - hand-written device states (backend/viewer_scenarios.py) -
 * with their YAML editor, and the Viewer's own keys.
 *
 * Cancel, Escape and closing the Viewer compare the editor with what it held
 * when it was opened, so unapplied edits are never dropped without asking.
 *
 * @param {{
 *   doc: Document, viewer: () => any, state: any, api: (path: string, options?: any) => Promise<any>,
 *   t: Translate, toast: (message: string, error?: boolean) => void,
 *   beforeChange: () => void, changed: () => void,
 *   confirm: (message: string, options?: {danger?: boolean, confirmLabel?: string}) => Promise<boolean>,
 *   closeViewer: () => void,
 * }} deps
 */
export function createScenarioEditor({ doc, viewer, state, api, t, toast, beforeChange, changed, confirm, closeViewer }) {
  const $ = (/** @type {string} */ selector) => /** @type {any} */ (doc.querySelector(selector));
  let baseline = "";

  function render() {
    $("#viewer-scenarios").classList.remove("hidden");
    const { scenarios, suggestions } = viewerScenarioSet(state.project.viewer_scenarios);
    viewer().setScenarios(scenarios);
    renderViewerScenarioButtons(
      $("#viewer-scenario-list"), scenarios, (/** @type {any} */ scenario) => {
        viewer().runScenario(scenario);
        markActiveScenario($("#viewer-scenario-list"), scenario.name);
      },
      countSuggestedScenarios(suggestions),
    );
  }

  const editing = () => !$("#viewer-scenario-editor").classList.contains("hidden");

  /** @returns {Promise<boolean>} true when the editor may be closed. */
  async function mayLeave() {
    if (!editing() || $("#viewer-scenario-yaml").value === baseline) return true;
    return confirm(t("viewer.scenario.discardConfirm"), { danger: true, confirmLabel: t("common.discard") });
  }

  function open() {
    const { yaml, suggestions } = viewerScenarioSet(state.project.viewer_scenarios);
    // A first edit starts from what the import found in the configuration.
    $("#viewer-scenario-yaml").value = yaml || suggestions || viewerScenarioTemplate();
    const count = countSuggestedScenarios(suggestions);
    const insert = $("#viewer-scenario-suggestions");
    insert.textContent = t("viewer.scenario.insertSuggestions", { count });
    insert.classList.toggle("hidden", !count || !yaml);
    $("#viewer-scenario-error").classList.add("hidden");
    $("#viewer-scenario-editor").classList.remove("hidden");
    baseline = $("#viewer-scenario-yaml").value;
    $("#viewer-scenario-yaml").focus();
  }

  function close() {
    $("#viewer-scenario-editor").classList.add("hidden");
    baseline = "";
  }

  async function cancel() {
    if (await mayLeave()) close();
  }

  async function apply() {
    const yaml = $("#viewer-scenario-yaml").value;
    const error = $("#viewer-scenario-error");
    try {
      const result = await api("designer/viewer-scenarios/validate", {
        method: "POST",
        body: JSON.stringify({ content: yaml }),
      });
      beforeChange();
      const { suggestions } = viewerScenarioSet(state.project.viewer_scenarios);
      state.project.viewer_scenarios = { yaml, scenarios: result.scenarios, suggestions };
      changed();
      close();
      render();
      toast(t("viewer.scenario.saved"));
    } catch (/** @type {any} */ validationError) {
      error.textContent = validationError.message;
      error.classList.remove("hidden");
    }
  }

  async function requestClose() {
    if (await mayLeave()) closeViewer();
  }

  function reset() {
    viewer().reset();
    markActiveScenario($("#viewer-scenario-list"), null);
  }

  /** @type {Record<string, () => void>} */
  const commands = {
    pagePrevious: () => viewer().changePage(-1),
    pageNext: () => viewer().changePage(1),
    zoomIn: () => viewer().setZoom(viewer().zoom * 1.25),
    zoomOut: () => viewer().setZoom(viewer().zoom / 1.25),
    fit: () => viewer().fit(),
    zoom100: () => viewer().setZoom(1),
    reset,
  };

  /** @param {KeyboardEvent} event */
  function onKey(event) {
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.id === "viewer-scenario-yaml") {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        apply();
      } else if (event.key === "Tab" && !event.shiftKey) {
        event.preventDefault();
        const area = /** @type {HTMLTextAreaElement} */ (target);
        area.setRangeText("  ", area.selectionStart, area.selectionEnd, "end");
      }
      return;
    }
    const command = viewerShortcut(event, {
      typing: /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || "") || Boolean(target?.isContentEditable),
    });
    if (!command) return;
    event.preventDefault();
    commands[command]();
  }

  function bind() {
    $("#viewer-close").addEventListener("click", requestClose);
    $("#viewer-dialog").addEventListener("cancel", (/** @type {Event} */ event) => {
      // Escape inside the scenario editor leaves the editor, not the Viewer.
      event.preventDefault();
      if (editing()) cancel();
      else requestClose();
    });
    $("#viewer-dialog").addEventListener("keydown", onKey);
    $("#viewer-reset").addEventListener("click", reset);
    $("#viewer-scenario-edit").addEventListener("click", open);
    $("#viewer-scenario-cancel").addEventListener("click", cancel);
    $("#viewer-scenario-suggestions").addEventListener("click", () => {
      const area = $("#viewer-scenario-yaml");
      const { suggestions } = viewerScenarioSet(state.project.viewer_scenarios);
      area.value = `${area.value.replace(/\s*$/, "")}\n\n${suggestions}`;
      $("#viewer-scenario-suggestions").classList.add("hidden");
    });
    $("#viewer-scenario-apply").addEventListener("click", apply);
  }

  return { bind, render, close };
}
