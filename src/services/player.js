import { StreamClip } from "./stream-player.js";

// Bound retained wire data, including queued sentences and active decoders.
const MAX_CLIP_BYTES = 16 * 1024 * 1024;
const MAX_QUEUE_BYTES = 32 * 1024 * 1024;
const MAX_FRAMES = 32768;
const MAX_CLIPS = 256;

export function createPlayer({ onState, onError, onClipEnd = () => {} }) {
  const replies = [];
  const retained = new Set();
  let bytes = 0,
    frames = 0;
  let incoming = null,
    current = null,
    muted = false,
    watchdog;

  function release(clip) {
    if (!retained.delete(clip)) return;
    bytes -= clip.bytes;
    frames -= clip.frames;
  }

  function cancel(reply) {
    if (replies[0] === reply && current) {
      clearTimeout(watchdog);
      current.stop();
      release(current);
      current = null;
    }
    for (const clip of reply.clips) release(clip);
    reply.clips.length = 0;
    reply.clip = null;
  }

  function overflow() {
    cancel(incoming);
    incoming.status = "error";
    incoming.rejected = true;
    onError(new Error("replyTooLarge"));
  }

  function advance() {
    if (current) return;
    const reply = replies[0];
    if (!reply) return;
    if (reply.clips.length) {
      const clip = (current = reply.clips.shift());
      if (reply.legacy && muted && reply.status === "ended")
        reply.status = "muted";
      onState(true);
      watchdog = setTimeout(
        () => clip.finish(new Error("playbackTimeout")),
        180000,
      );
      clip.start(muted, (error) => {
        if (current !== clip) return;
        clearTimeout(watchdog);
        release(clip);
        if (reply.clip === clip) reply.clip = null;
        current = null;
        if (clip.wasMuted && reply.status === "ended") reply.status = "muted";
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
    release(clip);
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
    if (incoming.rejected) return;
    if (retained.size >= MAX_CLIPS) return overflow();
    incoming.clip = new StreamClip(format);
    retained.add(incoming.clip);
    incoming.clips.push(incoming.clip);
    advance();
  }

  function endReply(id) {
    if (!incoming) {
      if (replies.some((reply) => reply.id === id)) return;
      onClipEnd(id, "stopped");
      return;
    }
    if (incoming.rejected) {
      replies.splice(replies.indexOf(incoming), 1);
      incoming = null;
      onClipEnd(id, "error");
      if (!replies.length) onState(false);
      else advance();
      return;
    }
    dropIncomplete();
    incoming.id = id;
    incoming.complete = true;
    incoming.clip = null;
    incoming = null;
    advance();
  }

  function stop() {
    clearTimeout(watchdog);
    current?.stop();
    current = incoming = null;
    retained.clear();
    bytes = frames = 0;
    for (const reply of replies.splice(0)) {
      if (reply.complete) onClipEnd(reply.id, "stopped");
    }
  }

  return {
    begin,
    write(chunk) {
      const clip = incoming?.clip;
      if (!clip || clip.closed || clip.ended || !chunk.byteLength) return;
      if (
        clip.bytes + chunk.byteLength > MAX_CLIP_BYTES ||
        bytes + chunk.byteLength > MAX_QUEUE_BYTES ||
        frames >= MAX_FRAMES
      )
        return overflow();
      bytes += chunk.byteLength;
      clip.bytes += chunk.byteLength;
      frames++;
      clip.frames++;
      clip.write(chunk);
    },
    endClip() {
      incoming?.clip?.end();
    },
    endReply,
    stop,
    discard() {
      if (!incoming) return;
      cancel(incoming);
      replies.splice(replies.indexOf(incoming), 1);
      incoming = null;
      advance();
    },
    hasPendingReply: () => !!incoming,
    isPlaying: () => replies.length > 0,
    disconnect() {
      for (const reply of [...replies]) {
        if (!reply.legacy) continue;
        cancel(reply);
        replies.splice(replies.indexOf(reply), 1);
        onClipEnd(reply.id, "stopped");
      }
      advance();
    },
    enqueue(data, mime, id) {
      if (!/^audio\//.test(mime)) {
        onError(new Error("invalidAudio"));
        onClipEnd(id, "error");
        return;
      }
      if (retained.size >= MAX_CLIPS || bytes + data.length > MAX_QUEUE_BYTES) {
        onError(new Error("replyTooLarge"));
        onClipEnd(id, "error");
        onState(replies.length > 0);
        return;
      }
      const clip = new StreamClip();
      retained.add(clip);
      clip.bytes = data.length;
      bytes += data.length;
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
      if (
        value &&
        current &&
        replies[0].legacy &&
        replies[0].status === "ended"
      )
        replies[0].status = "muted";
    },
  };
}
