# KiraAI Call

- Stack: Vue 3 + Vite + Capacitor 8; Android API 24+, JDK 21, SDK/Build Tools 36.
- Install: npm ci --registry=https://registry.npmjs.org/. Build: npm run build. Android: npm run android:build.
- Tests: npm test; npm run test:e2e (Microsoft Edge headless). Use real host commands, not sandbox.
- Locales: src/locales/zh.js and en.js. Keep key sets and interpolation placeholders identical. All user-visible copy belongs in these files. Code comments must be English.
- Development port 5180; test/preview port 4180. Stop task-owned services after verification.
- Core modules: src/services and src/composables/useCall.js. Verify authentication, WebSocket lifecycle, audio capture/playback, and cleanup when changed.
- Never change the source KiraAI plugin as part of frontend work unless explicitly requested.
- Backend contract: plugin 1.2.1 / KiraAI >=3.4.0, POST /api/auth/login {access_token}, Bearer HTTP auth, WS /ws/plugin/kira-ai-plugin-phone-call/call?token=<JWT>.
- No commit/push/PR without explicit instruction.

- Credential storage: Android CredentialVaultPlugin uses Android Keystore AES-GCM; web uses IndexedDB/Web Crypto. Save only after verified login, bind credentials to the normalized server, preserve them on transient failures and shutdown, remove them only on explicit sign-out. Never persist JWTs or put access tokens in Preferences/localStorage.

- Call protocol: load existing IM sessions; send start/session_id, persist bound call_id only in memory, wait for ready before recording/timing; resume with start/call_id. Never silently create a new call after a failed resume.
- Silence prompts (plugin PR #8): every availability frame includes listening. Report available=true/listening=true only when unmuted and waiting for caller speech; idle microphone mute keeps available=true/listening=false for task results. Speech, thinking, playback and clear report both false. The server owns silence timing and limits; proactive replies use the existing transcript/status/audio flow.
- Audio protocol: binary followed by audio_end with mime and unique utterance_id (8 MiB limit). Report availability and per-audio playback_done; explicitly send hangup. Clear resets call-local turns only, never session messages/tasks.

- Local Android configuration: %LOCALAPPDATA%/KiraAI-Call/android.json, or the absolute KIRAAI_ANDROID_CONFIG override. Resolve configuration-relative paths against that file's directory. SDKs, signing keys, private configuration, work logs and development backups belong outside the checkout.
- Playwright artifacts and screenshots go to test-results and must not be committed. Do not recreate docs/screenshots; the user removed these images.

- Ringback: authenticated GET /api/plugin/kira-ai-plugin-phone-call/ringback/audio; 204 disables audio. Load once per server connection, loop separately during dialing/reconnecting, stop on ready/hangup/failure, and release object URLs on disconnect/page exit. The call-audio switch also mutes ringback; ringback failures must not block calls.
