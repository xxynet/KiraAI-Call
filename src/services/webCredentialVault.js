const DATABASE = "kira-call-credentials";
const STORE = "vault";
const RECORD = "login";
const aad = new TextEncoder().encode("KiraAI.Call.credentials.v1");
let database;
function open() {
  if (!database)
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () =>
        reject(new Error("Credential database is blocked"));
    }).catch((error) => {
      database = null;
      throw error;
    });
  return database;
}
async function readRecord() {
  const db = await open();
  return new Promise((resolve, reject) => {
    const request = db
      .transaction(STORE, "readonly")
      .objectStore(STORE)
      .get(RECORD);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function writeRecord(value) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    if (value === null) store.delete(RECORD);
    else store.put(value, RECORD);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error || new Error("Credential transaction aborted"));
    transaction.onerror = () => reject(transaction.error);
  });
}
export const webCredentialVault = {
  async read() {
    const record = await readRecord();
    if (!record) return null;
    if (record.version !== 1) throw new Error("Unsupported credential record");
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: record.iv, additionalData: aad },
      record.key,
      record.encrypted,
    );
    return new TextDecoder().decode(plain);
  },
  async save(value) {
    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      key,
      new TextEncoder().encode(value),
    );
    await writeRecord({ version: 1, key, iv, encrypted });
  },
  clear: () => writeRecord(null),
};
