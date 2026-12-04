import { Capacitor, registerPlugin } from "@capacitor/core";
const nativeCall = registerPlugin("CallBackground");
export const supportsBackgroundCall = () => Capacitor.getPlatform() === "android";

export async function startBackgroundCall(copy) {
  if (!supportsBackgroundCall()) return;
  try {
    await nativeCall.start(copy);
  } catch (error) {
    if (error.code === "PERMISSION_DENIED")
      throw new DOMException(error.message, "NotAllowedError");
    throw new Error("backgroundCallFailed", { cause: error });
  }
}
export async function stopBackgroundCall() {
  if (supportsBackgroundCall()) await nativeCall.stop();
}
export async function bindBackgroundCall({ onTick, onHangup, onStopped }) {
  if (!supportsBackgroundCall()) return () => {};
  const handles = [];
  try {
    for (const [name, callback] of [
      ["tick", onTick],
      ["hangup", onHangup],
      ["stopped", onStopped],
    ]) handles.push(await nativeCall.addListener(name, callback));
  } catch (error) {
    await Promise.all(handles.map((handle) => handle.remove()));
    throw error;
  }
  return () => Promise.all(handles.map((handle) => handle.remove()));
}
