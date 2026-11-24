// @ts-check

/**
 * A button marked `data-close-dialog` closes the dialog it sits in - one
 * delegated listener instead of a click handler per close/cancel button.
 * @param {Document} doc
 */
export function bindDialogCloseButtons(doc) {
  doc.addEventListener("click", (event) => {
    const target = /** @type {Element | null} */ (event.target instanceof Element ? event.target : null);
    target?.closest("[data-close-dialog]")?.closest("dialog")?.close();
  });
}
