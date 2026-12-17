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

test("raw PCM starts before clip_end and retains split samples across disconnect", (t) => {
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
        start(at) {
          nodes.push({ node: this, at });
        },
      };
    }
  };
  t.after(() => {
    globalThis.AudioContext = original;
  });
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
