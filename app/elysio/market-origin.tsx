"use client";
import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";
import type { LabelResult } from "@/lib/mainnet";
import { factory } from "@/lib/elysio/network";

type Result =
  | LabelResult
  | { state: "unchecked" | "unavailable"; reason?: string; error?: string };
export function MarketOrigin({ address }: { address: Address }) {
  const [result, setResult] = useState<Result | null>(null),
    [busy, setBusy] = useState(false),
    [offerKey, setOfferKey] = useState(false),
    [key, setKey] = useState("");
  const endpoint = "/api/elysio/tokens/" + address + "/gmgn";
  const initialRead = useRef<AbortController | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    initialRead.current = abort;
    fetch(endpoint, { cache: "no-store", signal: abort.signal })
      .then(async (response) => {
        if (response.ok) {
          const data = (await response.json()) as Result;
          if (!abort.signal.aborted) setResult(data);
        }
      })
      .catch(() => {});
    return () => abort.abort();
  }, [endpoint]);
  async function check() {
    initialRead.current?.abort();
    setBusy(true);
    const personal = key.trim();
    setKey("");
    try {
      const response = await fetch(
        endpoint,
        personal
          ? {
              method: "POST",
              headers: { "X-Elysio-GMGN": personal },
              cache: "no-store",
            }
          : { cache: "no-store" },
      );
      const data = (await response.json()) as Result;
      const next: Result = response.ok
        ? data
        : {
            state: "unavailable",
            error:
              ("error" in data && data.error) ||
              "GMGN label check unavailable.",
          };
      setResult(next);
      setOfferKey(next.state === "unchecked" || next.state === "unavailable");
    } catch {
      setResult({ state: "unavailable", error: "GMGN could not be reached." });
      setOfferKey(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="native-box native-origin">
      <h2>Launch origin</h2>
      <dl>
        <dt>Verified launchpad</dt>
        <dd>Elysio · Elysium</dd>
        <dt>Factory</dt>
        <dd>
          <code>{factory}</code>
        </dd>
        <dt>GMGN label</dt>
        <dd aria-live="polite">
          {result && "checked" in result
            ? result.label || "No label reported"
            : "Unconfirmed"}
        </dd>
      </dl>
      {result && "checked" in result && (
        <p>
          {result.state === "matched"
            ? "GMGN reports Elysio as the launchpad."
            : result.state === "different"
              ? "GMGN currently attributes this token to another launchpad."
              : "GMGN returned this token without a launchpad name."}{" "}
          Checked {new Date(result.checked).toUTCString()}.
          {result.platformId && " Platform ID: " + result.platformId}
        </p>
      )}
      {result && "error" in result && <p role="status">{result.error}</p>}
      {offerKey && (
        <label>
          GMGN market-data API key for this check
          <input
            type="password"
            autoComplete="off"
            maxLength={1024}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
      )}
      <div className="native-links">
        <button disabled={busy} onClick={() => void check()}>
          {busy ? "Checking…" : "Check GMGN label"}
        </button>
        <a
          href={"https://gmgn.ai/elysium/token/" + address}
          target="_blank"
          rel="noreferrer"
        >
          Open in GMGN
        </a>
        <a href={"/api/elysio/tokens/" + address}>Token metadata</a>
      </div>
    </section>
  );
}
