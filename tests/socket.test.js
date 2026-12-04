import test from "node:test";
import assert from "node:assert/strict";
import { createCallSocket } from "../src/services/socket.js";

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const peers = [],
    errors = [],
    messages = [];
  class Socket {
    static OPEN = 1;
    static CONNECTING = 0;
    readyState = 0;
    bufferedAmount = 0;
    sent = [];
    constructor(url) {
      this.url = url;
      peers.push(this);
    }
    send(data) {
      this.sent.push(data);
    }
    open() {
      this.readyState = 1;
      this.onopen();
    }
    receive(data) {
      this.onmessage({ data: JSON.stringify(data) });
    }
    close() {
      this.readyState = 3;
      this.onclose?.({ code: 1006 });
    }
  }
  const original = globalThis.WebSocket;
  globalThis.WebSocket = Socket;
  t.after(() => { globalThis.WebSocket = original; });
  const call = createCallSocket({
    server: "https://kira.test",
    token: "jwt",
    sessionId: "qq:dm:friend",
    onState: () => {},
    onError: (error) => errors.push(error),
    onMessage: (data) => messages.push(data),
  });
  t.after(() => call.disconnect());
  call.connect();
  return {
    call,
    peers,
    errors,
    messages,
    bind(ws = peers.at(-1)) {
      ws.open();
      ws.receive({
        type: "bound",
        call_id: "original-call",
        session_id: "qq:dm:friend",
      });
      ws.receive({ type: "ready", busy: false });
    },
  };
}

test("socket sends session start and MIME/unique utterance metadata with 8 MiB guard", (t) => {
  const f = fixture(t);
  f.bind();
  const ws = f.peers[0];
  assert.deepEqual(JSON.parse(ws.sent[0]), {
    type: "start",
    session_id: "qq:dm:friend",
  });
  const audio = new Uint8Array([1, 2]).buffer;
  f.call.sendAudio(audio, "audio/webm;codecs=opus", "utterance-1");
  assert.equal(ws.sent[1], audio);
  assert.deepEqual(JSON.parse(ws.sent[2]), {
    type: "audio_end",
    mime: "audio/webm;codecs=opus",
    utterance_id: "utterance-1",
  });
  assert.throws(
    () =>
      f.call.sendAudio(
        new ArrayBuffer(8 * 1024 * 1024 + 1),
        "audio/webm",
        "large",
      ),
    /audioTooLarge/,
  );
  assert.equal(ws.sent.length, 3);
});

test("reconnect uses original call ID and rejects another session binding", (t) => {
  const f = fixture(t);
  f.bind();
  f.peers[0].close();
  t.mock.timers.tick(1000);
  const resumed = f.peers[1];
  resumed.open();
  assert.deepEqual(JSON.parse(resumed.sent[0]), {
    type: "start",
    call_id: "original-call",
  });
  resumed.receive({
    type: "bound",
    call_id: "original-call",
    session_id: "other:dm:user",
  });
  assert.equal(f.errors[0].message, "callResumeUnavailable");
  assert.equal(f.errors[0].fatal, true);
});

test("unrecoverable pre-binding disconnect never starts a duplicate call", (t) => {
  const f = fixture(t);
  f.peers[0].open();
  f.peers[0].close();
  t.mock.timers.tick(60000);
  assert.equal(f.peers.length, 1);
  assert.equal(f.errors[0].message, "callResumeUnavailable");
});

test("reconnection attempt expires after 30 seconds even with an open socket", (t) => {
  const f = fixture(t);
  f.bind();
  f.peers[0].close();
  t.mock.timers.tick(1000);
  f.peers[1].open();
  t.mock.timers.tick(29000);
  assert.equal(f.errors[0].message, "reconnectFailed");
  assert.equal(f.call.isOpen(), false);
});
