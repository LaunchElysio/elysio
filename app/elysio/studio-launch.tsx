"use client";
import { useEffect, useState } from "react";
import {
  isAddressEqual,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import type { Draft } from "@/lib/studio";
import type { LaunchRecord } from "@/lib/mainnet";
import { factory, chainReader } from "@/lib/elysio/network";
import { approvalRequest } from "../plan-approval";
import { factoryAbi } from "@/lib/elysio/artifact";
import { nativePayload } from "@/lib/elysio/settings";
import { projectLaunchId } from "@/lib/elysio/project";
import { marketPath } from "@/lib/token-pages";
import { ActionPanel, findLaunch } from "./action-panel";
import { treasury } from "@/lib/elysio/wallet";

async function checkProject(project: string, hash?: Hex, signal?: AbortSignal) {
  const r = await fetch("/api/elysio/project", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project, hash }),
    signal,
    cache: "no-store",
  });
  const data = (await r.json()) as { token: Address | null; error?: string };
  if (!r.ok) throw Error(data.error ?? "Could not check the Elysio launch.");
  return data.token;
}

export function NativeStudioLaunch({
  p,
  project,
  saved,
  revision,
  approved,
  owner,
  record,
  save,
  refresh,
  setBusy,
}: {
  p: Draft;
  project: string | null;
  saved: boolean;
  approved: boolean;
  revision: number;
  owner: string;
  record?: LaunchRecord;
  save: () => Promise<{ id: string; revision: number }>;
  refresh: () => Promise<unknown>;
  setBusy: (busy: boolean) => void;
}) {
  const [issue, setIssue] = useState(""),
    [retry, setRetry] = useState(0),
    [saving, setSaving] = useState(false);
  const [checked, setChecked] = useState<{
    project: string;
    token: Address | null;
  } | null>(null);
  const [receipt, setReceipt] = useState<{
    project: string;
    token: Address;
    hash: Hex;
  } | null>(null);
  useEffect(() => {
    if (!project || !saved) return;
    if (
      record?.token &&
      (receipt?.project !== project ||
        record.hash?.toLowerCase() === receipt.hash.toLowerCase())
    )
      return;
    const controller = new AbortController();
    void checkProject(
      project,
      receipt?.project === project ? receipt.hash : undefined,
      controller.signal,
    )
      .then(async (token) => {
        if (controller.signal.aborted) return;
        setChecked({ project, token });
        setIssue("");
        if (token) await refresh();
      })
      .catch((e) => {
        if (!controller.signal.aborted) setIssue(e.message);
      });
    return () => controller.abort();
  }, [project, saved, record?.token, record?.hash, receipt, refresh, retry]);
  const token =
    record?.token ||
    (project && receipt?.project === project ? receipt.token : null) ||
    (project && checked?.project === project ? checked.token : null);
  async function saveDraft() {
    setSaving(true);
    setBusy(true);
    setIssue("");
    try {
      await save();
    } catch (e) {
      setIssue(e instanceof Error ? e.message : "Could not save the project.");
    } finally {
      setSaving(false);
      setBusy(false);
    }
  }
  return (
    <div className="launch-route">
      <header>
        <b>Elysio · Elysium</b>
      </header>
      <p className="setting-help">
        Continuous HYPE bonding curve. Buy fee {p.settings.elysio.buyFee}% ·
        Sell fee {p.settings.elysio.sellFee}%. Trading fees accrue 80% to the
        buyback treasury and 20% to the deploying wallet.
      </p>
      <small>Buyback treasury</small>
      <code>{treasury}</code>
      {token ? (
        <div className="live-links">
          <a href={marketPath("elysio", token)}>Open token page</a>
        </div>
      ) : !saved || !project ? (
        <button
          className="primary"
          disabled={saving}
          onClick={() => void saveDraft()}
        >
          {saving ? "Saving…" : "Prepare launch on Elysio"}
        </button>
      ) : (
        <ActionPanel
          scope={"studio:" + owner.toLowerCase() + ":" + project}
          identity={JSON.stringify([
            project,
            revision,
            p.name,
            p.ticker,
            p.description,
            p.website,
            p.settings.elysio,
          ])}
          label="Review token launch"
          disabled={!approved || checked?.project !== project || !!issue}
          beforeSend={async () => { await approvalRequest({action:"native", project, revision}); }}
          onWalletBusy={setBusy}
          plan={async (wallet) => {
            if (wallet.toLowerCase() !== owner.toLowerCase())
              throw Error("Connect the wallet that owns this Studio project.");
            const payload = nativePayload(p),
              id = projectLaunchId(project);
            const existing = await chainReader.readContract({
              address: factory,
              abi: factoryAbi,
              functionName: "launches",
              args: [wallet, id],
            });
            if (!isAddressEqual(existing, zeroAddress)) {
              setRetry((n) => n + 1);
              throw Error(
                "This project has already launched on Elysio. Checking its market…",
              );
            }
            return {
              kind: "launch",
              summary: `Launch ${payload.profile.name} ($${payload.profile.symbol}) · buy fee ${p.settings.elysio.buyFee}% · sell fee ${p.settings.elysio.sellFee}%`,
              action: { ...await approvalRequest<{to: Address; data: Hex}>({action:"native", project, revision}), value:0n },
            };
          }}
          onDone={(pending, r) => {
            const token = findLaunch(r, pending.from);
            if (token) setReceipt({ project, token, hash: r.transactionHash });
          }}
        />
      )}
      {issue && (
        <p role="alert">
          {issue}{" "}
          {saved && (
            <button className="text-btn" onClick={() => setRetry((n) => n + 1)}>
              Check again
            </button>
          )}
        </p>
      )}
    </div>
  );
}
