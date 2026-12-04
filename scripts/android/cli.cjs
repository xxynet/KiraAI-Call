const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const projectRoot = path.resolve(__dirname, "../..");
const exists = (file) => Boolean(file && fs.existsSync(file));
const { configPath, resolveConfigPath, readConfig, writeConfig, javaHome, sdkHome } = require("./config.cjs");
function init() {
  if (!exists(configPath()))
    writeConfig({ javaHome: javaHome({}), androidSdkPath: sdkHome({}), signing: {} });
  console.log("Android local configuration: " + configPath());
}
function inspect(config) {
  const java = javaHome(config),
    sdk = sdkHome(config);
  const version = java
    ? spawnSync(path.join(java, "bin/java.exe"), ["-version"], {
        encoding: "utf8",
        windowsHide: true,
      })
    : {};
  const major = Number(
    (version.stderr || version.stdout || "").match(/version "(\d+)/)?.[1],
  );
  return [
    ["JDK 21", major === 21, java || "请配置 javaHome"],
    [
      "Android 36",
      exists(path.join(sdk, "platforms/android-36/android.jar")),
      sdk || "请配置 androidSdkPath",
    ],
    [
      "Build Tools 36.0.0",
      exists(path.join(sdk, "build-tools/36.0.0/lib/apksigner.jar")),
      sdk,
    ],
    [
      "Gradle Wrapper",
      exists(
        path.join(projectRoot, "android/gradle/wrapper/gradle-wrapper.jar"),
      ),
      "8.14.3",
    ],
  ];
}
function doctor() {
  const checks = inspect(readConfig());
  for (const [name, ok, detail] of checks)
    console.log((ok ? "通过" : "缺少") + "  " + name + "  " + detail);
  if (checks.some(([, ok]) => !ok))
    throw new Error("Android 工具尚未准备完整。");
}
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    env: process.env,
    stdio: "inherit",
    windowsHide: true,
    timeout: 20 * 60 * 1000,
    ...options,
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(path.basename(command) + " 退出码：" + result.status);
}
function proxyJvmArgs() {
  const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
  if (!proxy) return [];
  const url = new URL(proxy);
  if (url.protocol !== "http:" || url.username || url.password)
    throw new Error(
      "Gradle 自动代理仅支持不带凭据的 HTTP 代理，请自行配置 Gradle 代理。",
    );
  const port = url.port || "80";
  return [
    "-Dhttp.proxyHost=" + url.hostname,
    "-Dhttp.proxyPort=" + port,
    "-Dhttps.proxyHost=" + url.hostname,
    "-Dhttps.proxyPort=" + port,
  ];
}
function reuseGradleArchive() {
  const properties = fs.readFileSync(
    path.join(projectRoot, "android/gradle/wrapper/gradle-wrapper.properties"),
    "utf8",
  );
  const url = properties
    .match(/^distributionUrl=(.+)$/m)?.[1]
    .trim()
    .replaceAll("\\:", ":");
  const checksum = properties.match(/^distributionSha256Sum=(\w+)$/m)?.[1];
  if (!url || !checksum)
    throw new Error("Gradle Wrapper 必须同时固定下载地址和 SHA256。");
  const filename = path.basename(new URL(url).pathname);
  const gradleHome =
    process.env.GRADLE_USER_HOME || path.join(os.homedir(), ".gradle");
  const versionCache = path.join(
    gradleHome,
    "wrapper/dists",
    filename.replace(/\.zip$/, ""),
  );
  const cacheKey = BigInt(
    "0x" + crypto.createHash("md5").update(url).digest("hex"),
  ).toString(36);
  const target = path.join(versionCache, cacheKey, filename);
  if (
    exists(target) ||
    exists(path.join(versionCache, cacheKey, `${filename}.ok`)) ||
    !exists(versionCache)
  )
    return;
  for (const entry of fs.readdirSync(versionCache, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(versionCache, entry.name, filename);
    if (!exists(candidate)) continue;
    if (
      crypto
        .createHash("sha256")
        .update(fs.readFileSync(candidate))
        .digest("hex") !== checksum
    )
      continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(candidate, target, fs.constants.COPYFILE_EXCL);
    console.log(
      "复用本机已缓存的 Gradle 分发包，SHA256 与 Wrapper 固定值一致。",
    );
    return;
  }
}

function runGradle(config, task) {
  doctor();
  const java = javaHome(config),
    sdk = sdkHome(config);
  fs.writeFileSync(
    path.join(projectRoot, "android/local.properties"),
    "sdk.dir=" + sdk.replaceAll("\\", "/") + "\n",
  );
  reuseGradleArchive();
  const proxy = proxyJvmArgs();
  run(
    path.join(java, "bin/java.exe"),
    [
      ...proxy,
      "-classpath",
      path.join(projectRoot, "android/gradle/wrapper/gradle-wrapper.jar"),
      "org.gradle.wrapper.GradleWrapperMain",
      "--no-daemon",
      ...proxy,
      task,
    ],
    {
      cwd: path.join(projectRoot, "android"),
      env: {
        ...process.env,
        JAVA_HOME: java,
        ANDROID_HOME: sdk,
        ANDROID_SDK_ROOT: sdk,
      },
    },
  );
}
function build(debug = false) {
  const config = readConfig();
  if (!debug) {
    const signing = config.signing || {};
    if (
      !exists(resolveConfigPath(signing.storeFile)) ||
      !signing.storePassword ||
      !signing.keyAlias ||
      !signing.keyPassword
    )
      throw new Error(
        "Release signing is required in " + configPath() + "; use npm run android:debug for a debug build.",
      );
  }
  const npmCli = process.env.npm_execpath;
  if (!npmCli)
    throw new Error("请通过 npm run android:build 或 android:debug 执行。");
  run(process.execPath, [npmCli, "run", "build"]);
  run(process.execPath, [
    path.join(projectRoot, "node_modules/@capacitor/cli/bin/capacitor"),
    "sync",
    "android",
  ]);
  runGradle(config, debug ? ":app:assembleDebug" : ":app:assembleRelease");
  const type = debug ? "debug" : "release";
  const apk = path.join(
    projectRoot,
    "android/app/build/outputs/apk",
    type,
    "app-" + type + ".apk",
  );
  if (!exists(apk)) throw new Error("构建结束但未找到 APK：" + apk);
  run(path.join(javaHome(config), "bin/java.exe"), [
    "-jar",
    path.join(sdkHome(config), "build-tools/36.0.0/lib/apksigner.jar"),
    "verify",
    "--verbose",
    "--print-certs",
    apk,
  ]);
  console.log("\n已生成且签名验证通过：" + apk);
}
try {
  switch (process.argv[2] || "doctor") {
    case "init":
      init();
      break;
    case "doctor":
      doctor();
      break;
    case "check-project":
      runGradle(readConfig(), "help");
      break;
    case "build":
      build();
      break;
    case "debug":
      build(true);
      break;
    default:
      throw new Error("未知 Android 命令");
  }
} catch (error) {
  console.error(error.stack || String(error));
  process.exitCode = 1;
}
