import { buildWsUrl } from "./api.js";

export function createCallSocket({
  server,
  token,
  sessionId,
  onMessage,
  onState,
  onError,
}) {
  let socket, retryTimer, connectTimer, deadlineTimer;
  let retries = 0,
    stopped = false,
    generation = 0,
    callId = null,
    started = false;
  function fail(error) {
    if (stopped) return;
    stopped = true;
    clearTimeout(retryTimer);
    clearTimeout(connectTimer);
    clearTimeout(deadlineTimer);
    socket?.close();
    onError(Object.assign(error, { fatal: true }));
  }
  function sendControl(type, payload = {}) {
    if (socket?.readyState !== WebSocket.OPEN) throw new Error("socketClosed");
    socket.send(JSON.stringify({ ...payload, type }));
  }
  function connect() {
    if (stopped) return;
    const current = ++generation;
    const ws = new WebSocket(buildWsUrl(server, token));
    ws.binaryType = "arraybuffer";
    socket = ws;
    onState(retries ? "reconnecting" : "connecting");
    connectTimer = setTimeout(() => {
      if (current === generation && ws.readyState === WebSocket.CONNECTING)
        ws.close();
    }, 10000);
    ws.onopen = () => {
      if (current !== generation || stopped) {
        ws.close();
        return;
      }
      clearTimeout(connectTimer);
      onState("connected", Boolean(callId));
      started = true;
      sendControl(
        "start",
        callId ? { call_id: callId } : { session_id: sessionId },
      );
    };
    ws.onmessage = (event) => {
      if (stopped || current !== generation) return;
      if (event.data instanceof ArrayBuffer) {
        onMessage({ type: "chunk", bytes: new Uint8Array(event.data) });
        return;
      }
      if (typeof event.data !== "string") return;
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      if (data?.type === "bound") {
        if (
          typeof data.call_id !== "string" ||
          !data.call_id ||
          data.session_id !== sessionId ||
          (callId && callId !== data.call_id)
        ) {
          fail(new Error("callResumeUnavailable"));
          return;
        }
        callId = data.call_id;
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      if (data?.type === "ready") {
        if (!callId) {
          fail(new Error("callResumeUnavailable"));
          return;
        }
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
        retries = 0;
      }
      try {
        onMessage(data);
      } catch (error) {
        onError(error);
      }
    };
    ws.onerror = () => {};
    ws.onclose = (event) => {
      clearTimeout(connectTimer);
      if (stopped || current !== generation) return;
      socket = null;
      if ([4003, 1008, 1011].includes(event.code)) {
        fail(
          Object.assign(new Error(event.reason || String(event.code)), {
            code: event.code,
          }),
        );
        return;
      }
      // Never accidentally start another call when the original binding was lost.
      if (started && !callId) {
        fail(new Error("callResumeUnavailable"));
        return;
      }
      onState("reconnecting");
      if (++retries > 5) {
        fail(new Error("reconnectFailed"));
        return;
      }
      if (!deadlineTimer)
        deadlineTimer = setTimeout(
          () => fail(new Error("reconnectFailed")),
          30000,
        );
      retryTimer = setTimeout(
        connect,
        Math.min(1000 * 2 ** (retries - 1), 10000),
      );
    };
  }
  return {
    connect,
    isOpen: () => !stopped && socket?.readyState === WebSocket.OPEN,
    sendControl,
    sendAudio(buffer, mime, utteranceId) {
      if (socket?.readyState !== WebSocket.OPEN)
        throw new Error("socketClosed");
      if (buffer.byteLength > 8 * 1024 * 1024) throw new Error("audioTooLarge");
      if (socket.bufferedAmount > 2 * 1024 * 1024)
        throw new Error("socketBackpressure");
      socket.send(buffer);
      sendControl("audio_end", { mime, utterance_id: utteranceId });
    },
    clear() {
      sendControl("clear");
    },
    disconnect() {
      stopped = true;
      generation++;
      clearTimeout(connectTimer);
      clearTimeout(retryTimer);
      clearTimeout(deadlineTimer);
      if (socket) {
        socket.onclose = null;
        socket.close();
        socket = null;
      }
    },
  };
}
