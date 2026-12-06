"use client";
import {
  useEffect,
  useState,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { stringToHex } from "viem";
import { provider } from "@/lib/browser-wallet";
import { launchPlanDigest, planContents } from "@/lib/launch-plan";
import {
  algorithm,
  enrollmentMessage,
  planMessage,
  toBase64,
  verifyApproval,
  type PlanStatement,
} from "@/lib/plan-signature";
import { createKeyFile, openKeyFile } from "@/lib/approval-key-file";
import type { Draft } from "@/lib/studio";

type Status = {
  approved: boolean;
  registration: { origin: string; walletSignature: string } | null;
  statement: PlanStatement;
  publicKey: string | null;
  signature: string | null;
};
export async function approvalRequest<T>(
  body: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/plan-approval", {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok)
    throw Error(data.error || "Could not verify the launch plan. Try again.");
  return data;
}
function download(filename: string, value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
export function PlanApproval({
  p,
  project,
  revision,
  owner,
  save,
  setApproved,
  setBusy,
}: {
  p: Draft;
  project: string | null;
  revision: number;
  owner: string;
  save: () => Promise<{ id: string; revision: number }>;
  setApproved: Dispatch<SetStateAction<string>>;
  setBusy: (v: boolean) => void;
}) {
  const [status, setStatus] = useState<Status | null>(null),
    [password, setPassword] = useState(""),
    [file, setFile] = useState<File | null>(null),
    [busy, setWorking] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [retry, setRetry] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    if (!project) return;
    const control = new AbortController();
    async function load() {
      const result = await approvalRequest<Status>(
        { action: "status", project, revision },
        control.signal,
      );
      const digest = await launchPlanDigest(p);
      if (
        result.statement.owner !== owner ||
        result.statement.origin !== location.origin ||
        result.statement.project !== project ||
        result.statement.revision !== revision ||
        result.statement.digest !== digest
      )
        throw Error(
          "The saved plan differs from this screen. Reload your project.",
        );
      if (
        result.approved &&
        (!result.publicKey ||
          !result.signature ||
          !verifyApproval(result.statement, result.publicKey, result.signature))
      )
        throw Error("The stored approval could not be verified.");
      if (!control.signal.aborted) {
        setStatus(result);
        setError("");
        setApproved(result.approved ? `${owner}/${project}/${revision}` : "");
      }
    }
    void load().catch((e) => {
      if (!control.signal.aborted) {
        setStatus(null);
        setApproved("");
        setError(e instanceof Error ? e.message : "Could not load approval.");
      }
    });
    return () => control.abort();
  }, [project, revision, p, owner, retry, setApproved]);
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setWorking(true);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not approve the plan.");
    } finally {
      lock.current = false;
      setWorking(false);
      setBusy(false);
    }
  }
  async function sign() {
    if (!project || !file || !status)
      throw Error("Select your approval key file.");
    if (file.size > 1024) throw Error("Choose an Elysio approval key file.");
    const seed = await openKeyFile(await file.text(), password);
    const keys = ml_dsa65.keygen(seed);
    seed.fill(0);
    let signature: string;
    const publicKey = toBase64(keys.publicKey);
    try {
      if (status.publicKey && publicKey !== status.publicKey)
        throw Error("Choose the key registered to this wallet.");
      signature = toBase64(
        ml_dsa65.sign(planMessage(status.statement), keys.secretKey),
      );
    } finally {
      keys.secretKey.fill(0);
    }
    let walletSignature: unknown;
    if (!status.publicKey) {
      const address = owner.split(":").at(-1)!;
      const message = await enrollmentMessage(
        location.origin,
        owner,
        publicKey,
      );
      walletSignature = await provider().request({
        method: "personal_sign",
        params: [stringToHex(message), address],
      });
    }
    const result = await approvalRequest<Status>({
      action: "approve",
      project,
      revision,
      publicKey,
      signature,
      walletSignature,
    });
    if (
      !result.approved ||
      result.publicKey !== publicKey ||
      !result.signature ||
      !verifyApproval(status.statement, publicKey, result.signature)
    )
      throw Error("Approval could not be confirmed.");
    setStatus(result);
    setApproved(`${owner}/${project}/${revision}`);
    setFile(null);
    setPassword("");
  }
  return (
    <section className="launch-route" aria-label="Post-quantum plan approval">
      <h4>Post-quantum plan approval</h4>
      {!project ? (
        <>
          <p className="setting-help">
            Save the token profile and selected launchpad settings before
            signing.
          </p>
          <button
            className="outline"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await save();
              })
            }
          >
            Save plan for approval
          </button>
        </>
      ) : !status ? (
        <p role="status">
          {error ? (
            <button className="outline" onClick={() => setRetry((n) => n + 1)}>
              Retry approval check
            </button>
          ) : (
            "Checking the saved plan…"
          )}
        </p>
      ) : status.approved ? (
        <>
          <p role="status">
            Revision {revision} approved with {algorithm}.
          </p>
          <button
            className="text-btn"
            onClick={() =>
              download(`elysio-${project}-r${revision}-proof.json`, {
                algorithm,
                registration: status.registration,
                plan: planContents(p),
                statement: status.statement,
                publicKey: status.publicKey,
                signature: status.signature,
              })
            }
          >
            Download approval proof
          </button>
        </>
      ) : (
        <>
          <p className="setting-help">
            Approve revision {revision} with {algorithm}. Your wallet or
            launchpad still confirms each transaction.
          </p>
          {!status.publicKey && (
            <p className="setting-help">
              Create an encrypted key file, then select it below. Keep the file
              and passphrase for future plans. Your wallet confirms registration
              once.
            </p>
          )}
          <label className="setting-field">
            <span>Key file passphrase</span>
            <input
              type="password"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {!status.publicKey && (
            <button
              className="outline"
              disabled={busy || password.length < 12}
              onClick={() =>
                void run(async () => {
                  download(
                    "elysio-approval-key.json",
                    await createKeyFile(password),
                  );
                  setNotice(
                    "Key file downloaded. Select it below to confirm your backup.",
                  );
                })
              }
            >
              Create encrypted key file
            </button>
          )}
          {!status.publicKey && (
            <small>Use at least 12 characters for a new key file.</small>
          )}
          <label className="setting-field">
            <span>Approval key file</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
          <button
            className="primary"
            disabled={busy || !file || !password}
            onClick={() => void run(sign)}
          >
            {busy ? "Working…" : "Sign launch plan"}
          </button>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
