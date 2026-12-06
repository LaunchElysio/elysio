"use client";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Gauge, RefreshCw, Search, Sparkles } from "lucide-react";
import {
  feedVenues as routes,
  type FeedVenue as RouteId,
  type FeedToken as CatalogToken,
  venueLogo,
  catalogEndpoint,
} from "@/lib/feed-venues";
import { marketPath } from "@/lib/token-pages";
import { almostBondBps, stages, type CatalogStage } from "@/lib/catalog-types";
import { TokenLogo } from "../token-logo";
import { TokenSocials } from "../token-socials";
import { useStageSource } from "./use-stage-source";

function addressLabel(value: string) {
  return value.slice(0, 6) + "…" + value.slice(-4);
}
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});
function launchDate(value: number | null) {
  return value === null || !Number.isFinite(value)
    ? "—"
    : dateFormat.format(value);
}
function TokenImage({ item }: { item: CatalogToken }) {
  return (
    <span className={"launch-avatar avatar-" + item.route}>
      <TokenLogo src={item.logo} label="" lazy>
        <span>
          {Array.from(item.symbol === "—" ? item.name : item.symbol)
            .slice(0, 2)
            .join("")
            .toUpperCase()}
        </span>
      </TokenLogo>
    </span>
  );
}
const stageCopy = {
  new: {
    name: "New Launch",
    sub: "Latest token creations",
    label: "Launched · UTC",
    icon: Sparkles,
  },
  almost: {
    name: "Almost Bond",
    sub: "From " + almostBondBps / 100 + "% until graduation is confirmed",
    label: "Target progress",
    icon: Gauge,
  },
  bonding: {
    name: "Bonded",
    sub: "Confirmed graduations",
    label: "Reached · UTC",
    icon: CheckCircle2,
  },
};
const venueNames = Object.fromEntries(routes.map((r) => [r.id, r.name]));
function eventTime(t: CatalogToken, stage: CatalogStage) {
  const value =
    stage !== "bonding"
      ? t.createdAt
      : t.bond?.kind === "graduated"
        ? t.bond.at
        : null;
  return value && Number.isFinite(new Date(value).getTime())
    ? Number(value)
    : null;
}
function TokenRow({ t, stage }: { t: CatalogToken; stage: CatalogStage }) {
  const at = eventTime(t, stage);
  const progress =
    stage === "almost" && t.bond && "progressBps" in t.bond
      ? t.bond.progressBps
      : null;
  return (
    <li data-venue={t.route}>
      <a
        href={marketPath(t.route, t.token)}
        aria-label={
          "Open " + t.name + " (" + t.symbol + ") on " + venueNames[t.route]
        }
      >
        <TokenImage item={t} />
        <span className="feed-token">
          <b title={t.name}>{t.name}</b>
          <small>{t.symbol}</small>
        </span>
        <span className="token-venue">
          <img src={venueLogo(t.route)} alt="" />
          {venueNames[t.route]}
        </span>
        <span className="feed-meta">
          <span className="feed-address" title={t.token}>
            {addressLabel(t.token)}
          </span>
          {progress !== null ? (
            <span className="bond-progress" title="Progress toward graduation">
              <progress
                value={progress}
                max={10000}
                aria-label="Bonding progress"
              />
              {(progress / 100).toLocaleString("en-US", {
                maximumFractionDigits: 2,
              })}
              %
            </span>
          ) : (
            <time dateTime={at ? new Date(at).toISOString() : undefined}>
              {launchDate(at)}
            </time>
          )}
        </span>
        {(stage === "bonding" ||
          t.bond?.kind === "direct" ||
          t.bond?.kind === "pending") && (
          <span className="bond-kind">
            {t.bond?.kind === "direct"
              ? "Direct pool"
              : t.bond?.kind === "pending"
                ? "Awaiting graduation"
                : t.route === "montra"
                  ? "Graduation line confirmed"
                  : "Graduated"}
          </span>
        )}
        {t.description && (
          <span className="token-excerpt" title={t.description}>
            {t.description}
          </span>
        )}
      </a>
      <TokenSocials links={t.socials} />
    </li>
  );
}
function useSources(stage: CatalogStage, selected: RouteId[]) {
  return [
    useStageSource("elysio", stage, selected),
    useStageSource("montra", stage, selected),
    useStageSource("pons", stage, selected),
    useStageSource("bankr", stage, selected),
    useStageSource("flap", stage, selected),
  ].filter((s) => s.enabled);
}

function StageFeed({
  stage,
  selected,
  query,
  sources,
  visibleLane,
}: {
  sources: ReturnType<typeof useSources>;
  visibleLane: Map<string, CatalogStage>;
  stage: CatalogStage;
  selected: RouteId[];
  query: string;
}) {
  const copy = stageCopy[stage],
    Icon = copy.icon;
  const rows = sources
    .flatMap((s) => s.tokens)
    .filter((t) => visibleLane.get(t.route + t.token) === stage)
    .filter(
      (t) =>
        !query ||
        [
          t.name,
          t.symbol,
          t.token,
          t.pair ?? "",
          venueNames[t.route],
          t.description,
          ...Object.values(t.socials ?? {}),
        ].some((v) => v.toLowerCase().includes(query)),
    )
    .sort((a, b) => {
      if (
        stage === "almost" &&
        a.bond &&
        "progressBps" in a.bond &&
        b.bond &&
        "progressBps" in b.bond &&
        a.bond.progressBps !== b.bond.progressBps
      )
        return b.bond.progressBps - a.bond.progressBps;
      return (
        (eventTime(b, stage) ?? 0) - (eventTime(a, stage) ?? 0) ||
        a.route.localeCompare(b.route) ||
        a.token.localeCompare(b.token)
      );
    });
  const busy = sources.some((s) => s.loading),
    unavailable = sources.filter((s) => s.failed || s.stale);
  const more = sources.filter((s) => s.next && !s.failed && !s.stale);
  const times = sources
    .map((s) => s.asOf)
    .filter((at) => at > 0 && Number.isFinite(new Date(at).getTime()));
  const updated = times.length
    ? new Date(Math.min(...times)).toISOString().slice(11, 16) + " UTC"
    : "";
  const notice = unavailable.length
    ? "Feed delayed · " + unavailable.map((s) => venueNames[s.route]).join(", ")
    : busy
      ? "Updating…"
      : updated
        ? "Updated " + updated
        : "";
  let empty = "No matching tokens on the loaded pages.";
  if (!selected.length) empty = "Select a launchpad to see tokens.";
  else if (!sources.length) empty = "Bankr launches directly into a pool.";
  else if (busy) empty = "Reading launchpads…";
  else if (!query && !unavailable.length)
    empty = "No qualifying tokens on the loaded pages.";
  else if (!query && unavailable.length)
    empty = "Some launchpad data is unavailable.";
  return (
    <section
      className="launch-feed"
      aria-labelledby={"stage-" + stage}
      data-stage={stage}
    >
      <header className="feed-heading">
        <Icon size={23} aria-hidden="true" />
        <div>
          <h2 id={"stage-" + stage}>{copy.name}</h2>
          <p>{copy.sub}</p>
        </div>
        <button
          type="button"
          aria-label={"Refresh " + copy.name}
          disabled={busy || !sources.length}
          onClick={() => sources.forEach((s) => void s.read(null))}
        >
          <RefreshCw size={16} />
        </button>
      </header>
      <div className="feed-columns" aria-hidden="true">
        <span>Token / contract</span>
        <span>{copy.label}</span>
      </div>
      <div
        className="feed-scroll"
        tabIndex={0}
        role="region"
        aria-label={copy.name + " token list"}
      >
        {rows.length ? (
          <ul className="feed-list">
            {rows.map((t) => (
              <TokenRow key={t.route + t.token} t={t} stage={stage} />
            ))}
          </ul>
        ) : (
          <p className="feed-state">{empty}</p>
        )}
      </div>
      <div className="feed-controls">
        <span role="status">{notice}</span>
        {unavailable.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => unavailable.forEach((s) => void s.retry())}
          >
            Retry
          </button>
        )}
        {more.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => more.forEach((s) => void s.read(s.next))}
          >
            Load more
          </button>
        )}
      </div>
    </section>
  );
}
type ContractMatch = Pick<CatalogToken, "route" | "token" | "name" | "symbol">;
function FindContract({
  address,
  selected,
}: {
  address: string;
  selected: RouteId[];
}) {
  const [matches, setMatches] = useState<ContractMatch[]>([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  async function lookup() {
    if (abort.current) return;
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setMessage("");
    const sources = routes.filter((r) => selected.includes(r.id));
    const results = await Promise.allSettled(
      sources.map(async (r) => {
        const url = new URLSearchParams({ launchpad: r.id, address });
        const res = await fetch(catalogEndpoint(r.id) + "?" + url, {
          signal: controller.signal,
        });
        if (res.status === 404) return null;
        if (!res.ok) throw Error(r.name);
        return (await res.json()) as ContractMatch;
      }),
    );
    if (controller.signal.aborted) return;
    const found = results.flatMap((r) =>
        r.status === "fulfilled" && r.value ? [r.value] : [],
      ),
      failed = sources
        .filter((_, i) => results[i].status === "rejected")
        .map((r) => r.name);
    setMatches(found);
    setMessage(
      failed.length
        ? "Verification unavailable for " + failed.join(", ") + "."
        : !found.length
          ? "No launch was found for this contract."
          : "",
    );
    setBusy(false);
    abort.current = null;
  }
  return (
    <section className="contract-lookup" aria-label="Contract lookup">
      <button type="button" disabled={busy} onClick={lookup}>
        {busy ? "Checking launchpads…" : "Find contract in launchpad history"}
      </button>
      <div role="status">
        {message}
        {matches.map((t) => (
          <a key={t.route} href={marketPath(t.route, t.token)}>
            Open {t.name} ({t.symbol}) ·{" "}
            {routes.find((r) => r.id === t.route)?.name}
          </a>
        ))}
      </div>
    </section>
  );
}
export function LaunchDirectory({ initial }: { initial: RouteId[] }) {
  const [selected, setSelected] = useState(initial);
  const [search, setSearch] = useState("");
  const feeds = {
    new: useSources("new", selected),
    almost: useSources("almost", selected),
    bonding: useSources("bonding", selected),
  };
  // The three requests can complete on different blocks during a transition.
  const visibleLane = new Map<string, CatalogStage>();
  const observed = new Map<string, number>();
  for (const stage of stages) {
    for (const source of feeds[stage]) {
      for (const token of source.tokens) {
        const key = token.route + token.token;
        if (stage === "bonding" || source.asOf >= (observed.get(key) ?? 0)) {
          visibleLane.set(key, stage);
          observed.set(key, source.asOf);
        }
      }
    }
  }
  const allRef = useRef<HTMLInputElement>(null);
  const all = selected.length === routes.length;
  const query = search.trim().toLowerCase();
  useEffect(() => {
    if (allRef.current)
      allRef.current.indeterminate = !all && selected.length > 0;
  }, [all, selected]);
  function choose(ids: RouteId[]) {
    const ordered = routes.filter((r) => ids.includes(r.id)).map((r) => r.id);
    setSelected(ordered);
    const url = new URL(window.location.href);
    if (ordered.length === routes.length) url.searchParams.delete("launchpad");
    else
      url.searchParams.set(
        "launchpad",
        ordered.length ? ordered.join(",") : "none",
      );
    window.history.replaceState(window.history.state, "", url);
  }
  return (
    <main className="catalog-main" aria-label="Launch board">
      <div className="catalog-toolbar">
        <fieldset className="venue-checks" aria-label="Filter by launchpad">
          <label>
            <input
              type="checkbox"
              ref={allRef}
              checked={all}
              onChange={() => choose(all ? [] : routes.map((r) => r.id))}
            />
            All launchpads
          </label>
          {routes.map((r) => (
            <label key={r.id}>
              <input
                type="checkbox"
                checked={selected.includes(r.id)}
                onChange={(e) =>
                  choose(
                    e.target.checked
                      ? [...selected, r.id]
                      : selected.filter((id) => id !== r.id),
                  )
                }
              />
              {r.name}
            </label>
          ))}
        </fieldset>
        <label className="feed-search">
          <Search size={16} />
          <input
            type="search"
            aria-label="Filter loaded tokens"
            placeholder="Filter loaded tokens"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
      </div>
      {selected.length > 0 && /^0x[0-9a-f]{40}$/.test(query) && (
        <FindContract
          key={query + selected.join(",")}
          address={query}
          selected={selected}
        />
      )}
      <div className="catalog-grid">
        {stages.map((stage) => (
          <StageFeed
            key={stage}
            stage={stage}
            selected={selected}
            query={query}
            sources={feeds[stage]}
            visibleLane={visibleLane}
          />
        ))}
      </div>
    </main>
  );
}
