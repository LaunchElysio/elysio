import type { RouteId } from "./studio";
import { mainnets, type LabelResult } from "./mainnet";

const aliases: Record<RouteId | "elysio", string[]> = {
  elysio: ["elysio"],
  montra: ["montra", "montramarkets"],
  pons: ["pons", "ponsv2", "ponsfamily"],
  bankr: ["bankr"],
  flap: ["flap", "flapsh"],
};
const textField = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 160) : null;
export async function gmgnLabel(
  route: RouteId | "elysio",
  token: string,
  key: string,
): Promise<LabelResult> {
  const chain = route === "elysio" ? "elysium" : mainnets[route].chain;
  const q = new URLSearchParams({
    chain,
    address: token,
    timestamp: String(Math.floor(Date.now() / 1000)),
    client_id: crypto.randomUUID(),
  });
  const res = await fetch("https://openapi.gmgn.ai/v1/token/info?" + q, {
    headers: { "X-APIKEY": key, Accept: "application/json" },
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  const envelope = (await res.json().catch(() => null)) as {
    code?: number;
    data?: {
      address?: string;
      chain?: string;
      launchpad_platform?: unknown;
      launchpad?: unknown;
    };
  } | null;
  if (
    res.status === 401 ||
    res.status === 403 ||
    envelope?.code === 401 ||
    envelope?.code === 403
  )
    throw Error(
      "GMGN denied access. Check the API key and market data permission.",
    );
  if (res.status === 429 || envelope?.code === 429)
    throw Error("GMGN's rate limit has been reached. Try again later.");
  if (!res.ok || envelope?.code !== 0)
    throw Error("GMGN did not return verifiable token data.");
  const data = envelope.data;
  if (
    !data?.address ||
    data.address.toLowerCase() !== token.toLowerCase() ||
    (data.chain && data.chain !== chain)
  )
    throw Error("GMGN did not return the requested token on this network.");
  const label = textField(data.launchpad_platform),
    platformId = textField(data.launchpad);
  const normal = label?.toLowerCase().replace(/[.\s_-]+/g, "");
  return {
    state: !normal
      ? "unlabeled"
      : aliases[route].includes(normal)
        ? "matched"
        : "different",
    label,
    platformId,
    checked: Date.now(),
    token,
  };
}
