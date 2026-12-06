"use client";
import { useEffect, useRef, useState } from "react";
import type { MarketData } from "@/lib/token-market-types";
export function price(n: number | null | undefined) {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n !== 0 && Math.abs(n) < 1e-7) return n.toExponential(3);
  return n.toLocaleString("en-US", { maximumSignificantDigits: 6 });
}
const date = (t: number) =>
  new Date(t * 1000).toLocaleString("en-US", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
export function TokenChart({
  rows,
  unit,
}: {
  rows: MarketData["candles"];
  unit: string;
}) {
  const series = rows
    .filter(
      (r) =>
        [r.time, r.open, r.high, r.low, r.close].every(Number.isFinite) &&
        r.low >= 0 &&
        r.high >= r.low,
    )
    .slice()
    .sort((a, b) => a.time - b.time)
    .slice(-120);
  const [cursor, setCursor] = useState<number | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const [widthPx, setWidthPx] = useState(760);
  const available = series.length > 0;
  useEffect(() => {
    if (!available || !surface.current) return;
    const element = surface.current;
    const resize = () => setWidthPx(Math.max(235, element.clientWidth));
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [available]);
  if (!series.length)
    return (
      <div className="market-empty chart-empty">
        No candles are available for this interval yet.
      </div>
    );
  const W = widthPx,
    H = 244,
    left = 10,
    right = W < 450 ? 82 : 105,
    top = 16,
    bottom = 28,
    plot = W - left - right;
  const low = Math.min(...series.map((c) => c.low)),
    high = Math.max(...series.map((c) => c.high));
  const pad = (high - low) * 0.065 || high * 0.01 || 0.00001,
    min = Math.max(0, low - pad),
    max = high + pad;
  const y = (n: number) => top + ((max - n) / (max - min)) * (H - top - bottom);
  const first = series[0].time,
    last = series[series.length - 1].time;
  const step = Math.min(11, plot / (series.length + 1));
  const x = (t: number) =>
    first === last
      ? left + plot / 2
      : left + step + ((t - first) / (last - first)) * (plot - 2 * step);
  const width = Math.min(10, Math.max(1.5, step * 0.65));
  const idx =
      cursor === null
        ? series.length - 1
        : Math.max(0, Math.min(cursor, series.length - 1)),
    point = series[idx];
  return (
    <div className="candles" ref={surface}>
      <div className="chart-readout">
        <span>{date(point.time)}</span>
        {[
          ["O", point.open],
          ["H", point.high],
          ["L", point.low],
          ["C", point.close],
        ].map(([k, v]) => (
          <span key={k}>
            {k} <b>{price(Number(v))}</b>
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        tabIndex={0}
        aria-label={`Candlestick chart in ${unit}. Use the left and right arrows to inspect prices.`}
        onBlur={() => setCursor(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            setCursor(
              Math.min(
                series.length - 1,
                Math.max(0, idx + (e.key === "ArrowLeft" ? -1 : 1)),
              ),
            );
          }
        }}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const pos = ((e.clientX - rect.left) / rect.width) * W;
          let nearest = 0;
          for (let i = 1; i < series.length; i++)
            if (
              Math.abs(x(series[i].time) - pos) <
              Math.abs(x(series[nearest].time) - pos)
            )
              nearest = i;
          setCursor(nearest);
        }}
        onPointerLeave={() => setCursor(null)}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((r) => {
          const level = min + (max - min) * r;
          return (
            <g key={r}>
              <line
                x1={left}
                x2={W - right + 8}
                y1={y(level)}
                y2={y(level)}
                stroke="var(--terminal-grid)"
                strokeDasharray="2 4"
              />
              <text x={W - right + 15} y={y(level) + 4}>
                {level !== 0 && Math.abs(level) < 0.0001
                  ? level.toExponential(2)
                  : price(level)}
              </text>
            </g>
          );
        })}
        {series.map((c, i) => {
          const color =
            c.close >= c.open ? "var(--terminal-buy)" : "var(--terminal-sell)";
          return (
            <g key={i} stroke={color} fill={color}>
              <line
                x1={x(c.time)}
                x2={x(c.time)}
                y1={y(c.high)}
                y2={y(c.low)}
              />
              <rect
                x={x(c.time) - width / 2}
                y={Math.min(y(c.open), y(c.close))}
                width={width}
                height={Math.max(1.5, Math.abs(y(c.open) - y(c.close)))}
              />
            </g>
          );
        })}
        {cursor !== null && (
          <g
            stroke="var(--terminal-cursor)"
            strokeDasharray="3 3"
            aria-hidden="true"
          >
            <line
              x1={x(point.time)}
              x2={x(point.time)}
              y1={top}
              y2={H - bottom}
            />
            <line
              x1={left}
              x2={W - right}
              y1={y(point.close)}
              y2={y(point.close)}
            />
            <rect
              x={x(point.time) - 3}
              y={y(point.close) - 3}
              width={6}
              height={6}
              fill="var(--terminal-cursor)"
              stroke="none"
            />
          </g>
        )}
        <text x={left} y={H - 3}>
          {date(first)}
        </text>
        {first !== last && (
          <text x={W - right + 5} y={H - 3} textAnchor="end">
            {date(last)}
          </text>
        )}
      </svg>
      <span className="sr-only" aria-live="polite">
        {date(point.time)} · Closing price {price(point.close)} {unit}.
      </span>
    </div>
  );
}
