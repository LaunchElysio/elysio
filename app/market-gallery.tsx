"use client";
import { useRef, useState, useEffect } from "react";
import { ChevronDown, Grid2X2, Pause, Play } from "lucide-react";
import { launchpads as routes, type LaunchpadId } from "@/lib/studio";
import { venueLogo } from "@/lib/feed-venues";
import { marketPath } from "@/lib/token-pages";
import { type MarketEntry, routeNames } from "@/lib/market-library";
import { GalleryArt } from "./gallery-art";
type Scope = "All tokens" | "Studio launches" | "Historical launches";
const scopes: Scope[] = [
  "All tokens",
  "Studio launches",
  "Historical launches",
];
const routeUrl = (id: string) =>
  "/markets" + (id ? "?launchpad=" + id : "") + "#token-directory";
function NetworkPreview() {
  const [slide, setSlide] = useState(0),
    [playing, setPlaying] = useState(false),
    root = useRef<HTMLDivElement>(null);
  const route = routes[slide];
  useEffect(() => {
    if (!playing) return;
    const el = root.current;
    if (!el) return;
    const motion = matchMedia("(prefers-reduced-motion: reduce)"),
      stop = () => setPlaying(false);
    const observer = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) stop();
    });
    observer.observe(el);
    const onHide = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", onHide);
    motion.addEventListener("change", stop);
    const timer = window.setInterval(
      () => setSlide((n) => (n + 1) % routes.length),
      3200,
    );
    return () => {
      clearInterval(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onHide);
      motion.removeEventListener("change", stop);
    };
  }, [playing]);
  return (
    <div
      className={"gallery-reel reel-" + route.id}
      ref={root}
      role="region"
      aria-label="Network preview"
    >
      <img
        className="reel-image"
        src="/visuals/orbital-launch.webp"
        alt=""
        fetchPriority="high"
      />
      <span className="reel-tag">Network preview</span>
      <button
        className="reel-play"
        type="button"
        aria-label={playing ? "Pause network preview" : "Play network preview"}
        onClick={() => setPlaying((v) => !v)}
      >
        {playing ? <Pause /> : <Play />}
      </button>
      <div className="reel-footer">
        <span>
          <img src={venueLogo(route.id)} alt="" />
          {route.name} <span>/</span> {route.chain}
        </span>
        <div className="reel-dots">
          {routes.map((r, i) => (
            <button
              key={r.id}
              type="button"
              aria-label={"Show " + r.name + " on " + r.chain}
              aria-pressed={slide === i}
              onClick={() => {
                setPlaying(false);
                setSlide(i);
              }}
            >
              <i />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
export function MarketGallery({
  items,
  venue,
  studioAvailable,
}: {
  items: MarketEntry[];
  studioAvailable: boolean;
  venue: LaunchpadId | null;
}) {
  const [scope, setScope] = useState<Scope>("All tokens");
  const matches = items.filter(
    (t) =>
      (!venue || venue === t.route) &&
      (scope === "All tokens" ||
        (scope === "Studio launches" ? !t.example : t.example)),
  );
  return (
    <main className="gallery">
      <section className="gallery-hero" aria-label="Market overview">
        <div className="gallery-intro">
          <div className="intro-head">
            <h1>
              <Grid2X2 aria-hidden="true" />
              Token markets
            </h1>
            <a href="#token-directory" aria-label="Browse token directory">
              Browse markets
            </a>
          </div>
          <p>Explore token markets across four networks.</p>
        </div>
        <NetworkPreview />
      </section>
      <section id="token-directory" aria-label="Token directory">
        <div className="gallery-tools">
          <div className="gallery-scopes" aria-label="Launch origin">
            <a className="all-launches-shortcut" href="/launches">
              All launches
            </a>
            {scopes.map((s) => (
              <button
                type="button"
                key={s}
                aria-pressed={scope === s}
                onClick={() => setScope(s)}
              >
                {s === "All tokens" ? "Featured & Studio" : s}
              </button>
            ))}
          </div>
          <label className="gallery-select">
            <select
              aria-label="Filter by launchpad"
              value={venue ?? ""}
              onChange={(e) => {
                location.assign(routeUrl(e.target.value));
              }}
            >
              <option value="">All launchpads</option>
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <ChevronDown size={13} />
          </label>
        </div>
        {!studioAvailable && (
          <p role="status">Studio launches are temporarily unavailable.</p>
        )}
        {matches.length ? (
          <div className="gallery-grid">
            {matches.map((t) => {
              const r = routes.find((r) => r.id === t.route)!;
              return (
                <a
                  className="gallery-tile"
                  key={t.route + t.token}
                  href={marketPath(t.route, t.token)}
                  aria-label={
                    t.name +
                    " " +
                    t.symbol +
                    " · " +
                    r.name +
                    " · " +
                    r.chain +
                    " market"
                  }
                >
                  <div className="tile-view">
                    <GalleryArt item={t} />
                    <span className="tile-fallback" aria-hidden="true">
                      {t.symbol}
                    </span>
                    {t.route === "montra" && (
                      <i className="tile-lens" aria-hidden="true" />
                    )}
                    <span className="tile-label">
                      <img src={venueLogo(r.id)} alt="" />
                      {r.name}
                    </span>
                    <span className="tile-open" aria-hidden="true">
                      Open market
                    </span>
                  </div>
                  <div className="tile-meta">
                    <span className="tile-sym">{t.symbol}</span>
                    <b>{t.name}</b>
                    <span
                      title={t.example ? "Historical launch" : "Studio launch"}
                    >
                      {r.chain === "Robinhood Chain"
                        ? "Robinhood"
                        : r.chain === "BNB Smart Chain"
                          ? "BSC"
                          : r.chain}
                    </span>
                  </div>
                </a>
              );
            })}
          </div>
        ) : (
          <div className="gallery-empty">
            <h2>
              {scope === "Studio launches"
                ? "No Studio launches yet"
                : "No matching markets"}
            </h2>
            <p>
              {scope === "Studio launches"
                ? "Verified Studio launches appear here once their transactions are confirmed."
                : "Try another launchpad or launch origin."}
            </p>
            <a href={routeUrl("")} onClick={() => setScope("All tokens")}>
              View all tokens
            </a>
          </div>
        )}
      </section>
      <section className="gallery-launchpads" id="launchpads">
        <h2>Launchpads</h2>
        <div className="pad-rows">
          {routes.map((r) => (
            <div className="pad-row" key={r.id}>
              <a
                className="pad-browse"
                href={"/launches?launchpad=" + r.id}
                aria-label={"Browse " + r.name + " markets"}
              >
                <img src={venueLogo(r.id)} alt="" />
                <b>{routeNames[r.id]}</b>
                <span>{r.chain}</span>
                <small>Chain {r.chainId}</small>
              </a>
              <a
                className="pad-launch"
                href={"/?launchpad=" + r.id}
                aria-label={"Launch a token on " + r.name}
              >
                Launch
              </a>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
