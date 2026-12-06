import {
  isAddress,
  toEventSelector,
  padHex,
  type Address,
  type Hex,
} from "viem";
import {
  almostBondBps,
  catalogLane,
  curveBond,
  type BondInfo,
  type CatalogStage,
} from "./catalog-types";
import { profileFields } from "./token-profile";
import { ponsPublicClient } from "./live-pons";
import type { CatalogPage, CatalogToken } from "./catalog-types";

// Published deployment addresses in /developers/contracts and /v3/contracts.
// Some V3 entries are still labelled 'v2' by the Pons market index.
const factories = {
  v1: [
    "0xf4fc0cd27fc8ecf17e55ee4c3f7201897df3eb75",
    "0xa5aab3f0c6eeadf30ef1d3eb997108e976351feb",
    "0x0c37a24f5d23a486fa692d1500881d698b1f77a4",
  ],
  v2: [
    "0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e",
    "0x7e1eabd52ae29598e6483f72dcf1a70b14284db8",
    "0xd3c2280f23d813be8f9a6b5452753efff7799fd7",
    "0x050e5c224466e2d377a7e555e139d51268239b39",
    "0xf72c4be7c8d3071537436c37ee8f84e9f61227d1",
    "0x22e9504714c7cdfb464863d3c7df61b27b05ef79",
  ],
  v3: ["0x134216de473810945cd63d6c874e7a5c42e64ced"],
};
type Generation = keyof typeof factories;
const topics = {
  v1: toEventSelector(
    "TokenLaunched(address,address,address,address,address,uint256,uint256,uint256,uint256,uint256)",
  ),
  v2: toEventSelector(
    "TokenLaunched(address,address,address,address,uint256,uint256)",
  ),
  v3: toEventSelector(
    "TokenLaunchedInstant(address,address,address,uint256,uint256,int24)",
  ),
};
const base = "https://ponsfamily.com/api/launches";
type Row = {
  address: Address;
  name: string;
  symbol: string;
  factory: Address;
  launchedBlock: number;
  deployedBlock: number;
  createdAt: number;
  quote?: { symbol: string };
  description?: string;
  artwork?: string;
  socials?: Record<string, unknown>;
  stage?: string;
  progress?: number | null;
  pool?: string;
  poolId?: string;
  graduatedAt?: number;
};
function generation(factory: string): Generation | null {
  for (const version of ["v1", "v2", "v3"] as const)
    if (factories[version].includes(factory?.toLowerCase())) return version;
  return null;
}
export function ponsBond(r: Row): BondInfo | undefined {
  const version = generation(r.factory);
  if (version === "v3" || version === "v1")
    return { kind: "direct", at: r.createdAt ? r.createdAt * 1000 : null };
  if (version !== "v2") return undefined;
  if (r.stage === "graduated")
    return {
      kind: "graduated",
      at: r.graduatedAt ? r.graduatedAt * 1000 : null,
    };
  if (r.stage === "graduating") return { kind: "pending", progressBps: 10000 };
  if (
    r.stage === "curve" &&
    typeof r.progress === "number" &&
    r.progress >= 0 &&
    r.progress <= 1
  )
    return curveBond(Math.round(r.progress * 10000));
}
function fromRow(r: Row, hash: Hex | null = null): CatalogToken {
  return {
    route: "pons",
    bond: ponsBond(r),
    token: r.address.toLowerCase() as Address,
    name: r.name,
    symbol: r.symbol,
    ...profileFields("pons", r),
    profileCheckedAt: Date.now(),
    pair: generation(r.factory) === "v1" ? "ETH" : (r.quote?.symbol ?? null),
    createdAt: r.createdAt ? r.createdAt * 1000 : null,
    hash,
  };
}
async function fetchRow(token: Address): Promise<Row | null> {
  const res = await fetch(base + "/" + token.toLowerCase(), {
    signal: AbortSignal.timeout(6500),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw Error("Pons launch index is temporarily unavailable.");
  const row: Row = await res.json();
  return row.address?.toLowerCase() === token.toLowerCase() &&
    generation(row.factory)
    ? row
    : null;
}
export async function ponsProfile(token: Address) {
  const row = await fetchRow(token);
  if (!row) throw Error("Pons metadata is pending.");
  return profileFields("pons", row);
}
export async function ponsDeployment(token: Address) {
  const row = await fetchRow(token);
  if (!row) return null;
  return {
    factory: row.factory.toLowerCase() as Address,
    version: generation(row.factory)!,
  };
}
export async function ponsDetail(token: Address): Promise<CatalogToken | null> {
  if (!isAddress(token, { strict: false })) return null;
  const row = await fetchRow(token);
  if (!row) return null;
  const block = row.launchedBlock || row.deployedBlock;
  if (!Number.isSafeInteger(block) || block <= 0) return null;
  const at = ("0x" + block.toString(16)) as Hex;
  const [log] = await ponsPublicClient.request({
    method: "eth_getLogs",
    params: [
      {
        address: row.factory,
        fromBlock: at,
        toBlock: at,
        topics: [
          topics[generation(row.factory)!],
          padHex(token.toLowerCase() as Address, { size: 32 }),
        ],
      },
    ],
  });
  if (!log?.transactionHash || log.removed) return null;
  return fromRow(row, log.transactionHash);
}
export async function ponsPage(
  cursor: string | null,
  stage: CatalogStage = "new",
): Promise<CatalogPage> {
  if (cursor && !/^\d{1,16}(?:\.\d{1,18})?\.0x[0-9a-fA-F]{40}$/.test(cursor))
    throw Error("Invalid Pons page cursor.");
  const url = new URL(base);
  url.searchParams.set(
    "sort",
    stage === "almost" ? "progress" : stage === "bonding" ? "active" : "newest",
  );
  if (stage !== "new")
    url.searchParams.set("stage", stage === "almost" ? "curve" : "graduated");
  url.searchParams.set("limit", "40");
  if (cursor) url.searchParams.set("cursor", cursor);
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw Error("Pons launches are temporarily unavailable.");
  const data = (await response.json()) as {
    items: Row[];
    nextCursor: string | null;
  };
  if (!Array.isArray(data.items))
    throw Error("Pons returned an invalid launch page.");
  const indexed = data.items.filter(
    (r) =>
      isAddress(r.address, { strict: false }) &&
      typeof r.name === "string" &&
      typeof r.symbol === "string" &&
      generation(r.factory),
  );
  const tokens = indexed
    .map((r) => fromRow(r))
    .filter((t) => stage === "new" || catalogLane(t.bond) === stage);
  const pastCutoff =
    stage === "almost" &&
    data.items.some(
      (r) =>
        typeof r.progress === "number" && r.progress < almostBondBps / 10000,
    );
  return {
    tokens,
    next:
      !pastCutoff &&
      typeof data.nextCursor === "string" &&
      data.nextCursor !== cursor
        ? data.nextCursor
        : null,
  };
}
