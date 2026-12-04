let frame;
function keepInputVisible() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    const input = document.activeElement;
    if (!input?.matches("input, textarea, [contenteditable='true']")) return;
    const keyboard =
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          "--keyboard-inset-bottom",
        ),
      ) || 0;
    if (!keyboard) return;
    const rect = input.getBoundingClientRect();
    const bottom = innerHeight - keyboard - 16;
    if (rect.bottom > bottom)
      window.scrollBy({ top: rect.bottom - bottom, behavior: "instant" });
  });
}
export function bindKeyboard() {
  window.addEventListener("kira-insets-change", keepInputVisible);
  document.addEventListener("focusin", keepInputVisible);
  return () => {
    window.removeEventListener("kira-insets-change", keepInputVisible);
    document.removeEventListener("focusin", keepInputVisible);
    cancelAnimationFrame(frame);
  };
}
