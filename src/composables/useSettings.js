import { reactive } from "vue";
import { Preferences } from "@capacitor/preferences";
import zh from "../locales/zh";
import en from "../locales/en";

export const settings = reactive({
  server: "",
  locale: "zh",
  theme: "system",
  saveCaptions: false,
});
export const history = reactive([]);
export function t(key) {
  return ({ zh, en }[settings.locale] || zh)[key] || key;
}
export async function initializeSettings() {
  try {
    const stored = await Preferences.get({ key: "kira-call:settings" });
    const value = stored.value ? JSON.parse(stored.value) : {};
    settings.server = typeof value.server === "string" ? value.server : "";
    settings.locale = ["zh", "en"].includes(value.locale) ? value.locale : "zh";
    settings.saveCaptions = value.saveCaptions === true;
    settings.theme = ["system", "light", "dark"].includes(value.theme)
      ? value.theme
      : "system";
    const records = await Preferences.get({ key: "kira-call:history" });
    const list = records.value ? JSON.parse(records.value) : [];
    if (Array.isArray(list))
      history.push(
        ...list
          .filter(
            (item) =>
              item &&
              typeof item.id === "string" &&
              typeof item.name === "string" &&
              typeof item.date === "string" &&
              Number.isFinite(item.duration),
          )
          .slice(0, 50),
      );
  } catch (error) {
    console.error("Failed to restore settings", error);
  }
}
export async function saveSettings() {
  await Preferences.set({
    key: "kira-call:settings",
    value: JSON.stringify(settings),
  });
}
export async function saveHistory() {
  await Preferences.set({
    key: "kira-call:history",
    value: JSON.stringify(history),
  });
}
export async function addRecord(record) {
  history.unshift(record);
  history.splice(50);
  await saveHistory();
}
export async function deleteRecord(id) {
  const index = history.findIndex((item) => item.id === id);
  if (index >= 0) history.splice(index, 1);
  await saveHistory();
}
