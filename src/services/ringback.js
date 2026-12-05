import { request } from "./api.js";

// Keep dialing audio separate from TTS state and playback receipts.
export function createRingback({ onError }) {
  let audio = null,
    url = null,
    muted = false,
    waiting = false,
    generation = 0;

  function stop() {
    waiting = false;
    if (!audio) return;
    const previous = audio;
    audio = null;
    previous.onerror = null;
    previous.pause();
    previous.currentTime = 0;
  }
  function dispose() {
    generation++;
    stop();
    if (url) URL.revokeObjectURL(url);
    url = null;
  }
  function start() {
    waiting = true;
    if (audio || !url) return;
    const current = new Audio(url);
    current.loop = true;
    current.muted = muted;
    audio = current;
    const failed = (error) => {
      if (audio !== current) return;
      stop();
      onError(new Error("ringbackFailed", { cause: error }));
    };
    current.onerror = () =>
      failed(current.error || new Error("Dialing audio could not be decoded"));
    try {
      current.play().catch(failed);
    } catch (error) {
      failed(error);
    }
  }
  return {
    async load(server, token, signal) {
      dispose();
      const current = generation;
      try {
        const blob = await request(
          server,
          "/api/plugin/kira-ai-plugin-phone-call/ringback/audio",
          { token, signal, blob: true },
        );
        if (current !== generation) return;
        signal?.throwIfAborted();
        if (!blob) return;
        url = URL.createObjectURL(blob);
        if (waiting) start();
      } catch (error) {
        if (current === generation) throw error;
      }
    },
    start,
    stop,
    mute(value) {
      muted = value;
      if (audio) audio.muted = value;
    },
    dispose,
  };
}
