import { createApp, nextTick } from "vue";
import App from "./App.vue";
import { initializeSettings } from "./composables/useSettings";
import "./styles.css";
import { finishLaunch } from "./services/nativeShell";
await initializeSettings();
createApp(App).mount("#app");
await nextTick();
void finishLaunch();
