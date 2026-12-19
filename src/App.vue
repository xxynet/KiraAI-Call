<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { bindKeyboard } from "./composables/useKeyboard";
import AppIcon from "./components/AppIcon.vue";
import SessionPicker from "./components/SessionPicker.vue";
import CallCaptions from "./components/CallCaptions.vue";
import CallAvatar from "./components/CallAvatar.vue";
import CallControls from "./components/CallControls.vue";
import { initializeTheme, disposeTheme } from "./composables/useTheme";
import { normalizeServer } from "./services/api";
import { useCall, bindLifecycle } from "./composables/useCall";
import {
  settings,
  history,
  saveSettings,
  deleteRecord,
  t,
} from "./composables/useSettings";
const {
  state,
  connect,
  disconnect,
  restoreConnection,
  refreshSessions,
  startCall,
  endCall,
  toggleMute,
  toggleAudio,
  clearContext,
  canClear,
} = useCall();
const tab = ref("call"),
  selectedRecord = ref(null),
  draftServer = ref(settings.server),
  accessToken = ref(""),
  showToken = ref(false),
  callOptions = ref(false),
  optionsPanel = ref(null),
  live = ref(true),
  captionsButton = ref(null),
  optionsButton = ref(null),
  sessionPicker = ref(null);
const inCall = computed(() => state.active || state.ending);
const showCall = computed(() => inCall.value || tab.value === "call");
const savedForDraft = computed(() => {
  try {
    return (
      state.remembered &&
      normalizeServer(draftServer.value) === state.rememberedServer
    );
  } catch {
    return false;
  }
});
const name = computed(() => state.persona?.name || t("assistant"));
const status = computed(() =>
  state.clearing
    ? "clearing"
    : state.muted && state.status === "listening"
      ? "muted"
      : state.voice && state.status === "listening"
        ? "youSpeaking"
        : state.status,
);
const statusLabel = computed(() => t(status.value));
const formatDuration = (seconds) =>
  [Math.floor(seconds / 60), seconds % 60]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
function recordAvatar(record) {
  if (typeof record.avatar === "string" && record.avatar.startsWith("data:image/"))
    return record.avatar;
  return "";
}
function formatDate(date) {
  return new Date(date).toLocaleString(
    settings.locale === "zh" ? "zh-CN" : "en-US",
    { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" },
  );
}
function formatDay(date) {
  return new Date(date).toLocaleDateString(
    settings.locale === "zh" ? "zh-CN" : "en-US",
    { month: "short", day: "numeric" },
  );
}
async function submitConnection() {
  if (await connect(draftServer.value, accessToken.value)) {
    accessToken.value = "";
    tab.value = "call";
  }
}
async function savePreference() {
  try {
    await saveSettings();
  } catch (error) {
    console.error(error);
    state.error = t("storageError");
  }
}
async function removeRecord(id) {
  try {
    await deleteRecord(id);
    selectedRecord.value = null;
  } catch (error) {
    console.error(error);
    state.error = t("storageError");
  }
}
function navigate(value) {
  state.captions = false;
  callOptions.value = false;
  tab.value = value;
  window.scrollTo({ top: 0, behavior: "instant" });
}
function closeTop() {
  if (callOptions.value) {
    callOptions.value = false;
    optionsButton.value?.focus();
    return true;
  }
  if (sessionPicker.value?.close()) return true;
  if (state.captions) {
    state.captions = false;
    captionsButton.value?.focus();
    return true;
  }
  if (selectedRecord.value) {
    selectedRecord.value = null;
    return true;
  }
  if (tab.value !== "call") {
    navigate("call");
    return true;
  }
  return false;
}
function dismissOptions(event) {
  if (!optionsPanel.value?.contains(event.target) && !optionsButton.value?.contains(event.target)) {
    callOptions.value = false;
  }
}
function keydown(event) {
  if (event.key === "Escape") closeTop();
}
watch(inCall, () => {
  callOptions.value = false;
  state.captions = false;
});
watch(
  () => settings.locale,
  () => {
    document.documentElement.lang = settings.locale === "zh" ? "zh-CN" : "en";
    document.title = t("brand");
  },
  { immediate: true },
);
watch(
  () => inCall.value || selectedRecord.value,
  (value) => {
    document.body.style.overflow = value ? "hidden" : "";
  },
);
let disposeLifecycle,
  disposeKeyboard,
  disposed = false;
onMounted(async () => {
  initializeTheme();
  disposeKeyboard = bindKeyboard();
  window.addEventListener("keydown", keydown);
  document.addEventListener("pointerdown", dismissOptions);
  disposeLifecycle = await bindLifecycle(closeTop);
  if (disposed) disposeLifecycle();
  else void restoreConnection();
});
onUnmounted(() => {
  disposed = true;
  disposeTheme();
  disposeKeyboard?.();
  window.removeEventListener("keydown", keydown);
  document.removeEventListener("pointerdown", dismissOptions);
  disposeLifecycle?.();
  document.body.style.overflow = "";
});
</script>

<template>
  <div
    class="app-layout"
    :class="{ 'call-view': showCall }"
    :style="
      showCall && state.avatar
        ? { '--portrait': 'url(' + state.avatar + ')' }
        : {}
    "
  >
    <main :class="inCall ? 'in-call-shell' : 'app-shell'" :data-status="status">
      <header v-if="showCall" class="call-header app-header">
        <button
          ref="captionsButton"
          class="tool"
          :aria-label="t('captions')"
          :aria-expanded="state.captions"
          @click="state.captions = !state.captions"
        >
          <AppIcon name="captions" />
        </button>
        <button
          v-if="!inCall"
          class="connection-badge"
          :class="{ online: state.ready }"
          @click="navigate('settings')"
        >
          <i />{{ t(state.ready ? "online" : "offline") }}
        </button>
        <div v-else-if="state.captions" class="header-status">
          {{ formatDuration(state.duration) }} · <span role="status">{{ statusLabel }}</span>
        </div>
        <button
          ref="optionsButton"
          class="tool"
          :aria-label="t('callOptions')"
          :aria-expanded="callOptions"
          @click="callOptions = !callOptions"
        >
          <AppIcon name="settings" />
        </button>
        <template v-if="callOptions">
          <div ref="optionsPanel" class="call-options">
            <p v-if="inCall && state.boundSession" class="bound-session">
              {{ state.boundSession.title || state.boundSession.id }}
            </p>
            <label class="preference-row">
              <span>{{ t("liveTranscript") }}</span>
              <input v-model="live" type="checkbox" role="switch" />
              <span class="switch-art" />
            </label>
            <button
              class="header-action"
              :disabled="!canClear"
              @click="
                clearContext();
                closeTop();
              "
            >
              <AppIcon name="trash" :size="17" />
              {{ t(state.clearing ? "clearing" : "clearContext") }}
            </button>
            <p>{{ t("clearHint") }}</p>
          </div>
        </template>
      </header>
      <header v-else class="app-header">
        <a href="#" class="wordmark" @click.prevent="navigate('call')"
          ><AppIcon name="phone" :size="27" /><span>{{
            t("pageTitle")
          }}</span></a
        >
        <div class="header-tools">
          <button
            class="connection-badge"
            :class="{ online: state.ready }"
            @click="navigate('settings')"
          >
            <i />{{ t(state.ready ? "online" : "offline") }}
          </button>
        </div>
      </header>
      <div v-if="state.error && !inCall" class="error-banner" role="alert">
        <AppIcon name="link" :size="18" /><span>{{ state.error }}</span
        ><button :aria-label="t('clearError')" @click="state.error = ''">
          <AppIcon name="close" :size="17" />
        </button>
      </div>
      <section
        v-if="showCall"
        :class="inCall ? 'call-screen' : 'connection-card'"
      >
        <div class="call-stage" :class="{ expanded: state.captions }">
          <div class="contact">
            <CallAvatar
              :name="name"
              :avatar="state.avatar"
              :active="
                inCall &&
                ((state.status === 'listening' && !state.muted) ||
                  state.status === 'speaking')
              "
              :level="state.level"
            />
            <h1>{{ name }}</h1>
            <div class="call-status">
              <span
                v-if="inCall || state.status === 'ended'"
                class="call-time call-duration"
                :aria-label="t('duration')"
                >{{ formatDuration(state.duration) }}</span
              >
              <span role="status">{{
                inCall
                  ? statusLabel
                  : t(
                      state.checking
                        ? "restoring"
                        : state.status === "ended"
                          ? "ended"
                          : "idle",
                    )
              }}</span>
            </div>
            <SessionPicker
              v-if="state.ready && !inCall"
              ref="sessionPicker"
              v-model="state.selectedSession"
              :sessions="state.sessions"
              :loading="state.sessionsLoading"
              :disabled="state.checking"
              @refresh="refreshSessions"
            />
          </div>
          <CallCaptions
            :messages="state.messages"
            :name="name"
            :expanded="state.captions"
            :live="live"
            :active="inCall"
            @close="closeTop"
          />
        </div>
        <div class="call-bottom">
          <div v-if="state.error && inCall" class="error-banner" role="alert">
            <span>{{ state.error }}</span>
            <button :aria-label="t('clearError')" @click="state.error = ''">
              <AppIcon name="close" :size="16" />
            </button>
          </div>
          <CallControls
            :active="inCall && state.callReady"
            :muted="inCall && state.muted"
            :audio="state.audio"
            @audio="toggleAudio"
            @mute="toggleMute"
          >
            <div v-if="inCall" class="call-action">
              <button
                class="hangup-button btn-call"
                :aria-label="t('hangup')"
                :disabled="state.ending"
                @click="endCall(false)"
              >
                <AppIcon name="phone" :size="30" />
              </button>
              <span>{{ t("hangup") }}</span>
            </div>
            <div v-else class="call-action">
              <button
                class="start-button btn-call"
                :disabled="
                  state.ready &&
                  (state.sessionsLoading || !state.selectedSession)
                "
                :aria-label="t(state.ready ? 'startCall' : 'configure')"
                @click="state.ready ? startCall() : navigate('settings')"
              >
                <AppIcon name="phone" :size="30" />
              </button>
              <span>{{ t(state.ready ? "startCall" : "configure") }}</span>
            </div>
          </CallControls>
        </div>
      </section>
      <section v-else-if="tab === 'history'" class="history-page">
        <div class="page-intro">
          <span class="eyebrow">{{ t("historyEyebrow") }}</span>
          <h1>{{ t("historyTitle") }}</h1>
          <p>{{ t("historyIntro") }}</p>
        </div>
        <div class="history-heading">
          <span>{{ t("localOnly") }}</span
          ><AppIcon name="shield" :size="17" />
        </div>
        <div v-if="!history.length" class="empty-history">
          <div class="empty-orbit"><AppIcon name="phone" :size="35" /></div>
          <h2>{{ t("historyEmpty") }}</h2>
          <p>{{ t("historyEmptyHint") }}</p>
          <button class="text-button" @click="navigate('call')">
            {{ t("navCall") }}<AppIcon name="arrow" :size="18" />
          </button>
        </div>
        <button
          v-for="record in history"
          :key="record.id"
          class="history-row"
          @click="selectedRecord = record"
        >
          <CallAvatar class="small-avatar" aria-hidden="true"
            :name="record.name" :avatar="recordAvatar(record)" />
          <span class="history-copy"
            ><strong>{{ record.name }}</strong
            ><small
              ><AppIcon
                :name="record.interrupted ? 'close' : 'phone'"
                :size="11"
              />{{ formatDate(record.date) }}</small
            ></span
          ><span class="history-duration"
            >{{ formatDuration(record.duration)
            }}<small>{{
              t(record.interrupted ? "interrupted" : "completed")
            }}</small></span
          ><AppIcon name="up" :size="18" />
        </button>
      </section>

      <section v-else class="settings-page">
        <div class="page-intro">
          <h1>{{ t("settingsTitle") }}</h1>
          <p>{{ t("settingsIntro") }}</p>
        </div>
        <form class="settings-card" @submit.prevent="submitConnection">
          <div class="settings-card-title">
            <span class="icon-tile"><AppIcon name="link" :size="21" /></span>
            <h2>{{ t("configure") }}</h2>
            <span v-if="state.ready" class="ready-dot" />
          </div>
          <label for="server">{{ t("serverLabel") }}</label
          ><input
            id="server"
            v-model="draftServer"
            type="url"
            placeholder="http://192.168.1.10:5267"
            required
            autocomplete="url"
            :disabled="state.checking || state.active"
          />
          <p class="field-hint">{{ t("serverHint") }}</p>
          <label for="access-token">{{ t("tokenLabel") }}</label>
          <div class="token-field">
            <input
              id="access-token"
              v-model="accessToken"
              :type="showToken ? 'text' : 'password'"
              :placeholder="savedForDraft ? t('credentialPlaceholder') : ''"
              autocomplete="off"
              :disabled="state.checking || state.active"
            /><button
              type="button"
              :aria-label="t(showToken ? 'hideToken' : 'showToken')"
              @click="showToken = !showToken"
            >
              <AppIcon name="eye" :size="19" />
            </button>
          </div>
          <p class="field-hint">
            {{ t(savedForDraft ? "credentialSavedHint" : "tokenHint") }}
          </p>
          <button
            type="submit"
            class="primary-button"
            :disabled="state.checking || state.active"
          >
            <span v-if="state.checking" class="spinner" /><AppIcon
              v-else
              name="link"
              :size="19"
            /><span>{{
              t(state.checking ? "connectingServer" : "connect")
            }}</span
            ><AppIcon name="arrow" :size="17" />
          </button>
          <p v-if="state.ready" class="connected-server">
            <i />{{ t("connectedTo") }} {{ settings.server }}
          </p>
          <button
            v-if="state.ready || state.remembered"
            type="button"
            class="disconnect-button"
            @click="disconnect"
          >
            {{ t("disconnect") }}
          </button>
          <div class="settings-notice">
            <AppIcon name="lock" :size="14" /><span>{{
              t("sessionHint")
            }}</span>
          </div>
          <p class="field-hint transport-hint">{{ t("httpsHint") }}</p>
        </form>
        <div class="settings-card preferences">
          <h2>{{ t("preferences") }}</h2>
          <label class="preference-row"
            ><span
              ><strong>{{ t("saveCaptions") }}</strong
              ><small>{{ t("saveCaptionsHint") }}</small></span
            ><input
              v-model="settings.saveCaptions"
              type="checkbox"
              role="switch"
              @change="savePreference" /><span class="switch-art"
          /></label>
          <div class="language-row">
            <span><AppIcon name="eye" :size="18" />{{ t("theme") }}</span
            ><select
              v-model="settings.theme"
              :aria-label="t('theme')"
              @change="savePreference"
            >
              <option value="system">{{ t("themeSystem") }}</option>
              <option value="light">{{ t("themeLight") }}</option>
              <option value="dark">{{ t("themeDark") }}</option>
            </select>
          </div>
          <div class="language-row">
            <span><AppIcon name="globe" :size="18" />{{ t("language") }}</span
            ><select
              v-model="settings.locale"
              :aria-label="t('language')"
              @change="savePreference"
            >
              <option value="zh">{{ t("zh") }}</option>
              <option value="en">{{ t("en") }}</option>
            </select>
          </div>
        </div>
        <div class="setup-note">
          <AppIcon name="sparkles" :size="21" />
          <h3>{{ t("howItWorks") }}</h3>
          <p>{{ t("setupSteps") }}</p>
          <p>{{ t("taskHint") }}</p>
          <p>{{ t("backgroundHint") }}</p>
          <p>{{ t("notPhone") }}</p>
        </div>
        <p class="version-label">KiraAI Call · {{ t("version") }}</p>
      </section>

      <nav v-if="!inCall" class="bottom-nav" :aria-label="t('brand')">
        <button
          v-for="item in [
            { id: 'call', icon: 'phone', label: 'navCall' },
            { id: 'history', icon: 'clock', label: 'navHistory' },
            { id: 'settings', icon: 'settings', label: 'navSettings' },
          ]"
          :key="item.id"
          :class="{ current: tab === item.id }"
          :aria-current="tab === item.id ? 'page' : undefined"
          @click="navigate(item.id)"
        >
          <span><AppIcon :name="item.icon" :size="23" /></span>{{ t(item.label)
          }}<i v-if="tab === item.id" />
        </button>
      </nav>
    </main>
    <div
      v-if="selectedRecord"
      class="sheet-backdrop"
      @click="selectedRecord = null"
    >
      <section
        class="bottom-sheet"
        role="dialog"
        aria-modal="true"
        :aria-label="t('historyDetail')"
        @click.stop
      >
        <div class="sheet-handle" />
        <header class="sheet-header">
          <div>
            <span class="eyebrow">{{ formatDay(selectedRecord.date) }}</span>
            <h2>{{ t("historyDetail") }}</h2>
          </div>
          <button :aria-label="t('close')" @click="selectedRecord = null">
            <AppIcon name="close" />
          </button>
        </header>
        <div class="record-summary">
          <CallAvatar class="small-avatar" aria-hidden="true"
            :name="selectedRecord.name" :avatar="recordAvatar(selectedRecord)" />
          <div>
            <h3>{{ selectedRecord.name }}</h3>
            <p v-if="selectedRecord.sessionId" class="record-session">
              {{ selectedRecord.sessionTitle || selectedRecord.sessionId }}
            </p>
            <span
              >{{ formatDate(selectedRecord.date) }} ·
              {{ formatDuration(selectedRecord.duration) }}</span
            >
          </div>
        </div>
        <CallCaptions
          record
          :messages="selectedRecord.messages || []"
          :name="selectedRecord.name"
        />
        <button class="delete-record" @click="removeRecord(selectedRecord.id)">
          <AppIcon name="trash" :size="17" />{{ t("deleteRecord") }}
        </button>
      </section>
    </div>
  </div>
</template>
