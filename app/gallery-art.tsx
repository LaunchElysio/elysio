"use client";
import { useEffect, useRef } from "react";
import type { MarketEntry } from "@/lib/market-library";
type Vector = [number, number, number];
const tau = Math.PI * 2;
function display(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  item: MarketEntry,
  x: number,
  y: number,
  phase: number,
) {
  const seed = parseInt(item.token.slice(2, 8), 16),
    variant =
      item.route === "bankr"
        ? item.symbol === "OKP"
          ? 0
          : 3
        : item.route === "montra"
          ? 1
          : item.route === "pons"
            ? 2
            : 4;
  ctx.clearRect(0, 0, w, h);
  const unit = Math.min(w * 0.285, h * 0.38);
  ctx.save();
  ctx.translate(w / 2, h * 0.53);
  function project([a, b, c]: Vector, angle: number, lift: number) {
    const X = a * Math.cos(angle) + c * Math.sin(angle),
      Z = c * Math.cos(angle) - a * Math.sin(angle);
    return [
      unit * X,
      unit * (b * Math.cos(lift) - Z * Math.sin(lift)),
      Z * Math.cos(lift) + b * Math.sin(lift),
    ];
  }
  function line(points: number[][], ink: string, width = 1) {
    ctx.strokeStyle = ink;
    ctx.lineWidth = width;
    ctx.beginPath();
    points.forEach((p, i) =>
      i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]),
    );
    ctx.stroke();
  }
  const a = 0.46 + x * 0.27 + phase * 0.28,
    lift = 0.43 + y * 0.14;
  if (variant === 0) {
    // A wire mesh follows a trefoil. Each ring has its own normal and tangent frame.
    const spine = (t: number): Vector => [
      (Math.sin(t) + 2 * Math.sin(2 * t)) * 0.39,
      (Math.cos(t) - 2 * Math.cos(2 * t)) * 0.34,
      -Math.sin(3 * t) * 0.46,
    ];
    const rows: number[][][] = [];
    const normalize = (v: Vector): Vector => {
      const n = Math.hypot(...v) || 1;
      return [v[0] / n, v[1] / n, v[2] / n];
    };
    const cross = (p: Vector, q: Vector): Vector => [
      p[1] * q[2] - p[2] * q[1],
      p[2] * q[0] - p[0] * q[2],
      p[0] * q[1] - p[1] * q[0],
    ];
    for (let i = 0; i <= 86; i++) {
      const t = (i * tau) / 86,
        point = spine(t),
        nxt = spine(t + 0.001),
        tangent = normalize([
          nxt[0] - point[0],
          nxt[1] - point[1],
          nxt[2] - point[2],
        ]),
        normal = normalize(cross(tangent, [0, 0, 1])),
        other = cross(tangent, normal);
      rows[i] = Array.from({ length: 17 }, (_, j) => {
        const u = (j * tau) / 16;
        return project(
          point.map(
            (v, k) =>
              v + 0.205 * (normal[k] * Math.cos(u) + other[k] * Math.sin(u)),
          ) as Vector,
          a,
          lift,
        );
      });
    }
    const cells: { pts: number[][]; depth: number; shade: number }[] = [];
    for (let i = 0; i < 86; i++)
      for (let j = 0; j < 16; j++) {
        const pts = [
          rows[i][j],
          rows[i + 1][j],
          rows[i + 1][j + 1],
          rows[i][j + 1],
        ];
        cells.push({
          pts,
          depth: pts.reduce((z, p) => z + p[2], 0) / 4,
          shade: (Math.cos((j * tau) / 16 + i * 0.021) + 1) / 2,
        });
      }
    cells.sort((p, q) => p.depth - q.depth);
    for (const face of cells) {
      ctx.beginPath();
      face.pts.forEach((p, i) =>
        i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]),
      );
      ctx.closePath();
      ctx.fillStyle = "#121321";
      ctx.fill();
      const v = Math.round(135 + 118 * face.shade);
      ctx.strokeStyle = `rgb(${Math.round(67 + 130 * face.shade)},${Math.round(57 + 125 * face.shade)},${v})`;
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }
  }
  if (variant === 1) {
    const t = phase * 0.65 + x * 0.5;
    const lines = 38;
    const point = (i: number, j: number) => {
      const u = (i / lines - 0.5) * 2.15,
        v = (j / lines - 0.5) * 2.15;
      const peak =
        0.9 * Math.exp(-3.9 * ((u + 0.2) ** 2 + (v + 0.16) ** 2)) +
        0.48 * Math.exp(-7 * ((u - 0.58) ** 2 + (v - 0.2) ** 2));
      const ripple = 0.065 * Math.cos((u * 0.7 + v) * 6 + t);
      return project(
        [u, -(peak + ripple) * 1.28 + 0.35, v],
        -0.51 + x * 0.17,
        0.55 + y * 0.12,
      );
    };
    let previous: number[][] = [];
    for (let j = lines; j >= 0; j--) {
      const row = Array.from({ length: lines + 1 }, (_, i) => point(i, j));
      ctx.beginPath();
      row.forEach((p, i) =>
        i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]),
      );
      for (let i = previous.length - 1; i >= 0; i--)
        ctx.lineTo(previous[i][0], previous[i][1]);
      ctx.closePath();
      previous = row;
      ctx.fillStyle = "#10140d";
      ctx.fill();
      line(row, `hsl(${62 + j * 0.45} 85% ${47 + j * 0.4}%)`, 0.9);
      for (let i = 0; i <= lines; i += 3) {
        const q = row[i];
        ctx.fillStyle = "#deff87";
        ctx.fillRect(q[0], q[1], 1.5, 1.5);
      }
    }
  }
  if (variant === 2) {
    // A deterministic branching canopy, responsive to pointer direction.
    let s = seed || 1;
    const random = () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const root = unit * 0.93;
    ctx.translate(0, root);
    function branch(
      px: number,
      py: number,
      angle: number,
      len: number,
      generation: number,
    ) {
      const sway =
        ((x * 0.14 + Math.sin(phase * 1.4) * 0.045) * (7 - generation)) / 7;
      const qx = px + Math.cos(angle + sway) * len,
        qy = py + Math.sin(angle + sway) * len;
      line(
        [
          [px, py],
          [qx, qy],
        ],
        generation > 4 ? "#a9bb87" : generation > 2 ? "#a1dd82" : "#80fa96",
        Math.max(1, generation * 0.52),
      );
      if (generation === 0) {
        const k = random();
        ctx.fillStyle = k > 0.66 ? "#dfef9f" : k > 0.32 ? "#5bcf74" : "#39834f";
        const sq = Math.max(2, unit * 0.047);
        ctx.fillRect(
          Math.round(qx / sq) * sq,
          Math.round(qy / sq) * sq,
          sq,
          sq,
        );
        return;
      }
      branch(
        qx,
        qy,
        angle - 0.26 - random() * 0.49,
        len * (0.67 + random() * 0.13),
        generation - 1,
      );
      branch(
        qx,
        qy,
        angle + 0.27 + random() * 0.43,
        len * (0.67 + random() * 0.12),
        generation - 1,
      );
    }
    branch(0, 0, -Math.PI / 2, unit * 0.58, 7);
    for (let i = 0; i < 35; i++) {
      const dx = (random() - 0.5) * unit * 1.35;
      ctx.fillStyle = "rgba(94,200,108,.38)";
      ctx.fillRect(dx, Math.abs(dx) * 0.05 + random() * 3, 3, 1);
    }
  }
  if (variant === 3 || variant === 4) {
    const n = variant === 3 ? 13 : 34,
      spin = (variant === 3 ? 0.45 : -0.36) + x * 0.32 + phase * 0.18;
    for (let j = 0; j < n; j++) {
      const f = j / (n - 1),
        rad = variant === 3 ? 0.78 : Math.sin(Math.PI * f) * 0.88 + 0.12,
        hh = (f - 0.5) * (variant === 3 ? 1.45 : 1.35),
        steps = variant === 3 ? 4 : 74;
      const pts = Array.from({ length: steps + 1 }, (_, i) => {
        const u = (i * tau) / steps + Math.PI / 4;
        const k =
          variant === 3
            ? rad * (0.86 + 0.13 * Math.sin(f * 3))
            : rad * (1 + 0.25 * Math.cos(5 * u + f * 2.2));
        return project(
          [k * Math.cos(u), -hh, k * Math.sin(u)],
          spin + (variant === 3 ? f * 0.88 : 0),
          0.36 + y * 0.16,
        );
      });
      line(
        pts,
        variant === 3
          ? `hsl(${184 + f * 28} 90% ${38 + f * 42}%)`
          : `hsl(${284 + f * 36} 80% ${42 + f * 40}%)`,
        variant === 3 ? 1.8 : 1,
      );
    }
  }
  ctx.restore();
}
export function GalleryArt({ item }: { item: MarketEntry }) {
  const el = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = el.current,
      host = canvas?.closest("a");
    if (!canvas || !host) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0,
      last = 0,
      phase = 0,
      x = 0,
      y = 0,
      tx = 0,
      ty = 0,
      w = 0,
      h = 0,
      seen = true,
      over = false,
      disposed = false;
    const motion = matchMedia(
      "(prefers-reduced-motion: no-preference) and (hover: hover) and (pointer: fine)",
    );
    const render = () => {
      if (w && h) {
        display(ctx, w, h, item, x, y, phase);
        canvas.dataset.painted = "true";
      }
    };
    function tick(now: number) {
      raf = 0;
      if (disposed || !seen || document.hidden) return;
      const dt = last ? Math.min((now - last) / 1000, 0.045) : 0;
      last = now;
      x += (tx - x) * 0.18;
      y += (ty - y) * 0.18;
      if (over) phase += dt;
      render();
      if (motion.matches && (over || Math.abs(x) + Math.abs(y) > 0.015))
        raf = requestAnimationFrame(tick);
    }
    const start = () => {
      if (!raf && motion.matches && seen && !document.hidden) {
        last = 0;
        raf = requestAnimationFrame(tick);
      }
    };
    const resize = () => {
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      const dpr = Math.min(devicePixelRatio || 1, 1.6);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();
    const move = (e: PointerEvent) => {
      if (!motion.matches) return;
      const rect = canvas.getBoundingClientRect();
      if (item.route === "montra") {
        host.style.setProperty("--lens-x", e.clientX - rect.left + "px");
        host.style.setProperty("--lens-y", e.clientY - rect.top + "px");
      }
      tx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      ty = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      over = true;
      start();
    };
    const leave = () => {
      over = false;
      tx = 0;
      ty = 0;
      start();
    };
    const focus = () => {
      if (motion.matches) {
        over = true;
        start();
      }
    };
    const io = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      if (seen && over) start();
    });
    io.observe(canvas);
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerleave", leave);
    host.addEventListener("focus", focus);
    host.addEventListener("blur", leave);
    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("focus", focus);
      host.removeEventListener("blur", leave);
    };
  }, [item]);
  return <canvas ref={el} aria-hidden="true" className="tile-art" />;
}
