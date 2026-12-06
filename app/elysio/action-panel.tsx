"use client";
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  formatEther,
  parseEventLogs,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { factoryAbi } from "@/lib/elysio/artifact";
import {
  chainReader,
  factory,
  installed,
  type Action,
} from "@/lib/elysio/network";
import {
  prepareAction,
  submitQuote,
  type Delivery,
  type Quote,
} from "@/lib/elysio/wallet";

import {
  preferWallet,
  preferredWallet,
  type Provider,
} from "@/lib/browser-wallet";
import {
  connectWallet,
  discoverWallets,
  firstAccount,
  WalletPermissionError,
  type WalletChoice,
} from "@/lib/elysio/wallet-access";

type Operation = "install" | "launch" | "buy" | "sell" | "fees";
export type Plan = { action: Action; summary: string; kind: Operation };
type Pending = {
  hash: Hex;
  delivery: Delivery;
  kind: Operation;
  from: Address;
  to: Address;
};
const volatilePending = new Map<string, string>();
function subscribePending(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener("elysio-native-pending", listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener("elysio-native-pending", listener);
  };
}
function readPending(key: string) {
  if (volatilePending.has(key)) return volatilePending.get(key)!;
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}
function writePending(key: string, pending: Pending | null) {
  const raw = pending ? JSON.stringify(pending) : "";
  try {
    if (raw) localStorage.setItem(key, raw);
    else localStorage.removeItem(key);
    volatilePending.delete(key);
  } catch {
    volatilePending.set(key, raw);
  }
  window.dispatchEvent(new Event("elysio-native-pending"));
}
function decodePending(raw: string | null): Pending | null {
  if (!raw) return null;
  try {
    const old = JSON.parse(raw);
    return old &&
      /^0x[0-9a-f]{64}$/i.test(old.hash) &&
      /^0x[0-9a-f]{40}$/i.test(old.from) &&
      /^0x[0-9a-f]{40}$/i.test(old.to) &&
      ["inbox", "direct"].includes(old.delivery) &&
      ["install", "launch", "buy", "sell", "fees"].includes(old.kind)
      ? old
      : null;
  } catch {
    return null;
  }
}
function errorText(e: unknown) {
  const err = e as { shortMessage?: string; message?: string; code?: number };
  if (
    !(e instanceof WalletPermissionError) &&
    /(?:account|method).*not (?:been )?authorized/i.test(err.shortMessage || "")
  ) {
    return "The network RPC refused the request. Refresh the quote and check that your RPC supports this transaction route.";
  }
  return err.code === 4001
    ? "Wallet request declined."
    : (
        err.shortMessage ||
        err.message ||
        "Request failed. Please try again."
      ).slice(0, 330);
}
export const units = (v: bigint) =>
  Number(formatEther(v)).toLocaleString("en-US", {
    maximumSignificantDigits: 7,
  });
export function ActionPanel({
  scope,
  identity,
  label,
  plan,
  onDone,
  disabled = false,
  onWalletBusy,
  beforeSend,
  recoveryOnly = false,
}: {
  scope: string;
  identity: string;
  label: string;
  disabled?: boolean;
  onWalletBusy?: (busy: boolean) => void;
  recoveryOnly?: boolean;
  beforeSend?: () => Promise<void>;
  plan: (wallet: Address) => Promise<Plan>;
  onDone: (p: Pending, r: TransactionReceipt) => void;
}) {
  const [delivery, setDelivery] = useState<Delivery>("direct"),
    [quoted, setQuoted] = useState<{
      q: Quote;
      plan: Plan;
      identity: string;
    } | null>(null),
    [redeemable, setRedeemable] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [status, setStatus] = useState("");
  const [wallets, setWallets] = useState<WalletChoice[]>([]);
  const [chosen, setChosen] = useState<Provider | null>(
    () => preferredWallet() ?? null,
  );
  const [session, setSession] = useState<{
    provider: Provider;
    account: Address;
  } | null>(null);
  const [denied, setDenied] = useState<Provider | null>(null);
  const selected =
    wallets.find((w) => w.provider === chosen) ??
    (wallets.length === 1 ? wallets[0] : null);
  const signer = selected?.provider;
  const account = session?.provider === signer ? session?.account : null;
  const needsPermission = !!signer && denied === signer;
  const walletRevision = useRef(0);
  useEffect(() => discoverWallets(setWallets), []);
  useEffect(() => {
    if (!signer) return;
    let live = true;
    const revision = ++walletRevision.current;
    function onAccounts(raw: unknown) {
      if (!live || !signer) return;
      ++walletRevision.current;
      const active = firstAccount(raw);
      setSession(active ? { provider: signer, account: active } : null);
      setQuoted((previous) =>
        previous?.q.wallet === signer && previous.q.account === active
          ? previous
          : null,
      );
    }
    const onDisconnect = () => onAccounts([]);
    signer.on?.("accountsChanged", onAccounts);
    signer.on?.("disconnect", onDisconnect);
    signer
      .request({ method: "eth_accounts" })
      .then((raw) => {
        if (live && revision === walletRevision.current) onAccounts(raw);
      })
      .catch(() => {});
    return () => {
      live = false;
      signer.removeListener?.("accountsChanged", onAccounts);
      signer.removeListener?.("disconnect", onDisconnect);
    };
  }, [signer]);
  const lock = useRef(false);
  const done = useEffectEvent(onDone);
  const storage = "elysio:native:pending:" + scope;
  const raw = useSyncExternalStore(
    subscribePending,
    () => readPending(storage),
    () => null,
  );
  const ready = raw !== null;
  const pending = useMemo(() => decodePending(raw), [raw]);
  useEffect(() => {
    if (!pending) return;
    let stopped = false,
      running = false;
    const current = pending;
    const poll = async () => {
      if (running || stopped) return;
      running = true;
      try {
        let hash = current.hash;
        if (current.delivery === "inbox") {
          const info = await (
            await import("@/lib/elysio/inbox")
          ).inboxStatus(hash, current.from);
          if (stopped) return;
          if (info.state === "failed") {
            finish("The inbox transaction failed or the ticket expired.");
            return;
          }
          if (info.state === "pending") {
            setRedeemable(info.redeemable ? info.ticket || "" : "");
            setStatus(
              info.redeemable
                ? "Ticket funded. If automatic execution is delayed, redeem the ticket with an Elysium wallet."
                : "Waiting for execution on Elysium…",
            );
            return;
          }
          hash = info.hash;
        }
        const receipt = await chainReader.getTransactionReceipt({ hash });
        if (
          (await chainReader.getBlockNumber()) < receipt.blockNumber + 1n ||
          stopped
        )
          return;
        const block = await chainReader.getBlock({
          blockNumber: receipt.blockNumber,
        });
        if (stopped || block.hash !== receipt.blockHash) return;
        if (receipt.status !== "success") {
          finish("Transaction reverted on Elysium.");
          return;
        }
        if (
          current.delivery === "direct" &&
          (receipt.to?.toLowerCase() !== current.to.toLowerCase() ||
            receipt.from.toLowerCase() !== current.from.toLowerCase())
        ) {
          finish("The receipt differs from the reviewed transaction.");
          return;
        }
        if (current.kind === "install" && !(await installed()))
          throw Error("Factory not visible yet.");
        if (current.kind === "launch" && !findLaunch(receipt, current.from)) {
          finish("The receipt did not contain the expected Elysio launch.");
          return;
        }
        if (stopped) return;
        finish();
        done(current, receipt);
      } catch (e) {
        if (
          !stopped &&
          (e as { name?: string }).name !== "TransactionReceiptNotFoundError"
        )
          setStatus("Waiting for a confirmed Elysium receipt…");
      } finally {
        running = false;
      }
    };
    function finish(message?: string) {
      if (stopped) return;
      writePending(storage, null);
      setRedeemable("");
      setQuoted(null);
      setStatus(message ? "" : "Confirmed on Elysium.");
      setError(message || "");
    }
    void poll();
    const timer = setInterval(poll, 5000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [pending, storage]);
  const review =
    quoted?.identity === identity &&
    quoted.q.delivery === delivery &&
    quoted.q.wallet === signer &&
    quoted.q.account === account &&
    !needsPermission
      ? quoted
      : null;
  async function authorize() {
    if (!signer)
      throw Error(
        wallets.length
          ? "Choose the wallet you want to use."
          : "Open Elysio in your wallet’s browser or enable a browser wallet extension, then reload this page.",
      );
    ++walletRevision.current;
    const address = await connectWallet(signer, needsPermission);
    ++walletRevision.current;
    preferWallet(signer);
    setSession({ provider: signer, account: address });
    setDenied(null);
    return { signer, address };
  }
  function handleError(e: unknown) {
    if (e instanceof WalletPermissionError && signer) {
      ++walletRevision.current;
      setDenied(signer);
      setSession(null);
    }
    const hint =
      e instanceof WalletPermissionError &&
      e.method === "eth_sendTransaction" &&
      delivery === "direct"
        ? " If your Elysium RPC restricts transactions, you can also review the HyperEVM inbox route."
        : "";
    setError(errorText(e) + hint);
    setQuoted(null);
  }
  async function act(mode: "connect" | "review" | "send") {
    if (lock.current || (pending && mode !== "connect")) return;
    lock.current = true;
    onWalletBusy?.(true);
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (mode !== "send") {
        const wallet = await authorize();
        if (mode === "connect") return;
        const proposed = await plan(wallet.address);
        const q = await prepareAction(
          proposed.action,
          wallet.address,
          delivery,
          wallet.signer,
        );
        setQuoted({ q, plan: proposed, identity });
      } else if (review) {
        await beforeSend?.();
        const hash = await submitQuote(review.q);
        const entry: Pending = {
          hash,
          delivery,
          kind: review.plan.kind,
          from: review.q.account,
          to: review.plan.action.to,
        };
        writePending(storage, entry);
        setRedeemable("");
        setQuoted(null);
        setStatus("Waiting for confirmation…");
      }
    } catch (e) {
      handleError(e);
    } finally {
      lock.current = false;
      onWalletBusy?.(false);
      setBusy(false);
    }
  }
  return (
    <section className="native-action" aria-label="Transaction review">
      {((!pending && !recoveryOnly) || redeemable) && (
        <div className="native-wallet">
          {wallets.length > 1 && (
            <label>
              Wallet
              <select
                aria-label="Wallet"
                disabled={busy}
                value={selected ? wallets.indexOf(selected) : ""}
                onChange={(e) => {
                  ++walletRevision.current;
                  setChosen(
                    e.target.value === ""
                      ? null
                      : wallets[Number(e.target.value)].provider,
                  );
                  setQuoted(null);
                  setError("");
                  setStatus("");
                  setDenied(null);
                }}
              >
                <option value="">Choose wallet</option>
                {wallets.map((w, i) => (
                  <option key={i} value={i}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {account && !needsPermission ? (
            <small>
              Connected wallet · {selected?.name}
              <code>{account}</code>
            </small>
          ) : (
            <button
              disabled={busy || (!!wallets.length && !selected)}
              onClick={() => void act("connect")}
            >
              {needsPermission ? "Reconnect wallet" : "Connect wallet"}
            </button>
          )}
        </div>
      )}
      {!recoveryOnly && (
        <>
          <label>
            Transaction route
            <select
              value={delivery}
              disabled={busy || !!pending}
              onChange={(e) => {
                setDelivery(e.target.value as Delivery);
                setQuoted(null);
                setError("");
              }}
            >
              <option value="direct">
                Elysium wallet · pay gas on Elysium
              </option>
              <option value="inbox">Elysium inbox · pay from HyperEVM</option>
            </select>
          </label>
          <small>
            {delivery === "direct"
              ? "Use an Elysium RPC that accepts independent contracts. If your wallet uses an app-only RPC, choose the inbox route."
              : "Authorize the Elysium action in your wallet, then review the HyperEVM ticket and gas deposit."}
          </small>
        </>
      )}
      {review && !pending && (
        <div className="native-quote">
          <b>{review.plan.summary}</b>
          <span>
            Wallet debit before gas · {units(review.q.action.value)} HYPE
          </span>
          <span>Estimated gas budget · {units(review.q.fee)} HYPE</span>
          <small>Signing wallet · {review.q.account}</small>
        </div>
      )}
      {!pending && !recoveryOnly && (
        <button
          className="native-primary"
          disabled={
            !ready || disabled || busy || (wallets.length > 1 && !selected)
          }
          onClick={() => void act(review ? "send" : "review")}
        >
          {busy ? "Waiting for wallet…" : review ? "Confirm in wallet" : label}
        </button>
      )}
      {pending && (
        <div className="native-quote">
          <b>
            {pending.delivery === "inbox"
              ? "HyperEVM inbox transaction"
              : "Elysium transaction"}
          </b>
          <code>{pending.hash}</code>
          {pending.delivery === "inbox" && redeemable && (
            <>
              <small>Retryable ticket</small>
              <code>{redeemable}</code>
              <button
                disabled={busy}
                onClick={async () => {
                  if (lock.current) return;
                  lock.current = true;
                  setBusy(true);
                  setError("");
                  try {
                    const wallet = await authorize();
                    if (
                      wallet.address.toLowerCase() !==
                      pending.from.toLowerCase()
                    )
                      throw Error(
                        "Select the wallet account that funded this ticket.",
                      );
                    const hash = await (
                      await import("@/lib/elysio/inbox")
                    ).redeemTicket(
                      pending.hash,
                      pending.from,
                      redeemable,
                      wallet.signer,
                    );
                    setStatus("Elysium redemption submitted · " + hash);
                  } catch (e) {
                    handleError(e);
                  } finally {
                    lock.current = false;
                    setBusy(false);
                  }
                }}
              >
                Redeem ticket on Elysium
              </button>
            </>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {status && <p role="status">{status}</p>}
    </section>
  );
}
export function findLaunch(receipt: TransactionReceipt, from: Address) {
  return parseEventLogs({
    abi: factoryAbi,
    eventName: "MarketCreated",
    logs: receipt.logs,
  }).find(
    (l) =>
      l.address.toLowerCase() === factory.toLowerCase() &&
      l.args.creator.toLowerCase() === from.toLowerCase(),
  )?.args.market;
}
