export function triggerDomeSuccess() {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const burst = document.createElement("div");
  burst.className = "dome-success-burst";
  burst.setAttribute("aria-hidden", "true");
  const mark = document.createElement("img");
  mark.src = "/assets/dome-s-mark.svg";
  mark.alt = "";
  burst.append(mark);
  const dialog = document.querySelector("dialog[open]");
  const moveToPage = () => { if (burst.isConnected) document.body.append(burst); };
  (dialog || document.body).append(burst);
  dialog?.addEventListener("close", moveToPage, { once: true });
  window.setTimeout(() => {
    dialog?.removeEventListener("close", moveToPage);
    burst.remove();
  }, 950);
}
