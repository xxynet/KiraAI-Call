import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { checkVersion } = require("../scripts/release/check-version.cjs");

const pkg = { version: "1.2.1" };
const lock = { version: "1.2.1", packages: { "": { version: "1.2.1" } } };
const gradle = '    versionCode 121\n    versionName "1.2.1"\n';

test("release requires a stable tag matching npm, lockfile and Android versions", () => {
  assert.deepEqual(checkVersion(pkg, lock, gradle, "v1.2.1"), {
    version: "1.2.1", versionCode: 121,
  });
  for (const tag of ["v1.2.0", "1.2.1", "main", "v1.2.1-rc.1", undefined])
    assert.throws(() => checkVersion(pkg, lock, gradle, tag), /tag must match/);
  assert.throws(() => checkVersion({ version: "1.2.1-rc.1" }, lock, gradle, "v1.2.1-rc.1"), /X.Y.Z/);
  assert.throws(() => checkVersion(pkg, { ...lock, version: "1.2.0" }, gradle, "v1.2.1"), /package-lock/);
  assert.throws(() => checkVersion(pkg, { ...lock, packages: {} }, gradle, "v1.2.1"), /package-lock/);
  assert.throws(() => checkVersion(pkg, lock, gradle.replace('"1.2.1"', '"1.2.0"'), "v1.2.1"), /versionName/);
});

test("release rejects missing and out-of-range Android version codes", () => {
  for (const code of ["0", "-1", "1.5", "2100000001", "oops", ""])
    assert.throws(() => checkVersion(pkg, lock, gradle.replace("121", code), "v1.2.1"), /versionCode/);
});
