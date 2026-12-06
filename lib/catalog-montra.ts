import {
  createPublicClient,
  decodeFunctionResult,
  toHex,
  http,
  erc20Abi,
  fallback,
  isAddress,
  parseAbiItem,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import type { CatalogPage, CatalogToken } from "./catalog-types";
import { catalogLane, curveBond, type BondInfo } from "./catalog-types";
import { imageUrl, profileFields, type TokenProfile } from "./token-profile";
import { rpc } from "./montra";

// The official API caps numbered pages at 100. Walk the factory's immutable
// (L2 block, log index) history so older launches remain reachable.
const factory = "0x38d3ef3a06d18fa3286fb5deafe611be725fcd15";
const firstBlock = 637960n;
// Read via the chain operator first; signing still uses Montra's transaction RPC.
const readRpcs = ["https://rpc.elysium.kinetiq.xyz", rpc];
const client = createPublicClient({
  transport: fallback(
    readRpcs.map((url) => http(url, { timeout: 4000, retryCount: 0 })),
    { retryCount: 0 },
  ),
});
const launched = parseAbiItem(
  "event TokenLaunched(address indexed token,address indexed creator,bytes32 indexed poolId,uint256 configId,address quote,bool quoteIsCurrency0,uint256 supply,int24 startTick,address feeRecipient,bool feeLocked,uint256 firstBuyIn,uint256 firstBuyOut)",
);
const api = "https://api.montramarkets.xyz/api/tokens";
type Card = {
  address: string;
  name: string;
  symbol: string;
  imageUrl?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  launchTx: string;
  launchBlock: number;
  launchedAt: number;
  quote?: { symbol: string };
  pool?: { graduationTicks?: number; graduatedBlock?: number | null };
  graduation?: {
    stage: string;
    progressBps: number;
    graduatedAt?: number;
  };
};
async function card(token: Address): Promise<Card | null> {
  const r = await fetch(api + "/" + token.toLowerCase(), {
    signal: AbortSignal.timeout(6500),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw Error("Montra's token index is temporarily unavailable.");
  const row: Card = await r.json();
  return row.address?.toLowerCase() === token.toLowerCase() &&
    typeof row.name === "string" &&
    typeof row.symbol === "string"
    ? row
    : null;
}
function montraFields(row: Card): TokenProfile {
  const fields = profileFields("montra", row.metadata);
  return {
    ...fields,
    logo: imageUrl(row.imageUrl, "montra") || fields.logo,
    description: row.description || fields.description,
  };
}
export async function montraProfile(token: Address) {
  const row = await card(token);
  if (!row) throw Error("Montra metadata is pending.");
  return montraFields(row);
}
export function montraBond(row: Card): BondInfo | undefined {
  const g = row.graduation;
  if (!g) return undefined;
  if (g.stage === "graduated") {
    if (g.graduatedAt || row.pool?.graduatedBlock)
      return { kind: "graduated", at: g.graduatedAt || null };
    if (row.pool?.graduationTicks === 0)
      return { kind: "direct", at: row.launchedAt || null };
    return undefined;
  }
  if (g.stage === "new" || g.stage === "graduating")
    return curveBond(g.progressBps);
}
function fromCard(row: Card, hash: Hex | null): CatalogToken {
  return {
    route: "montra",
    bond: montraBond(row),
    token: row.address.toLowerCase() as Address,
    name: row.name,
    symbol: row.symbol,
    ...montraFields(row),
    ...(row.metadata ? { profileCheckedAt: Date.now() } : {}),
    pair: row.quote?.symbol ?? null,
    createdAt: row.launchedAt || null,
    hash,
  };
}
export async function montraDetail(
  token: Address,
): Promise<CatalogToken | null> {
  if (!isAddress(token, { strict: false })) return null;
  const row = await card(token);
  if (!row || !Number.isSafeInteger(row.launchBlock)) return null;
  const block = BigInt(row.launchBlock);
  const [log] = await client.getLogs({
    address: factory,
    event: launched,
    args: { token },
    fromBlock: block,
    toBlock: block,
    strict: true,
  });
  if (!log || log.transactionHash.toLowerCase() !== row.launchTx?.toLowerCase())
    return null;
  return fromCard(row, log.transactionHash);
}
type LaunchLog = {
  blockNumber: bigint;
  logIndex: number;
  transactionHash: Hex;
  args: { token: Address; quote: Address };
};
async function newestCards(): Promise<Card[]> {
  const r = await fetch(api + "?sort=new&limit=48", {
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw Error("Montra's launch index is temporarily unavailable.");
  const response = (await r.json()) as { tokens: Card[] };
  if (!Array.isArray(response.tokens))
    throw Error("Montra returned an invalid launch page.");
  return response.tokens.filter(
    (row) =>
      isAddress(row.address, { strict: false }) &&
      typeof row.name === "string" &&
      typeof row.symbol === "string",
  );
}
// At most 48 reads in one documented 50-call RPC batch for twelve tokens.
// One unindexed asset or a missing ERC-20 string must not discard other launches.
async function archiveMetadata(
  logs: LaunchLog[],
): Promise<Map<string, CatalogToken>> {
  const records = new Map<string, CatalogToken>();
  if (!logs.length) return records;
  type Request = {
    jsonrpc: "2.0";
    id: number;
    method: string;
    params: unknown[];
  };
  const requests: Request[] = [],
    ids = new Map<string, number>();
  function read(tag: string, method: string, params: unknown[]) {
    if (ids.has(tag)) return;
    const id = requests.length + 1;
    ids.set(tag, id);
    requests.push({ jsonrpc: "2.0", id, method, params });
  }
  for (const {
    args: { token, quote },
    blockNumber,
  } of logs) {
    read("name:" + token, "eth_call", [
      { to: token, data: "0x06fdde03" },
      "latest",
    ]);
    read("symbol:" + token, "eth_call", [
      { to: token, data: "0x95d89b41" },
      "latest",
    ]);
    if (quote !== zeroAddress)
      read("symbol:" + quote, "eth_call", [
        { to: quote, data: "0x95d89b41" },
        "latest",
      ]);
    read("time:" + blockNumber, "eth_getBlockByNumber", [
      toHex(blockNumber),
      false,
    ]);
  }
  const values = new Map<number, unknown>();
  for (const url of readRpcs) {
    const pending = requests.filter((request) => !values.has(request.id));
    if (!pending.length) break;
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pending),
        signal: AbortSignal.timeout(4500),
      });
      if (!r.ok) continue;
      const rows = (await r.json()) as { id: number; result?: unknown }[];
      if (!Array.isArray(rows) || !rows.some((row) => row.result !== undefined))
        continue;
      for (const row of rows)
        if (row.result != null && row.result !== "0x")
          values.set(row.id, row.result);
    } catch {
      /* Try the other mainnet reader before using the contract address. */
    }
  }
  function text(key: "symbol" | "name", address: Address) {
    const data = values.get(ids.get(key + ":" + address) ?? 0);
    if (typeof data !== "string" || !data.startsWith("0x")) return "";
    try {
      return decodeFunctionResult({
        abi: erc20Abi,
        functionName: key,
        data: data as Hex,
      });
    } catch {
      return "";
    }
  }
  for (const log of logs) {
    const { token, quote } = log.args;
    const block = values.get(ids.get("time:" + log.blockNumber) ?? 0) as
      { timestamp?: string } | undefined;
    const timestamp = block?.timestamp ? Number(block.timestamp) * 1000 : null;
    records.set(token.toLowerCase(), {
      route: "montra",
      token,
      name: text("name", token) || token,
      symbol: text("symbol", token) || token.slice(0, 8) + "…",
      hash: log.transactionHash,
      description: "",
      logo: "",
      createdAt:
        timestamp && Number.isSafeInteger(timestamp) ? timestamp : null,
      pair: quote === zeroAddress ? "HYPE" : text("symbol", quote) || null,
    });
  }
  // Some shared RPCs partially rate-limit a batch. Ask the native index only
  // for missing identities, in small groups, without rejecting the whole page.
  const incomplete = [...records.values()].filter(
    (row) => row.name === row.token || row.symbol.endsWith("…"),
  );
  for (let i = 0; i < incomplete.length; i += 3) {
    await Promise.all(
      incomplete.slice(i, i + 3).map(async (row) => {
        const info = await card(row.token).catch(() => null);
        if (info)
          records.set(row.token.toLowerCase(), fromCard(info, row.hash));
      }),
    );
  }
  return records;
}
async function logWindow(high: bigint, span: bigint) {
  const low = high - firstBlock < span ? firstBlock : high - span;
  const logs = await client.getLogs({
    address: factory,
    event: launched,
    fromBlock: low,
    toBlock: high,
    strict: true,
  });
  return { logs, low };
}
async function resolveBoundary(cursor: string | null) {
  const excluded = new Set<string>();
  if (!cursor)
    return {
      high: await client.getBlockNumber(),
      before: Number.MAX_SAFE_INTEGER,
      excluded,
    };
  if (cursor.startsWith("after:")) {
    const addresses = cursor.slice(6).split(",");
    if (
      !addresses.length ||
      addresses.length > 48 ||
      addresses.some((address) => !isAddress(address, { strict: false }))
    )
      throw Error("Invalid Montra page cursor.");
    for (const address of addresses) excluded.add(address.toLowerCase());
    const row = await card(addresses[0] as Address);
    if (!row?.launchBlock)
      throw Error("Montra could not locate this page boundary.");
    return {
      high: BigInt(row.launchBlock),
      before: Number.MAX_SAFE_INTEGER,
      excluded,
    };
  }
  if (!/^\d{1,12}:\d{1,10}$/.test(cursor))
    throw Error("Invalid Montra page cursor.");
  const [height, index] = cursor.split(":");
  return { high: BigInt(height), before: Number(index), excluded };
}
export async function montraPage(cursor: string | null): Promise<CatalogPage> {
  if (!cursor) {
    // The first page needs only one request to the native index. Include the
    // entire boundary timestamp so switching to immutable log order loses no ties.
    const cards = await newestCards().catch(() => null);
    if (cards) {
      if (cards.length <= 12)
        return { tokens: cards.map((row) => fromCard(row, null)), next: null };
      const cutoff = cards[11].launchedAt;
      const index = cards.findIndex(
        (row, i) => i >= 12 && row.launchedAt !== cutoff,
      );
      if (index >= 12) {
        const head = cards.slice(0, index);
        const boundary = head
          .filter((row) => row.launchedAt === cutoff)
          .map((row) => row.address.toLowerCase());
        return {
          tokens: head.map((row) => fromCard(row, null)),
          next: "after:" + boundary.join(","),
        };
      }
    }
  }
  const { high, before, excluded } = await resolveBoundary(cursor);
  if (high < firstBlock) return { tokens: [], next: null };
  const { logs, low } = await logWindow(high, 2047n).catch(() =>
    logWindow(high, 511n),
  );
  const rows = logs
    .filter(
      (l) =>
        (l.blockNumber < high || l.logIndex < before) &&
        !excluded.has(l.args.token.toLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(b.blockNumber - a.blockNumber) || b.logIndex - a.logIndex,
    );
  const page = rows.slice(0, 12),
    metadata = await archiveMetadata(page);
  const tokens = page.map((log) => metadata.get(log.args.token.toLowerCase())!);
  const last = page.at(-1),
    next =
      last && page.length < rows.length
        ? last.blockNumber + ":" + last.logIndex
        : low > firstBlock
          ? low - 1n + ":2147483647"
          : null;
  return { tokens, next };
}

export async function montraStages(
  stage: "almost" | "bonding",
  cursor: string | null,
): Promise<CatalogPage> {
  if (cursor && !/^(?:[1-9]\d?|100)$/.test(cursor))
    throw Error("Invalid Montra stage cursor.");
  const near = stage === "almost";
  const query = new URLSearchParams({
    stage: near ? "graduating" : "graduated",
    sort: near ? "progress" : "graduated",
    limit: "24",
    page: cursor || "1",
  });
  const response = await fetch(api + "?" + query, {
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw Error("Montra stages are temporarily unavailable.");
  const data = (await response.json()) as {
    tokens: Card[];
    page: number;
    pages: number;
  };
  if (!Array.isArray(data.tokens) || data.page !== Number(cursor || 1))
    throw Error("Invalid Montra stage page.");
  const tokens: CatalogToken[] = [];
  for (const row of data.tokens) {
    if (
      !isAddress(row.address, { strict: false }) ||
      typeof row.name !== "string" ||
      typeof row.symbol !== "string"
    )
      continue;
    const token = fromCard(row, null);
    if (catalogLane(token.bond) === stage) tokens.push(token);
  }
  return {
    tokens,
    next: data.page < Math.min(100, data.pages) ? String(data.page + 1) : null,
  };
}
