const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

function configPath() {
  const override = process.env.KIRAAI_ANDROID_CONFIG;
  if (override) {
    if (!path.isAbsolute(override))
      throw new Error("KIRAAI_ANDROID_CONFIG must be an absolute path.");
    return override;
  }
  const userData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData/Local");
  return path.join(userData, "KiraAI-Call/android.json");
}
function resolveConfigPath(value) {
  return value ? path.resolve(path.dirname(configPath()), value) : "";
}
function readConfig() {
  const file = configPath();
  return fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""))
    : {};
}
function writeConfig(config) {
  const file = configPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + "\n");
}
function javaHome(config) {
  return [config.javaHome, process.env.JAVA_HOME, "C:/Program Files/Java/jdk-21"]
    .filter(Boolean)
    .map(resolveConfigPath)
    .find((home) => fs.existsSync(path.join(home, "bin/java.exe"))) || "";
}
function sdkHome(config) {
  const userData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData/Local");
  return [
    config.androidSdkPath,
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(userData, "Android/Sdk"),
  ]
    .filter(Boolean)
    .map(resolveConfigPath)
    .find((home) => fs.existsSync(path.join(home, "platforms/android-36/android.jar"))) || "";
}
module.exports = { configPath, resolveConfigPath, readConfig, writeConfig, javaHome, sdkHome };
