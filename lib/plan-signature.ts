import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

export const algorithm = "ML-DSA-65";
const utf8 = new TextEncoder();
export const toBase64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes));
export function fromBase64(text: string, size: number) {
  if (typeof text !== "string" || text.length !== Math.ceil(size / 3) * 4)
    throw Error("Invalid approval key or signature.");
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  if (bytes.length !== size || toBase64(bytes) !== text)
    throw Error("Invalid encoding.");
  return bytes;
}
export async function digestPlan(value: unknown) {
  const canonical = JSON.stringify(value, (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((k) => [k, item[k]]),
        )
      : item,
  );
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-384", utf8.encode(canonical)),
    ),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}
export type PlanStatement = {
  origin: string;
  owner: string;
  project: string;
  revision: number;
  digest: string;
};
export function planMessage(s: PlanStatement) {
  return utf8.encode(
    JSON.stringify([
      "Elysio Studio launch plan",
      1,
      algorithm,
      s.origin,
      s.owner,
      s.project,
      s.revision,
      s.digest,
    ]),
  );
}
export function verifyApproval(
  s: PlanStatement,
  publicKey: string,
  signature: string,
) {
  try {
    return ml_dsa65.verify(
      fromBase64(signature, 3309),
      planMessage(s),
      fromBase64(publicKey, 1952),
    );
  } catch {
    return false;
  }
}
export async function enrollmentMessage(
  origin: string,
  owner: string,
  publicKey: string,
) {
  return [
    "Register my Elysio launch approval key",
    origin,
    owner,
    algorithm,
    "Public key fingerprint (SHA-384): " + (await digestPlan(publicKey)),
    "This key approves future Studio launch plans. This signature does not send funds.",
  ].join("\n");
}
