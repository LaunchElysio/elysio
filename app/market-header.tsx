"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  BookOpen,
  BookText,
  FileText,
  Scale,
  CircleUserRound,
  Coins,
  FolderOpen,
  Hexagon,
  Layers3,
  Menu,
  List,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTop,
  Search,
  Wallet,
  X,
} from "lucide-react";
import { launchpads, routes } from "@/lib/studio";
import { venueLogo } from "@/lib/feed-venues";
import { resourcePages, type ResourcePageId } from "@/lib/resource-pages";
import {
  historicalMarkets,
  routeNames,
  type MarketEntry,
} from "@/lib/market-library";
import { requestSiteTour } from "./site-tour";
import { marketPath } from "@/lib/token-pages";
type Active =
  | "launches"
  | "markets"
  | "token"
  | "native"
  | "studio"
  | "projects"
  | "profile"
  | ResourcePageId;
type Props = {
  active: Active;
  onStudio?: () => void;
  onProjects?: () => void;
  onGuide?: () => void;
  onWallet?: () => void;
  walletLabel?: string;
  busy?: boolean;
  entries?: MarketEntry[];
};
type Overlay = "menu" | "search" | "guide" | null;
const resourceLinks = [
  { id: "docs", icon: BookText },
  { id: "terms", icon: FileText },
  { id: "legal", icon: Scale },
] as const;
const sidebarPreference = "elysio.sidebar.compact";
const networkPath = (id: string) => "/launches?launchpad=" + id;
export function MarketHeader({ catalog = false }: { catalog?: boolean } = {}) {
  return <ConsoleHeader active={catalog ? "launches" : "token"} />;
}
export function ConsoleHeader({
  active,
  onStudio,
  onProjects,
  onGuide,
  onWallet,
  walletLabel,
  busy = false,
  entries,
}: Props) {
  const [overlay, setOverlay] = useState<Overlay>(null),
    [query, setQuery] = useState(""),
    [loaded, setLoaded] = useState<MarketEntry[]>(entries ?? historicalMarkets),
    [position, setPosition] = useState(0),
    [searchError, setSearchError] = useState(false);
  const [compact, setCompact] = useState<boolean | null>(null);
  const [indexed, setIndexed] = useState<{
    query: string;
    rows: MarketEntry[];
  }>({ query: "", rows: [] });
  const dialog = useRef<HTMLDialogElement>(null),
    searchRef = useRef<HTMLInputElement>(null),
    lastFocus = useRef<HTMLElement | null>(null),
    refreshed = useRef(0),
    activeLink = useRef<HTMLAnchorElement>(null);
  const open = useCallback(
    (mode: Overlay) => {
      if (!busy) setOverlay(mode);
    },
    [busy],
  );
  useLayoutEffect(() => {
    try {
      setCompact(localStorage.getItem(sidebarPreference) === "1");
    } catch {
      setCompact(false);
    }
    const sync = (event: StorageEvent) => {
      if (event.key === sidebarPreference || event.key === null)
        setCompact(event.newValue === "1");
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function toggleSidebar() {
    const next = !compact;
    setCompact(next);
    try {
      localStorage.setItem(sidebarPreference, next ? "1" : "0");
    } catch {}
  }
  useEffect(() => {
    if (overlay !== "menu") return;
    const desktop = window.matchMedia("(width > 790px)");
    const closeMenu = () => {
      if (desktop.matches) setOverlay(null);
    };
    closeMenu();
    desktop.addEventListener("change", closeMenu);
    return () => desktop.removeEventListener("change", closeMenu);
  }, [overlay]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (
        e.defaultPrevented ||
        busy ||
        document.querySelector("dialog[open]") ||
        el.closest("input,textarea,select,[contenteditable=true]")
      )
        return;
      if (
        e.key === "/" ||
        ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")
      ) {
        e.preventDefault();
        open("search");
      }
    };
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [busy, open]);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (overlay) {
      if (!el.open) {
        lastFocus.current = document.activeElement as HTMLElement;
        el.showModal();
      }
      if (overlay === "search") searchRef.current?.focus();
      document.documentElement.classList.add("console-modal-open");
    } else {
      if (el.open) {
        el.close();
        lastFocus.current?.focus();
      }
      setQuery("");
      setPosition(0);
      document.documentElement.classList.remove("console-modal-open");
    }
    return () =>
      document.documentElement.classList.remove("console-modal-open");
  }, [overlay]);
  useEffect(() => {
    if (
      overlay !== "search" ||
      entries ||
      Date.now() - refreshed.current < 30000
    )
      return;
    const c = new AbortController();
    fetch("/api/market-index", { signal: c.signal })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (Array.isArray(data) && !c.signal.aborted) {
          setLoaded(data);
          refreshed.current = Date.now();
          setSearchError(false);
        }
      })
      .catch(() => {
        if (!c.signal.aborted) setSearchError(true);
      });
    return () => c.abort();
  }, [overlay, entries]);
  useEffect(() => {
    const term = query.trim();
    if (overlay !== "search" || term.length < 2 || term.length > 128) return;
    const c = new AbortController();
    const timer = setTimeout(() => {
      fetch("/api/market-index?q=" + encodeURIComponent(term), {
        signal: c.signal,
      })
        .then(async (r) => {
          if (!r.ok) throw Error();
          const rows = await r.json();
          if (!c.signal.aborted && Array.isArray(rows))
            setIndexed({ query: term, rows });
        })
        .catch(() => {});
    }, 180);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [overlay, query]);
  const results = useMemo(() => {
    const term = query.trim().toLowerCase(),
      items = [
        ...(entries ?? loaded),
        ...(query.trim() === indexed.query ? indexed.rows : []),
      ],
      distinct = new Map(items.map((t) => [marketPath(t.route, t.token), t])),
      list = [...distinct.values()].map((t) => ({
        name: t.name,
        meta: t.symbol + " · " + routeNames[t.route],
        href: marketPath(t.route, t.token),
        image: t.route,
        haystack: [t.name, t.symbol, t.token, routeNames[t.route]].join(" "),
      }));
    const networks = launchpads.map((r) => ({
      name: r.name,
      meta: r.chain + " · Launchpad",
      href: networkPath(r.id),
      image: r.id,
      haystack: r.name + " " + r.chain,
    }));
    return [...networks, ...list]
      .filter((t) => !term || t.haystack.toLowerCase().includes(term))
      .slice(0, 30);
  }, [query, loaded, entries, indexed]);
  useEffect(() => {
    if (overlay === "search")
      activeLink.current?.scrollIntoView({ block: "nearest" });
  }, [position, overlay]);
  function closeThen(fn?: () => void) {
    setOverlay(null);
    fn?.();
  }
  function blockBusyLink(event: React.MouseEvent<HTMLElement>) {
    if (busy && (event.target as Element).closest("a")) event.preventDefault();
  }
  const brand = (
    <a href="/markets" className="console-brand" aria-label="Elysio markets">
      <img src="/brand/ripple.svg" width={40} height={40} alt="" />
    </a>
  );
  function nav() {
    return (
      <nav className="console-nav" aria-label="Main navigation">
        <a
          href="/launches"
          title="All launches"
          className={
            active === "launches" || active === "token" ? "is-active" : ""
          }
          aria-current={active === "launches" ? "page" : undefined}
        >
          <List />
          <span className="rail-label">All launches</span>
        </a>
        <a
          href="/markets#launchpads"
          title="Launchpads"
          className={
            active === "markets" || active === "native" ? "is-active" : ""
          }
          aria-current={active === "markets" ? "page" : undefined}
          onClick={() => setOverlay(null)}
        >
          <Hexagon />
          <span className="rail-label">Launchpads</span>
        </a>
        <button
          type="button"
          title="Search markets"
          onClick={() => open("search")}
          disabled={busy}
        >
          <Search />
          <span className="rail-label">Search markets</span>
          <kbd aria-hidden="true">/</kbd>
        </button>
        <div className="rail-divider" />
        <a
          href="/profile"
          title="Profile"
          className={active === "profile" ? "is-active" : ""}
          aria-current={active === "profile" ? "page" : undefined}
        >
          <CircleUserRound />
          <span className="rail-label">Profile</span>
        </a>
        {onStudio ? (
          <button
            type="button"
            aria-current={active === "studio" ? "page" : undefined}
            className={active === "studio" ? "is-active" : ""}
            title="Launch studio"
            onClick={() => closeThen(onStudio)}
            disabled={busy}
          >
            <PanelTop />
            <span className="rail-label">Launch studio</span>
          </button>
        ) : (
          <a
            href="/"
            title="Launch studio"
            className={active === "studio" ? "is-active" : ""}
            aria-current={active === "studio" ? "page" : undefined}
          >
            <PanelTop />
            <span className="rail-label">Launch studio</span>
          </a>
        )}
        {onProjects ? (
          <button
            type="button"
            className={active === "projects" ? "is-active" : ""}
            aria-current={active === "projects" ? "page" : undefined}
            title="My projects"
            onClick={() => closeThen(onProjects)}
            disabled={busy}
          >
            <FolderOpen />
            <span className="rail-label">My projects</span>
          </button>
        ) : (
          <a
            href="/?view=projects"
            title="My projects"
            className={active === "projects" ? "is-active" : ""}
            aria-current={active === "projects" ? "page" : undefined}
          >
            <FolderOpen />
            <span className="rail-label">My projects</span>
          </a>
        )}
        <div className="rail-divider" />
        {resourceLinks.map(({ id, icon: Icon }) => (
          <a
            key={id}
            href={resourcePages[id].href}
            title={resourcePages[id].title}
            className={active === id ? "is-active" : ""}
            aria-current={active === id ? "page" : undefined}
          >
            <Icon />
            <span className="rail-label">{resourcePages[id].title}</span>
          </a>
        ))}
        <a
          href="https://x.com/LaunchElysio"
          target="_blank"
          rel="me noopener noreferrer"
          title="@LaunchElysio on X"
          aria-label="@LaunchElysio on X"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.64 7.584H.47l8.6-9.835L0 1.154h7.594l5.243 6.932 6.064-6.933Zm-1.291 19.49h2.039L6.487 3.24H4.3l13.31 17.403Z" />
          </svg>
          <span className="rail-label">@LaunchElysio</span>
        </a>
        <a
          className="rail-token-link"
          href="https://montramarkets.xyz/token/0x7529069eae412b6a47d8fbd51330f5c19d671d42"
          target="_blank"
          rel="noopener noreferrer"
          title="Buy $ELYSIO on Montra"
          aria-label="Buy $ELYSIO on Montra"
        >
          <Coins aria-hidden="true" />
          <span className="rail-label">Buy $ELYSIO</span>
        </a>
      </nav>
    );
  }
  function actions() {
    return (
      <div className="rail-actions">
        {onWallet ? (
          <button
            type="button"
            className="rail-primary"
            title={walletLabel || "Connect wallet"}
            onClick={() => closeThen(onWallet)}
            disabled={busy}
          >
            <Wallet />
            <span className="rail-label">
              {walletLabel || "Connect wallet"}
            </span>
          </button>
        ) : (
          <a href="/" className="rail-primary" title="Open studio">
            <Layers3 />
            <span className="rail-label">Open studio</span>
          </a>
        )}
        <button
          type="button"
          className="rail-secondary"
          title="Launch guide"
          disabled={busy}
          onClick={() => (onGuide ? closeThen(onGuide) : open("guide"))}
        >
          <BookOpen />
          <span className="rail-label">Launch guide</span>
        </button>
      </div>
    );
  }
  return (
    <>
      <aside
        id="console-sidebar"
        className={compact ? "console-rail is-compact" : "console-rail"}
        onClickCapture={blockBusyLink}
      >
        <div className="console-identity">
          <div className="rail-heading">
            {brand}
            <button
              className="rail-toggle"
              type="button"
              title={compact ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!compact}
              aria-controls="console-sidebar"
              disabled={compact === null}
              onClick={toggleSidebar}
            >
              {compact ? (
                <PanelLeftOpen size={18} />
              ) : (
                <PanelLeftClose size={18} />
              )}
            </button>
          </div>
          <span>Multichain launch studio</span>
        </div>
        {nav()}
        {actions()}
      </aside>
      <div className="console-mobile-head" onClickCapture={blockBusyLink}>
        {brand}
        <button
          type="button"
          aria-label="Open navigation"
          aria-haspopup="dialog"
          aria-expanded={overlay === "menu"}
          aria-controls="console-dialog"
          disabled={busy}
          onClick={() => open("menu")}
        >
          <Menu />
        </button>
      </div>
      <header className="console-signal" onClickCapture={blockBusyLink}>
        <div className="signal-networks" aria-label="Browse by network">
          {routes.map((r) => (
            <a
              key={r.id}
              href={networkPath(r.id === "montra" ? "elysio,montra" : r.id)}
              title={r.chain + " markets"}
            >
              <i className={"signal-" + r.id} />
              {r.chain === "BNB Smart Chain"
                ? "BSC"
                : r.chain === "Robinhood Chain"
                  ? "Robinhood"
                  : r.chain}
            </a>
          ))}
        </div>
        <button
          type="button"
          aria-label="Search tokens and launchpads"
          onClick={() => open("search")}
          disabled={busy}
        >
          <Search size={17} />
        </button>
      </header>
      <dialog
        id="console-dialog"
        ref={dialog}
        className={
          "console-dialog " + (overlay === "menu" ? "console-menu-dialog" : "")
        }
        aria-label={
          overlay === "menu"
            ? "Navigation"
            : overlay === "guide"
              ? "Launch guide"
              : "Search markets"
        }
        onCancel={(e) => {
          e.preventDefault();
          setOverlay(null);
        }}
        onClick={(e) => {
          if (e.target === dialog.current) {
            const b = e.currentTarget.getBoundingClientRect();
            if (
              e.clientX < b.left ||
              e.clientX > b.right ||
              e.clientY < b.top ||
              e.clientY > b.bottom
            )
              setOverlay(null);
          }
        }}
      >
        {overlay === "menu" ? (
          <div className="mobile-menu-body">
            <div className="menu-line">
              {brand}
              <button
                type="button"
                aria-label="Close navigation"
                onClick={() => setOverlay(null)}
              >
                <X />
              </button>
            </div>
            {actions()}
            {nav()}
          </div>
        ) : overlay === "guide" ? (
          <div className="console-guide">
            <div className="guide-title">
              <BookOpen />
              <h2>Launch guide</h2>
              <button aria-label="Close guide" onClick={() => setOverlay(null)}>
                <X size={19} />
              </button>
            </div>
            <ol>
              <li>
                <b>Set up the token</b>
                <p>In Launch studio, enter its name, symbol and artwork.</p>
              </li>
              <li>
                <b>Choose your launchpads</b>
                <p>
                  Each route has its own supply, fees and network settings.
                  Review and confirm each launch in Studio.
                </p>
              </li>
              <li>
                <b>Open its market</b>
                <p>
                  Once the launch is verified, open the token page to see its
                  chart, recent trades and swap quotes.
                </p>
              </li>
            </ol>
            <a href="/" className="rail-primary">
              Open studio
            </a>
            <button
              type="button"
              className="tour-replay"
              onClick={() => closeThen(requestSiteTour)}
            >
              Take the site tour
            </button>
          </div>
        ) : overlay === "search" ? (
          <div className="console-search">
            <div className="search-line">
              <Search size={19} />
              <input
                ref={searchRef}
                value={query}
                aria-label="Search by token, address or launchpad"
                placeholder="Search tokens, addresses, launchpads…"
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPosition(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    setPosition((p) =>
                      Math.max(
                        0,
                        Math.min(
                          results.length - 1,
                          p + (e.key === "ArrowDown" ? 1 : -1),
                        ),
                      ),
                    );
                  } else if (e.key === "Enter" && results[position]) {
                    e.preventDefault();
                    location.assign(results[position].href);
                  }
                }}
              />
              <button
                type="button"
                aria-label="Close search"
                onClick={() => setOverlay(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="search-list">
              {results.map((r, i) => (
                <a
                  ref={i === position ? activeLink : undefined}
                  className={i === position ? "current" : ""}
                  key={r.href}
                  href={r.href}
                  onFocus={() => setPosition(i)}
                  onClick={() => setOverlay(null)}
                >
                  <img src={venueLogo(r.image)} alt="" />
                  <span>
                    {r.name}
                    <small>{r.meta}</small>
                  </span>
                </a>
              ))}
              {!results.length && <p>No matching tokens or launchpads.</p>}
            </div>
            {searchError && (
              <p className="search-note">
                The full directory is temporarily unavailable.
              </p>
            )}
          </div>
        ) : null}
      </dialog>
    </>
  );
}
