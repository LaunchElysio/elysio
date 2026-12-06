"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Wallet, ExternalLink } from "lucide-react";
import { mainnets } from "@/lib/mainnet";
import { provider, selectNetwork } from "@/lib/browser-wallet";
import { explorer, type TokenIdentity } from "@/lib/token-pages";
import type { Address } from "viem";
import type { TradePlan } from "@/lib/token-market-types";
const short = (v: string) => v.slice(0, 6) + "…" + v.slice(-4);
type Pending = { action: TradePlan["action"]; hash: string | null };
function browserWallet() {
  try {
    return provider();
  } catch {
    return null;
  }
}
export function TokenSwap({
  info,
  onTrade,
}: {
  info: TokenIdentity;
  onTrade: () => void;
}) {
  const [wallet, setWallet] = useState(""),
    [side, setSide] = useState<"buy" | "sell">("buy"),
    [amount, setAmount] = useState(""),
    [slip, setSlip] = useState("1"),
    [quote, setQuote] = useState<TradePlan | null>(null),
    [busy, setBusy] = useState(""),
    [msg, setMsg] = useState(""),
    [pending, setPending] = useState<Pending | null>(null),
    [finished, setFinished] = useState(""),
    [clock, setClock] = useState(Date.now());
  const locked = useRef(false),
    version = useRef(0),
    refresh = useRef(onTrade);
  refresh.current = onTrade;
  const storage = wallet
    ? "lintas:trade:" +
      info.route +
      ":" +
      info.token.toLowerCase() +
      ":" +
      wallet.toLowerCase()
    : "";
  const net = mainnets[info.route],
    expired = !!quote && clock >= quote.expires;
  function reset() {
    version.current++;
    setQuote(null);
    setMsg("");
    setFinished("");
  }
  useEffect(() => {
    const p = browserWallet();
    if (!p) return;
    const update = (a: unknown) => {
      reset();
      setWallet(Array.isArray(a) && typeof a[0] === "string" ? a[0] : "");
    };
    const chain = () => {
      version.current++;
      setQuote(null);
    };
    p.request({ method: "eth_accounts" })
      .then(update)
      .catch(() => {});
    p.on?.("accountsChanged", update);
    p.on?.("chainChanged", chain);
    return () => {
      p.removeListener?.("accountsChanged", update);
      p.removeListener?.("chainChanged", chain);
    };
  }, []);
  useEffect(() => {
    function sync() {
      try {
        const s = storage && localStorage.getItem(storage);
        setPending(s ? JSON.parse(s) : null);
      } catch {
        setPending(null);
      }
    }
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [storage]);
  useEffect(() => {
    if (!quote) return;
    const tick = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [quote]);
  function savePending(v: Pending | null) {
    setPending(v);
    try {
      if (v) localStorage.setItem(storage, JSON.stringify(v));
      else localStorage.removeItem(storage);
    } catch {}
  }
  useEffect(() => {
    if (!pending?.hash || !storage) return;
    const hash = pending.hash,
      action = pending.action;
    let cancelled = false,
      reading = false;
    async function receipt() {
      if (cancelled || reading) return;
      reading = true;
      try {
        const p = browserWallet();
        if (!p) return;
        const chain = await p.request({ method: "eth_chainId" });
        if (Number(chain) !== net.id) return;
        const r = (await p.request({
          method: "eth_getTransactionReceipt",
          params: [hash],
        })) as { status?: string; transactionHash?: string } | null;
        if (
          cancelled ||
          r?.transactionHash?.toLowerCase() !== hash.toLowerCase() ||
          !["0x0", "0x1"].includes(r.status ?? "")
        )
          return;
        try {
          localStorage.removeItem(storage);
        } catch {}
        setPending(null);
        setFinished(hash);
        setQuote(null);
        setMsg(
          r.status === "0x1"
            ? action === "approve"
              ? "Allowance confirmed. Get a fresh quote to continue."
              : "Swap confirmed on " + net.name + "."
            : "The transaction reverted. Your wallet may have paid a network fee.",
        );
        if (action === "swap" && r.status === "0x1") {
          refresh.current();
          if (info.route === "bankr" || info.route === "flap") {
            void fetch("/api/portfolio", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ route: info.route, token: info.token, hash }),
            }).catch(() => {});
          }
        }
      } catch {
      } finally {
        reading = false;
      }
    }
    void receipt();
    const i = setInterval(receipt, 5000);
    return () => {
      cancelled = true;
      clearInterval(i);
    };
  }, [pending?.hash, storage, net.id, net.name, pending?.action, info.route, info.token]);
  async function run(label: string, fn: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(label);
    setMsg("");
    try {
      await fn();
    } catch (e) {
      setMsg(
        (e as { code?: number })?.code === 4001
          ? "Request declined in your wallet."
          : e instanceof Error
            ? e.message
            : "The wallet request could not be completed.",
      );
    } finally {
      locked.current = false;
      setBusy("");
    }
  }
  async function connect() {
    const p = browserWallet();
    if (!p)
      throw Error("Open this page in a browser with an EVM wallet to trade.");
    const accounts = (await p.request({
      method: "eth_requestAccounts",
    })) as string[];
    setWallet(accounts[0] ?? "");
  }
  async function getQuote() {
    setFinished("");
    setQuote(null);
    await selectNetwork(info.route, wallet);
    const id = ++version.current;
    const r = await fetch("/api/trade", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        route: info.route,
        token: info.token,
        account: wallet,
        amount,
        side,
        slippageBps: Math.round(Number(slip) * 100),
      }),
    });
    const server = (await r.json().catch(() => ({}))) as TradePlan & {
      error?: string;
      retryWithWallet?: boolean;
    };
    let q = server as TradePlan;
    if (!r.ok) {
      if (
        info.route !== "pons" &&
        (server.retryWithWallet || r.status >= 500)
      ) {
        try {
          if (info.route === "montra") {
            const { quoteMontra } = await import("@/lib/market-swap-montra");
            q = await quoteMontra(
              info.token,
              wallet as Address,
              side,
              amount,
              Math.round(Number(slip) * 100),
              provider(),
            );
          } else {
            const { quoteEvm } = await import("@/lib/market-swap-evm");
            q = await quoteEvm(
              info.route,
              info.token,
              wallet as Address,
              side,
              amount,
              Math.round(Number(slip) * 100),
              provider(),
            );
          }
        } catch (e) {
          const m = e instanceof Error ? e.message : "";
          throw Error(
            m && m.length < 380 && !/[\n]|https?:\/\//.test(m)
              ? m
              : "Your wallet could not verify an executable quote. Check your balance, token liquidity, and network.",
          );
        }
      } else
        throw Error(server.error || "No quote is available for this amount.");
    }
    if (id !== version.current)
      throw Error(
        "Your wallet or trade details changed. Request a fresh quote.",
      );
    if (
      q.chainId !== net.id ||
      q.tx.from.toLowerCase() !== wallet.toLowerCase() ||
      Number(q.tx.chainId) !== net.id
    )
      throw Error("The quote does not match your account or network.");
    setClock(Date.now());
    setQuote(q);
  }
  async function confirm() {
    const q = quote;
    if (!q || Date.now() >= q.expires)
      throw Error("Quote expired. Request a fresh quote.");
    const p = provider();
    await selectNetwork(info.route, wallet);
    await p.request({
      method: "eth_call",
      params: [
        { from: wallet, to: q.tx.to, data: q.tx.data, value: q.tx.value },
        "latest",
      ],
    });
    async function submit() {
      if (Date.now() >= q!.expires)
        throw Error("Quote expired. Request a fresh quote.");
      if (pending || localStorage.getItem(storage))
        throw Error("A wallet request for this token is already pending.");
      const chain = await p.request({ method: "eth_chainId" }),
        accounts = (await p.request({ method: "eth_accounts" })) as string[];
      if (
        Number(chain) !== net.id ||
        accounts[0]?.toLowerCase() !== wallet.toLowerCase()
      )
        throw Error("Your account or network changed. Request a fresh quote.");
      savePending({ action: q!.action, hash: null });
      setQuote(null);
      try {
        const h = await p.request({
          method: "eth_sendTransaction",
          params: [q!.tx],
        });
        if (typeof h !== "string" || !/^0x[0-9a-f]{64}$/i.test(h))
          throw Error(
            "Wallet did not return a transaction hash. Check your wallet activity.",
          );
        savePending({ action: q!.action, hash: h });
        setMsg("Submitted. Waiting for a receipt on " + net.name + ".");
      } catch (e) {
        if ((e as { code?: number }).code === 4001) savePending(null);
        throw e;
      }
    }
    if (navigator.locks) await navigator.locks.request(storage, submit);
    else await submit();
  }
  const valid =
    /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(amount) &&
    Number(amount) > 0 &&
    Number(slip) >= 0.01 &&
    Number(slip) <= 20 &&
    /^\d{1,2}(?:\.\d{1,2})?$/.test(slip);
  const unit = side === "buy" ? info.pair : info.symbol;
  return (
    <section className="market-card swap-card">
      <div className="market-heading">
        <h2>Trade</h2>
        <ArrowLeftRight size={18} />
      </div>
      <div className="trade-side">
        {(["buy", "sell"] as const).map((s) => (
          <button
            key={s}
            disabled={!!busy || !!pending}
            aria-pressed={side === s}
            className={s}
            onClick={() => {
              reset();
              setSide(s);
            }}
          >
            {s === "buy" ? "Buy" : "Sell"}
          </button>
        ))}
      </div>
      <label className="trade-amount">
        <span>You pay</span>
        <div>
          <input
            aria-label="Trade amount"
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            disabled={!!busy || !!pending}
            onChange={(e) => {
              reset();
              setAmount(e.target.value);
            }}
          />
          <b>{quote?.inputSymbol ?? unit ?? "Pair asset"}</b>
        </div>
      </label>
      <label className="slip-line">
        Slippage limit{" "}
        <span>
          <input
            aria-label="Slippage percent"
            type="number"
            step=".01"
            min=".01"
            max="20"
            disabled={!!busy || !!pending}
            value={slip}
            onChange={(e) => {
              reset();
              setSlip(e.target.value);
            }}
          />{" "}
          %
        </span>
      </label>
      {quote && (
        <div className="trade-review">
          <b>{quote.action === "approve" ? "Token allowance" : "Swap quote"}</b>
          <dl>
            {[
              ["Route", quote.venue],
              ["You pay", quote.inputAmount + " " + quote.inputSymbol],
              [
                "Estimated output",
                quote.expectedOut + " " + quote.outputSymbol,
              ],
              ["Minimum received", quote.minOut + " " + quote.outputSymbol],
              ["Wallet transaction target", quote.tx.to],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {quote.fees.map((fee, i) => (
            <p key={i}>{fee}</p>
          ))}
          {quote.note && <p>{quote.note}</p>}
          <p>
            {expired
              ? "Quote expired."
              : "Valid for " +
                Math.max(0, Math.ceil((quote.expires - clock) / 1000)) +
                " seconds."}
          </p>
        </div>
      )}
      {!wallet ? (
        <button
          className="trade-primary"
          disabled={!!busy}
          onClick={() => run("Connecting…", connect)}
        >
          <Wallet size={16} />
          {busy || "Connect wallet"}
        </button>
      ) : pending ? (
        <div className="trade-pending">
          <strong>{busy || "Wallet request pending"}</strong>
          {pending.hash ? (
            <a
              href={explorer(info.route, "tx", pending.hash)}
              target="_blank"
              rel="noreferrer"
            >
              View submitted transaction <ExternalLink size={13} />
            </a>
          ) : (
            !busy && (
              <>
                <p>
                  Check your wallet activity before requesting another trade.
                </p>
                <button
                  className="text-btn"
                  onClick={() => {
                    savePending(null);
                    setMsg(
                      "Request cleared on this device. Check your balance before trading again.",
                    );
                  }}
                >
                  I checked my wallet history
                </button>
              </>
            )
          )}
        </div>
      ) : quote && !expired ? (
        <button
          className="trade-primary"
          disabled={!!busy}
          onClick={() => run("Waiting for wallet…", confirm)}
        >
          {busy ||
            (quote.action === "approve"
              ? "Approve allowance in wallet"
              : "Confirm swap in wallet")}
        </button>
      ) : (
        <button
          className="trade-primary"
          disabled={!!busy || !valid}
          onClick={() => run("Getting quote…", getQuote)}
        >
          {busy || (expired ? "Refresh quote" : "Get quote")}
        </button>
      )}
      {wallet && (
        <div className="wallet-summary">
          <Wallet size={13} />
          {short(wallet)} · {net.name}
        </div>
      )}
      {msg && (
        <p className="market-feedback" role="status">
          {msg}
        </p>
      )}
      {finished && (
        <a
          className="market-inline"
          href={explorer(info.route, "tx", finished)}
          target="_blank"
          rel="noreferrer"
        >
          View receipt <ExternalLink size={13} />
        </a>
      )}
    </section>
  );
}
