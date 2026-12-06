import { formatUnits, isAddress, type Address, type Hex } from "viem";
import type { RouteId } from "./studio";
import type { MarketData, MarketInterval } from "./token-market-types";
import { aggregateTrades, readMarketLogs } from "./token-market-logs";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 180) : null;
const num = (v: unknown): number | null =>
  (typeof v === "number" || (typeof v === "string" && v.trim() !== "")) &&
  Number.isFinite(Number(v))
    ? Number(v)
    : null;
const address = (v: unknown) =>
  typeof v === "string" && isAddress(v, { strict: false })
    ? v.toLowerCase()
    : null;
const hash = (v: unknown) =>
  typeof v === "string" && /^0x[0-9a-f]{64}$/i.test(v) ? v : null;
function units(v: unknown, decimals: unknown) {
  const d = num(decimals);
  if (
    d === null ||
    !Number.isInteger(d) ||
    d < 0 ||
    d > 255 ||
    typeof v !== "string" ||
    !/^\d{1,78}$/.test(v)
  )
    return null;
  return num(formatUnits(BigInt(v), d));
}
async function json(url: string) {
  try {
    const r = await fetch(url, {
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(6500),
    });
    if (!r.ok || !r.body) return null;
    const reader = r.body.getReader(),
      chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 880000) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}
function empty(): MarketData {
  return {
    name: null,
    symbol: null,
    priceUsd: null,
    marketCap: null,
    fdv: null,
    liquidityUsd: null,
    volume24h: null,
    change24h: null,
    buys24h: null,
    sells24h: null,
    holders: null,
    candles: [],
    candleUnit: "USD",
    trades: [],
    fees: [],
    sources: [],
    notes: [],
    asOf: Math.floor(Date.now() / 1000),
  };
}
function candle(raw: unknown, seconds: boolean): MarketData["candles"] {
  const c = obj(raw),
    t = num(c.t ?? c.time),
    o = num(c.open),
    h = num(c.high),
    l = num(c.low),
    z = num(c.close);
  if (
    t === null ||
    t <= 0 ||
    o === null ||
    h === null ||
    l === null ||
    z === null ||
    l <= 0 ||
    l > Math.min(o, z) ||
    h < Math.max(o, z)
  )
    return [];
  return [
    {
      time: Math.floor(t / (seconds ? 1 : 1000)),
      open: o,
      high: h,
      low: l,
      close: z,
    },
  ];
}
function fee(data: MarketData, label: string, pct: unknown, divisor = 1) {
  const n = num(pct);
  if (n !== null && n >= 0 && n / divisor <= 100)
    data.fees.push({
      label,
      value:
        (n / divisor).toLocaleString("en-US", { maximumFractionDigits: 5 }) +
        "%",
    });
}
async function launchpadIndex(
  d: MarketData,
  route: "montra" | "pons",
  token: string,
  interval: MarketInterval,
) {
  const montra = route === "montra",
    base = montra
      ? "https://api.montramarkets.xyz/api/tokens/" + token
      : "https://ponsfamily.com/api/launches/" + token;
  const [info, chart, feed] = await Promise.all([
    json(base),
    json(
      base +
        (montra ? "/candles?" : "?view=candles&") +
        "interval=" +
        interval +
        "&limit=120",
    ),
    json(base + (montra ? "/trades?limit=60" : "?view=trades")),
  ]);
  const i = obj(info);
  if (address(i.address) !== token) return;
  const quote = obj(i.quote),
    sym = str(quote.symbol);
  d.sources.push({
    name: montra ? "Montra market data" : "Pons market data",
    url: base,
  });
  d.name = str(i.name);
  d.symbol = str(i.symbol);
  d.candleUnit = sym ?? "Quote asset";
  d.priceUsd = num(i.priceUsd);
  d.marketCap = num(i.marketCapUsd);
  const rows = montra ? list(obj(chart).candles) : list(chart);
  if (!montra || obj(chart).interval === interval)
    d.candles = rows.flatMap((c) => candle(c, !montra));
  for (const item of list(montra ? obj(feed).trades : obj(feed).items).slice(
    0,
    60,
  )) {
    const v = obj(item),
      tx = hash(v.txHash),
      t = num(montra ? v.t : v.timestamp),
      side = montra
        ? v.isBuy === true
          ? "buy"
          : v.isBuy === false
            ? "sell"
            : null
        : v.side;
    if (!tx || !t || (side !== "buy" && side !== "sell")) continue;
    const index = montra ? num(v.logIndex) : num(str(v.id)?.split(":")[1]);
    d.trades.push({
      hash: tx,
      time: Math.floor(t / (montra ? 1000 : 1)),
      side,
      wallet: address(montra ? v.sender : v.trader),
      tokenAmount: montra ? units(v.tokenAmount, 18) : num(v.tokenAmount),
      usd: null,
      quoteAmount: montra
        ? units(v.quoteAmount, quote.decimals)
        : num(v.quoteAmount),
      quoteSymbol: sym ?? undefined,
      logIndex: index ?? undefined,
    });
  }
  if (montra) {
    d.volume24h = num(i.volume24hUsd);
    d.change24h = num(i.change24hPct);
    d.holders = num(i.holders);
    const live = obj(i.live);
    fee(d, "Current buy fee", live.buyEffectiveTotalFee, 10000);
    fee(d, "Current sell fee", live.effectiveTotalFee, 10000);
    fee(d, "Protocol fee", live.protocolFee, 10000);
    fee(d, "Creator fee", live.creatorFee, 10000);
  } else {
    fee(d, "Creator tax", i.creatorTaxBps, 100);
    if (i.protocol === "v2")
      d.fees.push({ label: "Pons v2 base fee", value: "1%" });
    const supply = num(i.totalSupply);
    if (supply !== null && d.priceUsd !== null) d.fdv = supply * d.priceUsd;
  }
}
function chooseDex(data: unknown, chain: string, token: string) {
  return list(data)
    .map(obj)
    .filter(
      (x) =>
        x.chainId === chain &&
        address(obj(x.baseToken).address) === token &&
        typeof x.pairAddress === "string" &&
        /^0x(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(x.pairAddress),
    )
    .sort(
      (a, b) =>
        (num(obj(b.liquidity).usd) ?? 0) - (num(obj(a.liquidity).usd) ?? 0),
    )[0];
}
function dexStats(d: MarketData, p: Json, chain: string) {
  d.name ??= str(obj(p.baseToken).name);
  d.symbol ??= str(obj(p.baseToken).symbol);
  d.priceUsd ??= num(p.priceUsd);
  d.marketCap ??= num(p.marketCap);
  d.fdv ??= num(p.fdv);
  d.liquidityUsd ??= num(obj(p.liquidity).usd);
  d.volume24h ??= num(obj(p.volume).h24);
  d.change24h ??= num(obj(p.priceChange).h24);
  const day = obj(obj(p.txns).h24);
  d.buys24h ??= num(day.buys);
  d.sells24h ??= num(day.sells);
  d.sources.push({
    name: "DEX Screener · pool",
    url: "https://dexscreener.com/" + chain + "/" + p.pairAddress,
  });
}
function gtBase(x: Json) {
  return obj(obj(obj(x.relationships).base_token).data).id;
}
async function indexedPool(
  d: MarketData,
  chain: string,
  token: string,
  interval: MarketInterval,
  preferred?: string,
) {
  const base = "https://api.geckoterminal.com/api/v2/networks/" + chain;
  // DEX Screener already binds its selected pool to this network and base token.
  // A separate pool-discovery rate limit must not hide independently available trades.
  const candidates = preferred
    ? []
    : list(obj(await json(base + "/tokens/" + token + "/pools")).data)
        .map(obj)
        .filter((p) => gtBase(p) === chain + "_" + token)
        .sort(
          (a, b) =>
            (num(obj(b.attributes).reserve_in_usd) ?? 0) -
            (num(obj(a.attributes).reserve_in_usd) ?? 0),
        );
  const a = obj(candidates[0]?.attributes),
    pool = preferred ?? str(a.address);
  if (!pool || !/^0x(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(pool)) return;
  d.priceUsd ??= num(a.base_token_price_usd);
  d.marketCap ??= num(a.market_cap_usd);
  d.fdv ??= num(a.fdv_usd);
  d.liquidityUsd ??= num(a.reserve_in_usd);
  d.volume24h ??= num(obj(a.volume_usd).h24);
  d.change24h ??= num(obj(a.price_change_percentage).h24);
  const txns = obj(obj(a.transactions).h24);
  d.buys24h ??= num(txns.buys);
  d.sells24h ??= num(txns.sells);
  const endpoint = base + "/pools/" + pool;
  const [chart, trades] = await Promise.all([
    d.candles.length
      ? null
      : json(
          endpoint +
            "/ohlcv/" +
            {
              "5m": "minute?aggregate=5",
              "1h": "hour?aggregate=1",
              "1d": "day?aggregate=1",
            }[interval] +
            "&currency=usd&token=base&limit=120",
        ),
    d.trades.length ? null : json(endpoint + "/trades"),
  ]);
  const hasChart = address(obj(obj(obj(chart).meta).base).address) === token;
  if (hasChart || (chart && !preferred)) {
    const rows = list(obj(obj(obj(chart).data).attributes).ohlcv_list);
    const candles = rows.flatMap((r) => {
      if (!Array.isArray(r)) return [];
      return candle(
        { time: r[0], open: r[1], high: r[2], low: r[3], close: r[4] },
        true,
      );
    });
    if (candles.length) {
      d.candles = candles;
      d.candleUnit = "USD";
    }
  }
  const oldCount = d.trades.length;
  for (const raw of list(obj(trades).data).slice(0, 60)) {
    const v = obj(obj(raw).attributes),
      tx = hash(v.tx_hash),
      t = str(v.block_timestamp),
      side =
        address(v.to_token_address) === token
          ? "buy"
          : address(v.from_token_address) === token
            ? "sell"
            : null;
    const time = t ? Date.parse(t) / 1000 : NaN;
    if (!tx || !side || !Number.isFinite(time)) continue;
    d.trades.push({
      hash: tx,
      time,
      side,
      wallet: address(v.tx_from_address),
      tokenAmount: num(
        side === "buy" ? v.to_token_amount : v.from_token_amount,
      ),
      usd: num(v.volume_in_usd),
      priceUsd: num(side === "buy" ? v.price_to_in_usd : v.price_from_in_usd),
    });
  }
  if (hasChart || candidates.length || d.trades.length > oldCount) {
    d.sources.push({
      name: "GeckoTerminal · pool",
      url: "https://www.geckoterminal.com/" + chain + "/pools/" + pool,
    });
  }
  if (!d.candles.length && d.trades.some((t) => t.priceUsd != null)) {
    const rows = d.trades.flatMap((t) =>
      t.priceUsd && t.priceUsd > 0 ? [{ ...t, rate: t.priceUsd }] : [],
    );
    aggregateTrades(d, interval, rows, "USD");
    if (d.candles.length)
      d.notes.push(
        "Chart bars use the latest available pool trades; earlier bars are unavailable.",
      );
  }
}
export async function marketData(
  route: RouteId,
  token: Address,
  interval: MarketInterval,
  launch?: Hex,
): Promise<MarketData> {
  const d = empty(),
    t = token.toLowerCase(),
    chain = {
      montra: "elysium",
      pons: "robinhood",
      bankr: "base",
      flap: "bsc",
    }[route];
  if (!address(t)) throw Error("Invalid token address.");
  const isNative = route === "montra" || route === "pons";
  const bankrMarket = "https://api.bankr.bot/discover/" + t;
  const bankrChartQuery = {
    "5m": "timeframe=minute&aggregate=5",
    "1h": "timeframe=hour&aggregate=1",
    "1d": "timeframe=day&aggregate=1",
  }[interval];
  const [dex, bankrFees, bankrDiscover, bankrChart] = await Promise.all([
    json("https://api.dexscreener.com/token-pairs/v1/" + chain + "/" + t),
    route === "bankr"
      ? json("https://api.bankr.bot/token-launches/" + t + "/fees?days=1")
      : null,
    route === "bankr" ? json(bankrMarket) : null,
    route === "bankr"
      ? json(bankrMarket + "/ohlcv?chain=base&limit=120&" + bankrChartQuery)
      : null,
    isNative ? launchpadIndex(d, route, t, interval) : null,
  ]);
  const p = chooseDex(dex, chain, t);
  if (p) dexStats(d, p, chain);
  const discovery = obj(obj(bankrDiscover).token);
  if (discovery.chain === "base" && address(discovery.tokenAddress) === t) {
    const price = num(discovery.lastPriceUsd);
    const cap = num(discovery.marketCapUsd);
    if (price !== null && price > 0) d.priceUsd ??= price;
    if (cap !== null && cap > 0) d.marketCap ??= cap;
    d.volume24h ??= num(discovery.vol24h);
    d.change24h ??= num(discovery.priceChange24h);
    d.sources.push({ name: "Bankr Discover", url: bankrMarket });
    const pool = obj(obj(bankrChart).pool),
      pair = obj(obj(bankrChart).pair);
    if (
      pool.network === "base" &&
      typeof discovery.poolId === "string" &&
      pool.address === discovery.poolId &&
      pair.baseSymbol === discovery.symbol
    ) {
      const bars = list(obj(bankrChart).ohlcv).flatMap((r) =>
        Array.isArray(r)
          ? candle(
              { time: r[0], open: r[1], high: r[2], low: r[3], close: r[4] },
              true,
            )
          : [],
      );
      if (bars.length) {
        d.candles = bars;
        d.candleUnit = "USD";
      }
    }
  }
  const bankrToken = list(obj(bankrFees).tokens)
    .map(obj)
    .find(
      (x) =>
        x.chain === "base" &&
        address(x.tokenAddress) === t &&
        (x.source === "doppler" || x.source === "bankr_v4"),
    );
  if (bankrToken) {
    if (
      discovery.chain === "base" &&
      address(discovery.tokenAddress) === t &&
      bankrToken.poolId === discovery.poolId
    )
      bankrToken.lastTradeAt = discovery.lastTradeAt;
    d.name ??= str(bankrToken.name);
    d.symbol ??= str(bankrToken.symbol);
    const share = str(bankrToken.share);
    if (share && /^\d+(\.\d+)?%$/.test(share))
      d.fees.push({ label: "Bankr recipient share of fees", value: share });
    d.sources.push({
      name: "Bankr · fee distribution",
      url: "https://api.bankr.bot/token-launches/" + t + "/fees?days=1",
    });
  }
  if (!d.candles.length || !d.trades.length || (!p && !isNative))
    await indexedPool(d, chain, t, interval, str(p?.pairAddress) ?? undefined);
  if (route === "flap" || route === "bankr") {
    await readMarketLogs(d, route, token, interval, bankrToken, launch).catch(
      () => {
        d.notes.push("The RPC could not load pool activity.");
      },
    );
  }
  if (!d.sources.length)
    d.notes.push(
      "Market providers have not returned a pool for this contract yet.",
    );
  d.candles = Array.from(new Map(d.candles.map((c) => [c.time, c])).values())
    .sort((a, b) => a.time - b.time)
    .slice(-120);
  d.trades.sort(
    (a, b) => b.time - a.time || (b.logIndex ?? 0) - (a.logIndex ?? 0),
  );
  d.trades = d.trades.slice(0, 60);
  return d;
}
