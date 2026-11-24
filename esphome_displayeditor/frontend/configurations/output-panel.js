// @ts-check

/**
 * Check, diff and validate share one output panel (`#config-output`). Its
 * header (`#config-output-head`, right above it) says which action produced
 * the text and whether it passed, and can close the panel.
 */

/** @param {HTMLElement} output @returns {HTMLElement | null} */
function headOf(output) {
  return output.ownerDocument.querySelector("#config-output-head");
}

/**
 * @param {HTMLElement} output
 * @param {string} title the action, already translated
 * @param {"ok" | "error" | "info"} status
 */
export function showOutputPanel(output, title, status) {
  const head = headOf(output);
  if (head) {
    const label = head.querySelector("#config-output-title");
    if (label) label.textContent = title;
    head.dataset.status = status;
    head.classList.remove("hidden");
  }
  output.classList.remove("hidden");
}

/** @param {HTMLElement} output */
export function hideOutputPanel(output) {
  headOf(output)?.classList.add("hidden");
  output.classList.add("hidden");
}
