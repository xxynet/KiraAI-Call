import test from "node:test";
import assert from "node:assert/strict";
import { createRingback } from "../src/services/ringback.js";

function fixture(t, fetcher = async () => new Response("audio", { headers: { "Content-Type": "audio/mpeg" } })) {
  const clips = [], errors = [], requests = [], revoked = [], created = [];
  t.mock.method(globalThis, "fetch", async (...args) => {
    requests.push(args);
    return fetcher(...args);
  });
  t.mock.method(URL, "createObjectURL", (blob) => {
    created.push(blob);
    return "blob:test-" + created.length;
  });
  t.mock.method(URL, "revokeObjectURL", (url) => revoked.push(url));
  const originalAudio = globalThis.Audio;
  globalThis.Audio = class {
    constructor(src) { this.src = src; this.paused = true; clips.push(this); }
    play() { this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  };
  t.after(() => { globalThis.Audio = originalAudio; });
  const tone = createRingback({ onError: (error) => errors.push(error) });
  t.after(() => tone.dispose());
  return { tone, clips, errors, requests, revoked, created };
}

test("ringback loads with Bearer auth and proxy prefix, loops and mutes independently", async (t) => {
  const f = fixture(t);
  await f.tone.load("https://kira.test/proxy", "jwt");
  assert.equal(f.requests[0][0], "https://kira.test/proxy/api/plugin/kira-ai-plugin-phone-call/ringback/audio");
  assert.equal(f.requests[0][1].headers.Authorization, "Bearer jwt");
  assert.equal(f.requests[0][1].credentials, "omit");
  assert.equal(f.requests[0][1].cache, "no-store");
  assert.equal(f.clips.length, 0);
  f.tone.mute(true);
  f.tone.start();
  f.tone.start();
  assert.equal(f.clips.length, 1);
  assert.equal(f.clips[0].loop, true);
  assert.equal(f.clips[0].muted, true);
  f.tone.mute(false);
  assert.equal(f.clips[0].muted, false);
  f.tone.stop();
  assert.equal(f.clips[0].paused, true);
  assert.equal(f.clips[0].currentTime, 0);
  f.tone.start();
  assert.equal(f.clips.length, 2);
  assert.equal(f.requests.length, 1);
  f.tone.dispose();
  assert.deepEqual(f.revoked, ["blob:test-1"]);
  assert.equal(f.clips[1].paused, true);
});

test("204 disables ringback and preserves the audio switch", async (t) => {
  const f = fixture(t, async () => new Response(null, { status: 204 }));
  await f.tone.load("https://kira.test", "jwt");
  f.tone.start();
  assert.equal(f.clips.length, 0);
  assert.equal(f.created.length, 0);
  assert.deepEqual(f.errors, []);
});

test("ringback HTTP failures retain the complete server error and status", async (t) => {
  const detail = "Unable to read ringback audio: /test/missing.mp3\nFile not found";
  const f = fixture(t, async () => new Response(JSON.stringify({ detail }), { status: 404 }));
  await assert.rejects(f.tone.load("https://kira.test", "jwt"), (error) => error.status === 404 && error.message === detail);
  f.tone.start();
  assert.equal(f.clips.length, 0);
});

for (const finish of ["waiting", "stopped", "disposed"])
  test("pending ringback load respects " + finish + " lifecycle", async (t) => {
    let resolve;
    const f = fixture(t, () => new Promise((done) => { resolve = done; }));
    const loading = f.tone.load("https://kira.test", "jwt");
    f.tone.start();
    if (finish === "stopped") f.tone.stop();
    if (finish === "disposed") f.tone.dispose();
    resolve(new Response("audio"));
    await loading;
    assert.equal(f.clips.length, finish === "waiting" ? 1 : 0);
    assert.equal(f.created.length, finish === "disposed" ? 0 : 1);
  });

test("switching servers discards the old load and revokes the old cached audio", async (t) => {
  let resolve;
  const f = fixture(t, async (url) => url.startsWith("https://old.test")
    ? new Promise((done) => { resolve = done; }) : new Response("new"));
  const old = f.tone.load("https://old.test", "old-jwt");
  await f.tone.load("https://new.test", "new-jwt");
  resolve(new Response("old"));
  await old;
  f.tone.start();
  assert.equal(f.created.length, 1);
  assert.equal(await f.created[0].text(), "new");
  await f.tone.load("https://third.test", "third-jwt");
  assert.deepEqual(f.revoked, ["blob:test-1"]);
  assert.equal(f.clips[0].paused, true);
});

test("late play rejection after stop cannot stop a new ringback", async (t) => {
  const f = fixture(t);
  await f.tone.load("https://kira.test", "jwt");
  const rejections = [];
  t.mock.method(globalThis.Audio.prototype, "play", () => new Promise((_, fail) => { rejections.push(fail); }));
  f.tone.start();
  f.tone.stop();
  f.tone.start();
  // Reject the earlier playback after the new one has started.
  rejections[0](new Error("Late autoplay rejection"));
  await Promise.resolve();
  assert.equal(f.errors.length, 0);
  f.clips[1].error = new Error("Unsupported custom audio");
  f.clips[1].onerror();
  assert.equal(f.errors[0].message, "ringbackFailed");
  assert.equal(f.errors[0].cause.message, "Unsupported custom audio");
  assert.equal(f.clips[1].paused, true);
});


test("aborted ringback load cannot publish an audio URL", async (t) => {
  let resolve;
  const f = fixture(t, () => new Promise((done) => { resolve = done; }));
  const controller = new AbortController();
  const loading = f.tone.load("https://kira.test", "jwt", controller.signal);
  controller.abort();
  resolve(new Response("late audio"));
  await assert.rejects(loading, { name: "AbortError" });
  assert.equal(f.created.length, 0);
  assert.equal(f.clips.length, 0);
});
