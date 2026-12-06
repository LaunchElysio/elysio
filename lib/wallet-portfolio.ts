import {
  erc20Abi,
  formatUnits,
  isAddress,
  type Address,
  type PublicClient,
} from "viem";
import { db } from "./site-db";
import { marketClient } from "./market-rpc";
import { ponsPublicClient } from "./live-pons";
import { mainnets } from "./mainnet";
import type { RouteId } from "./studio";
import { recordOf, imageUrl } from "./token-profile";
import type { PortfolioPage } from "./portfolio-types";

export function walletReader(route: RouteId): PublicClient {
  return route === "pons"
    ? (ponsPublicClient as PublicClient)
    : marketClient(route);
}
const int = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const arr = (v: unknown) => (Array.isArray(v) ? v.map(recordOf) : []);
const addr = (v: unknown) =>
  typeof v === "string" && isAddress(v, { strict: false })
    ? v.toLowerCase()
    : "";
const hash = (v: unknown) =>
  typeof v === "string" && /^0x[0-9a-f]{64}$/i.test(v) ? v : null;
function units(v: unknown, decimals: unknown) {
  if (
    typeof v !== "string" ||
    !/^\d{1,100}$/.test(v) ||
    typeof decimals !== "number" ||
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 255
  )
    return null;
  return formatUnits(BigInt(v), decimals);
}
async function json(url: string) {
  const r = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(6500),
    redirect: "manual",
  });
  if (!r.ok) throw Error("Source unavailable.");
  return await r.json();
}
function note(out: PortfolioPage, text: string) {
  if (!out.notes.includes(text)) out.notes.push(text);
}
async function montra(
  wallet: string,
  cursor: string | null,
  out: PortfolioPage,
) {
  const base = "https://api.montramarkets.xyz/api/wallets/" + wallet;
  const page = Number(cursor || 1);
  const [assets, trades] = await Promise.allSettled([
    json(base + "/holdings?limit=50&page=" + page),
    cursor ? Promise.resolve(null) : json(base + "/trades"),
  ]);
  if (
    assets.status === "fulfilled" &&
    Array.isArray(recordOf(assets.value).holdings)
  ) {
    const data = recordOf(assets.value);
    for (const r of arr(data.holdings)) {
      const token = addr(r.address),
        amount = units(r.balance, 18);
      if (token && amount && amount !== "0")
        out.holdings.push({
          token,
          name: str(r.name),
          symbol: str(r.symbol),
          amount,
          usd: int(r.valueUsd),
          logo: imageUrl(r.imageUrl, "montra"),
          market: true,
        });
    }
    out.next = page < (int(data.pages) ?? page) ? String(page + 1) : null;
  } else note(out, "Montra holdings are temporarily unavailable.");
  if (!cursor) {
    const data = trades.status === "fulfilled" ? recordOf(trades.value) : {};
    if (!Array.isArray(data.trades))
      note(out, "Montra trade history is temporarily unavailable.");
    for (const r of arr(data.trades)) {
      const token = addr(r.token);
      if (token && typeof r.isBuy === "boolean")
        out.activity.push({
          token,
          symbol: str(r.symbol),
          side: r.isBuy ? "Buy" : "Sell",
          amount: units(r.tokenAmount, 18),
          hash: hash(r.txHash),
          at: int(r.t),
          market: true,
        });
    }
  }
}
async function pons(wallet: string, out: PortfolioPage) {
  const data = recordOf(
    await json(
      "https://ponsfamily.com/api/profile/" + wallet + "?view=positions",
    ),
  );
  if (
    addr(data.address) !== wallet ||
    data.available !== true ||
    !Array.isArray(data.items)
  )
    throw Error("Pons is indexing this address.");
  if (data.pending === true)
    note(out, "Pons is still indexing activity for this wallet.");
  for (const r of arr(data.items)) {
    const token = addr(r.token);
    if (!token) continue;
    const symbol = str(r.symbol),
      amount = int(r.amountTokens);
    if (amount !== null && amount > 0 && r.state === "open")
      out.holdings.push({
        token,
        name: str(r.name),
        symbol,
        amount: String(amount),
        usd: int(r.valueUsd),
        market: true,
      });
    for (const [key, side] of [
      ["buys", "Buy"],
      ["sells", "Sell"],
    ] as const) {
      const count = int(r[key]);
      if (!count || count < 1) continue;
      const times =
        side === "Buy" && Array.isArray(r.buyTimes)
          ? r.buyTimes.filter(
              (x): x is number => typeof x === "number" && Number.isFinite(x),
            )
          : [];
      out.activity.push({
        token,
        symbol,
        side,
        count,
        amount: null,
        hash: null,
        at: times.length ? Math.max(...times.slice(-500)) * 1000 : null,
        market: true,
      });
    }
  }
}
const multicallAddress = "0xca11bde05977b3631167028862be2a173976ca11";
async function catalogBalances(
  route: RouteId,
  wallet: Address,
  cursor: string | null,
  out: PortfolioPage,
) {
  const limit = 64;
  const { results } = await db()
    .prepare(
      "SELECT token,name,symbol,logo FROM launch_catalog WHERE route=? AND token>? ORDER BY token LIMIT ?",
    )
    .bind(route, cursor ?? "", limit + 1)
    .all<{ token: Address; name: string; symbol: string; logo: string }>();
  const candidates = results.slice(0, limit);
  if (!candidates.length) return;
  const client = walletReader(route);
  const balances = await client.multicall({
    multicallAddress,
    contracts: candidates.map((t) => ({
      address: t.token,
      abi: erc20Abi,
      functionName: "balanceOf" as const,
      args: [wallet] as const,
    })),
  });
  if (balances.some((b) => b.status !== "success"))
    note(out, "Some token contracts could not return a balance.");
  const held = candidates.flatMap((t, i) => {
    const raw = balances[i].result;
    return typeof raw === "bigint" && raw > 0n ? [{ ...t, raw }] : [];
  });
  if (held.length) {
    const decimals = await client.multicall({
      multicallAddress,
      contracts: held.map((t) => ({
        address: t.token,
        abi: erc20Abi,
        functionName: "decimals" as const,
      })),
    });
    for (const [i, t] of held.entries()) {
      const dec = decimals[i].result;
      if (typeof dec !== "number") {
        note(out, "Token decimals are unavailable for some assets.");
        continue;
      }
      out.holdings.push({
        token: t.token,
        name: t.name,
        symbol: t.symbol,
        logo: t.logo,
        amount: formatUnits(t.raw, dec),
        usd: null,
        market: true,
      });
    }
  }
  out.next =
    results.length > limit ? candidates[candidates.length - 1].token : null;
}
async function binplorer(wallet: Address, out: PortfolioPage) {
  const data = recordOf(
    await json(
      "https://api.binplorer.com/getAddressInfo/" + wallet + "?apiKey=freekey",
    ),
  );
  if (addr(data.address) !== wallet || data.error) throw Error();
  for (const row of arr(data.tokens)) {
    const tokenInfo = recordOf(row.tokenInfo),
      token = addr(tokenInfo.address),
      decimals = Number(tokenInfo.decimals),
      amount = units(row.rawBalance, decimals);
    if (!token || !amount || amount === "0") continue;
    const rate = int(recordOf(tokenInfo.price).rate);
    const value = rate === null ? null : Number(amount) * rate;
    const existing = out.holdings.find((t) => t.token.toLowerCase() === token);
    if (existing) {
      if (value !== null && Number.isFinite(value)) existing.usd = value;
      continue;
    }
    out.holdings.push({
      token,
      name: str(tokenInfo.name),
      symbol: str(tokenInfo.symbol),
      amount,
      usd: value !== null && Number.isFinite(value) ? value : null,
      market: false,
    });
  }
}
async function evmHoldings(
  route: "bankr" | "flap",
  wallet: Address,
  cursor: string | null,
  out: PortfolioPage,
) {
  try {
    await catalogBalances(route, wallet, cursor, out);
  } catch {
    note(out, "Some indexed launch token balances are unavailable.");
    out.next = cursor;
  }
  if (route === "flap" && !cursor) {
    try {
      await binplorer(wallet, out);
    } catch {
      note(
        out,
        "The BSC wallet index is unavailable. Showing balances from the Elysio catalog.",
      );
    }
  }
  const held = out.holdings.filter((t) => t.market && t.usd === null);
  for (let i = 0; i < held.length; i += 30) {
    const batch = held.slice(i, i + 30);
    try {
      const pairs = arr(
        await json(
          "https://api.dexscreener.com/tokens/v1/" +
            (route === "bankr" ? "base" : "bsc") +
            "/" +
            batch.map((h) => h.token).join(","),
        ),
      );
      for (const h of batch) {
        const pair = pairs
          .filter(
            (p) =>
              addr(recordOf(p.baseToken).address) === h.token.toLowerCase(),
          )
          .sort(
            (a, b) =>
              (int(recordOf(b.liquidity).usd) ?? 0) -
              (int(recordOf(a.liquidity).usd) ?? 0),
          )[0];
        const value = Number(pair?.priceUsd) * Number(h.amount);
        if (pair?.priceUsd && Number.isFinite(value) && value >= 0)
          h.usd = value;
      }
    } catch {
      /* A holding remains visible without a price feed. */
    }
  }
}
export async function walletPortfolio(
  route: RouteId,
  wallet: Address,
  cursor: string | null,
): Promise<PortfolioPage> {
  const out: PortfolioPage = {
    route,
    native: null,
    nativeUsd: null,
    holdings: [],
    activity: [],
    next: null,
    notes: [],
  };
  const native = async () => {
    const amount = await walletReader(route).getBalance({ address: wallet });
    out.native = formatUnits(amount, 18);
    const id =
      route === "flap"
        ? "coingecko:binancecoin"
        : route === "montra"
          ? "coingecko:hyperliquid"
          : "coingecko:ethereum";
    try {
      const prices = recordOf(
        recordOf(await json("https://coins.llama.fi/prices/current/" + id))
          .coins,
      );
      const price = int(recordOf(prices[id]).price);
      if (price !== null) out.nativeUsd = Number(out.native) * price;
    } catch {
      /* Native amounts are useful even without a USD price. */
    }
  };
  await Promise.all([
    cursor
      ? Promise.resolve()
      : native().catch(() =>
          note(out, "Native balance is temporarily unavailable."),
        ),
    (route === "montra"
      ? montra(wallet, cursor, out)
      : route === "pons"
        ? pons(wallet, out)
        : evmHoldings(route, wallet, cursor, out)
    ).catch(() => {
      note(
        out,
        mainnets[route].name + " holdings are temporarily unavailable.",
      );
      out.next = cursor;
    }),
  ]);
  return out;
}
