export function createPlayer({ onState, onError, onClipEnd = () => {} }) {
  let queue = [],
    current,
    muted = false,
    playing = false,
    watchdog;
  function next() {
    clearTimeout(watchdog);
    if (!queue.length) {
      current = null;
      playing = false;
      onState(false);
      return;
    }
    const { data, mime, id } = queue.shift();
    current = new Audio("data:" + mime + ";base64," + data);
    const audio = current;
    audio.clipId = id;
    audio.wasMuted = muted;
    audio.muted = muted;
    playing = true;
    onState(true);
    const advance = (status) => {
      if (current !== audio) return;
      audio.onended = audio.onerror = null;
      audio.pause();
      current = null;
      onClipEnd(id, status);
      next();
    };
    audio.onended = () => advance(audio.wasMuted ? "muted" : "ended");
    audio.onerror = () => {
      if (current !== audio) return;
      onError(new Error("playbackFailed"));
      advance("error");
    };
    watchdog = setTimeout(() => {
      if (current === audio) {
        onError(new Error("playbackTimeout"));
        advance("error");
      }
    }, 180000);
    audio.play().catch((error) => {
      if (current === audio) {
        onError(new Error("playbackFailed", { cause: error }));
        advance("error");
      }
    });
  }
  return {
    enqueue(data, mime, id) {
      if (!/^audio\//.test(mime)) {
        onError(new Error("invalidAudio"));
        onClipEnd(id, "error");
        return;
      }
      queue.push({ data, mime, id });
      if (!playing) next();
    },
    mute(value) {
      muted = value;
      if (current) {
        current.muted = value;
        current.wasMuted ||= value;
      }
    },
    isPlaying: () => playing,
    stop() {
      const pending = queue;
      queue = [];
      clearTimeout(watchdog);
      if (current) {
        current.onended = current.onerror = null;
        current.pause();
        onClipEnd(current.clipId, "stopped");
        current = null;
      }
      for (const clip of pending) onClipEnd(clip.id, "stopped");
      playing = false;
    },
  };
}
