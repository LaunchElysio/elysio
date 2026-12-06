"use client";
import { TokenLogo } from "./token-logo";
import { TokenSocials } from "./token-socials";
import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  Share2,
  RotateCw,
  ChevronRight,
} from "lucide-react";
import { routes } from "@/lib/studio";
import { launchpadUrl, terminalUrl } from "@/lib/mainnet";
import { explorer, type TokenIdentity } from "@/lib/token-pages";
import type { MarketData, MarketInterval } from "@/lib/token-market-types";
import { TokenSwap } from "./token-swap";
import { TokenChart, price } from "./token-chart";
import { MarketHeader } from "./market-header";
import "./token-market.css";
const compact = (v: number | null | undefined, usd = false) =>
  v == null || !Number.isFinite(v)
    ? "—"
    : (usd ? "$" : "") +
      new Intl.NumberFormat("en-US", {
        notation: Math.abs(v) >= 10000 ? "compact" : "standard",
        maximumFractionDigits: 2,
      }).format(v);
const trim = (v: string) => v.slice(0, 6) + "…" + v.slice(-4);
const timestamp = (n: number) =>
  new Date(n * 1000).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const https = (s: string) => /^https:\/\//.test(s);
// Addresses can repeat across networks, so both values contribute to the glyph.
function AddressGlyph({
  address,
  network,
}: {
  address: string;
  network: string;
}) {
  let seed = 2166136261;
  for (const character of network + address.toLowerCase())
    seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
  const blocks: string[] = [];
  for (let y = 0; y < 11; y++) {
    for (let x = 0; x < 6; x++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      if ((seed >>> 0) % 7 < 3) continue;
      blocks.push(`M${x},${y}h1v1h-1z`);
      if (x < 5) blocks.push(`M${10 - x},${y}h1v1h-1z`);
    }
  }
  return (
    <svg
      className="address-glyph"
      viewBox="-1 -1 13 13"
      aria-hidden="true"
      shapeRendering="crispEdges"
    >
      <path d={blocks.join("")} fill="currentColor" />
    </svg>
  );
}
export function TokenTerminal({ info }: { info: TokenIdentity }) {
  const [interval, setIntervalChoice] = useState<MarketInterval>("1h"),
    [filter, setFilter] = useState<"all" | "buy" | "sell">("all");
  const marketKey = `${info.route}/${info.token}/${interval}`;
  const [snapshot, setSnapshot] = useState<{
      key: string;
      data: MarketData;
    } | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [counter, setCounter] = useState(0),
    [copied, setCopied] = useState("");
  const refresh = useCallback(() => setCounter((x) => x + 1), []);
  const data = snapshot?.key === marketKey ? snapshot.data : null;
  useEffect(() => {
    const c = new AbortController();
    let active = false;
    async function read() {
      if (active || c.signal.aborted) return;
      active = true;
      setLoading(true);
      try {
        const q = new URLSearchParams({
          route: info.route,
          token: info.token,
          interval,
        });
        const r = await fetch("/api/market?" + q, {
          signal: c.signal,
          cache: "no-store",
        });
        const v = (await r.json()) as MarketData & { error?: string };
        if (!r.ok) throw Error(v.error || "Market data is unavailable.");
        if (!c.signal.aborted) {
          setSnapshot({ key: marketKey, data: v });
          setError("");
          if (
            (info.route === "flap" || info.route === "bankr") &&
            (!v.candles.length || !v.trades.length) &&
            (v.notes.some((n) => /RPC|not returned/i.test(n)) ||
              !v.sources.length)
          ) {
            try {
              const { marketData } = await import("@/lib/token-market-data");
              const local = await marketData(
                info.route,
                info.token,
                interval,
                info.hash ?? undefined,
              );
              if (
                !c.signal.aborted &&
                ((!v.candles.length && local.candles.length) ||
                  (!v.trades.length && local.trades.length))
              ) {
                const merged: MarketData = {
                  ...v,
                  candles: v.candles.length ? v.candles : local.candles,
                  candleUnit: v.candles.length
                    ? v.candleUnit
                    : local.candleUnit,
                  trades: v.trades.length ? v.trades : local.trades,
                  fees: Array.from(
                    new Map(
                      [...local.fees, ...v.fees].map((f) => [f.label, f]),
                    ).values(),
                  ),
                  sources: Array.from(
                    new Map(
                      [...v.sources, ...local.sources].map((s) => [s.url, s]),
                    ).values(),
                  ),
                  notes: [
                    ...local.notes,
                    "Additional market data came directly from the listed providers in your browser.",
                  ],
                  asOf: Math.max(v.asOf, local.asOf),
                };
                for (const k of [
                  "priceUsd",
                  "marketCap",
                  "fdv",
                  "liquidityUsd",
                  "volume24h",
                  "change24h",
                  "buys24h",
                  "sells24h",
                  "holders",
                ] as const)
                  merged[k] ??= local[k];
                setSnapshot({ key: marketKey, data: merged });
              }
            } catch {
              /* Keep the server snapshot when a provider cannot be reached from the browser. */
            }
          }
        }
      } catch (e) {
        if (!c.signal.aborted)
          setError(
            e instanceof Error ? e.message : "Could not load the market.",
          );
      } finally {
        active = false;
        if (!c.signal.aborted) setLoading(false);
      }
    }
    void read();
    const t = window.setInterval(() => {
      if (!document.hidden) void read();
    }, 30000);
    return () => {
      c.abort();
      clearInterval(t);
    };
  }, [marketKey, interval, counter, info.route, info.token, info.hash]);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(""), 2500);
    return () => clearTimeout(t);
  }, [copied]);
  async function copy(kind: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
    } catch {
      setCopied(
        kind === "link"
          ? "Use the address bar to copy the page link."
          : "Select the full address under Token details.",
      );
    }
  }
  const route = routes.find((r) => r.id === info.route)!,
    rows =
      data?.trades.filter((t) => filter === "all" || t.side === filter) ?? [],
    change = data?.change24h;
  const unit = data?.candleUnit || "";
  const openingCoverage = data?.notes.find((note) =>
    note.includes("the opening "),
  );
  return (
    <>
      <MarketHeader catalog={info.external} />
      <main className="market-wrap terminal" data-route={info.route}>
        <section className="asset-heading" aria-labelledby="token-title">
          <div className="asset-name">
            <nav className="market-crumb" aria-label="Breadcrumb">
              <a
                href={
                  info.external
                    ? "/launches?launchpad=" + info.route
                    : "/markets"
                }
              >
                {info.external ? "All launches" : "Token markets"}
              </a>
              <ChevronRight size={13} aria-hidden="true" />
              <span>{route.chain}</span>
            </nav>
            <h1 id="token-title">{info.name}</h1>
            <div className="asset-meta">
              <div className="asset-origin">
                <span className="ticker-chip">{info.symbol}</span>
                <span className="venue-chip">
                  <img src={"/launchpads/" + info.route + ".png"} alt="" />
                  {route.name}
                </span>
                {info.example && <small>Historical launch</small>}
              </div>
              <button
                className="share-link"
                onClick={() => copy("link", location.href)}
              >
                {copied === "link" ? <Check size={14} /> : <Share2 size={14} />}
                {copied === "link" ? "Copied" : "Share"}
              </button>
            </div>
          </div>
          <button
            className="address-tile"
            data-copied={copied === "address"}
            title="Copy contract address"
            aria-label={"Copy contract address " + info.token}
            onClick={() => copy("address", info.token)}
          >
            <span className="address-surface">
              <span className="glyph-frame">
                <TokenLogo src={info.logo} label={info.symbol + " token logo"}>
                  <AddressGlyph address={info.token} network={route.chain} />
                </TokenLogo>
              </span>
            </span>
            <span className="address-tile-foot">
              <span>{copied === "address" ? "Copied" : "Contract"}</span>
              <code>{trim(info.token)}</code>
              {copied === "address" ? <Check size={14} /> : <Copy size={14} />}
            </span>
          </button>
        </section>
        <p
          role="status"
          className={copied.length > 10 ? "market-feedback" : "sr-only"}
        >
          {copied === "address"
            ? "Contract address copied."
            : copied === "link"
              ? "Page link copied."
              : copied}
        </p>
        <section className="metric-row" aria-label="Market statistics">
          {[
            [
              "Price",
              data?.priceUsd != null ? "$" + price(data.priceUsd) : "—",
            ],
            ["Market cap", compact(data?.marketCap, true)],
            ["FDV", compact(data?.fdv, true)],
            ["Liquidity", compact(data?.liquidityUsd, true)],
            ["Volume · 24h", compact(data?.volume24h, true)],
          ].map(([label, value], i) => (
            <div key={label}>
              <small>{label}</small>
              <strong>{value}</strong>
              {i === 0 && change != null && (
                <span className={change >= 0 ? "gain" : "loss"}>
                  {change > 0 ? "+" : ""}
                  {price(change)}% <small>24h</small>
                </span>
              )}
            </div>
          ))}
        </section>
        {error && (
          <div role="status" className="market-feedback">
            {error} {data ? "Showing the last available update." : ""}{" "}
            <button className="text-btn" onClick={refresh}>
              Retry
            </button>
          </div>
        )}
        <div className="market-grid">
          <div className="market-main">
            <section className="market-card">
              <div className="market-heading">
                <div>
                  <h2>Price chart</h2>
                  <p>
                    {info.symbol}
                    {unit ? " / " + unit : ""}
                  </p>
                </div>
                <div className="intervals" aria-label="Candle interval">
                  {(["5m", "1h", "1d"] as const).map((i) => (
                    <button
                      key={i}
                      aria-pressed={interval === i}
                      onClick={() => setIntervalChoice(i)}
                    >
                      {i.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
              {loading && !data ? (
                <div className="market-empty chart-empty" role="status">
                  Loading candles…
                </div>
              ) : (
                <TokenChart
                  key={interval}
                  rows={data?.candles ?? []}
                  unit={unit}
                />
              )}
            </section>
            <section className="market-card">
              <div className="market-heading">
                <div>
                  <h2>
                    {openingCoverage ? "Launch-period trades" : "Recent trades"}
                  </h2>
                  <p>{openingCoverage || "Buyer and seller wallet activity"}</p>
                </div>
                <div className="intervals" aria-label="Trade filter">
                  {(["all", "buy", "sell"] as const).map((i) => (
                    <button
                      key={i}
                      aria-pressed={filter === i}
                      onClick={() => setFilter(i)}
                    >
                      {i === "all" ? "All" : i === "buy" ? "Buys" : "Sells"}
                    </button>
                  ))}
                </div>
              </div>
              {rows.length ? (
                <div className="trades-scroll">
                  <table className="trade-table">
                    <thead>
                      <tr>
                        {[
                          "Time",
                          "Side",
                          "Wallet",
                          "Tokens",
                          "Value",
                          "Tx",
                        ].map((s) => (
                          <th key={s} scope="col">
                            {s}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice(0, 60).map((t, i) => (
                        <tr key={t.hash + ":" + (t.logIndex ?? i)}>
                          <td>{timestamp(t.time)}</td>
                          <td>
                            <span className={"side-pill " + t.side}>
                              {t.side === "buy" ? "Buy" : "Sell"}
                            </span>
                          </td>
                          <td>
                            {t.wallet ? (
                              <a
                                title={t.wallet}
                                href={explorer(info.route, "address", t.wallet)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {trim(t.wallet)}
                              </a>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>{compact(t.tokenAmount)}</td>
                          <td>
                            {t.usd != null
                              ? compact(t.usd, true)
                              : t.quoteAmount != null
                                ? price(t.quoteAmount) +
                                  " " +
                                  (t.quoteSymbol ?? "")
                                : "—"}
                          </td>
                          <td>
                            <a
                              title={t.hash}
                              aria-label={"View transaction " + t.hash}
                              href={explorer(info.route, "tx", t.hash)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <ExternalLink size={14} />
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="market-empty">
                  {loading && !data
                    ? "Loading trades…"
                    : "No " +
                      (filter === "all"
                        ? "trades"
                        : filter === "buy"
                          ? "buys"
                          : "sells") +
                      " reported in this feed."}
                </div>
              )}
              <div className="activity-stats">
                <span>
                  Buys · 24h <b>{compact(data?.buys24h)}</b>
                </span>
                <span>
                  Sells · 24h <b>{compact(data?.sells24h)}</b>
                </span>
                <span>
                  Holders <b>{compact(data?.holders)}</b>
                </span>
              </div>
            </section>
          </div>
          <aside className="market-aside">
            <TokenSwap info={info} onTrade={refresh} />
            <section className="market-card">
              <h2>Fees</h2>
              {data?.fees.length ? (
                <dl className="market-info">
                  {data.fees.map((f, i) => (
                    <div key={i}>
                      <dt>{f.label}</dt>
                      <dd>{f.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="market-muted">
                  {loading && !data
                    ? "Loading fees…"
                    : "The provider has not reported fee details."}
                </p>
              )}
            </section>
          </aside>
        </div>
        <section className="market-card details-card">
          <h2>Token details</h2>
          {info.description && (
            <p className="token-description">{info.description}</p>
          )}
          <TokenSocials links={info.socials} />
          <dl className="market-info">
            <div>
              <dt>Contract</dt>
              <dd>
                <a
                  href={explorer(info.route, "address", info.token)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {info.token}
                </a>
              </dd>
            </div>
            {info.hash && (
              <div>
                <dt>Launch transaction</dt>
                <dd>
                  <a
                    href={explorer(info.route, "tx", info.hash)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {info.hash}
                  </a>
                </dd>
              </div>
            )}
          </dl>
          <div className="market-sources">
            <a
              href={launchpadUrl(info.route, info.token)}
              target="_blank"
              rel="noreferrer"
            >
              {route.name} <ExternalLink size={12} />
            </a>
            <a
              href={terminalUrl(info.route, info.token)}
              target="_blank"
              rel="noreferrer"
            >
              GMGN <ExternalLink size={12} />
            </a>
            {data?.sources
              .filter((s) => https(s.url))
              .map((s, i) => (
                <a href={s.url} key={i} target="_blank" rel="noreferrer">
                  {s.name} <ExternalLink size={12} />
                </a>
              ))}
          </div>
          {!!data?.notes.length && (
            <details>
              <summary>Data coverage</summary>
              <ul>
                {data.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </details>
          )}
          <div className="market-updated">
            <span>
              {data
                ? "Updated " + timestamp(data.asOf)
                : "Awaiting market data"}
            </span>
            <button disabled={loading} onClick={refresh}>
              <RotateCw size={13} />
              Refresh
            </button>
          </div>
        </section>
      </main>
    </>
  );
}
