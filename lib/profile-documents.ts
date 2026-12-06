import { parseAbi, type Address } from "viem";
import { marketClient } from "./market-rpc";
import { bankrLegacyProfile } from "./catalog-bankr";
import { flapCardProfile } from "./catalog-flap";
import { montraProfile } from "./catalog-montra";
import { ponsProfile } from "./catalog-pons";
import {
  ipfsPath,
  profileFields,
  recordOf,
  socialLinks,
  type TokenProfile,
} from "./token-profile";
import type { RouteId } from "./studio";

const uriAbi = parseAbi([
  "function tokenURI() view returns (string)",
  "function metadataUri() view returns (string)",
  "function metaURI() view returns (string)",
]);
const maxBytes = 350000;
const trustedHosts = new Set([
  "blossom.primal.net",
  "r2a.primal.net",
  "arweave.net",
  "cdn.bankr.bot",
  "storage.bankr.bot",
  "ipfs.filebase.io",
  "gateway.pinata.cloud",
  "flap.mypinata.cloud",
]);
function trustedHost(url: URL) {
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    trustedHosts.has(url.hostname)
  );
}
async function readJson(url: string) {
  const options = {
    redirect: "manual" as const,
    signal: AbortSignal.timeout(6500),
  };
  let res = await fetch(url, options);
  const location = res.headers.get("location");
  if (res.status >= 300 && res.status < 400 && location) {
    const dest = new URL(location, url);
    if (!trustedHost(dest)) throw Error("Unsupported metadata redirect.");
    res = await fetch(dest.href, options);
  }
  if (
    !res.ok ||
    !res.body ||
    Number(res.headers.get("content-length")) > maxBytes
  )
    throw Error("Metadata unavailable.");
  const reader = res.body.getReader(),
    decoder = new TextDecoder();
  let size = 0,
    text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw Error("Metadata is too large.");
    }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}
async function documentAt(route: "bankr" | "flap", ref: string) {
  const path = ipfsPath(ref);
  if (path) {
    const origins =
      route === "flap"
        ? ["https://flap.mypinata.cloud", "https://ipfs.filebase.io"]
        : ["https://ipfs.filebase.io", "https://gateway.pinata.cloud"];
    for (const origin of origins) {
      try {
        return await readJson(origin + "/ipfs/" + path);
      } catch {
        /* Try the other gateway for this CID. */
      }
    }
    throw Error("IPFS metadata is unavailable.");
  }
  if (
    ref.length <= maxBytes * 2 &&
    /^data:application\/json(?:;(?:utf-?8|charset=utf-?8|base64))?,/i.test(ref)
  ) {
    const index = ref.indexOf(","),
      payload = ref.slice(index + 1);
    const text = /;base64,/i.test(ref.slice(0, index + 1))
      ? new TextDecoder().decode(
          Uint8Array.from(atob(payload), (c) => c.charCodeAt(0)),
        )
      : payload.trimStart()[0] === "{"
        ? payload
        : decodeURIComponent(payload);
    if (text.length > maxBytes) throw Error("Metadata is too large.");
    return JSON.parse(text);
  }
  if (ref.startsWith("ar://") && /^ar:\/\/[A-Za-z0-9_-]{43}$/.test(ref))
    return readJson("https://arweave.net/" + ref.slice(5));
  // Only read public asset gateways. External social and website URLs are for the browser.
  const url = new URL(ref);
  if (trustedHost(url)) return readJson(url.href);
  throw Error("This metadata host is unsupported.");
}
export async function fetchTokenProfile(
  route: RouteId,
  token: Address,
  ref: string,
): Promise<TokenProfile> {
  if (route === "montra") return montraProfile(token);
  if (route === "pons") return ponsProfile(token);
  if (route === "flap") {
    try {
      if (!ref)
        ref = await marketClient("flap").readContract({
          address: token,
          abi: uriAbi,
          functionName: "metaURI",
        });
      return profileFields(route, await documentAt(route, ref));
    } catch {
      return flapCardProfile(token);
    }
  }
  let legacy: Awaited<ReturnType<typeof bankrLegacyProfile>> = null;
  if (!ref) {
    const client = marketClient("bankr");
    // Doppler uses tokenURI. Some SDK generations also expose metadataUri.
    for (const functionName of ["tokenURI", "metadataUri"] as const) {
      try {
        ref = await client.readContract({
          address: token,
          abi: uriAbi,
          functionName,
        });
      } catch {
        continue;
      }
      if (ref) break;
    }
    if (!ref) {
      legacy = await bankrLegacyProfile(token);
      ref = legacy?.ref || "";
    }
  }
  if (!ref) {
    if (legacy) return legacy;
    throw Error("Bankr metadata is not yet available.");
  }
  const meta = recordOf(await documentAt("bankr", ref));
  const fields = profileFields("bankr", meta);
  return {
    ...fields,
    logo: fields.logo || legacy?.logo || "",
    description: fields.description || legacy?.description || "",
    socials: socialLinks(fields.socials, legacy?.socials),
  };
}
