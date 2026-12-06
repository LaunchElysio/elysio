"use client";
import { useEffect, useState } from "react";
import {
  encodeFunctionData,
  formatEther,
  parseEther,
  type Address,
} from "viem";
import { chainReader as rpc, factory, installed } from "@/lib/elysio/network";
import { factoryAbi, marketAbi } from "@/lib/elysio/artifact";
import { treasury } from "@/lib/elysio/wallet";
import { webUrl } from "@/lib/token-profile";
import { ActionPanel, units, type Plan } from "./action-panel";
import { MarketOrigin } from "./market-origin";
import { TokenChart, price } from "../token-chart";
import { TokenLogo } from "../token-logo";
import type { MarketData } from "@/lib/token-market-types";

async function load(token: Address) {
  if (!(await installed())) return null;
  const blockNumber = await rpc.getBlockNumber();
  if (
    !(await rpc.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: "isMarket",
      args: [token],
      blockNumber,
    }))
  )
    return null;
  const base = { address: token, abi: marketAbi, blockNumber } as const;
  const [
    profile,
    creator,
    inventory,
    reserve,
    buyFee,
    sellFee,
    history,
    fees,
    marketBalance,
  ] = await Promise.all([
    rpc.readContract({ ...base, functionName: "profile" }),
    rpc.readContract({ ...base, functionName: "creator" }),
    rpc.readContract({ ...base, functionName: "inventory" }),
    rpc.readContract({ ...base, functionName: "reserve" }),
    rpc.readContract({ ...base, functionName: "buyFeeBps" }),
    rpc.readContract({ ...base, functionName: "sellFeeBps" }),
    rpc.readContract({ ...base, functionName: "history" }),
    rpc.readContract({ ...base, functionName: "totalFees" }),
    rpc.readContract({ ...base, functionName: "balanceOf", args: [token] }),
  ]);
  const [protocolDue, creatorDue] = await Promise.all(
    [treasury, creator].map((a) =>
      rpc.readContract({ ...base, functionName: "claimable", args: [a] }),
    ),
  );
  return {
    profile,
    creator,
    inventory,
    reserve,
    buyFee,
    sellFee,
    history,
    fees,
    protocolDue,
    creatorDue,
    circulating: parseEther("1000000000") - marketBalance,
  };
}
type Snapshot = NonNullable<Awaited<ReturnType<typeof load>>>;
function candles(rows: Snapshot["history"]): MarketData["candles"] {
  const out: MarketData["candles"] = [];
  for (const r of rows) {
    const value = Number(r.hype) / Number(r.tokens),
      time = Math.floor(Number(r.time) / 300) * 300,
      prev = out.at(-1);
    if (prev?.time === time) {
      prev.high = Math.max(prev.high, value);
      prev.low = Math.min(prev.low, value);
      prev.close = value;
    } else
      out.push({ time, open: value, high: value, low: value, close: value });
  }
  return out;
}
export function NativeMarket({ address }: { address: Address }) {
  const [data, setData] = useState<Snapshot | null | undefined>(undefined),
    [error, setError] = useState(""),
    [version, setVersion] = useState(0),
    [side, setSide] = useState<"buy" | "sell">("buy"),
    [amount, setAmount] = useState(""),
    [slip, setSlip] = useState("1"),
    [payout, setPayout] = useState<"treasury" | "creator">("treasury");
  useEffect(() => {
    let stop = false,
      busy = false;
    async function poll() {
      if (stop || busy) return;
      busy = true;
      try {
        const d = await load(address);
        if (!stop) {
          setData(d);
          setError("");
        }
      } catch {
        if (!stop) setError("Could not refresh on-chain market data.");
      } finally {
        busy = false;
      }
    }
    void poll();
    const timer = setInterval(() => {
      if (!document.hidden) void poll();
    }, 15000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [address, version]);
  async function trade(wallet: Address): Promise<Plan> {
    if (!data) throw Error("Market unavailable.");
    if (!/^\d{1,32}(\.\d{1,18})?$/.test(amount) || parseEther(amount) <= 0n)
      throw Error("Enter a positive amount with up to 18 decimals.");
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(slip))
      throw Error("Enter a slippage tolerance between 0 and 99.99%.");
    const value = parseEther(amount),
      base = { address, abi: marketAbi } as const,
      deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
    if (
      side === "sell" &&
      value >
        (await rpc.readContract({
          ...base,
          functionName: "balanceOf",
          args: [wallet],
        }))
    )
      throw Error("Your token balance is too low.");
    const out = await rpc.readContract({
        ...base,
        functionName: side === "buy" ? "quoteBuy" : "quoteSell",
        args: [value],
      }),
      min = (out * BigInt(10000 - Math.round(Number(slip) * 100))) / 10000n;
    if (!min) throw Error("Amount is too small for this quote.");
    const encoded =
      side === "buy"
        ? encodeFunctionData({
            abi: marketAbi,
            functionName: "buy",
            args: [min, deadline],
          })
        : encodeFunctionData({
            abi: marketAbi,
            functionName: "sell",
            args: [value, min, deadline],
          });
    const unit = side === "buy" ? data.profile.symbol : "HYPE";
    return {
      kind: side,
      action: {
        to: address,
        value: side === "buy" ? value : 0n,
        data: encoded,
      },
      summary: `${side === "buy" ? "Buy with" : "Sell"} ${amount} ${side === "buy" ? "HYPE" : data.profile.symbol} · expected ${units(out)} ${unit} · minimum ${units(min)} ${unit} after fees`,
    };
  }
  function refresh() {
    setVersion((v) => v + 1);
  }
  if (!data)
    return (
      <main className="native-page">
        <h1>Elysio market</h1>
        <p role="status">
          {error ||
            (data === null
              ? "This address is not registered with the Elysio factory."
              : "Reading Elysium…")}
        </p>
        <button onClick={refresh}>Refresh</button>{" "}
        <a href="/?launchpad=elysio">Open launchpad</a>
      </main>
    );
  const { profile } = data;
  const spot =
    Number(formatEther(data.reserve + parseEther("10"))) /
    Number(formatEther(data.inventory));
  const due = payout === "treasury" ? data.protocolDue : data.creatorDue;
  return (
    <main className="native-page">
      <header className="native-heading">
        <div>
          <a href="/?launchpad=elysio">Elysio launchpad</a>
          <h1>{profile.name}</h1>
          <p>${profile.symbol} · Elysium mainnet</p>
        </div>
        <div className="native-token-logo">
          <TokenLogo src={webUrl(profile.logo)} label={profile.name}>
            {profile.symbol.slice(0, 2)}
          </TokenLogo>
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      <code>{address}</code>
      <p>{profile.description}</p>
      <div className="native-links">
        {webUrl(profile.website) && (
          <a href={webUrl(profile.website)} rel="noreferrer" target="_blank">
            Website
          </a>
        )}
        {webUrl(profile.social) && (
          <a href={webUrl(profile.social)} rel="noreferrer" target="_blank">
            Social
          </a>
        )}
      </div>
      <div className="native-grid">
        <section className="native-box">
          <h2>Market</h2>
          <dl>
            <dt>Curve price</dt>
            <dd>{price(spot)} HYPE</dd>
            <dt>Circulating market cap</dt>
            <dd title="Curve price multiplied by the token supply held outside this market.">
              {price(spot * Number(formatEther(data.circulating)))} HYPE
            </dd>
            <dt>Fully diluted value</dt>
            <dd>{price(spot * 1e9)} HYPE</dd>
            <dt>HYPE reserve</dt>
            <dd>{units(data.reserve)} HYPE</dd>
            <dt>Tokens sold on curve</dt>
            <dd>{units(parseEther("1000000000") - data.inventory)}</dd>
            <dt>Buy / sell fee</dt>
            <dd>
              {data.buyFee / 100}% / {data.sellFee / 100}%
            </dd>
          </dl>
          <h3>Execution price · 5 min</h3>
          <TokenChart rows={candles(data.history)} unit="HYPE" />
          <small>
            Chart and activity cover the latest 48 trades. Prices include
            trading fees.
          </small>
        </section>
        <section className="native-box">
          <h2>Trade</h2>
          <div className="native-tabs">
            {(["buy", "sell"] as const).map((s) => (
              <button
                aria-pressed={s === side}
                key={s}
                onClick={() => {
                  setSide(s);
                  setAmount("");
                }}
              >
                {s === "buy" ? "Buy" : "Sell"}
              </button>
            ))}
          </div>
          <label>
            Amount ({side === "buy" ? "HYPE" : profile.symbol})
            <input
              inputMode="decimal"
              placeholder="0.00"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            Slippage tolerance (%)
            <input
              inputMode="decimal"
              value={slip}
              onChange={(e) => setSlip(e.target.value)}
            />
          </label>
          <ActionPanel
            scope={"trade:" + address}
            identity={JSON.stringify([side, amount, slip])}
            label={"Review " + side}
            plan={trade}
            onDone={() => {
              setAmount("");
              refresh();
            }}
          />
        </section>
      </div>
      <div className="native-grid">
        <section className="native-box">
          <h2>Recent trades</h2>
          {!data.history.length ? (
            <p>No trades yet.</p>
          ) : (
            <div className="native-table">
              <table>
                <thead>
                  <tr>
                    <th>Time (UTC)</th>
                    <th>Side</th>
                    <th>Wallet</th>
                    <th>HYPE</th>
                    <th>Tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.history].reverse().map((r, i) => (
                    <tr key={i}>
                      <td>
                        {new Date(Number(r.time) * 1000)
                          .toISOString()
                          .slice(11, 19)}
                      </td>
                      <td>{r.buy ? "Buy" : "Sell"}</td>
                      <td title={r.trader}>
                        {r.trader.slice(0, 6)}…{r.trader.slice(-4)}
                      </td>
                      <td>{units(r.hype)}</td>
                      <td>{units(r.tokens)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="native-box">
          <h2>Trading fees</h2>
          <p>
            80% accrues to the Elysio treasury and 20% to the deploying wallet.
            Anyone can release accrued HYPE to its fixed recipient.
          </p>
          <dl>
            <dt>Total fees</dt>
            <dd>{units(data.fees)} HYPE</dd>
          </dl>
          <label>
            Recipient
            <select
              value={payout}
              onChange={(e) => setPayout(e.target.value as typeof payout)}
            >
              <option value="treasury">Elysio treasury · 80%</option>
              <option value="creator">Deployer · 20%</option>
            </select>
          </label>
          <code>{payout === "treasury" ? treasury : data.creator}</code>
          <p>Available · {units(due)} HYPE</p>
          <ActionPanel
            scope={"fees:" + address}
            identity={payout}
            label="Review fee payout"
            disabled={!due}
            plan={async () => ({
              kind: "fees",
              summary:
                "Pay accrued HYPE to " +
                (payout === "treasury" ? treasury : data.creator),
              action: {
                to: address,
                value: 0n,
                data: encodeFunctionData({
                  abi: marketAbi,
                  functionName: "payFees",
                  args: [payout === "treasury" ? treasury : data.creator],
                }),
              },
            })}
            onDone={refresh}
          />
        </section>
      </div>
      <MarketOrigin key={address} address={address} />
    </main>
  );
}
