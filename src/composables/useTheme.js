import { watch } from "vue";
import { Capacitor, SystemBars } from "@capacitor/core";
import { settings } from "./useSettings";
import { AppAppearance } from "../services/nativeShell";
let media, unwatch;
function apply() {
  const dark =
    settings.theme === "dark" || (settings.theme === "system" && media.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#111b22" : "#f8fafb");
  if (Capacitor.getPlatform() === "android")
    AppAppearance.setTheme({ mode: settings.theme }).catch((error) =>
      console.error("Native appearance update failed", error),
    );
  else if (Capacitor.isNativePlatform())
    SystemBars.setStyle({ style: dark ? "DARK" : "LIGHT" }).catch((error) =>
      console.error("System bar theme update failed", error),
    );
}
export function initializeTheme() {
  media = window.matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", apply);
  unwatch = watch(() => settings.theme, apply);
  apply();
}
export function disposeTheme() {
  media?.removeEventListener("change", apply);
  unwatch?.();
}
