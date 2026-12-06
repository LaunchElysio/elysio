"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, RefreshCw } from "lucide-react";
import { routes, type RouteId } from "@/lib/studio";
import type { PortfolioPage, WalletActivity } from "@/lib/portfolio-types";
import type { WalletProfile } from "@/lib/wallet-session";
import { explorer, marketPath } from "@/lib/token-pages";
import { TokenLogo } from "../token-logo";
import { walletRequest } from "./wallet-request";

type History = {
  activity: WalletActivity[];
  from: number;
  to: number;
  next: number | null;
};
type NetworkState = {
  page?: PortfolioPage;
  history?: History;
  error?: string;
  historyError?: string;
  busy?: boolean;
  historyBusy?: boolean;
};
type View = "Holdings" | "Purchased tokens" | "Activity";
const money = (n: number) =>
  n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: n > 0 && n < 0.01 ? 6 : 2,
  });
const qty = (s: string) => {
  const n = Number(s);
  if (!Number.isFinite(n)) return s;
  if (n > 0 && n < 0.000001) return n.toExponential(2);
  return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
};
const short = (v: string) => v.slice(0, 6) + "…" + v.slice(-4);
function assetLink(route: RouteId, token: string, market: boolean) {
  return market ? marketPath(route, token) : explorer(route, "address", token);
}
const chainName = (id: RouteId) => routes.find((r) => r.id === id)!.chain;
function mergePage(
  old: PortfolioPage | undefined,
  page: PortfolioPage,
): PortfolioPage {
  if (!old) return page;
  const held = new Map(old.holdings.map((t) => [t.token.toLowerCase(), t]));
  for (const t of page.holdings) {
    const prior = held.get(t.token.toLowerCase());
    held.set(t.token.toLowerCase(), {
      ...prior,
      ...t,
      usd: t.usd ?? prior?.usd ?? null,
      market: t.market || !!prior?.market,
    });
  }
  return {
    ...old,
    holdings: [...held.values()],
    activity: [...old.activity, ...page.activity],
    notes: [...new Set([...old.notes, ...page.notes])],
    next: page.next,
  };
}
export function ProfileDashboard({
  profile,
  update,
  expired,
}: {
  profile: WalletProfile;
  update: (p: WalletProfile) => void;
  expired: () => void;
}) {
  const [data, setData] = useState<Partial<Record<RouteId, NetworkState>>>({}),
    [filter, setFilter] = useState<RouteId | "all">("all"),
    [view, setView] = useState<View>("Holdings");
  const [editing, setEditing] = useState(false),
    [name, setName] = useState(profile.displayName),
    [saving, setSaving] = useState(false),
    [accountNote, setAccountNote] = useState("");
  const ctl = useRef<AbortController | null>(null),
    pending = useRef(new Set<string>()),
    expire = useRef(expired);
  useEffect(() => {
    expire.current = expired;
  }, [expired]);
  const load = useCallback(
    async (
      route: RouteId,
      history: boolean,
      cursor: string | number | null = null,
    ) => {
      const current = ctl.current;
      if (!current || current.signal.aborted) return;
      const k = route + (history ? "history" : "assets");
      if (pending.current.has(k)) return;
      pending.current.add(k);
      function change(fn: (s: NetworkState) => NetworkState) {
        if (!current?.signal.aborted)
          setData((prev) => ({ ...prev, [route]: fn(prev[route] ?? {}) }));
      }
      change((s) => ({
        ...s,
        ...(history
          ? { historyBusy: true, historyError: undefined }
          : { busy: true, error: undefined }),
      }));
      try {
        const params = new URLSearchParams({ route });
        if (history) params.set("view", "history");
        if (cursor !== null) params.set("cursor", String(cursor));
        const response = await fetch("/api/portfolio?" + params, {
          cache: "no-store",
          signal: current.signal,
        });
        if (response.status === 401) {
          if (!current.signal.aborted) expire.current();
          return;
        }
        const result = await response.json();
        if (!response.ok)
          throw Error(
            (result as { error?: string }).error ||
              "Could not load wallet data.",
          );
        if (history) {
          const h = result as History;
          change((s) => ({
            ...s,
            history:
              cursor === null || !s.history
                ? h
                : {
                    ...h,
                    to: s.history.to,
                    activity: [...s.history.activity, ...h.activity],
                  },
          }));
        } else
          change((s) => ({
            ...s,
            page: mergePage(
              cursor === null ? undefined : s.page,
              result as PortfolioPage,
            ),
          }));
      } catch (e) {
        if (!current.signal.aborted) {
          const message =
            e instanceof Error ? e.message : "Could not load wallet data.";
          change((s) => ({
            ...s,
            ...(history ? { historyError: message } : { error: message }),
          }));
        }
      } finally {
        if (!current.signal.aborted) {
          pending.current.delete(k);
          change((s) => ({
            ...s,
            ...(history ? { historyBusy: false } : { busy: false }),
          }));
        }
      }
    },
    [],
  );
  const refresh = useCallback(() => {
    ctl.current?.abort();
    ctl.current = new AbortController();
    pending.current.clear();
    setData({});
    for (const route of routes) {
      void load(route.id, false);
      if (route.id === "bankr" || route.id === "flap")
        void load(route.id, true);
    }
  }, [load]);
  useEffect(() => {
    refresh();
    return () => ctl.current?.abort();
  }, [refresh]);
  const visible = routes.filter((r) => filter === "all" || r.id === filter);
  const held = visible
    .flatMap((r) =>
      (data[r.id]?.page?.holdings ?? []).map((h) => ({ ...h, route: r.id })),
    )
    .sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1));
  const allActivity = visible
    .flatMap((r) =>
      [
        ...(data[r.id]?.page?.activity ?? []),
        ...(data[r.id]?.history?.activity ?? []),
      ].map((a) => ({ ...a, route: r.id })),
    )
    .sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const distinct = new Map<string, (typeof allActivity)[number]>();
  for (const a of allActivity) {
    const k =
      a.route + a.token.toLowerCase() + (a.hash?.toLowerCase() ?? a.side);
    const old = distinct.get(k);
    if (!old || a.side === "Buy" || a.side === "Sell") distinct.set(k, a);
  }
  const activity = [...distinct.values()];
  const buys = new Map<
    string,
    {
      token: string;
      route: RouteId;
      symbol: string;
      market: boolean;
      count: number;
      at: number | null;
    }
  >();
  for (const a of activity) {
    if (a.side !== "Buy") continue;
    const key = a.route + a.token,
      prior = buys.get(key);
    buys.set(key, {
      ...a,
      count: (prior?.count ?? 0) + (a.count ?? 1),
      at: prior?.at ?? a.at,
    });
  }
  const values = [
    ...visible.map((r) => data[r.id]?.page?.nativeUsd),
    ...held.map((h) => h.usd),
  ].filter((v): v is number => v != null && Number.isFinite(v));
  const loading = visible.some(
    (r) => data[r.id]?.busy || (view !== "Holdings" && data[r.id]?.historyBusy),
  );
  async function edit() {
    setSaving(true);
    setAccountNote("");
    try {
      const d = await walletRequest<{ profile: WalletProfile }>({
        action: "rename",
        displayName: name,
      });
      update(d.profile);
      setEditing(false);
    } catch (e) {
      setAccountNote(
        e instanceof Error ? e.message : "Could not update your profile.",
      );
    } finally {
      setSaving(false);
    }
  }
  const date = (n: number | null) =>
    n
      ? new Date(n).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "—";
  return (
    <main className="wallet-page">
      <header className="wallet-heading">
        <div>
          <h1>{profile.displayName || "Wallet profile"}</h1>
          <button
            className="wallet-address"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(profile.address);
                setAccountNote("Address copied.");
              } catch {
                setAccountNote(profile.address);
              }
            }}
            title={profile.address}
          >
            {short(profile.address)} <Copy size={14} />
          </button>
          <small>Joined {date(profile.createdAt)}</small>
        </div>
        <div className="wallet-tools">
          <button
            onClick={() => {
              setName(profile.displayName);
              setEditing(!editing);
            }}
          >
            Edit profile
          </button>
          <a href="/?view=projects">My projects</a>
          <button
            onClick={refresh}
            aria-label="Refresh wallet data"
            title="Refresh wallet data"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </header>
      {editing && (
        <form
          className="wallet-edit"
          onSubmit={(e) => {
            e.preventDefault();
            void edit();
          }}
        >
          <label>
            Display name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={48}
              autoFocus
            />
          </label>
          <button disabled={saving}>Save</button>
          <button type="button" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </form>
      )}
      {accountNote && <p role="status">{accountNote}</p>}
      <section className="wallet-summary">
        <div>
          <small>Priced portfolio value</small>
          <strong>
            {values.length ? money(values.reduce((a, b) => a + b, 0)) : "—"}
          </strong>
          <small>Includes loaded assets with a USD price.</small>
        </div>
        <label>
          Network
          <select
            aria-label="Network"
            value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}
          >
            <option value="all">All networks</option>
            {routes.map((r) => (
              <option value={r.id} key={r.id}>
                {r.chain}
              </option>
            ))}
          </select>
        </label>
      </section>
      <h2>Native balances</h2>
      <div className="wallet-networks">
        {visible.map((r) => {
          const s = data[r.id],
            p = s?.page;
          return (
            <article key={r.id}>
              <header>
                <img src={"/launchpads/" + r.id + ".png"} alt="" />
                <span>
                  {r.chain}
                  <small>{r.name}</small>
                </span>
              </header>
              <b title={p?.native ?? undefined}>
                {p?.native != null
                  ? qty(p.native) + " " + r.fee
                  : s?.busy
                    ? "Loading…"
                    : "Unavailable"}
              </b>
              <small>
                {p?.nativeUsd != null ? money(p.nativeUsd) : "USD unavailable"}
              </small>
              <a
                href={explorer(r.id, "address", profile.address)}
                target="_blank"
                rel="noreferrer"
              >
                View on explorer
              </a>
            </article>
          );
        })}
      </div>
      <section className="wallet-ledger">
        <div className="wallet-tabs" aria-label="Portfolio views">
          {(["Holdings", "Purchased tokens", "Activity"] as const).map((v) => (
            <button
              aria-pressed={view === v}
              key={v}
              onClick={() => setView(v)}
            >
              {v}
            </button>
          ))}
        </div>
        {view === "Holdings" ? (
          <div className="wallet-table">
            <table>
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Network</th>
                  <th>Balance</th>
                  <th>Value</th>
                </tr>
              </thead>
              <tbody>
                {held.map((h) => (
                  <tr key={h.route + h.token}>
                    <td>
                      <div className="wallet-asset">
                        <span className="wallet-asset-logo">
                          <TokenLogo src={h.logo ?? ""} label="" lazy>
                            {(h.symbol || "?").slice(0, 2)}
                          </TokenLogo>
                        </span>
                        <span>
                          <a href={assetLink(h.route, h.token, h.market)}>
                            {h.symbol || short(h.token)}
                          </a>
                          <small>{h.name}</small>
                        </span>
                      </div>
                    </td>
                    <td>{chainName(h.route)}</td>
                    <td title={h.amount}>{qty(h.amount)}</td>
                    <td>{h.usd !== null ? money(h.usd) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!held.length && (
              <p>
                {loading
                  ? "Loading holdings…"
                  : "No holdings found in the loaded data."}
              </p>
            )}
          </div>
        ) : view === "Purchased tokens" ? (
          <div className="wallet-table">
            <table>
              <thead>
                <tr>
                  <th>Token</th>
                  <th>Network</th>
                  <th>Buys</th>
                  <th>Latest known buy</th>
                </tr>
              </thead>
              <tbody>
                {[...buys.values()].map((b) => (
                  <tr key={b.route + b.token}>
                    <td>
                      <a href={assetLink(b.route, b.token, b.market)}>
                        {b.symbol || short(b.token)}
                      </a>
                    </td>
                    <td>{chainName(b.route)}</td>
                    <td>{b.count}</td>
                    <td>{date(b.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!buys.size && (
              <p>
                {loading
                  ? "Checking purchases…"
                  : "No confirmed purchases in the loaded history."}
              </p>
            )}
          </div>
        ) : (
          <div className="wallet-table">
            <table>
              <thead>
                <tr>
                  <th>Activity</th>
                  <th>Token</th>
                  <th>Network</th>
                  <th>Amount</th>
                  <th>Date / transaction</th>
                </tr>
              </thead>
              <tbody>
                {activity.map((a, i) => (
                  <tr key={a.route + a.token + (a.hash ?? a.side) + i}>
                    <td>
                      <span
                        className={"wallet-side side-" + a.side.toLowerCase()}
                      >
                        {a.side}
                      </span>
                      {a.count && <small>{a.count} total</small>}
                    </td>
                    <td>
                      <a href={assetLink(a.route, a.token, a.market)}>
                        {a.symbol || short(a.token)}
                      </a>
                    </td>
                    <td>{chainName(a.route)}</td>
                    <td title={a.amount ?? undefined}>
                      {a.amount === null ? "—" : qty(a.amount)}
                    </td>
                    <td>
                      {a.hash ? (
                        <a
                          href={explorer(a.route, "tx", a.hash)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {a.at ? date(a.at) : short(a.hash)}
                        </a>
                      ) : (
                        date(a.at)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!activity.length && (
              <p>
                {loading
                  ? "Loading activity…"
                  : "No activity found in the loaded history."}
              </p>
            )}
          </div>
        )}
        <div className="wallet-coverage">
          {visible.map((r) => {
            const s = data[r.id];
            const h = s?.history;
            return (
              <div key={r.id}>
                <strong>{r.name}</strong>
                <div>
                  {view === "Holdings"
                    ? r.id === "bankr"
                      ? "Indexed Base launch tokens."
                      : r.id === "flap"
                        ? "Indexed launch tokens and BSC wallet holdings."
                        : "Positions indexed by " + r.name + "."
                    : r.id === "montra"
                      ? "Up to 100 recent trades."
                      : r.id === "pons"
                        ? "Aggregate buys and sells per position."
                        : h
                          ? "Saved trades and finalized blocks " +
                            h.from.toLocaleString("en-US") +
                            "–" +
                            h.to.toLocaleString("en-US") +
                            "."
                          : "Checking finalized blocks."}
                  {s?.page?.notes.map((n) => (
                    <small key={n}>{n}</small>
                  ))}
                  {s?.error && <small role="status">{s.error}</small>}
                  {view !== "Holdings" && s?.historyError && (
                    <small role="status">{s.historyError}</small>
                  )}
                </div>
                {view === "Holdings" && s?.page?.next && (
                  <button
                    disabled={s.busy}
                    onClick={() => void load(r.id, false, s.page!.next)}
                  >
                    Load more holdings
                  </button>
                )}
                {view !== "Holdings" &&
                  (r.id === "bankr" || r.id === "flap") &&
                  (h?.next != null || s?.historyError) && (
                    <button
                      disabled={s?.historyBusy}
                      onClick={() => void load(r.id, true, h?.next ?? null)}
                    >
                      {s?.historyError
                        ? "Retry history"
                        : "Load earlier activity"}
                    </button>
                  )}
              </div>
            );
          })}
        </div>
      </section>
    </main>
  );
}
