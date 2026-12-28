import { reactive, computed, ref } from "vue";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  authenticate,
  request,
  normalizeServer,
  loadSessions,
} from "../services/api";
import { createCallSocket } from "../services/socket";
import { createRecorder } from "../services/recorder";
import { createPlayer } from "../services/player";
import { createRingback } from "../services/ringback";
import { settings, addRecord, saveSettings, t } from "./useSettings";
import {
  readCredentials,
  saveCredentials,
  clearCredentials,
} from "../services/credentials";

import {
  supportsBackgroundCall,
  startBackgroundCall,
  stopBackgroundCall,
  bindBackgroundCall,
} from "../services/backgroundCall";

const busy = ref(false);

const state = reactive({
  ready: false,
  checking: false,
  remembered: false,
  rememberedServer: "",
  sessions: [],
  sessionsLoading: false,
  selectedSession: "",
  boundSession: null,
  callReady: false,
  active: false,
  ending: false,
  status: "idle",
  muted: false,
  audio: true,
  captions: false,
  clearing: false,
  voice: false,
  level: 0,
  duration: 0,
  error: "",
  persona: null,
  avatar: "",
  messages: [],
});
let token = "",
  server = "",
  socket,
  recorder,
  player,
  generation = 0,
  authGeneration = 0,
  connectedAt = null,
  durationTimer,
  responseTimer,
  replayTimer,
  clearTimer,
  authController,
  avatarController,
  sessionsController,
  ringbackController,
  sessionsGeneration = 0,
  sessionsError = "",
  resumedConnection = false;
let draft = null;
const playbackReceipts = new Map();
const receivedAudio = new Set();
const knownErrors = new Set([
  "invalidServer",
  "invalidSessionsResponse",
  "sessionRequired",
  "callResumeUnavailable",
  "audioTooLarge",
  "preparationTimeout",
  "invalidLoginResponse",
  "unsupportedAudio",
  "microphoneEnded",
  "recordingFailed",
  "ringbackFailed",
  "playbackFailed",
  "replyTooLarge",
  "playbackTimeout",
  "invalidAudio",
  "microphoneTimeout",
  "pipelineTimeout",
  "reconnectFailed",
  "socketClosed",
  "socketBackpressure",
  "clearTimedOut",
  "credentialReadFailed",
  "credentialSaveFailed",
  "credentialClearFailed",
  "autoConnectFailed",
  "backgroundCallFailed",
  "backgroundServiceStopped",
]);
function report(error) {
  console.error("KiraAI Call:", error);
  state.error = knownErrors.has(error.message)
    ? t(error.message) + (error.cause?.message ? " " + error.cause.message : "")
    : error.name === "NotAllowedError"
      ? t("permissionDenied")
      : error.name === "NotFoundError"
        ? t("micPermission")
        : error.status === 401 || error.status === 403 || error.code === 4003
          ? t("authExpired")
          : error.code === 1011
            ? t("pluginUnavailable")
            : error instanceof TypeError
              ? t("networkError") + " " + error.message
              : error.message || t("connectionError");
  if ([401, 403].includes(error.status) || error.code === 4003) {
    token = "";
    state.ready = false;
  }
}
let hangupTone;
const ringback = createRingback({ onError: report });
function resetRingback() {
  ringbackController?.abort();
  ringbackController = null;
  ringback.dispose();
}
async function loadRingback(current) {
  const controller = new AbortController();
  ringbackController = controller;
  try {
    await ringback.load(server, token, controller.signal);
  } catch (error) {
    if (current === authGeneration && !controller.signal.aborted)
      report(new Error("ringbackFailed", { cause: error }));
  } finally {
    if (ringbackController === controller) ringbackController = null;
  }
}
let avatarThumbnail = "";
function resetAvatar() {
  avatarThumbnail = "";
  if (state.avatar) URL.revokeObjectURL(state.avatar);
  state.avatar = "";
}
async function cacheAvatarThumbnail(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  if (state.avatar !== url) return;
  // Keep a small, center-cropped snapshot since blob URLs expire on disconnect.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  canvas.getContext("2d").drawImage(
    image,
    (image.naturalWidth - side) / 2,
    (image.naturalHeight - side) / 2,
    side, side, 0, 0, 96, 96,
  );
  avatarThumbnail = canvas.toDataURL("image/webp", 0.82);
}
async function refreshAvatar(persona, current) {
  avatarController?.abort();
  const controller = new AbortController();
  avatarController = controller;
  if (!persona?.id || !persona.reference_image_path) return;
  try {
    const blob = await request(
      server,
      "/api/personas/" + encodeURIComponent(persona.id) + "/reference-image",
      { token, blob: true, signal: controller.signal },
    );
    if (current === authGeneration && !controller.signal.aborted && blob.type.startsWith("image/")) {
      resetAvatar();
      state.avatar = URL.createObjectURL(blob);
      await cacheAvatarThumbnail(state.avatar);
    }
  } catch (error) {
    if (!controller.signal.aborted && error.name !== "AbortError")
      console.warn("Persona avatar unavailable", error);
  }
}
async function refreshContact() {
  if (!token) return false;
  const current = authGeneration;
  try {
    const persona = await request(server, "/api/personas/active", {
      token,
    }).catch((error) => {
      if (error.status === 404) return null;
      throw error;
    });
    if (current !== authGeneration) return false;
    state.persona = persona;
    resetAvatar();
    void refreshAvatar(persona, current);
    return true;
  } catch (error) {
    report(error);
    return false;
  }
}
async function connect(value, accessToken = "") {
  if (state.active) return false;
  const current = ++authGeneration;
  resetRingback();
  authController?.abort();
  authController = new AbortController();
  state.checking = true;
  state.error = "";
  state.ready = false;
  token = "";
  sessionsController?.abort();
  sessionsGeneration++;
  state.sessionsLoading = false;
  state.sessions = [];
  state.selectedSession = "";
  try {
    const base = normalizeServer(value);
    let effectiveToken = accessToken;
    if (!effectiveToken) {
      const saved = await readCredentials();
      if (current !== authGeneration) return false;
      if (saved?.server === base) effectiveToken = saved.accessToken;
    }
    const result = await authenticate(
      base,
      effectiveToken,
      authController.signal,
    );
    if (current !== authGeneration) return false;
    token = result.token;
    server = base;
    settings.server = base;
    state.persona = result.persona;
    resetAvatar();
    void refreshAvatar(result.persona, current);
    await saveSettings();
    if (current !== authGeneration) return false;
    try {
      await saveCredentials(base, result.authEnabled ? effectiveToken : "");
      if (current !== authGeneration) return false;
      state.remembered = true;
      state.rememberedServer = base;
    } catch (error) {
      if (current !== authGeneration) return false;
      report(new Error("credentialSaveFailed", { cause: error }));
    }
    state.ready = true;
    state.status = "idle";
    ringback.mute(!state.audio);
    void loadRingback(current);
    await refreshSessions();
    return current === authGeneration && state.ready;
  } catch (error) {
    if (current === authGeneration && error.name !== "AbortError")
      report(error);
    return false;
  } finally {
    if (current === authGeneration) state.checking = false;
  }
}
async function restoreConnection() {
  const current = authGeneration;
  try {
    const saved = await readCredentials();
    if (current !== authGeneration || !saved || state.checking || state.active)
      return;
    state.remembered = true;
    state.rememberedServer = saved.server;
    const attempt = authGeneration + 1;
    const connected = await connect(saved.server, saved.accessToken);
    if (
      attempt === authGeneration &&
      !connected &&
      state.remembered &&
      state.error
    )
      state.error = t("autoConnectFailed") + " " + state.error;
  } catch (error) {
    if (current === authGeneration)
      report(new Error("credentialReadFailed", { cause: error }));
  }
}
async function refreshSessions() {
  if (!state.ready || !token || state.active || state.ending) return;
  const current = ++sessionsGeneration;
  const auth = authGeneration;
  sessionsController?.abort();
  const controller = new AbortController();
  sessionsController = controller;
  state.sessionsLoading = true;
  try {
    const sessions = await loadSessions(server, token, controller.signal);
    if (current !== sessionsGeneration || auth !== authGeneration) return;
    state.sessions = sessions;
    if (state.error === sessionsError) state.error = "";
    sessionsError = "";
    if (!sessions.some((session) => session.id === state.selectedSession))
      state.selectedSession = "";
  } catch (error) {
    if (
      current === sessionsGeneration &&
      auth === authGeneration &&
      error.name !== "AbortError"
    ) {
      state.sessions = [];
      state.selectedSession = "";
      report(error);
      sessionsError = state.error;
    }
  } finally {
    if (current === sessionsGeneration) state.sessionsLoading = false;
  }
}
function availability(available) {
  if (state.active && state.callReady && socket?.isOpen())
    socket.sendControl("availability", {
      available,
      listening: available && !state.muted,
    });
}
function playbackDone(id, status) {
  if (id == null) return;
  playbackReceipts.set(id, status);
  if (socket?.isOpen() && state.callReady)
    socket.sendControl("playback_done", { id, status });
}
let interruptible = false;
let interruptPending = false;

function monitorReply() {
  if (interruptible && state.callReady && !state.muted && !state.clearing)
    recorder.resume();
  else {
    recorder.pause();
    state.voice = false;
  }
}

function interruptReply() {
  if (
    !interruptible || interruptPending || !state.callReady || state.muted ||
    state.clearing || (!busy.value && !player.isPlaying())
  ) return;
  interruptPending = true;
  socket.sendControl("interrupt");
  player.stop();
  removeDraft();
  cancelReplayTimer();
  clearTimeout(responseTimer);
  busy.value = false;
  state.status = "listening";
}

function listen() {
  if (
    !state.active ||
    !state.callReady ||
    !socket?.isOpen() ||
    busy.value ||
    state.clearing ||
    player?.isPlaying()
  )
    return;
  state.status = "listening";
  if (!state.muted) recorder?.resume();
  availability(true);
}
function pendingTimeout(preparing = false) {
  clearTimeout(responseTimer);
  responseTimer = setTimeout(() => {
    report(new Error(preparing ? "preparationTimeout" : "pipelineTimeout"));
    void endCall(true);
  }, 610000);
}
async function utterance(blob) {
  if (
    !state.active ||
    !state.callReady ||
    state.muted ||
    busy.value ||
    state.clearing ||
    !socket?.isOpen()
  )
    return;
  busy.value = true;
  availability(false);
  recorder.pause();
  state.voice = false;
  state.status = "thinking";
  pendingTimeout();
  const current = generation;
  try {
    const buffer = await blob.arrayBuffer();
    if (current !== generation || !state.active) return;
    socket.sendAudio(buffer, blob.type, crypto.randomUUID());
  } catch (error) {
    if (current === generation) {
      report(error);
      void endCall(true);
    }
  }
}
function removeDraft() {
  if (!draft) return;
  const index = state.messages.indexOf(draft);
  if (index >= 0) state.messages.splice(index, 1);
  draft = null;
}

function appendMessage(role, text) {
  state.messages.push({ id: crypto.randomUUID(), role, text });
  if (state.messages.length > 300) state.messages.shift();
  return state.messages.at(-1);
}

function cancelReplayTimer() {
  clearTimeout(replayTimer);
  replayTimer = null;
}

// Phone Call sends ready before flushing the outbox. Allow queued frames to
// finish a retained reply, but never wait indefinitely for a lost reply_end.
function waitForReplay() {
  cancelReplayTimer();
  replayTimer = setTimeout(() => {
    replayTimer = null;
    removeDraft();
    player.discard();
    listen();
  }, 3000);
}

function handleMessage(data) {
  if (!state.active || !data || typeof data !== "object") return;
  if (data.type === "interrupted") {
    interruptPending = false;
    return;
  }
  // Let reply_end reach the player so a stopped stream gets its late receipt.
  if (interruptPending && [
    "status", "caption", "discard", "clip", "chunk", "clip_end", "audio",
  ].includes(data.type)) return;
  if (replayTimer != null) {
    if (["caption", "chunk", "clip", "clip_end", "transcript"].includes(data.type))
      waitForReplay();
    else if (["status", "reply_end", "discard", "cleared"].includes(data.type))
      cancelReplayTimer();
  }
  if (data.type === "ready") {
    ringback.stop();
    state.callReady = true;
    interruptPending = false;
    interruptible = data.interruptible === true;
    if (data.busy || player.isPlaying()) monitorReply();
    busy.value = data.busy === true;
    clearTimeout(responseTimer);
    if (connectedAt === null) {
      connectedAt = Date.now();
      durationTimer = setInterval(() => {
        state.duration = Math.floor((Date.now() - connectedAt) / 1000);
      }, 500);
    }
    for (const [id, status] of playbackReceipts)
      socket.sendControl("playback_done", { id, status });
    if (resumedConnection) {
      if (!busy.value && (player.hasPendingReply() || draft)) waitForReplay();
      appendMessage("system", t("reconnected"));
      resumedConnection = false;
    }
    if (busy.value) {
      state.status = player.isPlaying() ? "speaking" : "thinking";
      pendingTimeout();
    } else if (player.isPlaying()) state.status = "speaking";
    else listen();
  } else if (data.type === "status" && state.callReady) {
    if (["thinking", "speaking"].includes(data.state)) {
      busy.value = true;
      availability(false);
      monitorReply();
      state.status = data.state;
      pendingTimeout();
    }
    if (data.state === "idle") {
      // An interrupted stream can lose its final boundary before idle.
      removeDraft();
      player.discard();
      busy.value = false;
      clearTimeout(responseTimer);
      listen();
    }
  } else if (data.type === "caption" && typeof data.delta === "string") {
    draft ??= appendMessage("assistant", "");
    draft.text += data.delta;
  } else if (data.type === "discard") {
    removeDraft();
    player.discard();
    if (busy.value && !player.isPlaying()) state.status = "thinking";
    else listen();
  } else if (data.type === "clip") {
    player.begin(data.format);
  } else if (data.type === "chunk") {
    player.write(data.bytes);
  } else if (data.type === "clip_end") {
    player.endClip();
  } else if (data.type === "reply_end") {
    if (playbackReceipts.has(data.id)) player.discard();
    else player.endReply(data.id);
  } else if (
    data.type === "transcript" &&
    ["user", "assistant"].includes(data.role) &&
    typeof data.text === "string"
  ) {
    if (draft && data.role === "assistant") {
      draft.text = data.text;
      draft = null;
    } else appendMessage(data.role, data.text);
  } else if (
    data.type === "audio" &&
    typeof data.data === "string" &&
    typeof data.mime === "string"
  ) {
    ringback.stop();
    if (data.id != null && receivedAudio.has(data.id)) {
      if (playbackReceipts.has(data.id))
        playbackDone(data.id, playbackReceipts.get(data.id));
      return;
    }
    if (data.id != null) receivedAudio.add(data.id);
    monitorReply();
    availability(false);
    player.enqueue(data.data, data.mime, data.id);
  } else if (data.type === "ended") {
    void endCall(false, false);
  } else if (data.type === "error") {
    report(
      new Error(
        typeof data.message === "string" ? data.message : t("serverError"),
      ),
    );
    if (data.fatal) void endCall(true);
  } else if (data.type === "cleared") {
    clearTimeout(clearTimer);
    state.clearing = false;
    busy.value = false;
    draft = null;
    state.messages = [];
    listen();
  }
}
async function startCall() {
  if (!state.ready || !token || state.active || state.ending) return;
  const session = state.sessions.find(
    (item) => item.id === state.selectedSession,
  );
  if (!session || state.sessionsLoading) {
    report(new Error("sessionRequired"));
    return;
  }
  const current = ++generation;
  state.boundSession = { ...session };
  state.callReady = false;
  playbackReceipts.clear();
  receivedAudio.clear();
  resumedConnection = false;
  state.active = true;
  state.error = "";
  state.status = "connecting";
  hangupTone?.pause();
  ringback.start();
  state.duration = 0;
  state.messages = [];
  state.muted = false;
  state.clearing = false;
  state.voice = false;
  connectedAt = null;
  busy.value = false;
  recorder = createRecorder({
    externalClock: supportsBackgroundCall(),
    onUtterance: utterance,
    isReplying: () => busy.value || player.isPlaying(),
    onActivity: (value) => {
      state.voice = value;
      if (value) {
        availability(false);
        interruptReply();
      }
    },
    onLevel: (value) => {
      state.level = value;
    },
    onError: (error) => {
      report(error);
      void endCall(true);
    },
  });
  player = createPlayer({
    onState: (playing) => {
      if (!state.active) return;
      if (!state.callReady) {
        if (!playing && !state.ending) ringback.start();
        return;
      }
      if (playing) {
        monitorReply();
        availability(false);
        state.status = "speaking";
      } else listen();
    },
    onError: report,
    onClipEnd: playbackDone,
  });
  player.mute(!state.audio);
  let timeout;
  try {
    await startBackgroundCall({
      channel: t("callNotificationChannel"),
      title: t("callNotificationTitle"),
      text: t("callNotificationText"),
      hangup: t("hangup"),
    });
    if (current !== generation || !state.active) return;
    const ready = await Promise.race([
      Promise.all([recorder.init(), refreshContact()]),
      new Promise((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error("microphoneTimeout")),
          20000,
        );
      }),
    ]);
    clearTimeout(timeout);
    if (current !== generation || !state.active) return;
    if (!ready.every(Boolean)) {
      await endCall(true);
      return;
    }
    socket = createCallSocket({
      server,
      token,
      sessionId: state.boundSession.id,
      onMessage: (data) => {
        if (current === generation) handleMessage(data);
      },
      onError: (error) => {
        report(error);
        if (error.fatal) void endCall(true);
      },
      onState: (connection, resumed) => {
        if (current !== generation || !state.active) return;
        cancelReplayTimer();
        if (connection === "connected") {
          resumedConnection = resumed;
          state.callReady = false;
          state.clearing = false;
          clearTimeout(clearTimer);
          state.status = resumed ? "reconnecting" : "connecting";
          pendingTimeout(true);
        } else {
          state.callReady = false;
          state.clearing = false;
          clearTimeout(clearTimer);
          state.voice = false;
          recorder.pause();
          player.disconnect();
          busy.value = false;
          clearTimeout(responseTimer);
          state.status =
            connection === "reconnecting" ? "reconnecting" : "connecting";
        }
        if (!player.isPlaying()) ringback.start();
      },
    });
    socket.connect();
  } catch (error) {
    if (current === generation) {
      report(error);
      await endCall(true);
    }
  } finally {
    clearTimeout(timeout);
  }
}
async function endCall(interrupted = false, notifyServer = true) {
  if (!state.active || state.ending) return;
  const thumbnail = avatarThumbnail;
  state.ending = true;
  cancelReplayTimer();
  removeDraft();
  ringback.stop();
  if (notifyServer) availability(false);
  else state.callReady = false;
  player?.stop();
  if (connectedAt !== null && state.audio) {
    try {
      hangupTone = new Audio("/hangup.mp3");
      void hangupTone.play().catch((error) => console.error("[hangup]", error));
    } catch (error) {
      console.error("[hangup]", error);
    }
  }
  if (notifyServer && socket?.isOpen()) socket.sendControl("hangup");
  state.callReady = false;
  state.active = false;
  state.captions = false;
  generation++;
  busy.value = false;
  state.clearing = false;
  state.voice = false;
  state.level = 0;
  clearInterval(durationTimer);
  clearTimeout(responseTimer);
  clearTimeout(clearTimer);
  socket?.disconnect();
  socket = null;
  player = null;
  if (connectedAt)
    state.duration = Math.floor((Date.now() - connectedAt) / 1000);
  try {
    try {
      await recorder?.dispose();
    } finally {
      recorder = null;
      await stopBackgroundCall();
    }
    if (connectedAt)
      await addRecord({
        id: crypto.randomUUID(),
        name: state.persona?.name || t("assistant"),
        avatar: thumbnail,
        sessionId: state.boundSession?.id,
        sessionTitle: state.boundSession?.title || "",
        date: new Date(connectedAt).toISOString(),
        duration: state.duration,
        interrupted,
        messages: settings.saveCaptions
          ? state.messages.map((item) => ({ ...item }))
          : [],
      });
  } catch (error) {
    report(error);
  } finally {
    connectedAt = null;
    state.status = "ended";
    state.ending = false;
    state.muted = false;
  }
}
function toggleMute() {
  if (!state.active || !state.callReady || !socket?.isOpen()) return;
  state.muted = !state.muted;
  recorder?.mute(state.muted);
  if (busy.value || player.isPlaying()) monitorReply();
  listen();
}
function toggleAudio() {
  state.audio = !state.audio;
  player?.mute(!state.audio);
  ringback.mute(!state.audio);
  if (hangupTone) hangupTone.muted = !state.audio;
}
function clearContext() {
  if (
    !state.active ||
    !state.callReady ||
    busy.value ||
    state.clearing ||
    player?.isPlaying() ||
    !socket?.isOpen()
  )
    return;
  state.clearing = true;
  availability(false);
  recorder.pause();
  try {
    socket.clear();
    clearTimer = setTimeout(() => {
      report(new Error("clearTimedOut"));
      void endCall(true);
    }, 10000);
  } catch (error) {
    state.clearing = false;
    report(error);
    void endCall(true);
  }
}
async function disconnect({ forget = true } = {}) {
  await endCall();
  authGeneration++;
  resetRingback();
  authController?.abort();
  avatarController?.abort();
  sessionsController?.abort();
  sessionsGeneration++;
  state.sessionsLoading = false;
  state.sessions = [];
  state.selectedSession = "";
  state.boundSession = null;
  token = "";
  server = "";
  state.ready = false;
  state.checking = false;
  state.persona = null;
  resetAvatar();
  state.status = "idle";
  if (forget) {
    try {
      await clearCredentials();
      state.remembered = false;
      state.rememberedServer = "";
      state.error = "";
    } catch (error) {
      report(new Error("credentialClearFailed", { cause: error }));
    }
  }
}
export function useCall() {
  return {
    state,
    connect,
    disconnect,
    restoreConnection,
    refreshContact,
    refreshSessions,
    startCall,
    endCall,
    toggleMute,
    toggleAudio,
    clearContext,
    canClear: computed(
      () =>
        state.active &&
        state.callReady &&
        !busy.value &&
        !state.clearing &&
        state.status === "listening",
    ),
  };
}
export async function bindLifecycle(onBack) {
  const onVisibility = () => {
    if (!supportsBackgroundCall() && document.hidden && state.active) {
      void endCall(true);
      state.error = t("backgroundEnded");
    }
  };
  const onPageHide = () => {
    resetRingback();
    void endCall(true);
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  const handles = [];
  const removeBackground = await bindBackgroundCall({
    onTick: () => {
      if (!state.active) return;
      recorder?.tick();
      if (connectedAt !== null)
        state.duration = Math.floor((Date.now() - connectedAt) / 1000);
    },
    onHangup: () => {
      void endCall();
    },
    onStopped: () => {
      if (!state.active) return;
      report(new Error("backgroundServiceStopped"));
      void endCall(true);
    },
  });
  if (Capacitor.isNativePlatform()) {
    handles.push(
      await App.addListener("appStateChange", ({ isActive }) => {
        if (!supportsBackgroundCall() && !isActive && state.active) {
          void endCall(true);
          state.error = t("backgroundEnded");
        }
      }),
    );
    handles.push(
      await App.addListener("backButton", () => {
        if (onBack()) return;
        if (state.active && supportsBackgroundCall()) App.minimizeApp();
        else if (state.active) void endCall();
        else App.exitApp();
      }),
    );
  }
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
    handles.forEach((handle) => handle.remove());
    void removeBackground();
    void disconnect({ forget: false });
  };
}
