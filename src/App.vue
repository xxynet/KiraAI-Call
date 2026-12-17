<script setup>
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from "vue";
import { bindKeyboard } from "./composables/useKeyboard";
import AppIcon from "./components/AppIcon.vue";
import SessionPicker from "./components/SessionPicker.vue";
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
  transcript = ref(null),
  sessionPicker = ref(null);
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
function messageText(text) {
  return text === "(no speech detected)" ? t("noSpeech") : text;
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
  tab.value = value;
  window.scrollTo({ top: 0, behavior: "instant" });
}
function closeTop() {
  if (sessionPicker.value?.close()) return true;
  if (state.captions) {
    state.captions = false;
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
function keydown(event) {
  if (event.key === "Escape") closeTop();
}
watch(
  () => {
    // Reconnection notices can follow a draft that is still streaming.
    let i = state.messages.length - 1;
    while (i >= 0 && state.messages[i].role === "system") i--;
    return [state.messages.length, state.messages[i]?.text];
  },
  async () => {
    await nextTick();
    if (transcript.value)
      transcript.value.scrollTop = transcript.value.scrollHeight;
  },
);
watch(
  () => state.captions,
  async (open) => {
    if (open) {
      await nextTick();
      if (transcript.value)
        transcript.value.scrollTop = transcript.value.scrollHeight;
    }
  },
);
watch(
  () => settings.locale,
  () => {
    document.documentElement.lang = settings.locale === "zh" ? "zh-CN" : "en";
    document.title = t("brand");
  },
  { immediate: true },
);
watch(
  () => state.active || state.captions || selectedRecord.value,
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
  disposeLifecycle = await bindLifecycle(closeTop);
  if (disposed) disposeLifecycle();
  else void restoreConnection();
});
onUnmounted(() => {
  disposed = true;
  disposeTheme();
  disposeKeyboard?.();
  window.removeEventListener("keydown", keydown);
  disposeLifecycle?.();
  document.body.style.overflow = "";
});
</script>

<template>
  <div class="app-layout">
    <main v-if="!state.active && !state.ending" class="app-shell">
      <header class="app-header">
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
            <i />{{ t(state.ready ? "online" : "offline") }}</button
          ><button
            class="header-action"
            :disabled="!canClear"
            @click="clearContext"
          >
            <AppIcon name="trash" :size="17" /><span>{{
              t("clearContext")
            }}</span>
          </button>
        </div>
      </header>
      <div
        v-if="state.error && !state.active"
        class="error-banner"
        role="alert"
      >
        <AppIcon name="link" :size="18" /><span>{{ state.error }}</span
        ><button :aria-label="t('clearError')" @click="state.error = ''">
          <AppIcon name="close" :size="17" />
        </button>
      </div>
      <section v-if="tab === 'call'" class="home-page">
        <div class="connection-card" :class="{ 'has-session': state.ready }">
          <div class="contact">
            <CallAvatar :name="name" :avatar="state.avatar" />
            <h2>{{ name }}</h2>
            <p class="call-type">{{ t("voiceCall") }}</p>
            <p class="call-duration" :aria-label="t('duration')">
              {{ formatDuration(state.duration) }}
            </p>
          </div>
          <SessionPicker
            ref="sessionPicker"
            v-if="state.ready"
            v-model="state.selectedSession"
            :sessions="state.sessions"
            :loading="state.sessionsLoading"
            :disabled="state.active || state.checking"
            @refresh="refreshSessions"
          />
          <div class="call-bottom">
            <div class="call-status" aria-live="polite">
              <div class="voice-bars" :aria-label="t('voiceBars')">
                <i v-for="i in 13" :key="i" />
              </div>
              <p>
                {{
                  t(
                    state.checking
                      ? "restoring"
                      : state.status === "ended"
                        ? "ended"
                        : "idle",
                  )
                }}
              </p>
            </div>
            <CallControls
              :active="false"
              :muted="false"
              :audio="state.audio"
              :captions="state.captions"
              @audio="toggleAudio"
              @captions="state.captions = !state.captions"
            />
            <div class="call-action">
              <button
                class="start-button btn-call"
                :disabled="
                  state.ready &&
                  (state.sessionsLoading || !state.selectedSession)
                "
                :aria-label="t(state.ready ? 'startCall' : 'configure')"
                @click="state.ready ? startCall() : navigate('settings')"
              >
                <AppIcon name="phone" :size="30" /></button
              ><span>{{ t(state.ready ? "startCall" : "configure") }}</span>
            </div>
          </div>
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
          <span class="small-avatar">{{ Array.from(record.name)[0] }}</span
          ><span class="history-copy"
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

      <nav class="bottom-nav" :aria-label="t('brand')">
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
    <section
      v-if="state.active || state.ending"
      class="in-call-shell"
      :data-status="status"
      :data-muted="state.muted"
    >
      <header class="call-header">
        <span class="call-brand"
          ><AppIcon name="phone" :size="27" />{{ t("pageTitle") }}</span
        ><button
          class="header-action restart-button"
          :disabled="!canClear"
          @click="clearContext"
        >
          <AppIcon name="trash" :size="17" />{{
            t(state.clearing ? "clearing" : "clearContext")
          }}
        </button>
      </header>
      <div class="call-screen">
        <div class="live-persona contact">
          <CallAvatar
            :name="name"
            :avatar="state.avatar"
            :active="
              (state.status === 'listening' && !state.muted) ||
              state.status === 'speaking'
            "
            :level="state.level"
          />
          <h1>{{ name }}</h1>
          <p class="call-type bound-session">
            {{ state.boundSession?.title || state.boundSession?.id }}
          </p>
          <p class="call-time call-duration" :aria-label="t('duration')">
            {{ formatDuration(state.duration) }}
          </p>
        </div>
        <div class="call-bottom">
          <div class="call-status" aria-live="polite">
            <div
              class="voice-bars"
              :class="{
                moving:
                  (!state.muted && state.status === 'listening') ||
                  state.status === 'speaking',
                thinking: state.status === 'thinking',
              }"
              :aria-label="t('voiceBars')"
            >
              <i v-for="i in 13" :key="i" />
            </div>
            <p>{{ statusLabel }}</p>
          </div>
          <div v-if="state.error" class="error-banner" role="alert">
            <span>{{ state.error }}</span
            ><button :aria-label="t('clearError')" @click="state.error = ''">
              <AppIcon name="close" :size="16" />
            </button>
          </div>
          <CallControls
            :active="state.callReady"
            :muted="state.muted"
            :audio="state.audio"
            :captions="state.captions"
            @mute="toggleMute"
            @audio="toggleAudio"
            @captions="state.captions = !state.captions"
          />
          <div class="call-action">
            <button
              class="hangup-button btn-call"
              :aria-label="t('hangup')"
              :disabled="state.ending"
              @click="endCall(false)"
            >
              <AppIcon name="phone" :size="30" /></button
            ><span>{{ t("hangup") }}</span>
          </div>
        </div>
      </div>
    </section>
    <div
      v-if="state.captions || selectedRecord"
      class="sheet-backdrop"
      :class="{ 'caption-overlay': state.captions && !selectedRecord }"
      @click="
        state.captions = false;
        selectedRecord = null;
      "
    >
      <section
        class="bottom-sheet"
        role="dialog"
        :aria-modal="selectedRecord ? true : undefined"
        :aria-label="t(selectedRecord ? 'historyDetail' : 'captionsTitle')"
        @click.stop
      >
        <div class="sheet-handle" />
        <header class="sheet-header">
          <div>
            <span class="eyebrow">{{
              selectedRecord
                ? formatDay(selectedRecord.date)
                : t("liveTranscript")
            }}</span>
            <h2>{{ t(selectedRecord ? "historyDetail" : "captionsTitle") }}</h2>
          </div>
          <button
            :aria-label="t('close')"
            @click="
              state.captions = false;
              selectedRecord = null;
            "
          >
            <AppIcon name="close" />
          </button>
        </header>
        <div v-if="selectedRecord" class="record-summary">
          <span class="small-avatar">{{
            Array.from(selectedRecord.name)[0]
          }}</span>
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
        <div ref="transcript" class="transcript">
          <p
            v-if="
              !(selectedRecord
                ? selectedRecord.messages?.length
                : state.messages.length)
            "
            class="empty-captions"
          >
            {{ t(selectedRecord ? "noSavedCaptions" : "captionEmpty") }}
          </p>
          <div
            v-for="message in selectedRecord
              ? selectedRecord.messages
              : state.messages"
            :key="message.id"
            class="transcript-message"
            :class="message.role"
          >
            <template v-if="message.role !== 'system'"
              ><span>{{
                message.role === "user"
                  ? t("you")
                  : selectedRecord?.name || name
              }}</span>
              <p>{{ messageText(message.text) }}</p></template
            >
            <p v-else>{{ message.text }}</p>
          </div>
        </div>
        <button
          v-if="selectedRecord"
          class="delete-record"
          @click="removeRecord(selectedRecord.id)"
        >
          <AppIcon name="trash" :size="17" />{{ t("deleteRecord") }}
        </button>
        <p v-else class="sheet-footnote">{{ t("clearHint") }}</p>
      </section>
    </div>
  </div>
</template>
