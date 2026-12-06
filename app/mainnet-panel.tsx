"use client";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, Fingerprint, Radio, Wallet } from "lucide-react";
import {
  mainnets,
  terminalUrl,
  launchpadUrl,
  type LaunchRecord,
  type WalletTx,
  type LabelResult,
} from "@/lib/mainnet";
import {
  launchpads,
  routes,
  type Draft,
  type RouteId,
  type LaunchpadId,
} from "@/lib/studio";
import type { Quote } from "@/lib/montra";
import { PlanApproval } from "./plan-approval";
import { NativeStudioLaunch } from "./elysio/studio-launch";
import { LaunchpadLogo } from "./route-settings";
import { examples, marketPath } from "@/lib/token-pages";
import { provider, selectNetwork } from "@/lib/browser-wallet";
import { englishValue } from "@/lib/legacy-display";
type Review = {
  project: string;
  ref: string;
  expires: number;
  from: string | null;
  summary: Record<string, string>;
};
type Approval = { tx: WalletTx; summary: Record<string, string> };
type Context = { id: string; revision: number };
const time = (n: number) => new Date(n).toLocaleString("en-US");
const name = (route: LaunchpadId) =>
  launchpads.find((r) => r.id === route)!.name;
async function post<T>(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const result = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok)
    throw Error(result.error || "The service is unavailable. Try again.");
  return result;
}
const endpoint = (id: RouteId) =>
  id === "montra" ? "/api/attempts" : "/api/launch";
class WalletPreflightError extends Error {}
async function send(tx: WalletTx) {
  try {
    await selectNetworkByTx(tx);
  } catch (e) {
    throw new WalletPreflightError(
      e instanceof Error ? e.message : "Check the wallet account and network.",
    );
  }
  const hash = await provider().request({
    method: "eth_sendTransaction",
    params: [tx],
  });
  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash))
    throw Error(
      "The wallet did not return a valid hash. Check your wallet history.",
    );
  return hash;
}
async function selectNetworkByTx(tx: WalletTx) {
  const route = routes.find((r) => r.chainId === Number(BigInt(tx.chainId)));
  if (!route) throw Error("This transaction uses an unrecognized network.");
  await selectNetwork(route.id, tx.from);
}
function montraSummary(q: Quote): Record<string, string> {
  return {
    "Predicted token address": q.predicted,
    Creator: q.creator,
    "Official factory": q.factory,
    "Quote asset": q.pair,
    Supply: q.supply,
    "Trading fee": q.tradingFee + "%",
    "Opening buy fee": q.earlySeconds
      ? q.earlyFee + "% declining over " + q.earlySeconds + " seconds"
      : "Off",
    "Launch fee": q.fee + " HYPE",
    "Opening buy": q.firstBuy + " HYPE",
    "Minimum received": q.minOut + " tokens",
    "Total before gas": q.totalValue + " HYPE",
    "Estimated gas limit": q.gasCap + " HYPE",
    "Fee recipients": q.feeRecipients.length
      ? q.feeRecipients
          .map(
            (a, i) =>
              (a.toLowerCase() === "0x0000000000000000000000000000000000000001"
                ? "Token holders"
                : a) +
              " " +
              q.feeShares[i] / 100 +
              "%",
          )
          .join(" · ")
      : "Creator wallet 100%",
  };
}
function Details({ values }: { values: Record<string, string> }) {
  return (
    <dl className="live-details">
      {Object.entries(values).map(([k, v]) => (
        <div key={k}>
          <dt>{englishValue(k)}</dt>
          <dd>{englishValue(v)}</dd>
        </div>
      ))}
    </dl>
  );
}
function Terminal({
  record,
  refresh,
}: {
  record: LaunchRecord;
  refresh: () => Promise<unknown>;
}) {
  const { token, route } = record;
  if (!token || route === "elysio") return null;
  return (
    <div className="origin-panel">
      <header>
        <Fingerprint size={16} />
        <b>Verified launchpad · {name(route)}</b>
      </header>
      <p>{englishValue(record.evidence ?? "")}</p>
      <small>Contract address on {mainnets[route].name}</small>
      <code>{token}</code>
      <div className="live-links">
        <a href={marketPath(route, token)}>Open token page</a>
        <a href={launchpadUrl(route, token)} target="_blank" rel="noreferrer">
          View on {name(route)} <ExternalLink size={12} />
        </a>
        <a href={terminalUrl(route, token)} target="_blank" rel="noreferrer">
          View token on GMGN <ExternalLink size={12} />
        </a>
      </div>
      <Tracker route={route} token={token} record={record} refresh={refresh} />
    </div>
  );
}
function Tracker({
  route,
  token,
  record,
  refresh,
}: {
  route: RouteId;
  token: string;
  record?: LaunchRecord;
  refresh?: () => Promise<unknown>;
}) {
  const [enabled, setEnabled] = useState(false),
    [key, setKey] = useState(""),
    [msg, setMsg] = useState(""),
    [working, setWorking] = useState(false);
  const [result, setResult] = useState<LabelResult | null>(null);
  const gmgn = record?.gmgn ?? result;
  async function verify() {
    if (working) return;
    setWorking(true);
    setMsg("");
    try {
      const value = await post<LabelResult>(
        "/api/gmgn",
        { id: record?.project, route, token },
        key ? { "X-Lintas-GMGN": key } : {},
      );
      setKey("");
      setEnabled(false);
      setResult(value);
      if (refresh) await refresh();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setWorking(false);
    }
  }
  return (
    <div className="gmgn-readout">
      <b>GMGN label</b>
      <p>
        {!gmgn
          ? "Not checked yet."
          : gmgn.state === "matched"
            ? "Match · " + gmgn.label
            : gmgn.state === "different"
              ? "GMGN returned a different label · " + gmgn.label
              : "GMGN recognizes this token. Its launchpad label is empty."}
        {gmgn?.platformId ? " · ID " + gmgn.platformId : ""}
      </p>
      {gmgn && <small>Last checked {time(gmgn.checked)}</small>}
      {!enabled ? (
        <button
          type="button"
          className="outline sm"
          onClick={() => setEnabled(true)}
        >
          Check GMGN label
        </button>
      ) : (
        <>
          <label className="setting-field">
            <span>GMGN market data API key</span>
            <input
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="Optional if a server key is configured"
            />
          </label>
          <button
            type="button"
            className="outline sm"
            disabled={working}
            onClick={verify}
          >
            {working ? "Checking…" : "Fetch label"}
          </button>{" "}
          <button
            className="text-btn"
            onClick={() => {
              setKey("");
              setEnabled(false);
            }}
          >
            Close
          </button>
        </>
      )}
      {msg && (
        <p role="alert" className="setting-warning">
          {msg}
        </p>
      )}
    </div>
  );
}
function ExampleTracker({ route }: { route: RouteId }) {
  const token = examples[route].token;
  return (
    <details className="origin-panel example-tracker">
      <summary>Check an example token on GMGN before launch</summary>
      <p>
        This token launched through {name(route)} on {mainnets[route].name}.
        Check how GMGN labels its origin.
      </p>
      <code>{token}</code>
      <div className="live-links">
        <a href={marketPath(route, token)}>Open token page</a>
        <a href={launchpadUrl(route, token)} target="_blank" rel="noreferrer">
          View on {name(route)} <ExternalLink size={12} />
        </a>
        <a href={terminalUrl(route, token)} target="_blank" rel="noreferrer">
          View on GMGN <ExternalLink size={12} />
        </a>
      </div>
      <Tracker route={route} token={token} />
    </details>
  );
}
type PanelProps = {
  saved: boolean;
  ownerAddress: string;
  ownerId: string;
  revision: number;
  gmgnConfigured: boolean;
  p: Draft;
  project: string | null;
  wallet: string;
  records: LaunchRecord[];
  save: () => Promise<Context>;
  refresh: () => Promise<unknown>;
  setBusy: (v: boolean) => void;
  connect: () => void;
};
export function MainnetPanel(props: PanelProps) {
  const [selected, setSelected] = useState<LaunchpadId | null>(null),
    [locked, setLocked] = useState(false);
  const [approvedPlan, setApprovedPlan] = useState("");
  const planId = `${props.ownerId}/${props.project}/${props.revision}`;
  const approved = props.saved && approvedPlan === planId;
  const active =
    selected && props.p.selected.includes(selected)
      ? selected
      : props.p.selected[0];
  const latest = useRef(props);
  latest.current = props;
  const due = useRef(new Map<string, number>());
  useEffect(() => {
    if (!props.project) return;
    let stopped = false,
      running = false;
    async function tick() {
      if (running || stopped || document.hidden) return;
      running = true;
      try {
        const state = latest.current;
        let changed = false;
        for (const r of state.records.filter(
          (x) => x.project === state.project,
        )) {
          if (stopped) break;
          if (
            r.route !== "elysio" &&
            state.gmgnConfigured &&
            r.token &&
            ["listed", "issued"].includes(r.state) &&
            r.gmgn?.state !== "matched"
          ) {
            const key = r.project + "." + r.route;
            const last = Math.max(
              due.current.get(key) ?? 0,
              r.gmgn?.checked ?? 0,
            );
            if (Date.now() - last > 120000) {
              due.current.set(key, Date.now());
              try {
                await post("/api/gmgn", {
                  id: r.project,
                  route: r.route,
                  token: r.token,
                });
                changed = true;
              } catch {}
            }
          }
        }
        if (changed && !stopped) await state.refresh();
      } finally {
        running = false;
      }
    }
    void tick();
    const timer = setInterval(() => {
      void tick();
    }, 18000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [props.project]);
  if (!active) return null;
  return (
    <section className="live-work">
      <div className="settings-title">
        <Radio size={17} />
        <h3>Mainnet launch</h3>
      </div>
      <p className="setting-help">
        Each launchpad creates a separate token contract. Review and confirm
        each launch individually.
      </p>
      <PlanApproval key={props.saved ? planId : "unsaved"} p={props.p} project={props.saved ? props.project : null}
        revision={props.revision} owner={props.ownerId} save={props.save} setApproved={setApprovedPlan} setBusy={v=>{setLocked(v);props.setBusy(v);}} />
      <div className="settings-tabs" aria-label="Select a mainnet route">
        {props.p.selected.map((id) => (
          <button
            disabled={locked}
            key={id}
            type="button"
            aria-pressed={id === active}
            onClick={() => setSelected(id)}
          >
            <LaunchpadLogo id={id} />
            {name(id)}
          </button>
        ))}
      </div>
      {active === "elysio" ? (
        <NativeStudioLaunch
          p={props.p}
          project={props.project}
          saved={props.saved}
          approved={approved}
          revision={props.revision}
          owner={props.ownerAddress}
          record={props.records.find(
            (r) => r.project === props.project && r.route === "elysio",
          )}
          save={props.save}
          refresh={props.refresh}
          setBusy={(v) => {
            setLocked(v);
            props.setBusy(v);
          }}
        />
      ) : (
        <LaunchRoute
          key={`${planId}/${active}/${props.saved}`}
          approved={approved}
          {...props}
          route={active}
          setBusy={(v) => {
            setLocked(v);
            props.setBusy(v);
          }}
        />
      )}
    </section>
  );
}
function LaunchRoute({
  p,
  project,
  wallet,
  records,
  route,
  approved,
  save,
  refresh,
  setBusy,
  connect,
}: PanelProps & { route: RouteId; approved: boolean }) {
  const record = records.find(
    (r) => r.route === route && r.project === project,
  );
  const [review, setReview] = useState<Review | null>(null),
    [approval, setApproval] = useState<Approval | null>(null),
    [approvalHash, setApprovalHash] = useState(""),
    [key, setKey] = useState(""),
    [consent, setConsent] = useState(false),
    [confirmed, setConfirmed] = useState(false),
    [hash, setHash] = useState(""),
    [error, setError] = useState(""),
    [progress, setProgress] = useState("");
  const inFlight = useRef(false),
    workerRef = useRef<Worker | null>(null),
    net = mainnets[route];
  const bankr = route === "bankr",
    live = record && !["failed", "prepared"].includes(record.state);
  const recoveryKey = project ? "lintas:launch:" + project + ":" + route : "";
  useEffect(() => {
    if (!recoveryKey) return;
    try {
      setHash(sessionStorage.getItem(recoveryKey) || "");
    } catch {}
  }, [recoveryKey]);
  useEffect(
    () => () => {
      workerRef.current?.terminate();
    },
    [],
  );
  useEffect(() => {
    if (
      review &&
      review.from &&
      wallet.toLowerCase() !== review.from.toLowerCase()
    ) {
      setReview(null);
      setConfirmed(false);
    }
  }, [wallet, review]);
  async function task(message: string, fn: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setError("");
    setProgress(message);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "The request failed. Check your transaction history.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
      setProgress("");
    }
  }
  async function mine(project: string) {
    return await new Promise<string>((resolve, reject) => {
      const w = new Worker(new URL("./flap-miner.ts", import.meta.url), {
        type: "module",
      });
      workerRef.current = w;
      w.onmessage = (e) => {
        w.terminate();
        workerRef.current = null;
        if (e.data.salt) resolve(e.data.salt);
        else reject(Error(e.data.error));
      };
      w.onerror = () => {
        w.terminate();
        workerRef.current = null;
        reject(Error("The Flap address calculation could not load."));
      };
      w.postMessage({ project, creator: wallet, mode: p.settings.flap.mode });
    });
  }
  const bankrHeaders = (): Record<string, string> =>
    bankr ? { "X-Lintas-Bankr": key.trim() } : {};
  async function prepare() {
    if (!approved) throw Error("Approve the current launch plan first.");
    if (!consent) throw Error("Approve metadata preparation first.");
    if (bankr && !key.trim())
      throw Error("Enter the API key for the Bankr account issuing the token.");
    if (!bankr) {
      if (!wallet) throw Error("Connect the creator wallet.");
      await selectNetwork(route, wallet);
    }
    if (approvalHash) {
      const receipt = (await provider().request({
        method: "eth_getTransactionReceipt",
        params: [approvalHash],
      })) as { status?: string } | null;
      if (!receipt)
        throw Error(
          "The ERC-20 approval is pending. Try again once it is confirmed.",
        );
      setApprovalHash("");
      if (receipt.status !== "0x1")
        throw Error("The ERC-20 approval failed. Check the transaction.");
    }
    const saved = await save();
    let salt: string | undefined;
    if (route === "flap") {
      setProgress("Calculating the Flap token address…");
      salt = await mine(saved.id);
    }
    setProgress("Checking configuration on " + name(route) + "…");
    const response = await post<{
      approval?: Approval;
      quote?: Quote;
      summary: Record<string, string>;
      ref: string;
      from: string | null;
      expires: number;
    }>(
      endpoint(route),
      {
        id: saved.id,
        revision: saved.revision,
        route,
        action: "prepare",
        address: wallet || undefined,
        salt,
        consent: true,
      },
      bankrHeaders(),
    );
    if (response.approval) {
      setApproval(response.approval);
      return;
    }
    const q = response.quote;
    setApproval(null);
    setConfirmed(false);
    setReview({
      project: saved.id,
      ref: response.ref,
      expires: q?.expires ?? response.expires,
      from: q?.creator ?? response.from,
      summary: q ? montraSummary(q) : response.summary,
    });
  }
  async function confirmLaunch() {
    if (!review || !confirmed || Date.now() > review.expires)
      throw Error(
        "This review has expired or requires approval. Prepare a new review.",
      );
    const args = { id: review.project, route, ref: review.ref };
    if (bankr) {
      try {
        await post(
          "/api/launch",
          { ...args, action: "submit", consent: true },
          bankrHeaders(),
        );
      } finally {
        setReview(null);
        setKey("");
        await refresh();
      }
      return;
    }
    if (!review.from) throw Error("The creator wallet is unavailable.");
    await selectNetwork(route, review.from);
    const { tx } = await post<{ tx: WalletTx }>(endpoint(route), {
      ...args,
      action: "reserve",
    });
    try {
      let result: string;
      try {
        result = await send(tx);
      } catch (e) {
        if (
          e instanceof WalletPreflightError ||
          (e as { code?: number }).code === 4001
        )
          await post(endpoint(route), { ...args, action: "rejected" });
        throw e;
      }
      setHash(result);
      try {
        sessionStorage.setItem(
          "lintas:launch:" + review.project + ":" + route,
          result,
        );
      } catch {}
      await post(endpoint(route), { ...args, action: "sent", hash: result });
    } finally {
      setReview(null);
      await refresh();
    }
  }
  async function check() {
    if (!project) return;
    const typed = hash.trim();
    if (typed && !/^0x[0-9a-fA-F]{64}$/.test(typed))
      throw Error(
        "Enter a transaction hash starting with 0x followed by 64 hexadecimal characters.",
      );
    const result = await post<{ state: string }>(endpoint(route), {
      id: project,
      route,
      action: "check",
      hash: typed || undefined,
    });
    if (result.state === "pending" && !record?.hash)
      setError("The transaction receipt is not final yet. Check again.");
    await refresh();
  }
  return (
    <div className="launch-route">
      <div className="settings-head">
        <h4>
          {name(route)} · {net.name}
        </h4>
        <span className="route-mode">Mainnet {net.id}</span>
      </div>
      {live ? (
        <>
          <p>
            <b>
              {
                (
                  {
                    signing: "Awaiting submission result",
                    pending: "Awaiting mainnet confirmation",
                    issued: "Launched and verified",
                    listed: "Launched and listed on Montra",
                  } as Record<string, string>
                )[record.state]
              }
            </b>
          </p>
          {record.hash && (
            <>
              <small>Transaction hash</small>
              <code>{record.hash}</code>
            </>
          )}
          {["signing", "pending"].includes(record.state) && (
            <>
              <p className="setting-help">
                If confirmation is delayed, enter the transaction hash from your
                wallet or Bankr history.
              </p>
              <label className="setting-field">
                <span>Transaction hash to check</span>
                <input
                  value={hash}
                  placeholder={record.hash ?? "0x…"}
                  onChange={(e) => setHash(e.target.value)}
                />
              </label>
              <button
                className="outline sm"
                disabled={!!progress || (!record.hash && !hash)}
                onClick={() => task("Checking mainnet…", check)}
              >
                Check transaction
              </button>
            </>
          )}
          {record.token && ["issued", "listed"].includes(record.state) && (
            <Terminal record={record} refresh={refresh} />
          )}
          {route === "pons" &&
            record.token &&
            p.settings.pons.feeDestination === "holders" && (
              <p className="setting-help">
                Enable “Share fees with holders” on the Pons token page. Fees go
                to the creator wallet until both steps are confirmed.
              </p>
            )}
        </>
      ) : (
        <>
          {record?.state === "failed" && (
            <p className="setting-warning">
              The previous attempt failed or was canceled. Review the settings
              before trying again.
            </p>
          )}
          {bankr ? (
            <>
              <p className="setting-help">
                Bankr launches through your Bankr account’s signing wallet. Use
                an API key with Token Launch permission. The key is used for
                this request and its confirmation.
              </p>
              <label className="setting-field">
                <span>Bankr API key</span>
                <input
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={key}
                  placeholder={
                    p.settings.bankr.account === "partner"
                      ? "bk_ptr_…"
                      : "bk_usr_…"
                  }
                  onChange={(e) => setKey(e.target.value)}
                />
              </label>
            </>
          ) : !wallet ? (
            <button type="button" className="outline" onClick={connect}>
              <Wallet size={15} />
              Connect creator wallet
            </button>
          ) : (
            <p className="setting-help">
              Creator wallet <code>{wallet}</code>
            </p>
          )}
          {!review && !approval && (
            <>
              <label className="confirm">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                I approve using this profile and logo to prepare a launch on{" "}
                {name(route)}.
              </label>
              <button
                className="primary"
                disabled={
                  !!progress ||
                  !approved ||
                  !consent ||
                  (bankr ? !key.trim() : !wallet) ||
                  ((bankr || route === "pons") && !!p.logo && !p.publicLogoUrl.trim()) ||
                  ((route === "montra" || route === "flap") && !p.logo)
                }
                onClick={() => task("Preparing launch…", prepare)}
              >
                {approvalHash
                  ? "Check approval and prepare transaction"
                  : "Prepare launch on " + name(route)}
              </button>
              {(route === "montra" || route === "flap") && !p.logo && (
                <p className="setting-help">
                  Add a logo in the Token profile step.
                </p>
              )}
            </>
          )}
          {approval && (
            <>
              <b>Opening buy approval</b>
              <Details values={approval.summary} />
              <button
                className="outline"
                disabled={!!progress}
                onClick={() =>
                  task("Waiting for wallet approval…", async () => {
                    const h = await send(approval.tx);
                    setApprovalHash(h);
                    setApproval(null);
                  })
                }
              >
                Approve this amount in your wallet
              </button>{" "}
              <button
                className="text-btn"
                disabled={!!progress}
                onClick={() => setApproval(null)}
              >
                Cancel
              </button>
            </>
          )}
          {approvalHash && (
            <>
              <small>ERC-20 approval hash</small>
              <code>{approvalHash}</code>
            </>
          )}
          {review && (
            <>
              <Details values={review.summary} />
              <small>Estimate valid until {time(review.expires)}.</small>
              <label className="confirm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                />
                {bankr
                  ? "I authorize Bankr to launch this token now through my Bankr account."
                  : "I approve the details above for review and signature in my wallet."}
              </label>
              <div className="row-actions">
                <button
                  className="primary"
                  disabled={!!progress || !confirmed}
                  onClick={() =>
                    task("Waiting for confirmation…", confirmLaunch)
                  }
                >
                  {bankr ? "Launch through Bankr" : "Deploy token with wallet"}
                </button>
                <button
                  className="text-btn"
                  disabled={!!progress}
                  onClick={() => {
                    setConfirmed(false);
                    setReview(null);
                  }}
                >
                  Prepare again
                </button>
              </div>
            </>
          )}
        </>
      )}
      {!live && <ExampleTracker route={route} />}
      {progress && (
        <p role="status" className="setting-help">
          {progress}
        </p>
      )}
      {error && (
        <p role="alert" className="setting-warning">
          {error}
        </p>
      )}
    </div>
  );
}
