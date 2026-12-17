import { StreamClip } from "./stream-player.js";

export function createPlayer({ onState, onError, onClipEnd = () => {} }) {
  const replies = [];
  let incoming = null,
    current = null,
    muted = false,
    watchdog;

  function advance() {
    if (current) return;
    const reply = replies[0];
    if (!reply) return;
    if (reply.clips.length) {
      const clip = (current = reply.clips.shift());
      if (muted && reply.status === "ended") reply.status = "muted";
      onState(true);
      watchdog = setTimeout(
        () => clip.finish(new Error("playbackTimeout")),
        180000,
      );
      clip.start(muted, (error) => {
        if (current !== clip) return;
        clearTimeout(watchdog);
        current = null;
        if (error) {
          reply.status = "error";
          onError(
            error.message === "playbackTimeout"
              ? error
              : new Error("playbackFailed", { cause: error }),
          );
        }
        advance();
      });
    } else if (reply.complete) {
      replies.shift();
      onClipEnd(reply.id, reply.status);
      if (replies.length) advance();
      else onState(false);
    }
  }

  // A resumed stream may skip the previous sentence's closing frame.
  function dropIncomplete() {
    const clip = incoming?.clip;
    if (!clip || clip.ended || clip.closed) return;
    clip.stop();
    if (current === clip) {
      clearTimeout(watchdog);
      current = null;
    } else incoming.clips.pop();
    if (incoming.status !== "error") incoming.status = "stopped";
  }

  function begin(format) {
    dropIncomplete();
    if (!incoming) {
      incoming = { clips: [], status: "ended" };
      replies.push(incoming);
    }
    incoming.clip = new StreamClip(format);
    incoming.clips.push(incoming.clip);
    advance();
  }

  function endReply(id) {
    if (!incoming) {
      if (replies.some((reply) => reply.id === id)) return;
      onClipEnd(id, "stopped");
      return;
    }
    dropIncomplete();
    incoming.id = id;
    incoming.complete = true;
    incoming = null;
    advance();
  }

  function stop() {
    clearTimeout(watchdog);
    current?.stop();
    current = incoming = null;
    for (const reply of replies.splice(0)) {
      if (reply.complete) onClipEnd(reply.id, "stopped");
    }
  }

  return {
    begin,
    write(bytes) {
      incoming?.clip.write(bytes);
    },
    endClip() {
      incoming?.clip.end();
    },
    endReply,
    stop,
    discard() {
      // Only the newest reply is provisional. Keep earlier, committed audio.
      if (!incoming) return;
      if (replies[0] === incoming) {
        clearTimeout(watchdog);
        current?.stop();
        current = null;
      }
      replies.pop();
      incoming = null;
    },
    isPlaying: () => replies.length > 0,
    disconnect() {
      if (replies[0]?.legacy) stop();
    },
    enqueue(data, mime, id) {
      if (!/^audio\//.test(mime)) {
        onError(new Error("invalidAudio"));
        onClipEnd(id, "error");
        return;
      }
      const clip = new StreamClip();
      clip.source = "data:" + mime + ";base64," + data;
      replies.push({
        clips: [clip],
        id,
        complete: true,
        legacy: true,
        status: "ended",
      });
      advance();
    },
    mute(value) {
      muted = value;
      current?.mute(value);
      if (value && current && replies[0].status === "ended")
        replies[0].status = "muted";
    },
  };
}
