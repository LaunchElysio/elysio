import { requestOrigin } from "@/lib/request-origin";
import { getAddress, isAddress, verifyMessage, type Hex } from "viem";
import { createSiweMessage } from "viem/siwe";
import {
  addChallenge,
  takeChallenge,
  startSession,
  endSession,
  findProfile,
  type WalletProfile,
} from "./wallet-db";
import { mainnets } from "./mainnet";
import { marketClient } from "./market-rpc";
import { ponsPublicClient } from "./live-pons";
import type { RouteId } from "./studio";

export type { WalletProfile } from "./wallet-db";
type Cookie = "lintas_session" | "lintas_challenge";
const nonceAge = 300,
  sessionAge = 7 * 86400;
const random = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
async function digest(value: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
function cookieValue(req: Request, name: Cookie) {
  return (
    req.headers
      .get("cookie")
      ?.split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(name + "="))
      ?.slice(name.length + 1) ?? ""
  );
}
function setCookie(req: Request, name: Cookie, value: string, age: number) {
  return (
    name +
    "=" +
    value +
    "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" +
    age +
    (requestOrigin(req).protocol === "https:" ? "; Secure" : "")
  );
}
async function cookieDigest(req: Request, name: Cookie) {
  const val = cookieValue(req, name);
  return /^[a-f0-9]{64}$/.test(val) ? digest(val) : "";
}
export async function sessionProfile(
  req: Request,
): Promise<WalletProfile | null> {
  const key = await cookieDigest(req, "lintas_session");
  if (!key) return null;
  return findProfile(key, requestOrigin(req).origin);
}
export async function makeChallenge(
  req: Request,
  address: string,
  chain: number,
) {
  if (
    !isAddress(address, { strict: false }) ||
    !Number.isSafeInteger(chain) ||
    chain < 1
  )
    throw Error("Invalid wallet or network.");
  const url = requestOrigin(req),
    key = random(),
    now = Date.now(),
    expires = now + nonceAge * 1000;
  const message = createSiweMessage({
    address: getAddress(address.toLowerCase()),
    domain: url.host,
    uri: url.origin + "/profile",
    chainId: chain,
    nonce: random(),
    version: "1",
    statement: "Sign in to your Elysio wallet profile.",
    issuedAt: new Date(now),
    expirationTime: new Date(expires),
  });
  await addChallenge(
    await digest(key),
    await cookieDigest(req, "lintas_challenge"),
    address.toLowerCase(),
    chain,
    message,
    url.origin,
    expires,
  );
  return { message, cookie: setCookie(req, "lintas_challenge", key, nonceAge) };
}
export async function verifyWalletMessage(address: `0x${string}`, chain: number, message: string, signature: Hex) {
  const params = { address, message, signature };
  let valid = await verifyMessage(params).catch(() => false);
  const eoa = valid;
  if (!valid) {
    const route = (Object.keys(mainnets) as RouteId[]).find(
      (id) => mainnets[id].id === chain,
    );
    if (route) {
      const client = route === "pons" ? ponsPublicClient : marketClient(route);
      const code = await client.getCode({ address });
      if (code && code !== "0x")
        valid = await client.verifyMessage(params).catch(() => false);
    }
  }
  return { valid, eoa };
}
export async function verifyChallenge(req: Request, signature: Hex) {
  const origin = requestOrigin(req).origin,
    key = await cookieDigest(req, "lintas_challenge");
  if (!key) return null;
  const row = await takeChallenge(key, origin);
  if (!row) return null;
  const { valid, eoa } = await verifyWalletMessage(row.address, row.chain, row.message, signature);
  if (!valid || Date.now() >= row.expires) return null;
  const session = random();
  const profile = await startSession(
    await digest(session),
    await cookieDigest(req, "lintas_session"),
    eoa ? row.address : "eip155:" + row.chain + ":" + row.address,
    origin,
    Date.now() + sessionAge * 1000,
  );
  return {
    profile,
    cookies: [
      setCookie(req, "lintas_session", session, sessionAge),
      setCookie(req, "lintas_challenge", "", 0),
    ],
  };
}
export async function logOut(req: Request) {
  await endSession(
    await cookieDigest(req, "lintas_session"),
    await cookieDigest(req, "lintas_challenge"),
  );
  return [
    setCookie(req, "lintas_session", "", 0),
    setCookie(req, "lintas_challenge", "", 0),
  ];
}
export async function walletOwner(req: Request) {
  const profile = await sessionProfile(req);
  return profile ? "wallet:" + profile.id : null;
}
