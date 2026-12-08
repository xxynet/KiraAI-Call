const fs = require("node:fs");
const path = require("node:path");

function checkVersion(pkg, lock, gradle, tag) {
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version))
    throw new Error("Release version must be X.Y.Z.");
  if (tag !== `v${pkg.version}`)
    throw new Error("Release tag must match package.json version.");
  if (lock.version !== pkg.version || lock.packages?.[""]?.version !== pkg.version)
    throw new Error("package-lock.json version must match package.json.");
  const name = gradle.match(/^\s*versionName\s+"([^"]+)"\s*$/m)?.[1];
  const code = Number(gradle.match(/^\s*versionCode\s+(\d+)\s*$/m)?.[1]);
  if (name !== pkg.version)
    throw new Error("Android versionName must match package.json.");
  if (!Number.isInteger(code) || code < 1 || code > 2100000000)
    throw new Error("Android versionCode must be a valid positive integer.");
  return { version: pkg.version, versionCode: code };
}

if (require.main === module) {
  try {
    const root = path.resolve(__dirname, "../..");
    const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
    const result = checkVersion(
      JSON.parse(read("package.json")),
      JSON.parse(read("package-lock.json")),
      read("android/app/build.gradle"),
      process.argv[2],
    );
    console.log(`Release ${result.version} (Android ${result.versionCode}) verified.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { checkVersion };
