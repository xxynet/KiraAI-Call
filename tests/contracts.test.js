import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import zh from "../src/locales/zh.js";
import en from "../src/locales/en.js";
import {
  normalizeServer,
  buildWsUrl,
  authenticate,
  request,
  loadSessions,
} from "../src/services/api.js";
import { createPlayer } from "../src/services/player.js";

test("locale keys and interpolation variables stay aligned", () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const key of Object.keys(zh))
    assert.deepEqual(
      [...zh[key].matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort(),
      [...en[key].matchAll(/\{(\w+)\}/g)].map((x) => x[1]).sort(),
    );
});
test("server and WebSocket URLs preserve reverse proxy paths and encode auth", () => {
  assert.equal(
    normalizeServer(" https://example.com/kira/ "),
    "https://example.com/kira",
  );
  const url = new URL(buildWsUrl("https://example.com/kira", "a&b=?"));
  assert.equal(url.protocol, "wss:");
  assert.equal(url.pathname, "/kira/ws/plugin/kira-ai-plugin-phone-call/call");
  assert.equal(url.searchParams.get("token"), "a&b=?");
  for (const server of [
    "file:///etc",
    "https://user:pass@example.com",
    "https://example.com?token=x",
    "not a url",
  ])
    assert.throws(() => normalizeServer(server), /invalidServer/);
});
async function withServer(handler, callback) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    await callback("http://127.0.0.1:" + server.address().port);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
for (const enabled of [true, false])
  test(
    "KiraAI login and bearer persona contract, auth=" + enabled,
    async () => {
      const calls = [];
      await withServer(
        async (req, res) => {
          res.setHeader("Content-Type", "application/json");
          if (req.url === "/api/auth/config") {
            res.end(JSON.stringify({ auth_enabled: enabled }));
            return;
          }
          if (req.url === "/api/auth/login") {
            let body = "";
            for await (const chunk of req) body += chunk;
            calls.push(JSON.parse(body));
            res.end(JSON.stringify({ access_token: "session-jwt" }));
            return;
          }
          assert.equal(req.headers.authorization, "Bearer session-jwt");
          res.end(JSON.stringify({ id: "kira", name: "Kira" }));
        },
        async (server) => {
          const result = await authenticate(server, "access-secret");
          assert.equal(result.token, "session-jwt");
          assert.equal(result.persona.name, "Kira");
          assert.deepEqual(calls, [
            { access_token: enabled ? "access-secret" : "disabled" },
          ]);
        },
      );
    },
  );
test("HTTP errors retain complete server detail and status", async () => {
  await withServer(
    (req, res) => {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ detail: "Exact server authentication error" }));
    },
    async (server) => {
      await assert.rejects(
        request(server, "/api/personas/active"),
        (error) =>
          error.status === 401 &&
          error.message === "Exact server authentication error",
      );
    },
  );
});
test("reply audio queue waits for all clips, mute applies, stop drops late callbacks", () => {
  const original = globalThis.Audio,
    clips = [],
    states = [];
  globalThis.Audio = class {
    constructor(src) {
      this.src = src;
      clips.push(this);
    }
    play() {
      return Promise.resolve();
    }
    pause() {}
  };
  try {
    const player = createPlayer({
      onState: (value) => states.push(value),
      onError: (error) => {
        throw error;
      },
    });
    player.mute(true);
    player.enqueue("YQ==", "audio/mpeg");
    player.enqueue("Yg==", "audio/mpeg");
    assert.equal(clips[0].muted, true);
    assert.equal(player.isPlaying(), true);
    clips[0].onended();
    assert.equal(clips.length, 2);
    assert.equal(player.isPlaying(), true);
    player.mute(false);
    assert.equal(clips[1].muted, false);
    clips[1].onended();
    assert.equal(player.isPlaying(), false);
    assert.deepEqual(states, [true, true, false]);
    player.enqueue("Yw==", "audio/mpeg");
    const late = clips[2].onended;
    player.stop();
    late();
    assert.equal(player.isPlaying(), false);
    assert.equal(clips.length, 3);
  } finally {
    globalThis.Audio = original;
  }
});

test("session API excludes subagents and archive-only sessions and preserves Bearer auth", async () => {
  const sessions = [
    { id: "qq:dm:1", kind: "im", internal_id: "a", session_type: "dm" },
    { id: "qq:gm:2", kind: "im", internal_id: "b", session_type: "gm" },
    { id: "qq:dm:3", kind: "subagent", internal_id: "c", session_type: "dm" },
    { id: "qq:dm:4", kind: "im", internal_id: null, session_type: "dm" },
  ];
  await withServer(
    (req, res) => {
      assert.equal(req.url, "/api/sessions");
      assert.equal(req.headers.authorization, "Bearer session-jwt");
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ sessions }));
    },
    async (server) =>
      assert.deepEqual(
        await loadSessions(server, "session-jwt"),
        sessions.slice(0, 2),
      ),
  );
});

test("playback receipts distinguish muted clips, failed clips and queued hangup clips", () => {
  const original = globalThis.Audio,
    clips = [],
    receipts = [],
    errors = [];
  globalThis.Audio = class {
    constructor() {
      clips.push(this);
    }
    play() {
      return Promise.resolve();
    }
    pause() {}
  };
  const player = createPlayer({
    onState: () => {},
    onError: (error) => errors.push(error.message),
    onClipEnd: (...receipt) => receipts.push(receipt),
  });
  try {
    player.enqueue("YQ==", "audio/mpeg", 1);
    player.mute(true);
    player.mute(false);
    clips[0].onended();
    player.enqueue("YQ==", "audio/mpeg", 2);
    clips[1].onerror();
    player.enqueue("YQ==", "audio/mpeg", 3);
    player.enqueue("YQ==", "audio/mpeg", 4);
    const late = clips[2].onended;
    player.stop();
    late();
    assert.deepEqual(receipts, [
      [1, "muted"],
      [2, "error"],
      [3, "stopped"],
      [4, "stopped"],
    ]);
    assert.deepEqual(errors, ["playbackFailed"]);
  } finally {
    player.stop();
    globalThis.Audio = original;
  }
});
