import { Capacitor, registerPlugin } from "@capacitor/core";
import { normalizeServer } from "./api";
import { webCredentialVault } from "./webCredentialVault";
const nativeVault = registerPlugin("CredentialVault");
let queue = Promise.resolve();
function serialized(operation) {
  const result = queue.then(operation);
  // Preserve queue ordering without masking the failure returned to the caller.
  queue = result.catch(() => {});
  return result;
}
function validate(record) {
  if (
    !record ||
    record.version !== 1 ||
    typeof record.server !== "string" ||
    typeof record.accessToken !== "string"
  )
    throw new Error("Invalid saved credential");
  return {
    version: 1,
    server: normalizeServer(record.server),
    accessToken: record.accessToken,
  };
}
export function readCredentials() {
  return serialized(async () => {
    const value = Capacitor.isNativePlatform()
      ? (await nativeVault.read()).value
      : await webCredentialVault.read();
    return value ? validate(JSON.parse(value)) : null;
  });
}
export function saveCredentials(server, accessToken) {
  return serialized(async () => {
    const value = JSON.stringify(validate({ version: 1, server, accessToken }));
    if (Capacitor.isNativePlatform()) await nativeVault.save({ value });
    else await webCredentialVault.save(value);
  });
}
export function clearCredentials() {
  return serialized(async () => {
    if (Capacitor.isNativePlatform()) await nativeVault.clear();
    else await webCredentialVault.clear();
  });
}
