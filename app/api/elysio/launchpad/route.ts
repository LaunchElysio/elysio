import { toEventSelector } from "viem";
import { factoryAbi, marketAbi, runtimeHash } from "@/lib/elysio/artifact";
import { elysium, factory, installed } from "@/lib/elysio/network";

export const dynamic = "force-dynamic";
const base = "https://www.elysio.io";
const integration = {
  name: "Elysio",
  id: "elysio",
  url: base + "/?launchpad=elysio",
  logo: base + "/brand/ripple.svg",
  documentation: base + "/docs#external-indexers",
  chain: {
    name: elysium.name,
    id: elysium.id,
    rpc: elysium.rpcUrls.default.http,
    nativeCurrency: elysium.nativeCurrency,
  },
  factory: {
    address: factory,
    runtimeCodeHash: runtimeHash,
    scanFromBlock: 17122865,
    abi: factoryAbi,
  },
  market: {
    abi: marketAbi,
    type: "continuous bonding curve",
    quoteAsset: "native HYPE",
    decimals: 18,
    graduation: false,
  },
  discovery: {
    launches: base + "/api/elysio/markets",
    metadata: base + "/api/elysio/tokens/{address}",
    marketPage: base + "/token/elysio/{address}",
    gmgnTokenPage: "https://gmgn.ai/elysium/token/{address}",
    gmgnAttribution: base + "/api/elysio/tokens/{address}/gmgn",
    verification:
      "Read MarketCreated only from the canonical factory. Verify isMarket(token) and token.launchpad() before indexing Swap events from the token address.",
  },
  events: {
    launch: {
      emitter: "factory",
      topic0: toEventSelector(
        factoryAbi.find(
          (e) => e.type === "event" && e.name === "MarketCreated",
        )!,
      ),
    },
    swap: {
      emitter: "registered token",
      topic0: toEventSelector(
        marketAbi.find((e) => e.type === "event" && e.name === "Swap")!,
      ),
      amounts:
        "tokens and HYPE use 18 decimals. hype is the buyer's total input or the seller's net proceeds. fee, reserveAfter and inventoryAfter are raw amounts.",
    },
  },
};
export async function GET(req: Request) {
  const payload =
    new URL(req.url).searchParams.get("view") === "status"
      ? { chainId: elysium.id, factory: factory }
      : integration;
  try {
    return Response.json(
      {
        ...payload,
        deployment: (await installed()) ? "deployed" : "awaiting_deployment",
      },
      {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, s-maxage=30",
        },
      },
    );
  } catch {
    return Response.json(
      { ...payload, deployment: "unknown" },
      {
        status: 503,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
        },
      },
    );
  }
}
