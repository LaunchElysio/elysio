import {
  erc20Abi,
  decodeAbiParameters,
  decodeEventLog,
  isAddress,
  keccak256,
  parseAbiParameters,
  parseAbiItem,
  stringToHex,
  toEventSelector,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { profileFields, imageUrl, ipfsPath } from "./token-profile";
import { marketClient } from "./market-rpc";
import { almostBondBps, curveBond, type BondInfo } from "./catalog-types";
import { flapPortal, flapDirectPortal, portalAbi } from "./flap-abi";
import type { CatalogPage, CatalogToken } from "./catalog-types";

// https://docs.flap.sh/en/flap/v2/developers/deployed-contract-addresses
const curveEvent = parseAbiItem(
  "event TokenCreated(uint256 ts,address creator,uint256 nonce,address token,string name,string symbol,string meta)",
);
const directEvent = parseAbiItem(
  "event FlapDirectLaunched(address token,uint8 kind,address creator,bytes32 schemaId,bytes data)",
);
const directSchema = keccak256(
  stringToHex("DirectLaunchV2(DirectLaunchV2Data)"),
);
const directData = parseAbiParameters(
  "(uint256 nonce,uint256 ts,uint8 tokenVersion,address quoteToken,uint8 migratorType,uint256 initialPriceWad,string name,string symbol,string meta,address pool,uint256 totalSupply,uint8 antiSniperMode,uint16 maxBuyBps)",
);
const addresses = [flapPortal.toLowerCase(), flapDirectPortal.toLowerCase()];
const topics = [toEventSelector(curveEvent), toEventSelector(directEvent)];
const creationFilters = addresses.map((address, i) => ({
  address,
  topic: topics[i],
}));
type Filters = typeof creationFilters;
// Verified deployment of the bonding Portal (BSC tx 0x9f6935c97b662a10a8c4ea725e172e8a13fd37beb9fe76a9100ee97619639d00).
const firstBlock = 39_980_228;
const pageSize = 24;
const rpcUrl = "https://bsc-rpc.publicnode.com";
const archive = "https://portal.sqd.dev/datasets/binance-mainnet";

type EventLog = {
  address: string;
  topics: [Hex, ...Hex[]];
  data: Hex;
  transactionHash: Hex;
  logIndex: number | string;
  blockNumber: number | string;
  removed?: boolean;
  timestamp?: number;
};

async function post(url: string, body: unknown) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
    redirect: "manual",
  });
  if (!r.ok)
    throw Error("BNB Chain launch history is temporarily unavailable.");
  return r;
}
async function rpc<T>(
  method: string,
  params: unknown[],
  endpoint = rpcUrl,
): Promise<T> {
  const r = await post(endpoint, { jsonrpc: "2.0", id: 1, method, params });
  const body = (await r.json()) as { result?: T; error?: unknown };
  if (body.error || body.result == null)
    throw Error("The BNB Chain RPC could not read launch history.");
  return body.result;
}
async function finalizedHeight() {
  try {
    const latest = Number(await rpc<string>("eth_blockNumber", []));
    if (Number.isSafeInteger(latest) && latest >= firstBlock + 64)
      return latest - 64;
  } catch {
    /* The archive publishes its own finalized BSC height. */
  }
  const r = await fetch(archive + "/finalized-head", {
    signal: AbortSignal.timeout(4000),
  });
  const body = r.ok ? ((await r.json()) as { number?: number }) : null;
  if (
    !body?.number ||
    !Number.isSafeInteger(body.number) ||
    body.number < firstBlock
  )
    throw Error("BNB Chain height is temporarily unavailable.");
  return body.number;
}

async function archiveLogs(
  from: number,
  to: number,
  filters: Filters,
  stageScan = false,
): Promise<EventLog[]> {
  const logs: EventLog[] = [];
  let start = from;
  // A stream response can end at a worker boundary. Cover every block before advancing the cursor.
  for (let attempt = 0; attempt < 5 && start <= to; attempt++) {
    const r = await post(archive + "/stream", {
      type: "evm",
      fromBlock: start,
      toBlock: to,
      fields: {
        block: { number: true, ...(stageScan ? { timestamp: true } : {}) },
        log: {
          logIndex: true,
          address: !stageScan || filters.length > 1,
          data: true,
          topics: !stageScan || filters.length > 1,
          transactionHash: !stageScan || filters.length > 1,
        },
      },
      logs: filters.map((f) => ({ address: [f.address], topic0: [f.topic] })),
    });
    const text = await r.text();
    let last = start - 1;
    for (const line of text.trim().split("\n").filter(Boolean)) {
      const block = JSON.parse(line) as {
        header: { number: number; timestamp?: number };
        logs?: EventLog[];
      };
      const number = block.header.number;
      if (!Number.isSafeInteger(number) || number <= last || number > to)
        throw Error("Incomplete BNB Chain archive response.");
      for (const log of block.logs ?? [])
        logs.push({
          ...log,
          blockNumber: number,
          timestamp: block.header.timestamp,
        });
      last = number;
    }
    if (last < start) break;
    start = last + 1;
  }
  if (start <= to)
    throw Error(
      "The BNB Chain archive could not finish this page. Please retry.",
    );
  return logs;
}
async function windowLogs(
  from: number,
  to: number,
  filters = creationFilters,
): Promise<EventLog[]> {
  const filter = {
    address: [...new Set(filters.map((f) => f.address))],
    topics: [filters.map((f) => f.topic)],
    fromBlock: "0x" + from.toString(16),
    toBlock: "0x" + to.toString(16),
  };
  for (const url of [rpcUrl, "https://bsc.rpc.sentio.xyz"]) {
    try {
      const logs = await rpc<EventLog[]>("eth_getLogs", [filter], url);
      if (Array.isArray(logs)) return logs;
    } catch {
      /* Public nodes impose different historical windows. */
    }
  }
  try {
    const logs = await rpc<EventLog[]>(
      "eth_getLogs",
      [filter],
      "https://56.rpc.thirdweb.com",
    );
    if (Array.isArray(logs)) return logs;
  } catch {
    /* The SQD archive can serve a historical range independently of the RPCs. */
  }
  return archiveLogs(from, to, filters);
}

function launch(log: EventLog): CatalogToken | null {
  if (log.removed || !/^0x[0-9a-f]{64}$/i.test(log.transactionHash))
    return null;
  const address = log.address.toLowerCase();
  let token: Address,
    ts: bigint,
    name: string,
    symbol: string,
    meta: string,
    pair: string | null = null;
  if (address === addresses[0] && log.topics[0] === topics[0]) {
    ({ token, ts, name, symbol, meta } = decodeEventLog({
      abi: [curveEvent],
      data: log.data,
      topics: log.topics,
    }).args);
  } else if (address === addresses[1] && log.topics[0] === topics[1]) {
    const { args } = decodeEventLog({
      abi: [directEvent],
      data: log.data,
      topics: log.topics,
    });
    if (args.kind !== 0 || args.schemaId !== directSchema) return null;
    const [data] = decodeAbiParameters(directData, args.data);
    token = args.token;
    ({ ts, name, symbol, meta } = data);
    if (data.quoteToken === zeroAddress) pair = "BNB";
  } else return null;
  if (!isAddress(token) || token === zeroAddress) return null;
  const createdAt = Number(ts) * 1000;
  return {
    route: "flap",
    token,
    ...(address === addresses[1]
      ? { bond: { kind: "direct" as const, at: createdAt } }
      : {}),
    profileRef: ipfsPath(meta),
    name: name.slice(0, 180),
    symbol: symbol.slice(0, 40),
    createdAt: Number.isSafeInteger(createdAt) ? createdAt : null,
    hash: log.transactionHash,
    pair,
    logo: "",
    description: "",
  };
}

// Older bonding-curve launches can be days apart. A monotonic Portal nonce can
// locate the nearest creation without scanning thousands of empty log windows.
// Only apply this shortcut when the independent Pool Launch Portal did not yet exist.
async function earlierWindow(end: number): Promise<number> {
  const url = "https://56.rpc.thirdweb.com";
  const at = (block: number) => "0x" + block.toString(16);
  const nonce = async (block: number) => {
    const value = await rpc<string>(
      "eth_call",
      [{ to: addresses[0], data: "0xaffed0e0" }, at(block)],
      url,
    );
    if (!/^0x[0-9a-f]{64}$/i.test(value))
      throw Error("Archive nonce unavailable.");
    return BigInt(value);
  };
  if ((await rpc<string>("eth_getCode", [addresses[1], at(end)], url)) !== "0x")
    return end;
  let lo = Math.max(firstBlock, end - 1_000_000),
    hi = end;
  const [current, initial] = await Promise.all([nonce(hi), nonce(lo)]);
  if (initial > current) return end;
  if (initial === current) return lo;
  while (hi - lo > 800) {
    const mid = Math.floor((hi + lo) / 2),
      value = await nonce(mid);
    if (value < initial || value > current) return end;
    if (value === current) hi = mid;
    else lo = mid;
  }
  return hi;
}
async function flapCreations(cursor: string | null): Promise<CatalogPage> {
  const parts = cursor?.match(/^(\d{1,10})(?:\.(\d{1,8}))?$/);
  if (cursor && !parts) throw Error("Invalid Flap page cursor.");
  const ceiling = parts ? Number(parts[1]) : await finalizedHeight();
  const beforeIndex = parts?.[2] ? Number(parts[2]) : Infinity;
  if (ceiling < firstBlock) return { tokens: [], next: null };
  let end = ceiling;
  const tokens: CatalogToken[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const span = 900;
    const from = Math.max(end - span + 1, firstBlock);
    const logs = (await windowLogs(from, end))
      .filter(
        (l) =>
          Number(l.blockNumber) !== ceiling || Number(l.logIndex) < beforeIndex,
      )
      .sort(
        (a, b) =>
          Number(b.blockNumber) - Number(a.blockNumber) ||
          Number(b.logIndex) - Number(a.logIndex),
      );
    for (const log of logs) {
      const row = launch(log);
      if (!row) continue;
      tokens.push(row);
      if (tokens.length === pageSize)
        return {
          tokens,
          next: Number(log.blockNumber) + "." + Number(log.logIndex),
        };
    }
    if (from === firstBlock) return { tokens, next: null };
    end = from - 1;
    if (tokens.length) break;
    if (attempt === 0) end = await earlierWindow(end).catch(() => end);
  }
  return { tokens, next: String(end) };
}

export async function flapCurveBonds(
  tokens: Address[],
): Promise<(BondInfo | undefined)[]> {
  if (!tokens.length) return [];
  const states = await stageRpc.multicall({
    multicallAddress,
    contracts: tokens.map((token) => ({
      address: flapPortal,
      abi: portalAbi,
      functionName: "getTokenV8Safe" as const,
      args: [token] as const,
    })),
  });
  return states.map(({ result: state }) => {
    if (state?.status === 1)
      return curveBond(Number(state.progress / 10n ** 14n));
    if (state?.status === 4 && state.pool !== zeroAddress)
      return { kind: "graduated", at: null };
  });
}

export async function flapPage(cursor: string | null): Promise<CatalogPage> {
  const page = await flapCreations(cursor);
  const curves = page.tokens.filter((t) => !t.bond);
  const states = await flapCurveBonds(curves.map((t) => t.token));
  curves.forEach((token, i) => {
    token.bond = states[i];
  });
  return page;
}

type FlapCard = {
  address: string;
  createdAt: number;
  image?: string;
  description?: string;
  metadata?: Record<string, unknown>;
  quoteToken?: string;
  quoteTokenMetadata?: { symbol?: string };
};
function findCard(value: unknown, address: string): FlapCard | null {
  if (!value || typeof value !== "object") return null;
  const obj = value as { coin?: FlapCard };
  if (
    typeof obj.coin?.address === "string" &&
    obj.coin.address.toLowerCase() === address &&
    Number.isSafeInteger(obj.coin.createdAt)
  )
    return obj.coin;
  for (const item of Object.values(obj)) {
    const card = findCard(item, address);
    if (card) return card;
  }
  return null;
}
// The official token page supplies the launch time as a hint. Only the matching Portal log below grants market identity.
async function flapCard(address: string) {
  const r = await fetch("https://flap.sh/bnb/" + address, {
    signal: AbortSignal.timeout(6500),
    redirect: "manual",
  });
  if (r.status === 404) return null;
  if (!r.ok) throw Error("Flap's token index is temporarily unavailable.");
  const text = await r.text();
  for (const frame of text.matchAll(
    /<script>self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)<\/script>/g,
  )) {
    const payload = JSON.parse(frame[1]) as string;
    for (const line of payload.split("\n")) {
      if (!line.includes('"coin":{')) continue;
      let row: unknown;
      try {
        row = JSON.parse(line.substring(line.indexOf(":") + 1));
      } catch {
        continue;
      }
      const card = findCard(row, address);
      if (card) return card;
    }
  }
  return null;
}
export async function flapCardProfile(token: Address) {
  const card = await flapCard(token.toLowerCase());
  if (!card) throw Error("Flap metadata is pending.");
  const fields = profileFields("flap", card.metadata);
  return {
    ...fields,
    logo: imageUrl(card.image, "flap") || fields.logo,
    description: card.description || fields.description,
  };
}
export async function flapDetail(token: Address): Promise<CatalogToken | null> {
  const address = token.toLowerCase();
  if (!isAddress(address) || address === zeroAddress) return null;
  const code = await rpc<string>("eth_getCode", [address, "latest"]);
  if (code === "0x") return null;
  const card = await flapCard(address);
  if (!card) {
    // A newly created token can precede the frontend index. Consult the chain independently.
    const recent = await finalizedHeight();
    const logs = await windowLogs(Math.max(firstBlock, recent - 1800), recent);
    const match = logs
      .map(launch)
      .find((row) => row?.token.toLowerCase() === address);
    if (match) return match;
    // Both documented getters reject unknown contracts. Never treat a provider failure as a definite negative.
    for (const [portal, selector] of [
      [addresses[0], "getTokenV8Safe(address)"],
      [addresses[1], "getLaunchToken(address)"],
    ] as const) {
      const call =
        keccak256(stringToHex(selector)).slice(0, 10) +
        address.slice(2).padStart(64, "0");
      const response = await post(rpcUrl, {
        jsonrpc: "2.0",
        id: 1,
        method: "eth_call",
        params: [{ to: portal, data: call }, "latest"],
      });
      const body = (await response.json()) as {
        result?: string;
        error?: { message?: string; data?: string };
      };
      if (body.result && body.result !== "0x")
        throw Error(
          "Flap has registered this token. Its creation event is still being indexed.",
        );
      const missingSelector = selector.startsWith("getTokenV8")
        ? "0xde6137d1"
        : "0x9bb6bf4a";
      if (
        typeof body.error?.data !== "string" ||
        !body.error.data.startsWith(missingSelector)
      )
        throw Error("BNB Chain could not verify the token's launch.");
    }
    return null;
  }
  const response = await fetch(
    "https://coins.llama.fi/block/bsc/" + card.createdAt,
    { signal: AbortSignal.timeout(4500) },
  );
  if (!response.ok)
    throw Error("BNB Chain block lookup is temporarily unavailable.");
  const block = (await response.json()) as { height: number };
  if (!Number.isSafeInteger(block.height) || block.height < firstBlock)
    throw Error("The Flap launch block is unavailable.");
  const head = await finalizedHeight();
  if (block.height > head)
    throw Error("The Flap launch is awaiting block confirmation.");
  const logs = await windowLogs(
    Math.max(firstBlock, block.height - 32),
    Math.min(head, block.height + 32),
  );
  for (const log of logs) {
    const row = launch(log);
    if (row?.token.toLowerCase() === address) {
      const fields = profileFields("flap", card.metadata);
      Object.assign(row, fields, {
        logo: imageUrl(card.image, "flap") || fields.logo,
        description: card.description || fields.description,
        profileCheckedAt: Date.now(),
      });
      if (card.quoteToken === zeroAddress) row.pair = "BNB";
      else if (typeof card.quoteTokenMetadata?.symbol === "string")
        row.pair = card.quoteTokenMetadata.symbol.slice(0, 40);
      return row;
    }
  }
  throw Error(
    "The launch entry could not yet be matched to its BNB Chain receipt.",
  );
}

const progressEvent = parseAbiItem(
  "event FlapTokenProgressChanged(address token,uint256 newProgress)",
);
const graduationEvent = parseAbiItem(
  "event LaunchedToDEX(address token,address pool,uint256 amount,uint256 eth)",
);
const progressTopic = toEventSelector(progressEvent);
const graduationTopic = toEventSelector(graduationEvent);
const stageRpc = marketClient("flap");
const multicallAddress = "0xca11bde05977b3631167028862be2a173976ca11";

async function flapStageWindow(
  stage: "almost" | "bonding",
  cursor: string | null,
): Promise<CatalogPage> {
  if (cursor && !/^\d{1,10}(?:\.\d{1,8})?$/.test(cursor))
    throw Error("Invalid Flap stage cursor.");
  let high: number;
  if (cursor) high = Number(cursor.split(".")[0]);
  else {
    try {
      const response = await fetch(archive + "/finalized-head", {
        signal: AbortSignal.timeout(4500),
      });
      if (!response.ok) throw Error();
      high = ((await response.json()) as { number: number }).number;
    } catch {
      high = await finalizedHeight();
    }
  }
  if (!Number.isSafeInteger(high) || high < firstBlock)
    return { tokens: [], next: null };
  const before = cursor?.includes(".")
    ? Number(cursor.split(".")[1])
    : Infinity;
  const near = stage === "almost";
  const filters = [
    { address: addresses[0], topic: near ? progressTopic : graduationTopic },
  ];
  const from = Math.max(firstBlock, high - (near ? 5999 : 9999));
  const logs = near
    ? await archiveLogs(from, high, filters, true).catch(() =>
        windowLogs(from, high, filters),
      )
    : await windowLogs(from, high, filters);
  type Candidate = { token: Address; at: number | null };
  const candidates = new Map<string, Candidate>();
  let next: string | null = from > firstBlock ? String(from - 1) : null;
  for (const log of logs.sort(
    (a, b) =>
      Number(b.blockNumber) - Number(a.blockNumber) ||
      Number(b.logIndex) - Number(a.logIndex),
  )) {
    if (Number(log.blockNumber) === high && Number(log.logIndex) >= before)
      continue;
    let at = log.timestamp ? log.timestamp * 1000 : null;
    let candidate: Candidate;
    if (near) {
      const [token, value] = decodeAbiParameters(
        parseAbiParameters("address,uint256"),
        log.data,
      );
      if (value < BigInt(almostBondBps) * 10n ** 14n) continue;
      candidate = { token, at };
    } else {
      const [token, pool] = decodeAbiParameters(
        parseAbiParameters("address,address,uint256,uint256"),
        log.data,
      );
      if (pool === zeroAddress) continue;
      if (!at) {
        const block = await rpc<{ timestamp: string }>("eth_getBlockByNumber", [
          "0x" + Number(log.blockNumber).toString(16),
          false,
        ]).catch(() => null);
        if (block?.timestamp) at = Number(block.timestamp) * 1000;
      }
      candidate = { token, at };
    }
    const key = candidate.token.toLowerCase();
    if (!candidates.has(key)) candidates.set(key, candidate);
    if (candidates.size >= 24) {
      next = Number(log.blockNumber) + "." + Number(log.logIndex);
      break;
    }
  }
  const curves = [...candidates.values()];
  const tokens: CatalogToken[] = [];
  if (!curves.length) return { tokens, next };
  const [names, symbols, states] = await Promise.all([
    stageRpc.multicall({
      multicallAddress,
      contracts: curves.map((c) => ({
        address: c.token,
        abi: erc20Abi,
        functionName: "name" as const,
      })),
    }),
    stageRpc.multicall({
      multicallAddress,
      contracts: curves.map((c) => ({
        address: c.token,
        abi: erc20Abi,
        functionName: "symbol" as const,
      })),
    }),
    near
      ? stageRpc.multicall({
          multicallAddress,
          contracts: curves.map((c) => ({
            address: flapPortal,
            abi: portalAbi,
            functionName: "getTokenV8Safe" as const,
            args: [c.token] as const,
          })),
        })
      : [],
  ]);
  if (near && states.every((r) => r.status === "failure"))
    throw Error("Flap curve progress is unavailable.");
  for (const [i, c] of curves.entries()) {
    const state = states[i]?.result;
    const bps = state ? Number(state.progress / 10n ** 14n) : null;
    if (
      near &&
      (state?.status !== 1 ||
        bps === null ||
        bps < almostBondBps ||
        bps > 10000)
    )
      continue;
    tokens.push({
      route: "flap",
      token: c.token,
      name: names[i].result || c.token,
      symbol: symbols[i].result || "—",
      createdAt: null,
      hash: null,
      description: "",
      logo: "",
      pair: null,
      bond: near ? curveBond(bps!) : { kind: "graduated", at: c.at },
    });
  }
  return { tokens, next };
}

export async function flapStages(
  stage: "almost" | "bonding",
  cursor: string | null,
): Promise<CatalogPage> {
  let page = await flapStageWindow(stage, cursor);
  // Migrations are sparse. Start at the nearest occupied window when opening a lane.
  const extraWindows = stage === "bonding" ? 11 : 2;
  for (
    let i = 0;
    !cursor && !page.tokens.length && page.next && i < extraWindows;
    i++
  ) {
    page = await flapStageWindow(stage, page.next);
  }
  return page;
}
