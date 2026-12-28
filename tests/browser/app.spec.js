import { test, expect } from "@playwright/test";

async function mockBackend(
  page,
  {
    disabled = false,
    reject = false,
    denied = false,
    delayedMicrophone = false,
    rotateSession = false,
    ringbackStatus = 204,
    delayedRingback = false,
    realAudio = false,
  } = {},
) {
  const requests = [],
    frames = [],
    peers = [];
  const controls = {
    offline: false,
    avatar: false,
    autoReady: true,
    readyBusy: false,
    interruptible: false,
    ringbackStatus,
    releaseRingback: null,
    sessionsError: false,
    sessions: [
      {
        id: "test:dm:friend",
        internal_id: "session-1",
        kind: "im",
        session_type: "dm",
        title: "与 KiraAI 的日常",
      },
      {
        id: "test:gm:group",
        internal_id: "session-2",
        kind: "im",
        session_type: "gm",
        title: "工作群",
      },
      {
        id: "agent:dm:child",
        internal_id: "session-3",
        kind: "subagent",
        session_type: "dm",
        title: "子代理",
      },
      {
        id: "test:dm:archive",
        internal_id: null,
        kind: "im",
        session_type: "dm",
        title: "仅存档",
      },
    ],
  };
  let loginCount = 0;
  await page.route("https://kira.test/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
    };
    if (req.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (controls.offline) {
      await route.abort("internetdisconnected");
      return;
    }
    requests.push({
      path: url.pathname,
      body: req.postDataJSON(),
      authorization: req.headers().authorization,
    });
    if (url.pathname.endsWith("/reference-image") && controls.avatar) {
      const icon = await page.request.get("/icon.svg");
      await route.fulfill({ headers, contentType: "image/svg+xml", body: await icon.body() });
      return;
    }
    if (url.pathname.endsWith("/ringback/audio")) {
      if (delayedRingback)
        await new Promise((resolve) => { controls.releaseRingback = resolve; });
      if (controls.ringbackStatus === 200) {
        const samples = 1600;
        const wav = Buffer.alloc(44 + samples * 2);
        wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4);
        wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
        wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
        wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
        wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
        wav.write("data", 36); wav.writeUInt32LE(samples * 2, 40);
        for (let i = 0; i < samples; i++)
          wav.writeInt16LE(Math.round(1000 * Math.sin(2 * Math.PI * 440 * i / 8000)), 44 + i * 2);
        await route.fulfill({ status: 200, headers, contentType: "audio/wav", body: wav });
      } else if (controls.ringbackStatus === 204) {
        await route.fulfill({ status: 204, headers });
      } else {
        await route.fulfill({ status: controls.ringbackStatus, headers,
          json: { detail: "Unable to read ringback audio: /test/missing.mp3\nFile not found" } });
      }
      return;
    }
    let body = url.pathname.endsWith("/sessions")
      ? { sessions: controls.sessions }
      : url.pathname.endsWith("/config")
        ? { auth_enabled: !disabled }
        : url.pathname.endsWith("/login")
          ? {
              access_token: rotateSession
                ? "mock-session-" + ++loginCount
                : "mock-session-jwt",
            }
          : { id: "kira", name: "Kira", reference_image_path: controls.avatar ? "icon.svg" : null };
    await route.fulfill({
      status:
        controls.sessionsError && url.pathname.endsWith("/sessions")
          ? 503
          : reject && url.pathname.endsWith("/login")
            ? 401
            : 200,
      headers,
      json:
        controls.sessionsError && url.pathname.endsWith("/sessions")
          ? { detail: "Session service unavailable" }
          : reject && url.pathname.endsWith("/login")
            ? { detail: "Invalid access token" }
            : body,
    });
  });
  await page.routeWebSocket(
    /wss:\/\/kira\.test\/ws\/plugin\/kira-ai-plugin-phone-call\/call/,
    (ws) => {
      peers.push(ws);
      ws.onMessage((message) => {
        frames.push(message);
        if (typeof message === "string") {
          const control = JSON.parse(message);
          if (control.type === "start") {
            ws.send(
              JSON.stringify({
                type: "bound",
                call_id: control.call_id || "call-for-test",
                session_id: "test:dm:friend",
              }),
            );
            if (controls.autoReady)
              ws.send(
                JSON.stringify({ type: "ready", busy: controls.readyBusy, interruptible: controls.interruptible }),
              );
          }
          if (control.type === "clear")
            ws.send(JSON.stringify({ type: "cleared" }));
        }
      });
    },
  );
  await page.addInitScript(
    ({ denied, delayedMicrophone, realAudio }) => {
      window.__stoppedTracks = 0;
      window.__mediaRequests = 0;
      window.__testLevel = 0;
      const originalAnalyser = AudioContext.prototype.createAnalyser;
      AudioContext.prototype.createAnalyser = function () {
        const analyser = originalAnalyser.call(this);
        // Keep VAD samples deterministic while MediaRecorder encodes a real synthetic MediaStream.
        analyser.getFloatTimeDomainData = (buffer) => {
          for (let i = 0; i < buffer.length; i++)
            buffer[i] = window.__testLevel * Math.sin(i / 8);
        };
        return analyser;
      };
      navigator.mediaDevices.getUserMedia = async () => {
        window.__mediaRequests++;
        if (denied)
          throw new DOMException(
            "Permission denied by test",
            "NotAllowedError",
          );
        if (delayedMicrophone)
          await new Promise((resolve) => {
            window.__grantMicrophone = resolve;
          });
        const context = new AudioContext();
        await context.resume();
        const oscillator = context.createOscillator(),
          gain = context.createGain(),
          target = context.createMediaStreamDestination();
        gain.gain.value = 0;
        oscillator.frequency.value = 220;
        oscillator.connect(gain).connect(target);
        const silentOutput = context.createGain();
        silentOutput.gain.value = 0;
        gain.connect(silentOutput).connect(context.destination);
        oscillator.start();
        window.__speak = async (value) => {
          await context.resume();
          window.__testLevel = value ? 0.18 : 0;
          gain.gain.setValueAtTime(value ? 0.18 : 0, context.currentTime);
        };
        for (const track of target.stream.getTracks()) {
          const stop = track.stop.bind(track);
          track.stop = () => {
            window.__stoppedTracks++;
            stop();
            oscillator.stop();
            void context.close();
          };
        }
        return target.stream;
      };
      const OriginalAudio = window.Audio;
      window.__clips = [];
      window.__revokedUrls = [];
      const revoke = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = (url) => { window.__revokedUrls.push(url); revoke(url); };
      window.Audio = realAudio ? class extends OriginalAudio {
        constructor(src) {
          super(src);
          window.__audio = this;
          window.__clips.push(this);
        }
      } : class {
        constructor(src) {
          this.src = src;
          this.currentTime = 0;
          window.__audio = this;
          this.paused = true;
          window.__clips.push(this);
        }
        play() {
          this.paused = false;
          return Promise.resolve();
        }
        pause() { this.paused = true; }
      };
    },
    { denied, delayedMicrophone, realAudio },
  );
  return { requests, frames, peers, controls };
}
async function connect(page, selectSession = true) {
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page
    .getByLabel("服务器地址", { exact: true })
    .fill("https://kira.test");
  await page
    .getByLabel("WebUI 访问令牌", { exact: true })
    .fill("access-for-test");
  await page.getByRole("button", { name: "连接并保存" }).click();
  await expect(
    page.getByRole("button", { name: "拨号", exact: true }),
  ).toBeVisible();
  if (selectSession) {
    await expect(
      page.getByRole("button", { name: "关联会话", exact: true }),
    ).toBeEnabled();
    await page.getByRole("button", { name: "关联会话", exact: true }).click();
    await page
      .getByRole("button", { name: "与 KiraAI 的日常 test:dm:friend" })
      .click();
  }
}
function packets(mock, type) {
  return mock.frames
    .filter((frame) => typeof frame === "string")
    .map((frame) => JSON.parse(frame))
    .filter((frame) => frame.type === type);
}
for (const width of [320, 390, 768, 1440])
  test("首页、设置与英文布局 " + width, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.locator(".connection-card")).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    await page.screenshot({
      path: "test-results/screenshots/home-" + width + ".png",
      fullPage: true,
    });
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.screenshot({
      path: "test-results/screenshots/settings-" + width + ".png",
      fullPage: true,
    });
    await page.getByLabel("界面语言", { exact: true }).selectOption("en");
    await expect(
      page.getByRole("button", { name: "Connect & save" }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
  });
for (const streamed of [false, true])
  test("开口打断播放后保留当前录音并继续同一通话 " + (streamed ? "stream" : "audio"), async ({ page }) => {
    const mock = await mockBackend(page);
    mock.controls.interruptible = true;
    await page.goto("/");
    await connect(page);
    await page.getByRole("button", { name: "拨号", exact: true }).click();
    await expect(page.locator(".call-status")).toContainText("正在聆听");
    const peer = mock.peers[0];
    const send = (packet) => peer.send(JSON.stringify(packet));
    send({ type: "status", state: "thinking" });
    if (streamed) {
      send({ type: "clip", format: "aac" });
      peer.send(Buffer.alloc(20));
      send({ type: "clip_end" });
    } else {
      send({ type: "audio", id: "old", data: "YQ==", mime: "audio/mpeg" });
      send({ type: "status", state: "idle" });
    }
    await expect(page.locator(".call-status")).toContainText("正在说话");
    await page.evaluate(() => window.__speak(true));
    await expect.poll(() => packets(mock, "interrupt").length).toBe(1);
    if (streamed) send({ type: "reply_end", id: "old" });
    await expect.poll(() => packets(mock, "playback_done")).toContainEqual({
      type: "playback_done", id: "old", status: "stopped",
    });
    send({ type: "status", state: "speaking" });
    send({ type: "interrupted" });
    await page.evaluate(() => window.__speak(false));
    await expect.poll(() => packets(mock, "audio_end").length).toBe(1);
    send({ type: "status", state: "thinking" });
    send({ type: "clip", format: "aac" });
    peer.send(Buffer.alloc(20));
    send({ type: "clip_end" });
    send({ type: "reply_end", id: "next" });
    send({ type: "status", state: "idle" });
    await expect(page.locator(".call-status")).toContainText("正在说话");
    await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(2);
    await page.evaluate(() => window.__audio.onended());
    await expect.poll(() => packets(mock, "playback_done")).toEqual([
      { type: "playback_done", id: "old", status: "stopped" },
      { type: "playback_done", id: "next", status: "ended" },
    ]);
    expect(packets(mock, "start")).toHaveLength(1);
    expect(packets(mock, "hangup")).toHaveLength(0);
  });

test("真实 WebM 采集、二进制协议、AI 回复期间暂停收音、字幕、静音、历史", async ({
  page,
}) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  expect(mock.requests.find((x) => x.path.endsWith("/login")).body).toEqual({
    access_token: "access-for-test",
  });
  expect(
    mock.requests.find((x) => x.path.endsWith("/active")).authorization,
  ).toBe("Bearer mock-session-jwt");
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("switch").check();
  await page.getByRole("button", { name: "通话", exact: true }).click();
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  expect(new URL(mock.peers[0].url()).searchParams.get("token")).toBe(
    "mock-session-jwt",
  );
  await page.evaluate(() => window.__speak(true));
  await expect(page.locator(".in-call-shell")).toHaveAttribute(
    "data-status",
    "youSpeaking",
  );
  await page.waitForTimeout(350);
  await page.evaluate(() => window.__speak(false));
  await expect.poll(() => packets(mock, "audio_end").length).toBe(1);
  const binary = mock.frames.find((x) => typeof x !== "string");
  expect([...binary.subarray(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
  expect(packets(mock, "start")).toEqual([
    { type: "start", session_id: "test:dm:friend" },
  ]);
  expect(packets(mock, "audio_end")[0]).toMatchObject({
    type: "audio_end",
    mime: "audio/webm;codecs=opus",
  });
  expect(packets(mock, "audio_end")[0].utterance_id).toMatch(/^[0-9a-f-]{36}$/);
  const endIndex = mock.frames.findIndex(
    (frame) =>
      typeof frame === "string" && JSON.parse(frame).type === "audio_end",
  );
  expect(typeof mock.frames[endIndex - 1]).not.toBe("string");
  const peer = mock.peers[0];
  for (const packet of [
    { type: "status", state: "thinking" },
    { type: "transcript", role: "user", text: "今天想和你聊聊。" },
    { type: "transcript", role: "assistant", text: "我在呢，慢慢说。" },
    { type: "status", state: "speaking" },
    { type: "audio", id: "reply-1", data: "YQ==", mime: "audio/mpeg" },
    { type: "status", state: "idle" },
  ])
    peer.send(JSON.stringify(packet));
  await expect(page.locator(".call-status")).toContainText("正在说话");
  await page.evaluate(() => window.__speak(true));
  await page.waitForTimeout(1300);
  await page.evaluate(() => window.__speak(false));
  expect(packets(mock, "audio_end").length).toBe(1);
  await page.getByRole("button", { name: "字幕", exact: true }).click();
  await expect(page.locator(".transcript")).toContainText("我在呢，慢慢说。");
  await page.screenshot({ path: "test-results/screenshots/captions-390.png", animations: "disabled" });
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.evaluate(() => window.__audio.onended());
  await expect
    .poll(() => packets(mock, "playback_done"))
    .toContainEqual({ type: "playback_done", id: "reply-1", status: "ended" });
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await page.getByRole("button", { name: "通话设置" }).click();
  await expect(
    page.getByRole("button", { name: "清除对话", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "静音", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("已静音");
  await page.getByRole("button", { name: "取消静音", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await page.getByRole("button", { name: "通话声音", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "声音已关闭", exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/screenshots/call-390.png" });
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await expect(page.locator(".in-call-shell")).toHaveCount(0);
  expect(await page.evaluate(() => window.__stoppedTracks)).toBe(1);
  await page.getByRole("button", { name: "最近", exact: true }).click();
  await expect(page.locator(".history-row")).toHaveCount(1);
  await page.locator(".history-row").click();
  await expect(page.locator(".transcript")).toContainText("今天想和你聊聊。");
  await page.reload();
  await page.getByRole("button", { name: "最近", exact: true }).click();
  await expect(page.locator(".history-row")).toHaveCount(1);
  const stored = await page.evaluate(() =>
    Object.keys(localStorage)
      .map((key) => localStorage.getItem(key))
      .join(" "),
  );
  expect(stored).not.toContain("access-for-test");
  expect(stored).not.toContain("mock-session-jwt");
});
test("认证错误不伪装为已连接", async ({ page }) => {
  await mockBackend(page, { reject: true });
  await page.goto("/");
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page
    .getByLabel("服务器地址", { exact: true })
    .fill("https://kira.test");
  await page.getByLabel("WebUI 访问令牌", { exact: true }).fill("wrong");
  await page.getByRole("button", { name: "连接并保存" }).click();
  await expect(page.getByRole("alert")).toContainText("会话已失效");
  await expect(
    page.getByRole("button", { name: "服务器已连接", exact: true }),
  ).toHaveCount(0);
});
test("关闭认证时使用 KiraAI disabled 登录协议", async ({ page }) => {
  const mock = await mockBackend(page, { disabled: true });
  await page.goto("/");
  await connect(page);
  expect(mock.requests.find((x) => x.path.endsWith("/login")).body).toEqual({
    access_token: "disabled",
  });
});
test("拒绝麦克风权限后结束通话且不建立 WebSocket", async ({ page }) => {
  const mock = await mockBackend(page, { denied: true });
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("麦克风权限被拒绝");
  await expect(page.locator(".in-call-shell")).toHaveCount(0);
  expect(mock.peers).toHaveLength(0);
});
test("授权弹窗期间挂断，迟到的麦克风流仍会释放", async ({ page }) => {
  const mock = await mockBackend(page, { delayedMicrophone: true });
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__grantMicrophone)))
    .toBe(true);
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await page.evaluate(() => window.__grantMicrophone());
  await expect.poll(() => page.evaluate(() => window.__stoppedTracks)).toBe(1);
  expect(mock.peers).toHaveLength(0);
});
test("清空上下文等待服务端确认，切后台释放麦克风", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  mock.peers[0].send(
    JSON.stringify({ type: "transcript", role: "user", text: "待清空内容" }),
  );
  await page.getByRole("button", { name: "通话设置" }).click();
  await page.getByRole("button", { name: "清除对话", exact: true }).click();
  await expect
    .poll(() =>
      mock.frames.some(
        (x) => typeof x === "string" && JSON.parse(x).type === "clear",
      ),
    )
    .toBe(true);
  await page.getByRole("button", { name: "字幕", exact: true }).click();
  await expect(page.locator(".transcript")).not.toContainText("待清空内容");
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      get: () => true,
      configurable: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator(".in-call-shell")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__stoppedTracks)).toBe(1);
});

test("WebSocket 认证过期停止重连并释放麦克风", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  mock.peers[0].close({ code: 4003, reason: "Invalid token" });
  await expect(page.locator(".in-call-shell")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText("会话已失效");
  await expect.poll(() => page.evaluate(() => window.__stoppedTracks)).toBe(1);
  expect(mock.peers).toHaveLength(1);
});
test("网络断线恢复原通话，保留会话与任务", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  mock.peers[0].send(
    JSON.stringify({ type: "transcript", role: "user", text: "断线前的文字" }),
  );
  mock.peers[0].close({ code: 1012, reason: "Service restart" });
  await expect(page.locator(".call-status")).toContainText("正在重连");
  await expect.poll(() => mock.peers.length).toBe(2);
  await expect.poll(() => packets(mock, "start").length).toBe(2);
  expect(packets(mock, "start")[1]).toEqual({
    type: "start",
    call_id: "call-for-test",
  });
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await page.getByRole("button", { name: "字幕", exact: true }).click();
  await expect(page.locator(".transcript")).toContainText(
    "会话上下文与待办任务已保留",
  );
  await expect(page.locator(".transcript")).toContainText("断线前的文字");
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__stoppedTracks)).toBe(1);
});

test("插件同款浅色/深色外观，手动选择与系统切换", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(
    await page
      .locator("body")
      .evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe("rgb(17, 27, 34)");
  expect(
    await page
      .locator(".avatar-inner")
      .evaluate((el) => getComputedStyle(el).borderRadius),
  ).toBe("50%");
  expect(
    await page
      .locator(".start-button")
      .evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe("rgb(23, 170, 112)");
  await page.screenshot({ path: "test-results/screenshots/home-dark-390.png" });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByLabel("外观", { exact: true }).selectOption("light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByLabel("外观", { exact: true }).selectOption("system");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

async function credentialRecord(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("kira-call-credentials", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const record = await new Promise((resolve, reject) => {
      const request = db
        .transaction("vault", "readonly")
        .objectStore("vault")
        .get("login");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return record
      ? {
          fields: Object.keys(record).sort(),
          extractable: record.key.extractable,
          algorithm: record.key.algorithm.name,
          encryptedText: new TextDecoder().decode(record.encrypted),
        }
      : null;
  });
}
test("密钥加密保存，重启页面自动获取新会话且不申请麦克风", async ({ page }) => {
  const mock = await mockBackend(page, { rotateSession: true });
  await page.goto("/");
  await connect(page);
  const record = await credentialRecord(page);
  expect(record.fields).toEqual(["encrypted", "iv", "key", "version"]);
  expect(record.extractable).toBe(false);
  expect(record.algorithm).toBe("AES-GCM");
  expect(record.encryptedText).not.toContain("access-for-test");
  expect(record.encryptedText).not.toContain("mock-session");
  await page.reload();
  await expect(
    page.getByRole("button", { name: "服务器已连接", exact: true }),
  ).toBeVisible();
  expect(
    mock.requests
      .filter((item) => item.path.endsWith("/login"))
      .map((item) => item.body.access_token),
  ).toEqual(["access-for-test", "access-for-test"]);
  expect(
    mock.requests.filter((item) => item.path.endsWith("/active")).at(-1)
      .authorization,
  ).toBe("Bearer mock-session-2");
  expect(await page.evaluate(() => window.__mediaRequests)).toBe(0);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await expect(page.getByLabel("WebUI 访问令牌", { exact: true })).toHaveValue(
    "",
  );
  await expect(
    page.getByLabel("WebUI 访问令牌", { exact: true }),
  ).toHaveAttribute("placeholder", "已保存，留空继续使用");
});
test("退出清除密钥，重启后不再自动登录", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page
    .getByRole("button", { name: "退出并清除密钥", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "退出并清除密钥", exact: true }),
  ).toHaveCount(0);
  expect(await credentialRecord(page)).toBeNull();
  const before = mock.requests.length;
  await page.reload();
  await page.waitForLoadState("networkidle");
  expect(mock.requests.length).toBe(before);
  await expect(
    page.getByRole("button", { name: "尚未连接", exact: true }),
  ).toBeVisible();
});
test("断网恢复失败保留密钥，网络恢复后留空即可重新连接", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  mock.controls.offline = true;
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("已保留密钥");
  expect(await credentialRecord(page)).not.toBeNull();
  mock.controls.offline = false;
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "连接并保存", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "服务器已连接", exact: true }),
  ).toBeVisible();
  expect(
    mock.requests.filter((item) => item.path.endsWith("/login")).at(-1).body
      .access_token,
  ).toBe("access-for-test");
});
test("新密钥替换旧密钥，已保存密钥不会发给另一台服务器", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page
    .getByLabel("WebUI 访问令牌", { exact: true })
    .fill("replacement-key");
  await page.getByRole("button", { name: "连接并保存", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "拨号", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "服务器已连接", exact: true }),
  ).toBeVisible();
  expect(
    mock.requests.filter((item) => item.path.endsWith("/login")).at(-1).body
      .access_token,
  ).toBe("replacement-key");
  let forwarded;
  await page.route("https://other.test/**", async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
      "access-control-allow-methods": "*",
    };
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (route.request().url().endsWith("/config"))
      await route.fulfill({ headers, json: { auth_enabled: true } });
    else {
      forwarded = route.request().postDataJSON();
      await route.fulfill({
        status: 401,
        headers,
        json: { detail: "Missing access token" },
      });
    }
  });
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page
    .getByLabel("服务器地址", { exact: true })
    .fill("https://other.test");
  await page.getByRole("button", { name: "连接并保存", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(forwarded).toEqual({ access_token: "" });
});
test("密钥密文损坏时不登录，重新输入可替换损坏记录", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  const logins = mock.requests.filter((item) =>
    item.path.endsWith("/login"),
  ).length;
  await page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const request = indexedDB.open("kira-call-credentials", 1);
      request.onsuccess = () => resolve(request.result);
    });
    const record = await new Promise((resolve) => {
      const request = db
        .transaction("vault", "readonly")
        .objectStore("vault")
        .get("login");
      request.onsuccess = () => resolve(request.result);
    });
    const bytes = new Uint8Array(record.encrypted);
    bytes[0] ^= 1;
    record.encrypted = bytes.buffer;
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("vault", "readwrite");
      transaction.objectStore("vault").put(record, "login");
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("无法读取已保存的密钥");
  expect(
    mock.requests.filter((item) => item.path.endsWith("/login")).length,
  ).toBe(logins);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByLabel("WebUI 访问令牌", { exact: true }).fill("new-key");
  await page.getByRole("button", { name: "连接并保存", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "服务器已连接", exact: true }),
  ).toBeVisible();
});

test("会话过滤、显式选择与刷新后删除的会话不可拨号", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page, false);
  await expect(
    page.getByRole("button", { name: "拨号", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "关联会话", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button")).toHaveCount(3);
  await page.screenshot({ path: "test-results/screenshots/session-picker-390.png" });
  await expect(dialog).not.toContainText("子代理");
  await expect(dialog).not.toContainText("仅存档");
  await page
    .getByRole("button", { name: "与 KiraAI 的日常 test:dm:friend" })
    .click();
  await expect(
    page.getByRole("button", { name: "拨号", exact: true }),
  ).toBeEnabled();
  await page.screenshot({
    path: "test-results/screenshots/session-home-390.png",
    fullPage: true,
  });
  mock.controls.sessions = [];
  await page.getByRole("button", { name: "刷新会话", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "拨号", exact: true }),
  ).toBeDisabled();
  await expect(page.locator(".session-hint")).toContainText("暂无可用会话");
  expect(await page.evaluate(() => window.__mediaRequests)).toBe(0);
});

test("拨号等待 ready 才收音计时，busy 恢复等待 idle", async ({ page }) => {
  const mock = await mockBackend(page);
  mock.controls.autoReady = false;
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect.poll(() => packets(mock, "start").length).toBe(1);
  await expect(page.locator(".call-status")).toContainText("正在拨号中");
  await page.getByRole("button", { name: "通话设置" }).click();
  await expect(
    page.getByRole("button", { name: "清除对话", exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.__speak(true));
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.__speak(false));
  await page.waitForTimeout(1000);
  expect(packets(mock, "audio_end")).toHaveLength(0);
  await expect(page.locator(".call-time")).toHaveText("00:00");
  mock.peers[0].send(JSON.stringify({ type: "ready", busy: true }));
  await expect(page.locator(".call-status")).toContainText("思考中");
  expect(packets(mock, "availability")).toHaveLength(0);
  mock.peers[0].send(JSON.stringify({ type: "status", state: "idle" }));
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await expect
    .poll(() => packets(mock, "availability").at(-1)?.available)
    .toBe(true);
  await page.screenshot({ path: "test-results/screenshots/session-call-390.png" });
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await expect.poll(() => packets(mock, "hangup").length).toBe(1);
});

test("服务端准备失败保留完整错误且不产生已接通记录", async ({ page }) => {
  const mock = await mockBackend(page);
  mock.controls.autoReady = false;
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect.poll(() => mock.peers.length).toBe(1);
  mock.peers[0].send(
    JSON.stringify({
      type: "error",
      fatal: true,
      message: "Summary model unavailable: configured-model",
    }),
  );
  await expect(page.locator(".in-call-shell")).toHaveCount(0);
  await expect(page.getByRole("alert")).toContainText(
    "Summary model unavailable: configured-model",
  );
  await expect.poll(() => page.evaluate(() => window.__stoppedTracks)).toBe(1);
  await page.getByRole("button", { name: "最近", exact: true }).click();
  await expect(page.locator(".history-row")).toHaveCount(0);
});

test("空闲后台结果播放，静音、失败、挂断回执与重复音频去重", async ({
  page,
}) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  const sendAudio = (id) =>
    mock.peers[0].send(
      JSON.stringify({ type: "audio", id, mime: "audio/mpeg", data: "YQ==" }),
    );
  await page.getByRole("button", { name: "通话声音", exact: true }).click();
  mock.peers[0].send(
    JSON.stringify({
      type: "transcript",
      role: "assistant",
      text: "主代理任务已经完成。",
    }),
  );
  sendAudio("task-result");
  await expect(page.locator(".call-status")).toContainText("正在说话");
  await page.evaluate(() => window.__audio.onended());
  await expect
    .poll(() => packets(mock, "playback_done"))
    .toContainEqual({
      type: "playback_done",
      id: "task-result",
      status: "muted",
    });
  sendAudio("task-result");
  await expect.poll(() => packets(mock, "playback_done").length).toBe(2);
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  sendAudio("failed");
  await expect(page.locator(".call-status")).toContainText("正在说话");
  await page.evaluate(() => window.__audio.onerror());
  await expect
    .poll(() => packets(mock, "playback_done"))
    .toContainEqual({ type: "playback_done", id: "failed", status: "error" });
  sendAudio("stopped");
  await expect(page.locator(".call-status")).toContainText("正在说话");
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await expect
    .poll(() => packets(mock, "playback_done"))
    .toContainEqual({
      type: "playback_done",
      id: "stopped",
      status: "stopped",
    });
  expect(packets(mock, "hangup")).toHaveLength(1);
});

test("重连时补发停止播放回执，busy 状态不提前收音", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  mock.peers[0].send(
    JSON.stringify({ type: "audio", id: 42, mime: "audio/mpeg", data: "YQ==" }),
  );
  await expect(page.locator(".call-status")).toContainText("正在说话");
  mock.controls.readyBusy = true;
  mock.peers[0].close({ code: 1012, reason: "Network interruption" });
  await expect.poll(() => mock.peers.length).toBe(2);
  await expect(page.locator(".call-status")).toContainText("思考中");
  await expect
    .poll(() => packets(mock, "playback_done"))
    .toContainEqual({ type: "playback_done", id: 42, status: "stopped" });
  mock.peers[1].send(JSON.stringify({ type: "status", state: "idle" }));
  await expect(page.locator(".call-status")).toContainText("正在聆听");
});

test("原通话失效不自动新建通话", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  mock.controls.autoReady = false;
  mock.peers[0].close({ code: 1012, reason: "Restart" });
  await expect.poll(() => mock.peers.length).toBe(2);
  mock.peers[1].send(
    JSON.stringify({
      type: "error",
      message: "This call cannot be resumed; dial again",
      fatal: true,
    }),
  );
  await expect(page.locator(".in-call-shell")).toHaveCount(0);
  expect(packets(mock, "start")).toEqual([
    { type: "start", session_id: "test:dm:friend" },
    { type: "start", call_id: "call-for-test" },
  ]);
});

test("会话列表失败可以刷新重试且不丢失登录", async ({ page }) => {
  const mock = await mockBackend(page);
  mock.controls.sessionsError = true;
  await page.goto("/");
  await connect(page, false);
  await expect(page.getByRole("alert")).toContainText(
    "Session service unavailable",
  );
  await expect(
    page.getByRole("button", { name: "拨号", exact: true }),
  ).toBeDisabled();
  mock.controls.sessionsError = false;
  await page.getByRole("button", { name: "刷新会话", exact: true }).click();
  await page.getByRole("button", { name: "关联会话", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "与 KiraAI 的日常 test:dm:friend" }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

for (const [width, height] of [
  [320, 700],
  [390, 844],
  [768, 900],
  [1440, 900],
])
  test("会话选择首页拨号按钮不被导航遮挡 " + width, async ({ page }) => {
    await mockBackend(page);
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await connect(page);
    const dial = await page
      .getByRole("button", { name: "拨号", exact: true })
      .boundingBox();
    const nav = await page.locator(".bottom-nav").boundingBox();
    expect(dial.y + dial.height).toBeLessThan(nav.y - 8);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    await page.screenshot({
      path: "test-results/screenshots/session-home-" + width + ".png",
      fullPage: true,
    });
    await page.getByRole("button", { name: "关联会话", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).not.toBeVisible();
  });

for (const dark of [false, true])
  test(
    "脚本加载前保持启动图标和主题背景 " + (dark ? "dark" : "light"),
    async ({ page }) => {
      await page.emulateMedia({ colorScheme: dark ? "dark" : "light" });
      let release;
      const loaded = new Promise((resolve) => {
        release = resolve;
      });
      await page.route(/\/assets\/index-[^/]+\.js$/, async (route) => {
        await loaded;
        await route.continue();
      });
      try {
        await page.goto("/", { waitUntil: "commit" });
        await expect(page.locator(".boot-screen svg")).toBeVisible();
        await expect(page.locator(".boot-screen")).toHaveCSS(
          "background-color",
          dark ? "rgb(17, 27, 34)" : "rgb(248, 250, 251)",
        );
        await page.screenshot({
          path: "test-results/screenshots/boot-" + (dark ? "dark" : "light") + ".png",
        });
        release();
        await expect(page.locator("html")).toHaveAttribute(
          "data-app-ready",
          "true",
        );
        await expect(page.locator(".app-header")).toBeVisible();
        await expect(page.locator(".boot-screen")).toHaveCount(0);
      } finally {
        release();
      }
    },
  );

test("设置页滚动时标题栏和底栏固定，键盘覆盖底栏且输入框可见", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto("/");
  await page.getByRole("button", { name: "设置", exact: true }).click();
  const before = await page.locator(".bottom-nav").boundingBox();
  await page.evaluate(() => window.scrollTo(0, 500));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(300);
  expect((await page.locator(".app-header").boundingBox()).y).toBe(0);
  await page.screenshot({ path: "test-results/screenshots/fixed-header-390.png" });
  await page.getByLabel("WebUI 访问令牌", { exact: true }).focus();
  await page.evaluate(() => {
    document.documentElement.style.setProperty(
      "--keyboard-inset-bottom",
      "360px",
    );
    window.dispatchEvent(
      new CustomEvent("kira-insets-change", { detail: { keyboard: 360 } }),
    );
  });
  await expect
    .poll(async () => {
      const rect = await page
        .getByLabel("WebUI 访问令牌", { exact: true })
        .boundingBox();
      return rect.y + rect.height;
    })
    .toBeLessThanOrEqual(325);
  const after = await page.locator(".bottom-nav").boundingBox();
  expect(after.y).toBe(before.y);
  expect(after.height).toBe(before.height);
  expect(after.y + after.height).toBe(700);
  expect((await page.locator(".app-header").boundingBox()).y).toBe(0);
  await page
    .getByLabel("WebUI 访问令牌", { exact: true })
    .fill("typing-with-keyboard");
  await page.evaluate(() => {
    document.documentElement.style.setProperty(
      "--keyboard-inset-bottom",
      "0px",
    );
    window.dispatchEvent(
      new CustomEvent("kira-insets-change", { detail: { keyboard: 0 } }),
    );
  });
  const restored = await page.locator(".bottom-nav").boundingBox();
  expect(restored.y).toBe(before.y);
});

test("通话屏滚动时标题栏固定在顶部", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.setViewportSize({ width: 320, height: 500 });
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await expect(page.locator(".hangup-button")).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 320, height: 340 });
  await page
    .locator(".in-call-shell")
    .evaluate((element) => element.scrollTo(0, 400));
  await expect
    .poll(() =>
      page.locator(".in-call-shell").evaluate((element) => element.scrollTop),
    )
    .toBeGreaterThan(20);
  expect((await page.locator(".call-header").boundingBox()).y).toBe(0);
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await expect.poll(() => packets(mock, "hangup").length).toBe(1);
});

// Model the native bridge contract; physical Android lifecycle tests are still required.
async function mockAndroidCall(page, { failStart = false, delayStart = false } = {}) {
  await page.addInitScript(({ failStart, delayStart }) => {
    const listeners = new Map(), preferences = new Map();
    let nextId = 0, clock, pendingStart, credential = null;
    window.__nativeCall = { active: false, starts: 0, stops: 0, minimized: 0 };
    window.__emitNative = (plugin, name, value = {}) => {
      for (const listener of listeners.values())
        if (listener.plugin === plugin && listener.name === name) listener.callback(value);
    };
    window.androidBridge = {};
    const methods = {
      AppAppearance: ["ready", "setTheme"],
      Preferences: ["get", "set"],
      CredentialVault: ["read", "save", "clear"],
      App: ["minimizeApp", "exitApp"],
      CallBackground: ["start", "stop"],
    };
    window.Capacitor = {
      PluginHeaders: Object.entries(methods).map(([name, names]) => ({
        name,
        methods: [
          ...names.map((name) => ({ name, rtype: "promise" })),
          { name: "addListener", rtype: "callback" },
          { name: "removeListener", rtype: "promise" },
        ],
      })),
      nativeCallback(plugin, method, options, callback) {
        const id = String(++nextId);
        listeners.set(id, { plugin, name: options.eventName, callback });
        return Promise.resolve(id);
      },
      async nativePromise(plugin, method, options = {}) {
        if (method === "removeListener") { listeners.delete(options.callbackId); return; }
        if (plugin === "Preferences") {
          if (method === "get") return { value: preferences.get(options.key) ?? null };
          preferences.set(options.key, options.value);
        }
        if (plugin === "CredentialVault") {
          if (method === "read") return { value: credential };
          credential = method === "save" ? options.value : null;
        }
        if (plugin === "App" && method === "minimizeApp") {
          window.__nativeCall.minimized++;
          window.__emitNative("App", "appStateChange", { isActive: false });
        }
        if (plugin !== "CallBackground") return;
        if (method === "start") {
          window.__nativeCall.starts++;
          window.__nativeCall.copy = options;
          if (failStart) throw new Error("Foreground service rejected by Android");
          if (delayStart)
            await new Promise((resolve, reject) => { pendingStart = { resolve, reject }; });
          window.__nativeCall.active = true;
          clock = setInterval(() => window.__emitNative("CallBackground", "tick"), 50);
        } else if (method === "stop") {
          window.__nativeCall.stops++;
          window.__nativeCall.active = false;
          clearInterval(clock);
          if (pendingStart) {
            pendingStart.reject(Object.assign(new Error("Call start was cancelled"), { code: "CANCELLED" }));
            pendingStart = null;
          }
        }
      },
    };
  }, { failStart, delayStart });
}

test("Android 切后台和返回键保留原通话，可继续上传和播放并从通知挂断", async ({ page }) => {
  const mock = await mockBackend(page);
  await mockAndroidCall(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await page.getByRole("button", { name: "字幕", exact: true }).click();
  await page.getByRole("button", { name: "通话设置" }).click();
  await page.evaluate(() => window.__emitNative("App", "backButton"));
  await expect(page.locator(".call-options")).toBeHidden();
  await expect(page.locator(".caption-panel")).toBeVisible();
  await page.evaluate(() => window.__emitNative("App", "backButton"));
  await expect(page.locator(".caption-panel")).toBeHidden();
  expect(await page.evaluate(() => window.__nativeCall.minimized)).toBe(0);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
    window.__emitNative("App", "appStateChange", { isActive: false });
    window.__emitNative("App", "backButton");
  });
  await expect.poll(() => page.evaluate(() => window.__nativeCall.minimized)).toBe(1);
  expect(await page.evaluate(() => window.__stoppedTracks)).toBe(0);
  expect(packets(mock, "hangup")).toHaveLength(0);
  await page.evaluate(() => window.__speak(true));
  await page.waitForTimeout(450);
  await page.evaluate(() => window.__speak(false));
  await expect.poll(() => packets(mock, "audio_end").length).toBe(1);
  mock.peers[0].send(JSON.stringify({ type: "clip", format: "aac" }));
  mock.peers[0].send(Buffer.alloc(32));
  mock.peers[0].send(JSON.stringify({ type: "clip_end" }));
  mock.peers[0].send(JSON.stringify({ type: "reply_end", id: "background-reply" }));
  await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(1);
  await expect(page.locator(".call-status")).toContainText("正在说话");
  await page.evaluate(() => window.__audio.onended());
  await expect.poll(() => packets(mock, "playback_done")).toContainEqual({
    type: "playback_done", id: "background-reply", status: "ended",
  });
  mock.peers[0].send(JSON.stringify({ type: "status", state: "idle" }));
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await page.evaluate(() => window.__emitNative("App", "appStateChange", { isActive: true }));
  expect(packets(mock, "start")).toHaveLength(1);
  expect(await page.evaluate(() => window.__nativeCall.active)).toBe(true);
  await page.evaluate(() => window.__emitNative("CallBackground", "hangup"));
  await expect(page.locator(".in-call-shell")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__nativeCall.active)).toBe(false);
  await expect.poll(() => page.evaluate(() => window.__stoppedTracks)).toBe(1);
  await expect.poll(() => packets(mock, "hangup").length).toBe(1);
});

test("Android 前台服务启动失败不建立通话或遗留录音", async ({ page }) => {
  const mock = await mockBackend(page);
  await mockAndroidCall(page, { failStart: true });
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("无法启动后台通话");
  await expect(page.getByRole("alert")).toContainText("Foreground service rejected by Android");
  await expect.poll(() => page.evaluate(() => window.__nativeCall.stops)).toBe(1);
  expect(await page.evaluate(() => window.__mediaRequests)).toBe(0);
  expect(mock.peers).toHaveLength(0);
});

test("Android 等待原生授权或服务期间挂断不会启动迟到的录音", async ({ page }) => {
  const mock = await mockBackend(page);
  await mockAndroidCall(page, { delayStart: true });
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__nativeCall.starts)).toBe(1);
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__nativeCall.stops)).toBe(1);
  expect(await page.evaluate(() => window.__mediaRequests)).toBe(0);
  expect(await page.evaluate(() => window.__nativeCall.active)).toBe(false);
  expect(mock.peers).toHaveLength(0);
});

for (const reason of ["service", "authentication", "permission"]) {
  test("Android 通话异常清理前台服务和麦克风: " + reason, async ({ page }) => {
    const mock = await mockBackend(page, { denied: reason === "permission" });
    await mockAndroidCall(page);
    await page.goto("/");
    await connect(page);
    await page.getByRole("button", { name: "拨号", exact: true }).click();
    if (reason !== "permission") {
      await expect(page.locator(".call-status")).toContainText("正在聆听");
      if (reason === "service")
        await page.evaluate(() => window.__emitNative("CallBackground", "stopped"));
      else mock.peers[0].close({ code: 4003, reason: "Invalid token" });
    }
    await expect(page.locator(".in-call-shell")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.__nativeCall.active)).toBe(false);
    await expect.poll(() => page.evaluate(() => window.__nativeCall.stops)).toBe(1);
    expect(await page.evaluate(() => window.__stoppedTracks)).toBe(reason === "permission" ? 0 : 1);
    await expect(page.getByRole("alert")).toContainText(
      reason === "service" ? "系统已停止通话服务" : reason === "authentication" ? "会话已失效" : "麦克风权限被拒绝",
    );
  });
}


test("Android 后台断线只恢复原通话且不重复启动服务", async ({ page }) => {
  const mock = await mockBackend(page);
  await mockAndroidCall(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await page.evaluate(() => window.__emitNative("App", "appStateChange", { isActive: false }));
  mock.peers[0].close({ code: 1012, reason: "Service restart" });
  await expect.poll(() => packets(mock, "start").length).toBe(2);
  expect(packets(mock, "start")[1]).toEqual({ type: "start", call_id: "call-for-test" });
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  expect(await page.evaluate(() => window.__nativeCall.starts)).toBe(1);
  expect(await page.evaluate(() => window.__stoppedTracks)).toBe(0);
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__nativeCall.stops)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__stoppedTracks)).toBe(1);
});


test("拨号音鉴权加载一次，真实音频循环、静音，ready 立即停止", async ({ page }) => {
  const mock = await mockBackend(page, { ringbackStatus: 200, realAudio: true });
  mock.controls.autoReady = false;
  await page.goto("/");
  await connect(page);
  await expect.poll(() => mock.requests.filter((x) => x.path.endsWith("/ringback/audio")).length).toBe(1);
  expect(mock.requests.find((x) => x.path.endsWith("/ringback/audio")).authorization).toBe("Bearer mock-session-jwt");
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect.poll(() => packets(mock, "start").length).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__audio?.readyState)).toBe(4);
  expect(await page.evaluate(() => ({ loop: window.__audio.loop, paused: window.__audio.paused }))).toEqual({ loop: true, paused: false });
  await expect(page.locator(".call-status")).toContainText("正在拨号中");
  await expect(page.locator(".call-time")).toHaveText("00:00");
  expect(packets(mock, "availability")).toHaveLength(0);
  expect(packets(mock, "playback_done")).toHaveLength(0);
  await page.getByRole("button", { name: "通话声音", exact: true }).click();
  expect(await page.evaluate(() => window.__audio.muted)).toBe(true);
  await page.getByRole("button", { name: "声音已关闭", exact: true }).click();
  expect(await page.evaluate(() => window.__audio.muted)).toBe(false);
  mock.peers[0].send(JSON.stringify({ type: "ready", busy: false }));
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  expect(await page.evaluate(() => window.__audio.paused)).toBe(true);
  expect(await page.evaluate(() => window.__audio.currentTime)).toBe(0);
  expect(packets(mock, "playback_done")).toHaveLength(0);
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__clips.filter(clip => clip.loop).length)).toBe(2);
  expect(await page.evaluate(() => window.__clips.filter(clip => clip.src.endsWith("/hangup.mp3")).length)).toBe(1);
  expect(mock.requests.filter((x) => x.path.endsWith("/ringback/audio"))).toHaveLength(1);
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  expect(await page.evaluate(() => window.__clips.every((audio) => audio.paused))).toBe(true);
});

test("拨号音在重连期间恢复，失败和退出登录后停止并释放资源", async ({ page }) => {
  const mock = await mockBackend(page, { ringbackStatus: 200 });
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  mock.controls.autoReady = false;
  mock.peers[0].close({ code: 1012, reason: "Service restart" });
  await expect(page.locator(".call-status")).toContainText("正在重连");
  await expect.poll(() => page.evaluate(() => window.__audio?.paused)).toBe(false);
  await expect.poll(() => mock.peers.length).toBe(2);
  expect(packets(mock, "start")[1]).toEqual({ type: "start", call_id: "call-for-test" });
  mock.peers[1].send(JSON.stringify({ type: "error", fatal: true, message: "Preparation failed" }));
  await expect(page.locator(".in-call-shell")).toHaveCount(0);
  expect(await page.evaluate(() => window.__clips.filter(clip => clip.loop).map(clip => clip.paused))).toEqual([true, true]);
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "退出并清除密钥", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__revokedUrls.length)).toBe(1);
});

for (const status of [204, 404])
  test("插件拨号音响应 " + status + " 不阻止正常通话", async ({ page }) => {
    const mock = await mockBackend(page, { ringbackStatus: status });
    await page.goto("/");
    await connect(page);
    await expect.poll(() => mock.requests.some((x) => x.path.endsWith("/ringback/audio"))).toBe(true);
    if (status === 404)
      await expect(page.getByRole("alert").first()).toContainText("Unable to read ringback audio: /test/missing.mp3");
    await page.getByRole("button", { name: "拨号", exact: true }).click();
    await expect(page.locator(".call-status")).toContainText("正在聆听");
    expect(await page.evaluate(() => window.__clips.length)).toBe(0);
    await page.getByRole("button", { name: "结束通话", exact: true }).click();
  });

for (const end of ["ready", "hangup", "pagehide"])
  test("迟到的拨号音响应不在 " + end + " 后播放", async ({ page }) => {
    const mock = await mockBackend(page, { ringbackStatus: 200, delayedRingback: true });
    mock.controls.autoReady = false;
    await page.goto("/");
    await connect(page);
    await expect.poll(() => typeof mock.controls.releaseRingback).toBe("function");
    await page.getByRole("button", { name: "拨号", exact: true }).click();
    await expect.poll(() => packets(mock, "start").length).toBe(1);
    if (end === "ready") {
      mock.peers[0].send(JSON.stringify({ type: "ready", busy: false }));
      await expect(page.locator(".call-status")).toContainText("正在聆听");
    } else if (end === "hangup") {
      await page.getByRole("button", { name: "结束通话", exact: true }).click();
      await expect(page.locator(".in-call-shell")).toHaveCount(0);
    } else {
      await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
      await expect(page.locator(".in-call-shell")).toHaveCount(0);
    }
    const response = end === "pagehide" ? null : page.waitForResponse((r) => r.url().endsWith("/ringback/audio"));
    mock.controls.releaseRingback();
    if (end !== "pagehide") await response;
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.__clips.length)).toBe(0);
    if (end === "ready") await page.getByRole("button", { name: "结束通话", exact: true }).click();
  });


test("Android 后台拨号音继续播放，通知挂断后停止", async ({ page }) => {
  const mock = await mockBackend(page, { ringbackStatus: 200 });
  mock.controls.autoReady = false;
  await mockAndroidCall(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect.poll(() => packets(mock, "start").length).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__audio?.paused)).toBe(false);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
    window.__emitNative("App", "appStateChange", { isActive: false });
  });
  expect(await page.evaluate(() => window.__audio.paused)).toBe(false);
  expect(packets(mock, "hangup")).toHaveLength(0);
  await page.evaluate(() => window.__emitNative("CallBackground", "hangup"));
  await expect.poll(() => page.evaluate(() => window.__audio.paused)).toBe(true);
  await expect.poll(() => packets(mock, "hangup").length).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__nativeCall.active)).toBe(false);
});


test("静默主动回复沿用字幕和播放回执，麦克风静音仍允许接收结果", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await expect.poll(() => packets(mock, "availability").at(-1)).toEqual({
    type: "availability", available: true, listening: true,
  });
  expect(packets(mock, "audio_end")).toHaveLength(0);
  const peer = mock.peers[0];
  peer.send(JSON.stringify({ type: "status", state: "thinking" }));
  await expect(page.locator(".call-status")).toContainText("思考中");
  await expect.poll(() => packets(mock, "availability").at(-1)).toEqual({
    type: "availability", available: false, listening: false,
  });
  for (const frame of [
    { type: "transcript", role: "assistant", text: "还在吗？慢慢说，我在听。" },
    { type: "status", state: "speaking" },
    { type: "audio", id: "silence-reply", mime: "audio/mpeg", data: "YQ==" },
    { type: "status", state: "idle" },
  ]) peer.send(JSON.stringify(frame));
  await expect(page.locator(".call-status")).toContainText("正在说话");
  await page.getByRole("button", { name: "字幕", exact: true }).click();
  await expect(page.locator(".transcript-message.assistant")).toContainText("还在吗？慢慢说，我在听。");
  await expect(page.locator(".transcript-message.user")).toHaveCount(0);
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("button", { name: "静音", exact: true }).click();
  expect(packets(mock, "availability").at(-1)).toMatchObject({ available: false, listening: false });
  await page.evaluate(() => window.__audio.onended());
  await expect.poll(() => packets(mock, "playback_done")).toContainEqual({
    type: "playback_done", id: "silence-reply", status: "ended",
  });
  await expect.poll(() => packets(mock, "availability").at(-1)).toEqual({
    type: "availability", available: true, listening: false,
  });
  expect(packets(mock, "audio_end")).toHaveLength(0);
  await page.getByRole("button", { name: "取消静音", exact: true }).click();
  await expect.poll(() => packets(mock, "availability").at(-1)).toMatchObject({ available: true, listening: true });
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  expect(packets(mock, "availability").at(-1)).toMatchObject({ available: false, listening: false });
});

test("聆听状态区分拨号、静音、讲话、思考与清除，不由声音开关控制", async ({ page }) => {
  const mock = await mockBackend(page);
  mock.controls.autoReady = false;
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect.poll(() => packets(mock, "start").length).toBe(1);
  expect(packets(mock, "availability")).toHaveLength(0);
  mock.peers[0].send(JSON.stringify({ type: "ready", busy: false }));
  await expect.poll(() => packets(mock, "availability").at(-1)?.listening).toBe(true);
  await page.getByRole("button", { name: "通话声音", exact: true }).click();
  expect(packets(mock, "availability").at(-1)?.listening).toBe(true);
  await page.getByRole("button", { name: "静音", exact: true }).click();
  await expect.poll(() => packets(mock, "availability").at(-1)).toMatchObject({ available: true, listening: false });
  await page.getByRole("button", { name: "取消静音", exact: true }).click();
  await expect.poll(() => packets(mock, "availability").at(-1)?.listening).toBe(true);
  await page.evaluate(() => window.__speak(true));
  await expect(page.locator(".in-call-shell")).toHaveAttribute("data-status", "youSpeaking");
  await expect.poll(() => packets(mock, "availability").at(-1)).toMatchObject({ available: false, listening: false });
  await page.waitForTimeout(350);
  await page.evaluate(() => window.__speak(false));
  await expect.poll(() => packets(mock, "audio_end").length).toBe(1);
  const count = packets(mock, "availability").length;
  await page.getByRole("button", { name: "静音", exact: true }).click();
  await page.getByRole("button", { name: "取消静音", exact: true }).click();
  expect(packets(mock, "availability")).toHaveLength(count);
  mock.peers[0].send(JSON.stringify({ type: "status", state: "idle" }));
  await expect.poll(() => packets(mock, "availability").at(-1)?.listening).toBe(true);
  const beforeClear = packets(mock, "availability").length;
  await page.getByRole("button", { name: "通话设置" }).click();
  await page.getByRole("button", { name: "清除对话", exact: true }).click();
  await expect.poll(() => packets(mock, "clear").length).toBe(1);
  expect(packets(mock, "availability")[beforeClear]).toMatchObject({ available: false, listening: false });
  await expect.poll(() => packets(mock, "availability").at(-1)?.listening).toBe(true);
  expect(packets(mock, "availability").every((frame) => typeof frame.listening === "boolean")).toBe(true);
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
});

test("Android 后台重连保留静音状态，恢复聆听后才启用服务端静默计时", async ({ page }) => {
  const mock = await mockBackend(page);
  await mockAndroidCall(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect.poll(() => packets(mock, "availability").at(-1)?.listening).toBe(true);
  await page.getByRole("button", { name: "静音", exact: true }).click();
  await expect.poll(() => packets(mock, "availability").at(-1)).toMatchObject({ available: true, listening: false });
  await page.evaluate(() => window.__emitNative("App", "appStateChange", { isActive: false }));
  mock.controls.autoReady = false;
  mock.peers[0].close({ code: 1012, reason: "Service restart" });
  await expect.poll(() => packets(mock, "start").length).toBe(2);
  expect(packets(mock, "start")[1]).toEqual({ type: "start", call_id: "call-for-test" });
  const beforeReady = packets(mock, "availability").length;
  mock.peers[1].send(JSON.stringify({ type: "ready", busy: true }));
  await expect(page.locator(".call-status")).toContainText("思考中");
  expect(packets(mock, "availability")).toHaveLength(beforeReady);
  mock.peers[1].send(JSON.stringify({ type: "status", state: "idle" }));
  await expect.poll(() => packets(mock, "availability").at(-1)).toMatchObject({ available: true, listening: false });
  await page.getByRole("button", { name: "取消静音", exact: true }).click();
  await expect.poll(() => packets(mock, "availability").at(-1)).toMatchObject({ available: true, listening: true });
  expect(await page.evaluate(() => window.__nativeCall.starts)).toBe(1);
  await page.evaluate(() => window.__emitNative("CallBackground", "hangup"));
  await expect.poll(() => packets(mock, "hangup").length).toBe(1);
  expect(packets(mock, "availability").at(-1)).toMatchObject({ available: false, listening: false });
});


for (const native of [false, true]) {
  test(`AI hangup cleans up ${native ? "Android background" : "web"} calls without reconnecting`, async ({ page }) => {
    const mock = await mockBackend(page);
    if (native) await mockAndroidCall(page);
    await page.goto("/");
    await connect(page);
    await page.getByRole("button", { name: "拨号", exact: true }).click();
    await expect(page.locator(".call-status")).toContainText("正在聆听");
    const peer = mock.peers[0];
    peer.send(JSON.stringify({ type: "audio", id: "last-reply", data: "YQ==", mime: "audio/mpeg" }));
    peer.send(JSON.stringify({ type: "audio", id: "queued-reply", data: "YQ==", mime: "audio/mpeg" }));
    await expect(page.locator(".call-status")).toContainText("正在说话");
    if (native) {
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
        window.__emitNative("App", "appStateChange", { isActive: false });
      });
    }
    const frameCount = mock.frames.length;
    peer.send(JSON.stringify({ type: "ended" }));
    peer.send(JSON.stringify({ type: "ended" }));
    peer.close({ code: 1000 });
    await expect(page.locator(".in-call-shell")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.__stoppedTracks)).toBe(1);
    expect(await page.evaluate(() => window.__clips.map(clip => clip.paused))).toEqual([true, false]);
    expect(await page.evaluate(() => window.__audio.src)).toBe("/hangup.mp3");
    if (native) {
      await expect.poll(() => page.evaluate(() => window.__nativeCall.stops)).toBe(1);
      expect(await page.evaluate(() => window.__nativeCall.active)).toBe(false);
    }
    await page.waitForTimeout(1200);
    expect(mock.peers).toHaveLength(1);
    expect(mock.frames).toHaveLength(frameCount);
    expect(packets(mock, "hangup")).toHaveLength(0);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.getByRole("button", { name: "最近", exact: true }).click();
    await expect(page.locator(".history-row")).toHaveCount(1);
    await expect(page.locator(".history-row")).not.toContainText("已中断");
    await page.locator(".history-row").click();
    await expect(page.getByRole("dialog")).not.toContainText("已中断");
  });
}

test("AI hangup before ready stops ringback and creates no connected-call record", async ({ page }) => {
  const mock = await mockBackend(page, { ringbackStatus: 200 });
  mock.controls.autoReady = false;
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect.poll(() => mock.peers.length).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__audio?.paused)).toBe(false);
  mock.peers[0].send(JSON.stringify({ type: "ended" }));
  mock.peers[0].close({ code: 1000 });
  await expect(page.locator(".in-call-shell")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__stoppedTracks)).toBe(1);
  expect(await page.evaluate(() => window.__audio.paused)).toBe(true);
  await page.waitForTimeout(1200);
  expect(mock.peers).toHaveLength(1);
  expect(packets(mock, "hangup")).toHaveLength(0);
  await page.getByRole("button", { name: "最近", exact: true }).click();
  await expect(page.locator(".history-row")).toHaveCount(0);
});

async function startStreamingCall(page, options) {
  const mock = await mockBackend(page, options);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  const send = (type, fields) => mock.peers.at(-1).send(JSON.stringify({ type, ...fields }));
  send("status", { state: "thinking" });
  return { mock, send };
}

test("streamed drafts, discard, queued sentences and one muted reply receipt", async ({ page }) => {
  const { mock, send } = await startStreamingCall(page);
  await page.getByRole("button", { name: "字幕", exact: true }).click();
  const transcript = page.locator(".transcript");
  send("caption", { delta: "临时" });
  send("caption", { delta: "消息" });
  send("clip", { format: "aac" });
  mock.peers[0].send(Buffer.alloc(20));
  send("clip_end");
  await expect(transcript).toContainText("临时消息");
  await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(1);
  send("discard");
  await expect(transcript).not.toContainText("临时消息");
  expect(await page.evaluate(() => window.__audio.paused)).toBe(true);
  send("caption", { delta: "新草稿" });
  await expect(transcript).toContainText("新草稿");
  send("transcript", { role: "assistant", text: "最终回复" });
  await expect(transcript).not.toContainText("新草稿");
  await expect(transcript).toContainText("最终回复");
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  for (let i = 0; i < 2; i++) {
    send("clip", { format: "aac" });
    mock.peers[0].send(Buffer.alloc(20));
    send("clip_end");
  }
  send("reply_end", { id: 47 });
  send("status", { state: "idle" });
  await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(2);
  await page.evaluate(() => window.__audio.onended());
  expect(await page.evaluate(() => window.__clips.length)).toBe(3);
  expect(packets(mock, "playback_done")).toEqual([]);
  await expect(page.locator(".call-status")).toContainText("正在说话");
  await page.getByRole("button", { name: "通话声音", exact: true }).click();
  await page.evaluate(() => {
    window.__audio.currentTime = 1;
    window.__audio.onended();
  });
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await expect.poll(() => packets(mock, "playback_done")).toEqual([
    { type: "playback_done", id: 47, status: "muted" },
  ]);
});

test("resume inside a split WAV header and play raw PCM using real Web Audio", async ({ page }) => {
  const { mock, send } = await startStreamingCall(page, { realAudio: true });
  const wav = Buffer.alloc(44 + 4800);
  wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write("data", 36); wav.writeUInt32LE(4800, 40);
  send("clip", { format: "wav" });
  mock.peers[0].send(wav.subarray(0, 17));
  await expect(page.locator(".call-status")).toContainText("正在说话");
  mock.controls.readyBusy = true;
  mock.peers[0].close({ code: 1012 });
  await expect.poll(() => mock.peers.length).toBe(2);
  await expect(page.locator(".call-status")).toContainText("正在说话");
  mock.peers[1].send(wav.subarray(17, 2445));
  mock.peers[1].send(wav.subarray(2445));
  send("clip_end");
  send("clip", { format: "pcm" });
  mock.peers[1].send(wav.subarray(44));
  send("clip_end");
  send("reply_end", { id: "resume" });
  send("status", { state: "idle" });
  await expect.poll(() => packets(mock, "playback_done")).toEqual([
    { type: "playback_done", id: "resume", status: "ended" },
  ]);
  await expect(page.locator(".call-status")).toContainText("正在聆听");
});

test("real MP3 decoder plays split frames and waits for reply_end", async ({ page }) => {
  const { mock, send } = await startStreamingCall(page, { realAudio: true });
  // MPEG-1 Layer III, 128 kbps, 44.1 kHz, silent frames.
  const frame = Buffer.alloc(417);
  frame.set([0xff, 0xfb, 0x90, 0x00]);
  const bytes = Buffer.concat(Array(12).fill(frame));
  send("clip", { format: "mp3" });
  for (let i = 0; i < bytes.length; i += 271)
    mock.peers[0].send(bytes.subarray(i, i + 271));
  send("clip_end");
  await expect.poll(() => page.evaluate(() => window.__revokedUrls.length)).toBe(1);
  expect(packets(mock, "playback_done")).toEqual([]);
  send("reply_end", { id: "mp3" });
  send("status", { state: "idle" });
  await expect.poll(() => packets(mock, "playback_done")).toEqual([
    { type: "playback_done", id: "mp3", status: "ended" },
  ]);
});

test("idle after interrupted reply drops unfinished audio and restores listening", async ({ page }) => {
  const { mock, send } = await startStreamingCall(page);
  send("caption", { delta: "unfinished" });
  send("clip", { format: "aac" });
  mock.peers[0].send(Buffer.alloc(32));
  send("clip_end");
  await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(1);
  send("status", { state: "idle" });
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  expect(await page.evaluate(() => window.__audio.paused)).toBe(true);
  expect(packets(mock, "playback_done")).toEqual([]);
  await page.getByRole("button", { name: "字幕", exact: true }).click();
  await expect(page.locator(".transcript")).not.toContainText("unfinished");
});

for (const replay of [false, true]) {
  test("idle resume keeps ringback separate and recovers with replay=" + replay, async ({ page }) => {
    const { mock, send } = await startStreamingCall(page, { ringbackStatus: 200 });
    send("clip", { format: "aac" });
    mock.peers[0].send(Buffer.alloc(32));
    send("clip_end");
    await expect.poll(() => page.evaluate(() => window.__clips.length)).toBe(2);
    mock.controls.autoReady = false;
    mock.peers[0].close({ code: 1012 });
    await expect.poll(() => mock.peers.length).toBe(2);
    expect(await page.evaluate(() => window.__clips.length)).toBe(2);
    send("ready", { busy: false });
    await expect(page.locator(".call-status")).toContainText("正在说话");
    await page.evaluate(() => window.__audio.onended());
    if (replay) {
      send("reply_end", { id: "replayed" });
      await expect.poll(() => packets(mock, "playback_done")).toEqual([
        { type: "playback_done", id: "replayed", status: "ended" },
      ]);
    }
    await expect(page.locator(".call-status")).toContainText("正在聆听");
    await expect.poll(() => packets(mock, "availability").at(-1)).toMatchObject({
      available: true, listening: true,
    });
    if (!replay) expect(packets(mock, "playback_done")).toEqual([]);
  });
}

test("AI 挂断播放一次本地三连音，不回发挂断", async ({ page }) => {
  const mock = await mockBackend(page, { realAudio: true });
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  mock.peers[0].send(JSON.stringify({ type: "ended" }));
  await expect.poll(() => page.evaluate(() => window.__clips.filter(
    clip => clip.src.endsWith("/hangup.mp3") && clip.ended && clip.duration > 1.5,
  ).length)).toBe(1);
  expect(packets(mock, "hangup")).toHaveLength(0);
});

test("关闭通话声音时手动挂断保持静音", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await page.getByRole("button", { name: "通话声音", exact: true }).click();
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await expect.poll(() => packets(mock, "hangup").length).toBe(1);
  expect(await page.evaluate(() => window.__clips.some(clip => clip.src.endsWith("/hangup.mp3")))).toBe(false);
});

test("挂断后切换通话声音会静音和恢复同一个挂断音", async ({ page }) => {
  const mock = await mockBackend(page);
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  mock.peers[0].send(JSON.stringify({ type: "ended" }));
  await expect(page.locator(".in-call-shell")).toHaveCount(0);
  await page.evaluate(() => { window.__audio.currentTime = 0.5; });
  await page.getByRole("button", { name: "通话声音", exact: true }).click();
  expect(await page.evaluate(() => window.__audio.muted)).toBe(true);
  await page.getByRole("button", { name: "声音已关闭", exact: true }).click();
  expect(await page.evaluate(() => window.__clips.map(clip => [
    clip.src, clip.muted, clip.currentTime,
  ]))).toEqual([["/hangup.mp3", false, 0.5]]);
});

test("实时字幕开关、历史滚动与窄屏通话状态", async ({ page }) => {
  const { send } = await startStreamingCall(page);
  const live = page.locator(".live-captions");
  send("transcript", { role: "user", text: "今天想和你聊聊。" });
  send("caption", { delta: "我在呢，" });
  send("caption", { delta: "慢慢说。" });
  await expect(live).toContainText("我在呢，慢慢说。");
  await page.screenshot({ path: "test-results/screenshots/live-call.png" });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: "test-results/screenshots/live-dark.png", animations: "disabled" });
  await page.getByRole("button", { name: "通话设置" }).click();
  await page.getByRole("switch", { name: "实时字幕" }).uncheck();
  await page.keyboard.press("Escape");
  await expect(live).toBeHidden();
  await expect(live).not.toContainText("慢慢说");
  await page.getByRole("button", { name: "字幕", exact: true }).click();
  await expect(page.locator(".header-status")).toContainText("思考中");
  const log = page.locator(".transcript");
  await expect(log).toContainText("我在呢，慢慢说。");
  send("discard");
  await expect(log).not.toContainText("慢慢说");
  for (let i = 0; i < 24; i++) {
    send("transcript", { role: "user", text: "记录".repeat(32) + i });
  }
  await expect(log).toContainText("记录23");
  const gap = () => log.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  await expect.poll(gap).toBeLessThan(2);
  await page.setViewportSize({ width: 320, height: 568 });
  await expect.poll(gap).toBeLessThan(2);
  await log.evaluate(el => new Promise(resolve => {
    requestAnimationFrame(() => {
      el.addEventListener("scroll", () => resolve(), { once: true });
      el.scrollTop = 50;
    });
  }));
  expect(await log.evaluate(el => el.scrollTop)).toBe(50);
  await page.setViewportSize({ width: 390, height: 844 });
  send("caption", { delta: "新内容" });
  await expect(log).toContainText("新内容");
  expect(await gap()).toBeGreaterThan(100);
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(page.locator(".contact")).toBeVisible();
  await expect(log).toBeVisible();
  await expect(page.locator(".header-status")).toBeHidden();
  await expect(page.locator(".hangup-button")).toBeInViewport();
});

test("最近通话列表与详情只使用各自保存的头像", async ({ page }) => {
  const mock = await mockBackend(page);
  mock.controls.avatar = true;
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await expect(page.locator(".avatar-inner img")).toBeVisible();
  await page.getByRole("button", { name: "结束通话", exact: true }).click();
  await page.getByRole("button", { name: "最近", exact: true }).click();
  const rows = page.locator(".history-row");
  const photo = rows.first().locator("img");
  await expect(photo).toHaveAttribute("src", /^data:image\//);
  await expect.poll(() => photo.evaluate(img => img.naturalWidth)).toBe(96);
  await rows.first().click();
  await expect(page.locator(".record-summary img")).toHaveAttribute("src", await photo.getAttribute("src"));
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.endsWith("kira-call:history"));
    const [saved] = JSON.parse(localStorage.getItem(key));
    const withoutPhoto = { ...saved, id: "no-photo", avatar: "" };
    localStorage.setItem(key, JSON.stringify([saved, withoutPhoto]));
  });
  await page.reload();
  await expect(page.locator(".contact img")).toBeVisible();
  await page.getByRole("button", { name: "最近", exact: true }).click();
  await expect(rows.nth(1).locator(".avatar-fallback")).toHaveText("K");
  await rows.nth(1).click();
  await expect(page.locator(".record-summary .avatar-fallback")).toHaveText("K");
  mock.controls.offline = true;
  await page.reload();
  await page.getByRole("button", { name: "最近", exact: true }).click();
  await expect.poll(() => photo.evaluate(img => img.naturalWidth)).toBe(96);
  await expect(rows.nth(1).locator(".avatar-fallback")).toHaveText("K");
});

test("挂断清理期间页面卸载时保留通话头像", async ({ page }) => {
  const mock = await mockBackend(page);
  mock.controls.avatar = true;
  await page.goto("/");
  await connect(page);
  await page.getByRole("button", { name: "拨号", exact: true }).click();
  await expect(page.locator(".call-status")).toContainText("正在聆听");
  await page.locator(".contact img").evaluate(img => img.decode());
  await page.evaluate(() => {
    // Unmount in the same task, before asynchronous recorder disposal finishes.
    document.querySelector(".hangup-button").click();
    document.querySelector("#app").__vue_app__.unmount();
  });
  const record = await page.waitForFunction(() => {
    const key = Object.keys(localStorage).find(k => k.endsWith("kira-call:history"));
    return key && JSON.parse(localStorage.getItem(key))[0];
  });
  expect((await record.jsonValue()).avatar).toMatch(/^data:image\//);
});
