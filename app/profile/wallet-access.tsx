"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Fingerprint, Wallet } from "lucide-react";
import { stringToHex } from "viem";
import {
  preferWallet,
  preferredWallet,
  type Provider,
} from "@/lib/browser-wallet";
import {
  connectWallet,
  discoverWallets,
  walletCall,
  WalletPermissionError,
  type WalletChoice,
} from "@/lib/elysio/wallet-access";
import type { WalletProfile } from "@/lib/wallet-session";
import { ConsoleHeader } from "../market-header";
import type { LaunchpadId } from "@/lib/studio";
import Studio from "../studio";
import { ProfileDashboard } from "./wallet-dashboard";
import "./wallet.css";

import { walletRequest } from "./wallet-request";
const sessionKey = "lintas.wallet.session";
export default function WalletAccess({
  screen,
  initialLaunchpad,
}: {
  screen: "profile" | "studio" | "projects";
  initialLaunchpad?: LaunchpadId;
}) {
  const [profile, setProfile] = useState<WalletProfile | null>(null),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [wallets, setWallets] = useState<WalletChoice[] | null>(null);
  const [chosen, setChosen] = useState<Provider | undefined>(preferredWallet);
  const [denied, setDenied] = useState<Provider | null>(null);
  const choice =
    wallets?.find((w) => w.provider === chosen) ??
    (wallets?.length === 1 ? wallets[0] : undefined);
  const signer = choice?.provider;
  const discovered = wallets !== null;
  useEffect(() => discoverWallets(setWallets), []);
  const signingChain = useRef<number | null>(null);
  const active = useRef(""),
    version = useRef(0),
    locked = useRef(false),
    closing = useRef<Promise<unknown> | null>(null);
  function assign(p: WalletProfile | null) {
    active.current = p?.address.toLowerCase() ?? "";
    signingChain.current = p?.signingChain ?? null;
    setProfile(p);
  }
  function notify() {
    try {
      localStorage.setItem(sessionKey, crypto.randomUUID());
    } catch {}
  }
  const logout = useCallback(async () => {
    ++version.current;
    assign(null);
    setError("");
    setReady(true);
    setBusy(true);
    if (!closing.current)
      closing.current = walletRequest({ action: "logout" })
        .then(notify)
        .finally(() => {
          closing.current = null;
        });
    try {
      await closing.current;
    } catch {
      setError("Could not close the session. Try signing out again.");
    } finally {
      setBusy(false);
    }
  }, []);
  const restore = useCallback(async () => {
    if (locked.current || closing.current) return;
    const id = ++version.current;
    try {
      const data = await walletRequest<{
        profile: WalletProfile | null;
      }>();
      if (id !== version.current) return;
      const injected = signer;
      if (data.profile && injected) {
        const accounts = (await injected.request({
          method: "eth_accounts",
        })) as string[];
        if (id !== version.current) return;
        const wrongChain =
          data.profile.signingChain !== null &&
          Number(await injected.request({ method: "eth_chainId" })) !==
            data.profile.signingChain;
        if (id !== version.current) return;
        if (
          wrongChain ||
          accounts[0]?.toLowerCase() !== data.profile.address.toLowerCase()
        ) {
          await logout();
          return;
        }
      }
      assign(data.profile);
      setError("");
    } catch {
      if (id === version.current) {
        assign(null);
        setError(
          "Could not load your session. Check your connection and try again.",
        );
      }
    } finally {
      if (id === version.current) setReady(true);
    }
  }, [logout, signer]);
  useEffect(() => {
    if (!discovered) return;
    void restore();
    const p = signer;
    const changed = (value: unknown) => {
      if (
        active.current &&
        (!Array.isArray(value) ||
          String(value[0] ?? "").toLowerCase() !== active.current)
      )
        void logout();
    };
    const disconnected = () => {
      if (active.current) void logout();
    };
    const storage = (e: StorageEvent) => {
      if (e.key === sessionKey) {
        assign(null);
        void restore();
      }
    };
    const visible = () => {
      if (document.visibilityState === "visible") void restore();
    };
    const chainChanged = (chain: unknown) => {
      if (
        signingChain.current !== null &&
        Number(chain) !== signingChain.current
      )
        void logout();
    };
    p?.on?.("chainChanged", chainChanged);
    p?.on?.("accountsChanged", changed);
    p?.on?.("disconnect", disconnected);
    window.addEventListener("storage", storage);
    document.addEventListener("visibilitychange", visible);
    return () => {
      ++version.current;
      p?.removeListener?.("chainChanged", chainChanged);
      p?.removeListener?.("accountsChanged", changed);
      p?.removeListener?.("disconnect", disconnected);
      window.removeEventListener("storage", storage);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [restore, logout, signer, discovered]);
  async function connect() {
    if (locked.current || closing.current) return;
    locked.current = true;
    const id = ++version.current;
    setBusy(true);
    setError("");
    try {
      const p = signer;
      if (!p)
        throw Error(
          wallets?.length
            ? "Choose a wallet to connect."
            : "Open this page in a wallet browser or enable a browser wallet extension.",
        );
      const address = await connectWallet(p, denied === p);
      preferWallet(p);
      setDenied(null);
      const chainId = Number(await p.request({ method: "eth_chainId" }));
      const { message } = await walletRequest<{ message: string }>({
        action: "challenge",
        address,
        chainId,
      });
      const signature = await walletCall(p, {
        method: "personal_sign",
        params: [stringToHex(message), address],
      });
      const [check] = (await p.request({ method: "eth_accounts" })) as string[];
      if (
        check?.toLowerCase() !== address.toLowerCase() ||
        Number(await p.request({ method: "eth_chainId" })) !== chainId
      )
        throw Error("The selected wallet or network changed. Connect again.");
      const data = await walletRequest<{ profile: WalletProfile }>({
        action: "verify",
        signature,
      });
      const [current] = (await p.request({
        method: "eth_accounts",
      })) as string[];
      const chainMatches =
        data.profile.signingChain === null ||
        Number(await p.request({ method: "eth_chainId" })) ===
          data.profile.signingChain;
      if (
        id !== version.current ||
        !chainMatches ||
        current?.toLowerCase() !== data.profile.address.toLowerCase()
      ) {
        await logout();
        return;
      }
      assign(data.profile);
      notify();
    } catch (e) {
      if (
        id === version.current &&
        signer &&
        e instanceof WalletPermissionError
      )
        setDenied(signer);
      if (id === version.current)
        setError(
          (e as { code?: number }).code === 4001
            ? "Signature request declined. You can reconnect at any time."
            : e instanceof Error
              ? e.message
              : "Could not connect your wallet.",
        );
    } finally {
      locked.current = false;
      setBusy(false);
      setReady(true);
    }
  }
  if (profile && screen !== "profile")
    return (
      <Studio
        ownerAddress={profile.address}
        ownerId={"wallet:" + profile.id}
        initialLaunchpad={initialLaunchpad}
        key={profile.id}
        initialScreen={screen}
      />
    );
  if (profile)
    return (
      <>
        <ConsoleHeader
          active="profile"
          onWallet={() => void logout()}
          walletLabel="Sign out"
        />
        <ProfileDashboard
          key={profile.id}
          profile={profile}
          update={assign}
          expired={() => {
            assign(null);
            setError("Your session expired. Connect your wallet again.");
          }}
        />
      </>
    );
  return (
    <>
      <ConsoleHeader active={screen} />
      <main className="wallet-page">
        <section className="wallet-gate">
          <div className="wallet-glyph" aria-hidden="true">
            <Fingerprint strokeWidth={1} />
          </div>
          <h1>
            {screen === "profile"
              ? "Wallet profile"
              : screen === "studio"
                ? "Launch studio"
                : "My projects"}
          </h1>
          <p>
            {screen === "profile"
              ? "Connect your wallet to see balances, holdings and trading activity across four networks."
              : screen === "studio"
                ? "Connect your wallet to create a token and manage its launch."
                : "Connect the wallet that owns your Studio projects."}
          </p>
          {wallets && wallets.length > 1 && (
            <label className="wallet-provider">
              Wallet
              <select
                aria-label="Wallet"
                disabled={busy}
                value={choice ? wallets.indexOf(choice) : ""}
                onChange={(e) => {
                  setChosen(
                    e.target.value === ""
                      ? undefined
                      : wallets[Number(e.target.value)]?.provider,
                  );
                  setError("");
                  setDenied(null);
                }}
              >
                <option value="">Choose wallet</option>
                {wallets.map((w, index) => (
                  <option key={index} value={index}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            className="wallet-primary"
            disabled={
              busy || !ready || (!!wallets && wallets.length > 1 && !signer)
            }
            onClick={connect}
          >
            <Wallet size={18} />
            {!ready
              ? "Checking session…"
              : busy
                ? "Connecting…"
                : signer && denied === signer
                  ? "Reconnect wallet"
                  : "Connect wallet"}
          </button>
          <small>
            Your first signature creates your profile. Signing in costs no gas.
          </small>
          {error && (
            <div role="alert" className="wallet-error">
              {error}
            </div>
          )}
        </section>
      </main>
    </>
  );
}
