# KiraAI Call

Vue 3 + Vite + Capacitor 开发的 KiraAI 语音通话 App。按本机 kira-ai-plugin-phone-call 1.2.5 与 KiraAI 3.5.0+ 当前源码实现，连接现有服务，不修改后端插件。

## 使用

1. 启动 KiraAI，在 WebUI 中启用 AI 通话插件，配置默认 STT、LLM、TTS 和人设。
2. 安装 Android APK，打开「设置」。
3. 填写手机可访问的 KiraAI WebUI 地址，例如 http://192.168.1.10:5267 或 HTTPS 域名；手机中的 localhost 指向手机自身。
4. 填写 WebUI 访问令牌并连接。若 KiraAI 关闭认证，可留空，App 会使用核心约定的 disabled 哨兵令牌换取会话。
5. 返回主页选择一个已有 IM 会话后拨号，在系统提示时允许麦克风权限。子代理会话和仅有历史存档的会话不可选；没有可选项时先在 KiraAI 建立 IM 会话，再点击刷新。
6. 拨号期间等待服务端读取近期历史并生成摘要；收到 ready 后才开始收音和计时。

首次连接成功后，服务器地址和访问令牌会加密保存在当前设备。之后打开 App 会自动换取新的 JWT 并恢复连接，无需重复输入；JWT 本身仅保留在内存。自动恢复连接不会申请麦克风或自动拨号。临时断网、关闭 App 不会删除密钥，点击「退出并清除密钥」才会删除。

设置页密钥留空可复用同一服务器的已保存密钥，输入新值可替换；切换到不同服务器不会发送旧密钥。从最早未保存密钥的版本升级需要成功连接一次；已加密保存密钥的版本可保留原登录信息。服务器地址、语言偏好、通话时间和时长保存在当前设备；「保存之后的通话字幕」默认关闭。不会保存录音文件。

## 功能

- 当前人设名称、认证头像加载；没有参考图时使用名字首字。
- 自动检测讲话，约 0.8 秒静音后上传完整 WebM 音频片段。
- 字幕随模型输出更新，最终文本替换草稿。插件撤销中间回复时丢弃草稿并停止相应播放。
- 按句顺序播放流式语音。16 位 PCM WAV 和 24 kHz 单声道裸 PCM 使用 Web Audio，MP3 在 WebView 支持时使用 MediaSource，其他编码按句缓冲并由设备解码。每条回复在所有分句播放结束后统一回执。重连保留当前流，也可接收旧插件的整段音频。
- 用户说话 → STT → LLM → TTS，AI 思考或播放期间可直接开口打断，触发打断的语音会作为下一轮输入。麦克风静音时无法打断。
- 通话计时、麦克风静音、通话声音开关、实时字幕。声音开关同时控制拨号音和 AI 回复，不切换听筒/扬声器设备。
- 会话选择、最近消息摘要准备、通话消息写回原会话；清除对话只重置本次通话轮次。
- 拨号和重连等待时循环播放插件配置的拨号音，接通、失败或挂断时停止；支持插件关闭拨号音或指定服务端自定义音频文件。加载或播放失败会提示完整错误，不阻止通话。修改插件拨号音配置并重载插件后，在 App 中重新连接服务器以加载新音频。
- 意外断线后携带原通话 ID 恢复上下文和待办，认证失效或原通话失效时停止恢复。
- 通话可通过插件委托原会话主代理办事，空闲时接收语音结果；已委托任务在挂断后继续；未完成任务或待回答的问题由插件交回原会话，通过普通聊天回复继续汇报，不会进入下一次通话。
- 上报用户讲话/空闲状态，以及完成、静音、失败、停止播放回执；不把静音播放记作已播放完成。
- 静默后主动接话：上报麦克风聆听状态，由插件按人设和上下文主动说话；麦克风静音时暂停静默计时，仍可接收任务语音结果。
- 通话记录、可选字幕留存和单条记录删除。
- 参考通话插件 WebUI 的灰白 / 深色界面、绿色头像光晕、圆形通话控制与红色挂断。
- 简体中文 / English，手机及桌面响应式布局。外观支持跟随系统、浅色、深色；Android 状态栏背景与界面衔接，文字和原生窗口随外观更新；启动图标使用圆角与系统裁切安全边距。
- Android 麦克风运行时权限、系统安全区和返回键处理。
- 启动页保留到 WebView 首屏可绘制，脚本加载期间提供相同图标与主题背景；不等待网络登录才进入界面。
- 顶部标题栏固定，键盘覆盖固定底栏；输入框通过页面滚动保持可见。
- Android 使用系统 Keystore 中不可导出的 AES 密钥，对访问令牌做 AES-GCM 加密；只写入应用私有密文文件，I/O 在专用线程执行，应用已关闭系统备份。
- 浏览器使用 Web Crypto AES-GCM 与 IndexedDB 保存密文和不可导出的 CryptoKey；这属于同源浏览器存储，不等同于 Android Keystore 的系统密钥隔离。

这是 AI 网络语音通话，不提供真实电话号码拨号、来电接听。Android 拨号时取得麦克风权限并启动 microphone / mediaPlayback 前台服务，切换应用、按系统返回键或锁屏会继续原通话；通知栏可返回 App 或挂断。通话期间持有 CPU 唤醒锁，并由原生时钟驱动语音检测，挂断、连接失败、退出登录或关闭任务后停止服务并释放资源。Android 13+ 会请求通知权限；拒绝通知权限不阻止通话，但通知栏入口可能不可见。强制停止应用、系统回收进程、撤销麦克风权限仍会中断通话，不会自动重新拨号。浏览器版继续在切后台时挂断，不能使用 Android 的保活能力。

## 开发

环境：Node >=22.12，建议 Node 24。

```powershell
cd KiraAI-Call
npm ci --registry=https://registry.npmjs.org/
npm run dev
```

地址 http://127.0.0.1:5180，Ctrl+C 停止。浏览器通话需要安全上下文与 WebM MediaRecorder，建议新版 Chrome/Edge；当前 App 仅实现 WebM 录制，iOS Safari 的录音格式可能不满足 App 要求，本项目没有承诺 iOS 通话兼容。

| 命令 | 用途 |
| --- | --- |
| npm run build | Web 生产构建 |
| npm run preview | 4180 端口预览生产构建 |
| npm test | 协议、认证、音频队列及 locale 单元检查 |
| npm run test:e2e | 构建后在本机 Edge 无头上下文运行浏览器回归 |
| npm run android:init | 在用户目录初始化 Android 私有配置 |
| npm run android:doctor | 检查 JDK / Android SDK / Wrapper |
| npm run android:sync | 构建并同步前端与 Capacitor 插件 |
| npm run android:signing | 首次生成独立的本地演示签名；不会覆盖已有签名 |
| npm run android:build | 构建 Release APK 并验证签名 |
| npm run android:debug | 构建调试 APK |
| npm run android:open | 打开 Android Studio 工程 |

## Android

构建脚本目前面向 Windows，需要 JDK 21、Android 36 / Build Tools 36.0.0，Gradle Wrapper 固定为 8.14.3，AGP 为 8.13.0。

```powershell
npm run android:init
npm run android:doctor
npm run android:signing  # 首次生成演示签名；已有签名时跳过
npm run android:build
```

本机配置默认保存到 `%LOCALAPPDATA%\KiraAI-Call\android.json`，签名保存在同目录的 `signing` 子目录；这些内容均位于项目外。脚本优先使用配置中的 JDK / SDK 路径，也支持 `JAVA_HOME`、`ANDROID_HOME` 和 `ANDROID_SDK_ROOT`，并查找标准的 `%LOCALAPPDATA%\Android\Sdk`。准备工具后运行 `android:init` 即可初始化；配置格式参考 `scripts/android/config.example.json`。

可通过 `KIRAAI_ANDROID_CONFIG` 指定另一个绝对配置路径，命令行脚本和 Gradle 使用相同规则。配置内的相对路径均以配置文件所在目录为基准。自行配置发布证书时填写 `signing` 各字段；配置示例中的空 `storeFile` 允许首次生成演示签名，已有签名不会被覆盖。

输出：`android/app/build/outputs/apk/release/app-release.apk`。包名 `io.github.xxynet.kiraaicall`，版本 1.3.2（132），原生 minSdk 24。设备需安装支持 WebM MediaRecorder 的较新 Android System WebView。公开发布前确定长期使用的签名证书，并妥善备份；更换证书会影响已有安装的覆盖升级。

项目内的 `node_modules`、`dist` 和 Android 构建目录由 Git 忽略。Playwright 运行时会生成 `test-results`，测试截图输出到 `test-results/screenshots`；测试产物不应提交，测试后可删除。本机 SDK、签名、私有配置、临时日志及开发备份不放入源码目录。

当前包名对应独立的 Android 应用；从此前使用其他包名的版本切换时，会作为新应用安装，需要重新配置服务器和访问令牌，原安装中的数据不会自动迁移。

## 网络与协议

- POST /api/auth/login，JSON { access_token }，得到 JWT。
- GET /api/personas/active，Authorization: Bearer JWT。
- GET /api/personas/{id}/reference-image，同样使用 Bearer 认证；头像加载独立，不阻塞拨号。
- GET /api/plugin/kira-ai-plugin-phone-call/ringback/audio，Bearer 认证，返回音频文件；204 表示插件已关闭拨号音。音频仅缓存在内存，不保存到设备或打包进 APK。
- GET /api/sessions，Bearer 认证，只选 kind=im、internal_id 非空且 session_type 为 dm/gm 的会话。
- WebSocket /ws/plugin/kira-ai-plugin-phone-call/call?token=JWT。连接后发送 { type: start, session_id }，重连时发送 { type: start, call_id }。
- bound 校验服务端通话 ID 与关联会话；ready 才允许收音和计时，ready.interruptible=true 时支持开口打断。客户端检测到持续约 200 毫秒的语音后停止播放，发送 interrupt，并忽略 interrupted 确认前的旧音频和状态。旧插件未声明此能力时，回复期间仍暂停收音。
- 客户端发送完整二进制 WebM，紧接着发送 { type: audio_end, mime, utterance_id }，单句不超过 8 MiB；不重传未完成的音频。
- availability.available 控制空闲结果播报；listening 仅在麦克风未静音、等待用户说话时为 true。麦克风静音且空闲时发送 available=true/listening=false；用户说话、思考、播放与清除上下文时发送两者 false。
- `caption.delta` 追加到当前字幕草稿，`transcript` 确认最终文本，`discard` 撤销未确认的字幕和语音。
- App 限制单句流式音频为 16 MiB，播放中及排队音频合计最多 32 MiB、32768 个二进制帧、256 个片段。超限跳过该条语音，保留字幕并上报播放失败。
- 每句从 `clip` 开始，接收二进制音频帧，到 `clip_end` 结束。收到 `reply_end` 并播完队列后，用该回复的 id 发送 `playback_done`，状态为 ended、muted、error 或 stopped。
- 断线保留当前流的解码状态和播放队列，恢复原通话后补发回执。保留回复期间不叠加拨号音。重连时若服务端已空闲，等待积压消息补齐，连续 3 秒未收到后续内容时清除未完成的回复并恢复收音。旧版 `audio` 消息使用整段播放，断线时停止并在恢复后补发 stopped。
- 已接通的电话结束时播放本地三连音，受通话声音开关控制。音源为 [getting hung up on three beeps.wav](https://freesound.org/people/lyd4tuna/sounds/453267/) · lyd4tuna · CC0。
- 用户主动挂断时发送 hangup，服务端返回 fatal 错误时停止通话。
- 收到服务端 ended 消息时正常结束通话，不回发 hangup，不尝试重连；停止录音、音频和 Android 前台通话服务。已接通的通话保存为正常结束，接通前结束不创建通话记录。

采用无 Cookie 的 Bearer HTTP 请求，与源码中的 CORS 配置对应。WebSocket 令牌查询参数是现有 KiraAI 的协议要求。请在部署中使用 HTTPS/WSS；局域网 HTTP/WS 可用于调试，认证和音频均为明文。为支持用户填写的局域网服务器，Android 已允许明文网络及 WebView 混合内容；没有放宽远程页面导航。

连接中断最多重连 5 次，退避 1—10 秒，30 秒内尝试恢复原通话（对应插件默认宽限期；更短的服务端设置可能提前拒绝恢复）。恢复成功继续原上下文、任务与计时；原通话失效时提示重新拨号，不自动创建另一通电话。插件重载或 KiraAI 重启后不能恢复内存中的通话。尚未收到 bound 就断线时，也要求重新拨号，避免重复创建通话。

插件 PR #8 的静默接话由服务端计时：默认连续聆听 30 秒后主动尝试一次，通过插件的 silence.enabled、silence.timeout（0.1–3600 秒）、silence.max_prompts（1–10 次）调整。拨号、思考、播放、麦克风静音及断线不计时，恢复聆听后重新计时；用户提交新语音或清除通话上下文才重置主动次数，切换静音和重连不重置。App 不建立另一套静默计时器，主动回复沿用现有字幕、音频与播放回执。

摘要准备和单轮请求使用 610 秒本地上限，对应插件可配置的 600 秒最大预算并留出传输时间；服务端默认准备 55 秒、单轮 100 秒。头像和 HTTP 请求有独立超时。插件 1.2.5 的后台任务结果和静默接话与普通回复使用相同的流式字幕及语音协议，无需另加任务发送接口。字幕本地留存开关不影响插件在服务器保存语音转写与回复。

## 结构

- src/App.vue：通话主页、通话状态、字幕、历史和设置。
- src/composables/useCall.js：认证、人设、通话及生命周期编排。
- src/services/api.js：实际 KiraAI HTTP/WS 地址、认证与会话列表。
- src/components/SessionPicker.vue：与插件一致的弹窗会话选择。
- src/services/socket.js：WebSocket 协议、重连和清理。
- src/services/credentials.js：服务器绑定的凭证读写及串行化；webCredentialVault.js：浏览器加密存储。
- android/app/src/main/java/io/github/xxynet/kiraaicall/CredentialVaultPlugin.java：Android Keystore 加密凭证。
- src/services/recorder.js：WebM 录制与自适应语音活动检测。
- src/services/player.js：TTS 队列与播放状态。
- src/services/ringback.js：鉴权加载拨号音、独立循环播放和资源清理。
- src/composables/useSettings.js：设备偏好和通话记录。
- src/locales/{zh,en}.js：完整 UI 文案。
- android：标准 Capacitor 原生工程。


## GitHub Actions 自动发版

推送稳定版本 tag（例如 `v1.3.2`）会触发 `.github/workflows/release.yml`：在 Windows runner 上运行单元测试和 Edge 浏览器回归，构建并验证签名 APK，再发布 GitHub Release。Release 附带 `KiraAI-Call-v1.3.2.apk` 和 `SHA256SUMS.txt`，说明由 GitHub 自动生成。构建失败时不会进入发布阶段。

发布前同步修改 `package.json`、`package-lock.json`、`android/app/build.gradle` 的版本与本文版本说明；Android `versionCode` 必须递增。工作流会校验 tag 与 npm/Android 版本一致、锁文件版本一致，以及 APK 的版本、包名和签名。

在仓库 **Settings → Secrets and variables → Actions** 配置：

| Secret | 内容 |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | 现有发布签名文件的 Base64 内容 |
| `ANDROID_KEYSTORE_PASSWORD` | 签名文件密码 |
| `ANDROID_KEY_ALIAS` | 签名别名 |
| `ANDROID_KEY_PASSWORD` | 私钥密码 |

应沿用已发布 APK 的签名，以支持覆盖升级；工作流不会生成新证书。配置和解码后的签名仅写入 runner 临时目录，构建后清理。发布阶段使用工作流提供的 `GITHUB_TOKEN`，无需个人访问令牌。该流程不修改本机 Android 私有配置。

在版本变更合入 `main` 后，对对应提交打 tag 并推送：

```powershell
git switch main
git pull --ff-only
node scripts/release/check-version.cjs v1.3.2
git tag v1.3.2
git push origin v1.3.2
```

首次构建失败时，可在 Actions 的 Release Android APK 页面选择 Run workflow，使用 `main` 上的最新工作流，并填写已存在的 tag（例如 `v1.3.2`）重试。手动运行仍检出该 tag 的源码并校验版本，无需移动或重建 tag；已成功发布的版本不应重复发布。

仅推送分支或合并 PR 不会发版。发布流程只接受 `vX.Y.Z` 稳定版本；测试和 Android 真机验证分别进行，自动构建不能代替实体设备通话验证。
