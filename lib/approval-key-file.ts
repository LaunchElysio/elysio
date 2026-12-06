import { fromBase64, toBase64 } from "./plan-signature";

const format = "elysio-approval-key-v1";
const iterations = 600_000;
async function wrappingKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations, salt },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function createKeyFile(password: string) {
  if (password.length < 12)
    throw Error("Use a passphrase of at least 12 characters.");
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const seed = crypto.getRandomValues(new Uint8Array(32));
  try {
    const wrapped = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      await wrappingKey(password, salt),
      seed,
    );
    return {
      format,
      salt: toBase64(salt),
      iv: toBase64(iv),
      ciphertext: toBase64(new Uint8Array(wrapped)),
    };
  } finally {
    seed.fill(0);
  }
}
export async function openKeyFile(text: string, password: string) {
  try {
    if (text.length > 1024) throw Error();
    const file = JSON.parse(text);
    if (file.format !== format) throw Error();
    const salt = fromBase64(file.salt, 16),
      iv = fromBase64(file.iv, 12),
      data = fromBase64(file.ciphertext, 48);
    return new Uint8Array(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv },
        await wrappingKey(password, salt),
        data,
      ),
    );
  } catch {
    throw Error("Check your Elysio approval key file and passphrase.");
  }
}
