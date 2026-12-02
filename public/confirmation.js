// In-page confirmation only: no browser-blocking confirm/alert and no API access.
import { showCenteredDialog } from "./modal-viewport.js?v=centered-modal-1";
let pending = false;
let stylesReady;

function loadStyles() {
  if (!stylesReady) {
    stylesReady = new Promise(resolve => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/confirmation.css?v=centered-modal-1";
      link.onload = () => resolve(true);
      link.onerror = () => { link.remove(); stylesReady = null; resolve(false); };
      document.head.append(link);
    });
  }
  return stylesReady;
}

export async function confirmAction({
  title, message, confirmLabel, cancelLabel, lang = "en", trigger = document.activeElement
}) {
  if (pending) return false;
  pending = true;
  const focusRegion = trigger?.closest?.("dialog[open]") || trigger?.closest?.("main");
  const identity = Array.from(trigger?.attributes || []).filter(attribute => attribute.name === "id" || attribute.name.startsWith("data-"));
  const replacementSelector = identity.length ? trigger.tagName.toLowerCase() + identity.map(attribute =>
    `[${CSS.escape(attribute.name)}="${CSS.escape(attribute.value)}"]`).join("") : null;
  if (!await loadStyles()) { pending = false; return false; }
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.id = "confirmActionDialog";
    dialog.className = "serve-confirmation serve-modal";
    dialog.lang = lang;
    dialog.dir = lang === "ar" ? "rtl" : "ltr";
    dialog.setAttribute("role", "alertdialog");
    dialog.setAttribute("aria-labelledby", "confirmationTitle");
    dialog.setAttribute("aria-describedby", "confirmationMessage");
    const heading = document.createElement("h2");
    heading.id = "confirmationTitle";
    heading.textContent = title;
    const description = document.createElement("p");
    description.id = "confirmationMessage";
    description.textContent = message;
    const actions = document.createElement("div");
    actions.className = "confirmation-actions";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.dataset.confirm = "cancel";
    cancel.textContent = cancelLabel;
    cancel.autofocus = true;
    const accept = document.createElement("button");
    accept.type = "button";
    accept.dataset.confirm = "accept";
    accept.className = "confirmation-destructive";
    accept.textContent = confirmLabel;
    actions.append(cancel, accept);
    const panel = document.createElement("div");
    panel.className = "serve-modal-panel";
    panel.append(heading, description, actions);
    dialog.append(panel);
    let settled = false;
    const finish = accepted => {
      if (settled) return;
      settled = true;
      accept.disabled = cancel.disabled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      pending = false;
      resolve(accepted);
      requestAnimationFrame(() => {
        const target = trigger?.isConnected ? trigger : replacementSelector && focusRegion?.querySelector(replacementSelector);
        if (target?.isConnected && !target.disabled && !target.closest("[hidden]")) target.focus({ preventScroll: true });
        else if (focusRegion?.isConnected && !focusRegion.closest("[hidden]")) {
          const temporaryTabIndex = !focusRegion.hasAttribute("tabindex");
          if (temporaryTabIndex) focusRegion.tabIndex = -1;
          focusRegion.focus({ preventScroll: true });
          if (temporaryTabIndex) focusRegion.addEventListener("blur", () => focusRegion.removeAttribute("tabindex"), { once: true });
        }
      });
    };
    cancel.addEventListener("click", () => finish(false));
    accept.addEventListener("click", () => finish(true));
    dialog.addEventListener("cancel", event => { event.preventDefault(); finish(false); });
    dialog.addEventListener("close", () => finish(false));
    document.body.append(dialog);
    try {
      showCenteredDialog(dialog);
      cancel.focus({ preventScroll: true });
    } catch {
      finish(false); // Never fall back to a blocking popup or implicit approval.
    }
  });
}
