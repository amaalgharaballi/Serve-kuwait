// Small shared presentation helpers; no account or ad data is persisted here.
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));

export function adActions({ id, label, actions, attribute }) {
  if (!["data-employer-action", "data-my-ad-action"].includes(attribute)) return "";
  return `<details class="ad-menu">
    <summary aria-label="${escapeHtml(label)}"><span aria-hidden="true">⋯</span></summary>
    <div class="menu-items">${actions.map(action =>
      `<button type="button" ${attribute}="${escapeHtml(action.value)}" data-ad-id="${escapeHtml(id)}"${action.value === "remove" ? ' class="remove"' : ""}>${escapeHtml(action.label)}</button>`
    ).join("")}</div>
  </details>`;
}

export function initializeActionMenus() {
  document.addEventListener("click", event => {
    const current = event.target.closest(".ad-menu");
    document.querySelectorAll(".ad-menu[open]").forEach(menu => {
      if (menu !== current || event.target.closest(".menu-items button")) menu.open = false;
    });
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    const menu = document.querySelector(".ad-menu[open]");
    if (menu) {
      menu.open = false;
      menu.querySelector("summary")?.focus();
      event.preventDefault();
    }
  });
}

export function showInlineError(target, message) {
  if (!target) return;
  target.setAttribute("aria-invalid", "true");
  const group = target.closest("fieldset") || target.closest("label") || target;
  const error = document.createElement("span");
  error.className = "field-error";
  error.id = `field-error-${target.id || target.name || "form"}`;
  error.textContent = message;
  error.setAttribute("role", "alert");
  group.append(error);
  target.setAttribute("aria-describedby", [target.getAttribute("aria-describedby"), error.id].filter(Boolean).join(" "));
}

export function clearInlineErrors(form) {
  form?.querySelectorAll(".field-error").forEach(error => {
    form.querySelectorAll("[aria-describedby]").forEach(control => {
      const ids = control.getAttribute("aria-describedby").split(/\s+/).filter(id => id !== error.id);
      if (ids.length) control.setAttribute("aria-describedby", ids.join(" "));
      else control.removeAttribute("aria-describedby");
    });
    error.remove();
  });
}
