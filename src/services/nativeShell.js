import { Capacitor, registerPlugin } from "@capacitor/core";
export const AppAppearance = registerPlugin("AppAppearance");
export function finishLaunch() {
  document.documentElement.dataset.appReady = "true";
  if (Capacitor.getPlatform() === "android")
    return AppAppearance.ready().catch((error) =>
      console.error("Native startup handoff failed", error),
    );
}
