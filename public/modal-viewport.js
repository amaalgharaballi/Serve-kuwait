// Keep native dialogs centered in the visible viewport, including above a keyboard.
const cleanups = new WeakMap();

export function showCenteredDialog(dialog) {
  if (dialog.open) return;
  cleanups.get(dialog)?.();
  const viewport = window.visualViewport;
  const sync = () => {
    dialog.style.setProperty("--modal-viewport-top", `${viewport?.offsetTop || 0}px`);
    dialog.style.setProperty("--modal-viewport-left", `${viewport?.offsetLeft || 0}px`);
    dialog.style.setProperty("--modal-viewport-width", `${viewport?.width ?? window.innerWidth}px`);
    dialog.style.setProperty("--modal-viewport-height", `${viewport?.height ?? window.innerHeight}px`);
  };
  const onClose = () => { if (!dialog.open) cleanup(); };
  const cleanup = () => {
    viewport?.removeEventListener("resize", sync);
    viewport?.removeEventListener("scroll", sync);
    window.removeEventListener("resize", sync);
    dialog.removeEventListener("close", onClose);
    cleanups.delete(dialog);
  };
  sync();
  try { dialog.showModal(); }
  catch (error) { cleanup(); throw error; }
  viewport?.addEventListener("resize", sync);
  viewport?.addEventListener("scroll", sync);
  window.addEventListener("resize", sync);
  dialog.addEventListener("close", onClose);
  cleanups.set(dialog, cleanup);
}
