// @ts-check

import { formatKeys, SHORTCUT_OVERVIEW } from "./shortcuts.js";

/**
 * The keyboard shortcut overview ("?" or the toolbar's "?" button), built
 * fresh on every open so it follows a language switch.
 * @param {Document} doc
 * @param {(key: string) => string} t
 */
export function showShortcutHelp(doc, t) {
  // Spell Mod as ⌘ on Apple keyboards.
  const mac = /Mac|iPhone|iPad/.test(doc.defaultView?.navigator.platform || "");
  const dialog = doc.createElement("dialog");
  dialog.className = "shortcuts-dialog";
  dialog.setAttribute("aria-label", t("shortcuts.title"));
  const heading = doc.createElement("div");
  heading.className = "dialog-heading";
  const title = doc.createElement("h2");
  title.textContent = t("shortcuts.title");
  const close = doc.createElement("button");
  close.type = "button";
  close.className = "icon-button";
  close.textContent = "×";
  close.setAttribute("aria-label", t("dialog.common.cancel"));
  close.addEventListener("click", () => dialog.close());
  heading.append(title, close);
  const list = doc.createElement("dl");
  list.className = "shortcuts-list";
  for (const row of SHORTCUT_OVERVIEW) {
    const keys = doc.createElement("dt");
    const kbd = doc.createElement("kbd");
    kbd.textContent = formatKeys(row.keys, mac);
    keys.append(kbd);
    const label = doc.createElement("dd");
    label.textContent = t(row.label);
    list.append(keys, label);
  }
  dialog.append(heading, list);
  dialog.addEventListener("close", () => dialog.remove());
  doc.body.append(dialog);
  dialog.showModal();
  return dialog;
}
