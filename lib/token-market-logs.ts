import {
  erc20Abi,
  formatUnits,
  isAddress,
  parseAbi,
  parseAbiItem,
  parseEventLogs,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { marketClient } from "./market-rpc";
import { bankrBlockAt } from "./catalog-bankr";
import { flapPortal, flapDirectPortal, flapDirectStateAbi } from "./flap-abi";
import { recentV2Swaps } from "./v2-pool-trades";
import { portalAbi } from "./flap-abi";
import type { MarketData, MarketInterval } from "./token-market-types";

type Window = { fromBlock: bigint; toBlock: bigint };
async function scanHistory<T>(
  rpc: PublicClient,
  head: bigint,
  span: number,
  launch: Hex | undefined,
  read: (w: Window) => Promise<T[]>,
) {
  const window = (end: bigint, n: number): Window => ({
    fromBlock: end >= BigInt(n) ? end - BigInt(n - 1) : 0n,
    toBlock: end,
  });
  let actual = span;
  let rows = await read(window(head, span)).catch(() => null);
  if (rows === null) {
    actual = 90;
    rows = await read(window(head, actual)).catch(() => null);
  }
  const latest = rows !== null;
  if (rows?.length || !launch)
    return {
      rows: rows ?? [],
      coverage: latest
        ? "the most recent " + actual.toLocaleString("en-US") + " blocks"
        : "",
      launchOnly: false,
    };
  const receipt = await rpc
    .getTransactionReceipt({ hash: launch })
    .catch(() => null);
  if (!receipt || receipt.status !== "success")
    return {
      rows: [],
      coverage: latest
        ? "the most recent " + actual.toLocaleString("en-US") + " blocks"
        : "",
      launchOnly: false,
    };
  const opening: T[] = [];
  let covered = 0;
  // Small public-node windows also cover launches whose first trade arrives a few minutes later.
  for (let page = 0; page < 3 && !opening.length; page++) {
    const fromBlock = receipt.blockNumber + BigInt(page * 90);
    if (fromBlock > head) break;
    const toBlock = fromBlock + 89n < head ? fromBlock + 89n : head;
    const part = await read({ fromBlock, toBlock }).catch(() => null);
    if (part === null) break;
    opening.push(...part);
    covered += Number(toBlock - fromBlock + 1n);
  }
  return {
    rows: opening,
    coverage: covered
      ? "the opening " + covered + " blocks"
      : "the verified launch transaction",
    launchOnly: true,
  };
}
const transfer = parseAbiItem(
  "event Transfer(address indexed from,address indexed to,uint256 value)",
);
const curveTrades = parseAbi([
  "event TokenBought(uint256 ts,address token,address buyer,uint256 amount,uint256 eth,uint256 fee,uint256 postPrice)",
  "event TokenSold(uint256 ts,address token,address seller,uint256 amount,uint256 eth,uint256 fee,uint256 postPrice)",
]);
const v4Swap = parseAbiItem(
  "event Swap(bytes32 indexed id,address indexed sender,int128 amount0,int128 amount1,uint160 sqrtPriceX96,uint128 liquidity,int24 tick,uint24 fee)",
);
const slotAbi = parseAbi([
  "function getSlot0(bytes32 poolId) view returns(uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)",
]);
const manager = "0x498581ff718922c3f8e6a244956af099b2652b2b";
const stateView = "0xa3c0c9b65bad0b08107aa264b0f3db444b867a71";
type ObservedTrade = MarketData["trades"][number] & { rate: number };
const qabs = (n: bigint) => (n < 0n ? -n : n);
function quantities(n: bigint, decimals: number) {
  return Number(formatUnits(qabs(n), decimals));
}
function same(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase();
}
async function asset(client: PublicClient, address: Address) {
  if (address === zeroAddress) return { symbol: "BNB", decimals: 18 };
  const [symbol, decimals] = await Promise.all([
    client.readContract({ address, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
  ]);
  return { symbol: symbol.slice(0, 32), decimals };
}
export function aggregateTrades(
  d: MarketData,
  interval: MarketInterval,
  rows: ObservedTrade[],
  symbol: string,
) {
  if (!d.trades.length) d.trades = rows.map(({ rate, ...trade }) => trade);
  if (d.candles.length || !rows.length) return;
  const step = { "5m": 300, "1h": 3600, "1d": 86400 }[interval],
    buckets = new Map<number, MarketData["candles"][number]>();
  rows.sort((a, b) => a.time - b.time || (a.logIndex ?? 0) - (b.logIndex ?? 0));
  for (const row of rows) {
    if (!(row.rate > 0) || !Number.isFinite(row.rate)) continue;
    const t = Math.floor(row.time / step) * step,
      bar = buckets.get(t);
    if (bar) {
      bar.high = Math.max(bar.high, row.rate);
      bar.low = Math.min(bar.low, row.rate);
      bar.close = row.rate;
    } else
      buckets.set(t, {
        time: t,
        open: row.rate,
        close: row.rate,
        low: row.rate,
        high: row.rate,
      });
  }
  d.candles = Array.from(buckets.values());
  d.candleUnit = symbol;
}
async function quotePrice(
  d: MarketData,
  chain: "base" | "bsc",
  quote: Address,
) {
  const q =
    quote === zeroAddress && chain === "bsc"
      ? "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c"
      : quote.toLowerCase();
  const url =
    "https://api.geckoterminal.com/api/v2/simple/networks/" +
    chain +
    "/token_price/" +
    q;
  try {
    const r = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4500),
      redirect: "manual",
    });
    if (!r.ok) return null;
    const v = (await r.json()) as {
      data?: { attributes?: { token_prices?: Record<string, string> } };
    };
    const usd = Number(v.data?.attributes?.token_prices?.[q]);
    if (!Number.isFinite(usd) || usd <= 0) return null;
    d.sources.push({ name: "GeckoTerminal · quote asset price", url });
    return usd;
  } catch {
    return null;
  }
}
const pairAbi = parseAbi([
  "function token0() view returns(address)",
  "function token1() view returns(address)",
  "function getReserves() view returns(uint112 reserve0,uint112 reserve1,uint32 timestamp)",
]);
async function directHistory(
  d: MarketData,
  bsc: PublicClient,
  token: Address,
  interval: MarketInterval,
) {
  const state = await bsc.readContract({
    address: flapDirectPortal,
    abi: flapDirectStateAbi,
    functionName: "getLaunchToken",
    args: [token],
  });
  if (
    state.kind !== 0 ||
    state.status !== 4 ||
    state.poolType !== 0 ||
    state.pool === zeroAddress
  )
    return;
  const pool = state.pool;
  const [t0, t1, reserves, buyTax, sellTax] = await Promise.all([
    bsc.readContract({ address: pool, abi: pairAbi, functionName: "token0" }),
    bsc.readContract({ address: pool, abi: pairAbi, functionName: "token1" }),
    bsc.readContract({
      address: pool,
      abi: pairAbi,
      functionName: "getReserves",
    }),
    bsc
      .readContract({
        address: token,
        abi: flapDirectStateAbi,
        functionName: "buyTaxRate",
      })
      .catch(() => null),
    bsc
      .readContract({
        address: token,
        abi: flapDirectStateAbi,
        functionName: "sellTaxRate",
      })
      .catch(() => null),
  ]);
  const first = same(t0, token),
    quote = first ? t1 : t0;
  if (
    !same(first ? t0 : t1, token) ||
    !same(
      quote,
      state.quoteTokenAddress === zeroAddress
        ? "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c"
        : state.quoteTokenAddress,
    )
  )
    return;
  d.sources.push({
    name: "Flap · direct V2 pool",
    url: "https://bscscan.com/address/" + pool,
  });
  if (buyTax !== null)
    d.fees.push({ label: "Token buy tax", value: Number(buyTax) / 100 + "%" });
  if (sellTax !== null)
    d.fees.push({
      label: "Token sell tax",
      value: Number(sellTax) / 100 + "%",
    });
  const q = await asset(bsc, state.quoteTokenAddress);
  // Flap DirectLaunchV2 tokens have 18 decimals.
  const tokenReserve = quantities(first ? reserves[0] : reserves[1], 18),
    quoteReserve = quantities(first ? reserves[1] : reserves[0], q.decimals);
  if (
    (d.priceUsd === null || d.liquidityUsd === null) &&
    tokenReserve > 0 &&
    quoteReserve > 0
  ) {
    const usd = await quotePrice(d, "bsc", quote);
    if (usd !== null) {
      d.priceUsd ??= (usd * quoteReserve) / tokenReserve;
      d.liquidityUsd ??= 2 * usd * quoteReserve;
      d.fdv ??= d.priceUsd * quantities(state.totalSupply, 18);
      d.marketCap ??= d.priceUsd * quantities(state.circulatingSupply, 18);
    }
  }
  if (d.trades.length && d.candles.length) return;
  const rows = await recentV2Swaps(pool, first, 18, q.decimals, q.symbol, bsc);
  if (rows.length) {
    aggregateTrades(d, interval, rows, q.symbol);
    d.notes.push(
      "Flap direct-pool activity includes sampled recent swaps. Wallets are transaction signers.",
    );
    d.sources.push({
      name: "BNB Chain · indexed V2 swaps",
      url: "https://bscscan.com/address/" + pool + "#events",
    });
  }
}
async function flapHistory(
  d: MarketData,
  token: Address,
  interval: MarketInterval,
  launch?: Hex,
) {
  const bsc = marketClient("flap");
  const state = await bsc
    .readContract({
      address: flapPortal,
      abi: portalAbi,
      functionName: "getTokenV8Safe",
      args: [token],
    })
    .catch(() => null);
  if (!state?.status) return directHistory(d, bsc, token, interval);
  for (const [label, value] of [
    ["Token buy tax", state.buyTaxRate],
    ["Token sell tax", state.sellTaxRate],
  ] as const)
    d.fees.push({ label, value: Number(value) / 100 + "%" });
  d.sources.push({
    name: "Flap Portal · BNB Chain",
    url: "https://bscscan.com/address/" + flapPortal,
  });
  if (!d.name || !d.symbol) {
    const [name, symbol] = await Promise.all([
      bsc
        .readContract({ address: token, abi: erc20Abi, functionName: "name" })
        .catch(() => null),
      bsc
        .readContract({ address: token, abi: erc20Abi, functionName: "symbol" })
        .catch(() => null),
    ]);
    d.name ??= name?.slice(0, 180) ?? null;
    d.symbol ??= symbol?.slice(0, 32) ?? null;
  }
  if (state.status !== 1) return;
  if (d.priceUsd === null) {
    const usd = await quotePrice(d, "bsc", state.quoteTokenAddress);
    if (usd !== null && state.price > 0n) {
      d.priceUsd = usd * quantities(state.price, 18);
      d.marketCap ??= d.priceUsd * quantities(state.circulatingSupply, 18);
      const supply = await bsc
        .readContract({
          address: token,
          abi: erc20Abi,
          functionName: "totalSupply",
        })
        .catch(() => null);
      if (supply !== null) d.fdv ??= d.priceUsd * quantities(supply, 18);
    }
  }
  if (d.trades.length && d.candles.length) return;
  const [quote, head] = await Promise.all([
    asset(bsc, state.quoteTokenAddress),
    bsc.getBlockNumber(),
  ]);
  const history = await scanHistory(bsc, head, 5000, launch, async (range) => {
    const filter = { address: token, event: transfer, ...range };
    const result = await Promise.all([
      bsc.getLogs({ ...filter, args: { from: flapPortal } }),
      bsc.getLogs({ ...filter, args: { to: flapPortal } }),
    ]);
    return result
      .flat()
      .sort(
        (a, b) =>
          Number(b.blockNumber - a.blockNumber) || b.logIndex - a.logIndex,
      );
  });
  const ids = Array.from(
    new Set(history.rows.map((l) => l.transactionHash)),
  ).slice(0, 8);
  if (history.launchOnly && launch && ids.length < 8 && !ids.includes(launch))
    ids.push(launch);
  const receipts = await Promise.all(
    ids.map((hash) => bsc.getTransactionReceipt({ hash }).catch(() => null)),
  );
  const rows: ObservedTrade[] = [];
  for (const receipt of receipts) {
    if (!receipt || receipt.status !== "success") continue;
    const logs = parseEventLogs({
      abi: curveTrades,
      logs: receipt.logs.filter((l) => same(l.address, flapPortal)),
    });
    for (const l of logs) {
      if (!same(l.args.token, token)) continue;
      const tokenAmount = quantities(l.args.amount, 18),
        quoteAmount = quantities(l.args.eth, quote.decimals);
      if (!tokenAmount) continue;
      rows.push({
        hash: receipt.transactionHash,
        logIndex: l.logIndex,
        time: Number(l.args.ts),
        side: l.eventName === "TokenBought" ? "buy" : "sell",
        wallet: l.eventName === "TokenBought" ? l.args.buyer : l.args.seller,
        tokenAmount,
        quoteAmount,
        quoteSymbol: quote.symbol,
        usd: null,
        rate: quoteAmount / tokenAmount,
      });
    }
  }
  aggregateTrades(d, interval, rows, quote.symbol);
  if (history.coverage)
    d.notes.push(
      "Flap Portal feed covers up to 8 transactions from " +
        history.coverage +
        ".",
    );
  else d.notes.push("BSC RPC history is unavailable.");
}
async function baseHistory(
  d: MarketData,
  token: Address,
  interval: MarketInterval,
  info: Record<string, unknown>,
  launch?: Hex,
) {
  const base = marketClient("bankr");
  const id = info.poolId,
    quoteAddress = info.numeraire,
    token0 = info.tokenIsToken0;
  if (
    typeof id !== "string" ||
    !/^0x[0-9a-f]{64}$/i.test(id) ||
    typeof quoteAddress !== "string" ||
    !isAddress(quoteAddress, { strict: false }) ||
    typeof token0 !== "boolean"
  )
    return;
  const [quote, td, slot, head] = await Promise.all([
    asset(base, quoteAddress),
    base.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "decimals",
    }),
    base.readContract({
      address: stateView,
      abi: slotAbi,
      functionName: "getSlot0",
      args: [id as Hex],
    }),
    base.getBlockNumber(),
  ]);
  if (slot[0] === 0n) return;
  d.fees.push({
    label: "Uniswap v4 pool LP fee",
    value: Number(slot[3]) / 10000 + "%",
  });
  d.sources.push({
    name: "Uniswap v4 · Base",
    url: "https://basescan.org/address/" + manager,
  });
  if (d.priceUsd === null) {
    const usd = await quotePrice(d, "base", quoteAddress);
    const ratio = (Number(slot[0]) / 2 ** 96) ** 2;
    const price =
      usd === null
        ? null
        : (token0 ? ratio : 1 / ratio) * 10 ** (td - quote.decimals) * usd;
    if (price !== null && price > 0 && Number.isFinite(price)) {
      d.priceUsd = price;
      const supply = await base
        .readContract({
          address: token,
          abi: erc20Abi,
          functionName: "totalSupply",
        })
        .catch(() => null);
      if (supply !== null) d.fdv ??= price * quantities(supply, td);
    }
  }
  if (d.trades.length && d.candles.length) return;
  const read = (range: Window) =>
    base.getLogs({
      address: manager,
      event: v4Swap,
      args: { id: id as Hex },
      strict: true,
      ...range,
    });
  const tradeTime =
    typeof info.lastTradeAt === "string" ? Date.parse(info.lastTradeAt) : NaN;
  const block = Number.isFinite(tradeTime)
    ? await bankrBlockAt(tradeTime).catch(() => null)
    : null;
  // The official index's last trade guides a bounded RPC query. Show only actual
  // Swap events for this pool. A bankr_v4 token can go days between trades.
  const anchor = block !== null && block + 30n < head ? block + 30n : head;
  const history = await scanHistory(base, anchor, 2500, launch, read);
  if (
    block !== null &&
    anchor !== head &&
    !history.launchOnly &&
    history.rows.length
  )
    history.coverage = "the blocks around Bankr’s last indexed swap";
  const recent = history.rows.slice(-8);
  const heights = Array.from(new Set(recent.map((l) => l.blockNumber))),
    hashes = Array.from(new Set(recent.map((l) => l.transactionHash)));
  const [blocks, receipts] = await Promise.all([
    Promise.all(
      heights.map((blockNumber) =>
        base.getBlock({ blockNumber }).catch(() => null),
      ),
    ),
    Promise.all(
      hashes.map((hash) =>
        base.getTransactionReceipt({ hash }).catch(() => null),
      ),
    ),
  ]);
  const times = new Map(
      blocks
        .filter((b) => b !== null)
        .map((b) => [b.number, Number(b.timestamp)]),
    ),
    byTx = new Map(
      receipts.filter((r) => r !== null).map((r) => [r.transactionHash, r]),
    );
  const rows: ObservedTrade[] = [];
  for (const l of recent) {
    const delta = token0 ? l.args.amount0 : l.args.amount1,
      q = token0 ? l.args.amount1 : l.args.amount0;
    const side = delta > 0n ? "buy" : "sell",
      amount = quantities(delta, td),
      quoteAmount = quantities(q, quote.decimals),
      time = times.get(l.blockNumber);
    if (!time || !amount || !quoteAmount || delta * q >= 0n) continue;
    const receipt = byTx.get(l.transactionHash);
    // A router or bundler can submit a user's order. Attribute a wallet only when its actual token transfer agrees with the swap.
    const matched =
      receipt &&
      parseEventLogs({
        abi: [transfer],
        logs: receipt.logs.filter((x) => same(x.address, token)),
      }).some(
        (x) =>
          x.args.value === qabs(delta) &&
          same(side === "buy" ? x.args.to : x.args.from, receipt.from),
      );
    rows.push({
      hash: l.transactionHash,
      logIndex: l.logIndex,
      time,
      side,
      wallet: matched ? receipt.from : null,
      tokenAmount: amount,
      quoteAmount,
      quoteSymbol: quote.symbol,
      usd: null,
      rate: quoteAmount / amount,
    });
  }
  aggregateTrades(d, interval, rows, quote.symbol);
  if (history.coverage)
    d.notes.push(
      "Base feed covers up to 8 swaps from " +
        history.coverage +
        ". A trader address is shown when it matches the token transfer.",
    );
  else d.notes.push("Base RPC history is unavailable.");
}
export async function readMarketLogs(
  d: MarketData,
  route: "bankr" | "flap",
  token: Address,
  interval: MarketInterval,
  index?: Record<string, unknown>,
  launch?: Hex,
) {
  if (route === "flap") return flapHistory(d, token, interval, launch);
  if (index) return baseHistory(d, token, interval, index, launch);
}
