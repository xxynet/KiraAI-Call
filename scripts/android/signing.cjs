const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { configPath, resolveConfigPath, readConfig, writeConfig, javaHome } = require("./config.cjs");
const config = readConfig();
const target = resolveConfigPath("signing/kiraai-call.jks");
if (fs.existsSync(target) || config.signing?.storeFile)
  throw new Error("Existing signing configuration will not be overwritten.");
const java = javaHome(config);
if (!java) throw new Error("Configure JDK 21 before creating a signing key.");
fs.mkdirSync(path.dirname(target), { recursive: true });
const password = crypto.randomBytes(24).toString("hex");
const result = spawnSync(path.join(java, "bin/keytool.exe"), [
  "-genkeypair", "-keystore", target, "-storepass", password, "-keypass", password,
  "-alias", "kiraai-call", "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000",
  "-dname", "CN=KiraAI Call Local Demo,OU=Development,O=KiraAI,C=CN",
], { stdio: "inherit", windowsHide: true, timeout: 30000 });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error("keytool failed: " + result.status);
config.signing = { storeFile: target, storePassword: password, keyPassword: password, keyAlias: "kiraai-call" };
writeConfig(config);
console.log("Local demonstration certificate created. Private configuration: " + configPath());
