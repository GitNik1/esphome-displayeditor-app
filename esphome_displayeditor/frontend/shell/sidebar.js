// @ts-check

// The left sidebar used to stack eight collapsible sections in one scroll
// column; whatever was needed was usually below the fold. One tab shows one
// concern at full height. Remembered per browser, like the property groups.
const SIDEBAR_TAB_KEY = "designer.sidebarTab";
export const SIDEBAR_TABS = ["widgets", "tree", "library", "display"];

/** @param {Storage | null} storage @returns {string} */
function storedTab(storage) {
  try {
    return storage?.getItem(SIDEBAR_TAB_KEY) || "widgets";
  } catch {
    // Private browsing: start on the palette.
    return "widgets";
  }
}

/**
 * @param {Document} doc
 * @param {string} tab
 * @param {boolean} [persist]
 */
export function setSidebarTab(doc, tab, persist = true) {
  const active = SIDEBAR_TABS.includes(tab) ? tab : "widgets";
  const panel = /** @type {HTMLElement | null} */ (doc.querySelector(".palette-panel"));
  if (panel) panel.dataset.activeTab = active;
  doc.querySelectorAll("#sidebar-tabs .sidebar-tab").forEach((node) => {
    const button = /** @type {HTMLElement} */ (node);
    const selected = button.dataset.sidebarTab === active;
    button.classList.toggle("active", selected);
    button.setAttribute("aria-selected", String(selected));
  });
  if (!persist) return;
  try {
    doc.defaultView?.localStorage.setItem(SIDEBAR_TAB_KEY, active);
  } catch {
    // Without localStorage the tab simply resets on reload.
  }
}

/** @param {Document} doc */
export function bindSidebarTabs(doc) {
  let storage = null;
  try {
    storage = doc.defaultView?.localStorage ?? null;
  } catch {
    storage = null;
  }
  setSidebarTab(doc, storedTab(storage), false);
  doc.querySelectorAll("#sidebar-tabs .sidebar-tab").forEach((node) => {
    const button = /** @type {HTMLElement} */ (node);
    button.addEventListener("click", () => setSidebarTab(doc, button.dataset.sidebarTab || "widgets"));
  });
}

/**
 * Native <details> has no "close on outside click / Escape / after picking
 * an action" - every dropdown-style menu (`details.popover-menu`) in the
 * designer shares this.
 * @param {Document} doc
 */
export function bindPopoverMenus(doc) {
  const menus = () => /** @type {HTMLDetailsElement[]} */ ([...doc.querySelectorAll("details.popover-menu")]);
  doc.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    for (const menu of menus()) {
      if (!menu.open) continue;
      if (!target || !menu.contains(target)) menu.open = false;
      // A menu action is done once clicked; fields and selects keep it open.
      else if (target.closest("button") && !target.closest("summary")) menu.open = false;
    }
  });
  doc.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    for (const menu of menus()) {
      if (!menu.open) continue;
      menu.open = false;
      /** @type {HTMLElement | null} */ (menu.querySelector("summary"))?.focus();
    }
  });
}
