import test from "node:test";
import assert from "node:assert/strict";
import { createPlayer } from "../src/services/player.js";

function setup(t) {
  const clips = [],
    receipts = [],
    errors = [];
  const original = globalThis.Audio;
  globalThis.Audio = class {
    constructor() {
      this.currentTime = 0;
      clips.push(this);
    }
    async play() {}
    pause() {
      this.paused = true;
    }
  };
  const player = createPlayer({
    onState() {},
    onError: (error) => errors.push(error),
    onClipEnd: (id, status) => receipts.push([id, status]),
  });
  t.after(() => {
    player.stop();
    globalThis.Audio = original;
  });
  function sentence() {
    player.begin("aac");
    player.write(new Uint8Array(20));
    player.endClip();
  }
  return { player, clips, receipts, errors, sentence };
}

test("lost clip_end for current and queued clips does not block the next reply", (t) => {
  const { player, clips, receipts, sentence } = setup(t);
  player.begin("aac");
  player.disconnect();
  sentence();
  player.begin("aac");
  sentence();
  player.endReply("partial");
  sentence();
  player.endReply("next");
  clips[0].onended();
  assert.deepEqual(receipts, []);
  clips[1].onended();
  clips[2].onended();
  assert.deepEqual(receipts, [
    ["partial", "stopped"],
    ["next", "ended"],
  ]);
});

test("failed sentence takes precedence over mute and subsequent playback", (t) => {
  const { player, clips, receipts, errors, sentence } = setup(t);
  sentence();
  player.mute(true);
  clips[0].onerror(new Error("decode error"));
  sentence();
  clips[1].onended();
  assert.equal(player.isPlaying(), true);
  assert.equal(errors[0].cause.message, "decode error");
  player.endReply(8);
  assert.deepEqual(receipts, [[8, "error"]]);
  assert.equal(player.isPlaying(), false);
});

test("hangup stops queued replies, ignores late events and drops unfinished clips", (t) => {
  const { player, clips, receipts, sentence } = setup(t);
  sentence();
  player.endReply(1);
  sentence();
  player.endReply(2);
  player.begin("pcm");
  const late = clips[0].onended;
  player.stop();
  late();
  assert.equal(clips.length, 1);
  assert.deepEqual(receipts, [
    [1, "stopped"],
    [2, "stopped"],
  ]);
  assert.equal(player.isPlaying(), false);
});

function mockPCM(t) {
  const nodes = [];
  const original = globalThis.AudioContext;
  globalThis.AudioContext = class {
    currentTime = 0;
    createGain() {
      return { gain: {}, connect() {} };
    }
    async resume() {}
    async close() {}
    createBuffer(channels, frames, rate) {
      const samples = new Float32Array(frames);
      return { channels, rate, getChannelData: () => samples };
    }
    createBufferSource() {
      return {
        connect() {},
        context: this,
        start(at) {
          nodes.push({ node: this, at });
        },
      };
    }
  };
  t.after(() => {
    globalThis.AudioContext = original;
  });
  return nodes;
}

test("raw PCM starts before clip_end and retains split samples across disconnect", (t) => {
  const nodes = mockPCM(t);
  const { player, receipts } = setup(t);
  player.begin("pcm");
  player.write(new Uint8Array(1921).fill(0xff));
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].node.buffer.rate, 24000);
  player.disconnect();
  player.write(new Uint8Array([0x7f]));
  player.endClip();
  assert.equal(nodes[1].at, 0.04);
  assert.equal(nodes[1].node.buffer.getChannelData(0)[0], 32767 / 32768);
  nodes[1].node.onended();
  assert.deepEqual(receipts, []);
  player.endReply(3);
  assert.deepEqual(receipts, [[3, "ended"]]);
});

test("discard cancels only the provisional reply", (t) => {
  const { player, clips, receipts, sentence } = setup(t);
  sentence();
  player.endReply(1);
  player.endReply(1);
  sentence();
  player.discard();
  assert.deepEqual(receipts, []);
  clips[0].onended();
  assert.equal(clips.length, 1);
  assert.deepEqual(receipts, [[1, "ended"]]);
  assert.equal(player.isPlaying(), false);
});

test("mute counts only when playback advances, including a partial mute", (t) => {
  const { player, receipts, clips } = setup(t);
  for (const id of ["buffer", "stall", "partial", "whole"]) {
    player.mute(true);
    player.begin("aac");
    player.write(new Uint8Array(20));
    if (id === "buffer") player.mute(false);
    player.endClip();
    player.endReply(id);
    const audio = clips.at(-1);
    if (id === "stall") player.mute(false);
    audio.currentTime = 0.3;
    if (id === "partial") player.mute(false);
    audio.currentTime = 1;
    audio.onended();
  }
  assert.deepEqual(receipts, [
    ["buffer", "ended"],
    ["stall", "ended"],
    ["partial", "muted"],
    ["whole", "muted"],
  ]);
});

test("disconnect removes only legacy audio in either queue order", (t) => {
  const { player, clips, sentence, receipts } = setup(t);
  player.enqueue("YQ==", "audio/mpeg", 1);
  sentence();
  player.endReply(2);
  player.enqueue("YQ==", "audio/mpeg", 3);
  player.disconnect();
  assert.equal(clips[0].paused, true);
  assert.equal(clips.length, 2);
  player.enqueue("YQ==", "audio/mpeg", 4);
  player.disconnect();
  clips[1].currentTime = 1;
  clips[1].onended();
  assert.deepEqual(receipts, [
    [1, "stopped"],
    [3, "stopped"],
    [4, "stopped"],
    [2, "ended"],
  ]);
  assert.equal(player.isPlaying(), false);
});

test("WAV rejects aligned truncation but allows both unknown length markers", (t) => {
  const nodes = mockPCM(t);
  const { player, receipts, errors } = setup(t);
  const wav = Buffer.alloc(44 + 2400);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(24000, 24);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  for (const size of [4800, 2400, 0, 0xffffffff]) {
    wav.writeUInt32LE(size, 40);
    player.begin("wav");
    player.write(wav);
    player.endClip();
    player.endReply(size);
    if (size !== 4800) nodes.at(-1).node.onended();
  }
  assert.match(errors[0].cause.message, /Truncated WAV/);
  assert.deepEqual(receipts, [
    [4800, "error"],
    [2400, "ended"],
    [0, "ended"],
    [0xffffffff, "ended"],
  ]);
});

test("clip and queue limits release rejected audio and allow the next reply", (t) => {
  const { player, clips, sentence, receipts, errors } = setup(t);
  const large = new Uint8Array(16 * 1024 * 1024);
  sentence();
  player.endReply(1);
  player.begin("aac");
  player.write(large);
  player.write(new Uint8Array(1));
  player.endClip();
  sentence();
  player.endReply(2);
  player.begin("aac");
  player.write(large);
  player.endClip();
  player.begin("aac");
  player.write(large);
  player.endReply(3);
  assert.deepEqual(
    errors.map((e) => e.message),
    ["replyTooLarge", "replyTooLarge"],
  );
  assert.equal(clips.length, 1);
  clips[0].onended();
  sentence();
  player.endReply(4);
  clips[1].onended();
  assert.deepEqual(receipts, [
    [2, "error"],
    [3, "error"],
    [1, "ended"],
    [4, "ended"],
  ]);
  assert.equal(player.isPlaying(), false);
});

test("overflow stops active output and discard frees the frame budget", (t) => {
  const { player, clips, sentence, receipts } = setup(t);
  sentence();
  player.begin("aac");
  const frame = new Uint8Array(1);
  for (let i = 0; i < 32768; i++) player.write(frame);
  assert.equal(clips[0].paused, true);
  player.discard();
  sentence();
  player.endReply(1);
  clips[1].onended();
  assert.deepEqual(receipts, [[1, "ended"]]);
});

test("buffered WAV also rejects a short data section without Web Audio", (t) => {
  const { player, clips, receipts } = setup(t);
  const wav = Buffer.alloc(24);
  wav.write("RIFF");
  wav.write("WAVEdata", 8);
  wav.writeUInt32LE(8, 16);
  player.begin("wav");
  player.write(wav);
  player.endClip();
  player.endReply(42);
  assert.equal(clips.length, 0);
  assert.deepEqual(receipts, [[42, "error"]]);
});

test("PCM mute during buffering does not count until scheduled samples advance", (t) => {
  const nodes = mockPCM(t);
  const { player, receipts } = setup(t);
  for (const id of [1, 2]) {
    player.mute(true);
    player.begin("pcm");
    player.write(new Uint8Array(100));
    if (id === 1) player.mute(false);
    player.write(new Uint8Array(1900));
    player.endClip();
    player.endReply(id);
    const node = nodes.at(-1).node;
    node.context.currentTime = 1;
    node.onended();
  }
  assert.deepEqual(receipts, [
    [1, "ended"],
    [2, "muted"],
  ]);
});
