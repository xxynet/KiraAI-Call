// One sentence. Transport packets can split headers, frames and PCM samples.
function join(parts) {
  const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    data.set(part, offset);
    offset += part.length;
  }
  return data;
}

function tag(bytes, at) {
  return String.fromCharCode(...bytes.subarray(at, at + 4));
}

function inspect(bytes, format, ended) {
  if (ended && format === "pcm" && bytes.length < 12)
    return { channels: 1, rate: 24000, offset: 0 };
  if (bytes.length < 12) return;
  if (tag(bytes, 0) === "RIFF" && tag(bytes, 8) === "WAVE") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    let info;
    for (let i = 12; i + 8 <= bytes.length;) {
      const size = view.getUint32(i + 4, true);
      if (tag(bytes, i) === "data") {
        // Streaming encoders may leave the length unset until the stream closes.
        const length = size === 0 || size === 0xffffffff ? Infinity : size;
        return { mime: "audio/wav", ...info, offset: i + 8, length };
      }
      if (tag(bytes, i) === "fmt " && size >= 16 && i + 24 <= bytes.length) {
        const channels = view.getUint16(i + 10, true);
        if (
          view.getUint16(i + 8, true) === 1 &&
          view.getUint16(i + 22, true) === 16 &&
          (channels === 1 || channels === 2)
        ) {
          info = { channels, rate: view.getUint32(i + 12, true) };
        }
      }
      i += 8 + size + (size & 1);
      if (i > 65536) return { mime: "audio/wav" };
    }
    return;
  }
  if (format === "pcm") return { channels: 1, rate: 24000, offset: 0 };
  if (
    tag(bytes, 0).startsWith("ID3") ||
    (bytes[0] === 255 && (bytes[1] & 254) === 250)
  ) {
    return { mime: "audio/mpeg" };
  }
  if (tag(bytes, 0) === "OggS") return { mime: "audio/ogg" };
  if (tag(bytes, 0) === "fLaC") return { mime: "audio/flac" };
  return {
    mime:
      {
        mp3: "audio/mpeg",
        aac: "audio/aac",
        wav: "audio/wav",
        opus: "audio/ogg",
      }[format] || "",
  };
}

export class StreamClip {
  constructor(format) {
    this.format = format;
    this.bytes = 0;
    this.frames = 0;
    this.parts = [];
    this.closed = false;
    this.ended = false;
    this.nextTime = 0;
  }

  start(muted, done) {
    this.done = done;
    this.mute(muted);
    this.pump();
  }

  mute(value) {
    this.recordMute();
    this.muted = value;
    if (this.audio) this.audio.muted = value;
    if (this.gain) this.gain.gain.value = value ? 0 : 1;
  }

  // Measure progress during a muted interval, excluding buffering and stalls.
  recordMute() {
    if (this.audio) {
      const time = this.audio.currentTime;
      if (this.muted && time > this.lastTime) this.wasMuted = true;
      this.lastTime = time;
    } else if (this.ctx) {
      const time = Math.min(this.ctx.currentTime, this.nextTime);
      if (this.muted && time > this.lastTime) this.wasMuted = true;
      this.lastTime = time;
    }
  }

  write(bytes) {
    if (this.closed || this.ended) return;
    if (this.ctx) this.appendPCM(bytes);
    else this.parts.push(bytes);
    this.pump();
  }

  end() {
    this.ended = true;
    this.pump();
  }

  finish(error) {
    if (this.closed) return;
    this.recordMute();
    this.stop();
    this.done(error);
  }

  stop() {
    this.closed = true;
    this.parts = [];
    if (this.media) this.media.onsourceopen = null;
    if (this.buffer) this.buffer.onupdateend = this.buffer.onerror = null;
    if (this.last) this.last.onended = null;
    if (this.audio) {
      this.audio.onended = this.audio.onerror = null;
      this.audio.pause();
      this.audio.removeAttribute?.("src");
      this.audio.load?.();
    }
    if (this.url) URL.revokeObjectURL(this.url);
    this.ctx?.close().catch(console.error);
  }

  pump() {
    if (!this.done || this.closed) return;
    try {
      if (this.source) {
        this.play(this.source);
        this.source = null;
        return;
      }
      if (!this.info) {
        const bytes = join(this.parts);
        if (!bytes.length && this.ended) throw new Error("invalidAudio");
        this.parts = [bytes];
        this.info = inspect(bytes, this.format, this.ended);
        if (!this.info && !this.ended) return;
        this.info ??= { mime: "" };
        if (this.info.channels && globalThis.AudioContext) {
          this.parts = [];
          this.remaining = this.info.length ?? Infinity;
          this.appendPCM(bytes.subarray(this.info.offset));
          this.ctx = new AudioContext();
          this.gain = this.ctx.createGain();
          this.gain.connect(this.ctx.destination);
          this.mute(this.muted);
          this.ctx.resume().catch((err) => this.finish(err));
        } else if (
          this.info.mime === "audio/mpeg" &&
          globalThis.MediaSource?.isTypeSupported("audio/mpeg")
        ) {
          this.media = new MediaSource();
          this.media.onsourceopen = () => {
            if (this.closed || this.buffer) return;
            try {
              this.buffer = this.media.addSourceBuffer("audio/mpeg");
              this.buffer.onupdateend = () => this.pump();
              this.buffer.onerror = (err) => this.finish(err);
              this.pump();
            } catch (err) {
              this.finish(err);
            }
          };
          this.play(this.media);
        }
      }
      if (this.ctx) this.schedule();
      else if (this.media) {
        if (
          !this.buffer ||
          this.buffer.updating ||
          this.media.readyState !== "open"
        )
          return;
        if (this.parts.length) this.buffer.appendBuffer(this.parts.shift());
        else if (this.ended) this.media.endOfStream();
      } else if (this.ended && !this.audio) {
        if (
          Number.isFinite(this.info.length) &&
          this.bytes < this.info.offset + this.info.length
        )
          throw new Error("Truncated WAV data");
        this.play(new Blob(this.parts, { type: this.info.mime }));
        this.parts = [];
      }
    } catch (err) {
      this.finish(err);
    }
  }

  play(source) {
    if (typeof source !== "string") this.url = URL.createObjectURL(source);
    this.audio = new Audio(this.url || source);
    this.lastTime = this.audio.currentTime;
    this.audio.muted = this.muted;
    this.audio.onended = () => this.finish();
    this.audio.onerror = (err) =>
      this.finish(this.audio.error || err || new Error("playbackFailed"));
    this.audio.play().catch((err) => this.finish(err));
  }

  appendPCM(bytes) {
    const samples = bytes.subarray(0, this.remaining);
    this.remaining -= samples.length;
    if (samples.length) this.parts.push(samples);
  }

  schedule() {
    const { channels, rate } = this.info;
    const bytes = join(this.parts);
    const frames = Math.floor(bytes.length / (2 * channels));
    if (this.ended && Number.isFinite(this.remaining) && this.remaining > 0)
      throw new Error("Truncated WAV data");
    if (this.ended && bytes.length % (2 * channels))
      throw new Error("Incomplete PCM frame");
    if (frames && (this.ended || frames >= rate / 25)) {
      const buffer = this.ctx.createBuffer(channels, frames, rate);
      const view = new DataView(bytes.buffer);
      for (let c = 0; c < channels; c++) {
        const samples = buffer.getChannelData(c);
        for (let i = 0; i < frames; i++)
          samples[i] = view.getInt16((i * channels + c) * 2, true) / 32768;
      }
      this.parts = [bytes.slice(frames * channels * 2)];
      const node = this.ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(this.gain);
      this.last = node;
      node.onended = () => {
        if (this.last !== node) return;
        this.last = null;
        if (this.ended) this.finish();
      };
      const at = Math.max(this.ctx.currentTime, this.nextTime);
      if (at > this.nextTime || !this.nextTime) {
        this.recordMute();
        this.lastTime = at;
      }
      node.start(at);
      this.nextTime = at + frames / rate;
    } else if (this.ended && !this.last) {
      this.finish(this.nextTime ? null : new Error("Empty PCM stream"));
    }
  }
}
