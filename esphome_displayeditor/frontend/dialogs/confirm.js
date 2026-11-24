// @ts-check

/**
 * A yes/no question in an app dialog instead of the browser's confirm():
 * confirm() blocks the whole tab, ignores the app's language and theme,
 * cannot mark a destructive choice, and is suppressed entirely by some
 * embedded browsers (the Home Assistant companion app among them) - which
 * silently turned every "really delete?" into a no-op there.
 *
 * A destructive question (`danger`) gets a red confirm button and starts
 * with the focus on Cancel, so Enter never confirms it by accident.
 * Escape cancels.
 *
 * Both button labels are passed on every call: the previous question may
 * have said "Löschen", and a language switch may have happened since.
 *
 * @param {HTMLDialogElement} dialog the `#confirm-dialog` element
 * @param {{message: string, confirmLabel: string, cancelLabel: string, danger?: boolean}} options
 * @returns {Promise<boolean>}
 */
export function askConfirm(dialog, { message, confirmLabel, cancelLabel, danger = false }) {
  const text = /** @type {HTMLElement} */ (dialog.querySelector("[data-role=message]"));
  const accept = /** @type {HTMLButtonElement} */ (dialog.querySelector("[data-action=ok]"));
  const cancel = /** @type {HTMLButtonElement} */ (dialog.querySelector("[data-action=cancel]"));
  text.textContent = message;
  accept.textContent = confirmLabel;
  cancel.textContent = cancelLabel;
  accept.classList.toggle("danger", danger);
  accept.classList.toggle("primary", !danger);
  dialog.classList.toggle("danger", danger);
  return new Promise((resolve) => {
    /** @param {boolean} result */
    const finish = (result) => {
      dialog.removeEventListener("click", onClick);
      dialog.removeEventListener("cancel", onCancel);
      dialog.close();
      resolve(result);
    };
    /** @param {Event} event */
    const onClick = (event) => {
      const action = /** @type {HTMLElement | null} */ (
        /** @type {HTMLElement | null} */ (event.target)?.closest("[data-action]")
      )?.dataset.action;
      if (action === "ok") finish(true);
      if (action === "cancel") finish(false);
    };
    /** @param {Event} event */
    const onCancel = (event) => {
      event.preventDefault();
      finish(false);
    };
    dialog.addEventListener("click", onClick);
    dialog.addEventListener("cancel", onCancel);
    dialog.showModal();
    (danger ? cancel : accept).focus();
  });
}

/**
 * The three questions the app asks, bound to its dialog and translations.
 * @param {() => HTMLDialogElement} dialog
 * @param {(key: string) => string} t
 */
export function createConfirmations(dialog, t) {
  /** @param {string} message @param {{danger?: boolean, confirmLabel?: string}} [options] */
  const ask = (message, { danger = false, confirmLabel } = {}) => askConfirm(dialog(), {
    message, danger,
    confirmLabel: confirmLabel || t("dialog.common.ok"),
    cancelLabel: t("dialog.common.cancel"),
  });
  return {
    askConfirmation: ask,
    /** @param {string} message */
    askDelete: (message) => ask(message, { danger: true, confirmLabel: t("common.delete") }),
    askDiscard: () => ask(t("confirm.discardUnsaved"), { danger: true, confirmLabel: t("common.discard") }),
  };
}
