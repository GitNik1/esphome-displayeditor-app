// @ts-check

/**
 * Pages and layers as tabs: every surface is one click away and the active
 * one is visible without opening a dropdown.
 * @param {HTMLElement} container `#surface-tabs`
 * @param {{key: string, kind: string, label: string, surface?: any}[]} entries
 * @param {string} activeKey
 * @param {(key: string) => void} select
 */
export function renderSurfaceTabs(container, entries, activeKey, select) {
  const doc = container.ownerDocument;
  container.replaceChildren(...entries.map((item) => {
    const tab = doc.createElement("button");
    tab.type = "button";
    tab.className = `surface-tab surface-tab-${item.kind}`;
    tab.setAttribute("role", "tab");
    tab.dataset.surfaceKey = item.key;
    tab.textContent = item.label;
    const selected = item.key === activeKey;
    tab.classList.toggle("active", selected);
    tab.setAttribute("aria-selected", String(selected));
    if (item.kind === "page" && item.surface?.skip) tab.classList.add("skipped");
    tab.addEventListener("click", () => select(item.key));
    return tab;
  }));
  container.querySelector(".surface-tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * The same facts where the eye already is: the project menu button names
 * the open project and flags unsaved work; an empty canvas says how to start.
 * @param {Document} doc
 * @param {{name: string, dirty: boolean, emptyCanvas: boolean}} status
 */
export function renderProjectStatus(doc, { name, dirty, emptyCanvas }) {
  const label = doc.querySelector("#project-menu-label");
  if (label) label.textContent = name;
  doc.querySelector("#project-dirty-dot")?.classList.toggle("hidden", !dirty);
  doc.querySelector("#project-menu")?.classList.toggle("dirty", dirty);
  doc.querySelector("#canvas-empty-hint")?.classList.toggle("hidden", !emptyCanvas);
}
