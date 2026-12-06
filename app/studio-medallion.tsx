"use client";

import { useEffect, useRef } from "react";

/** A locally rendered token face; pointer input changes the angle of the foil. */
export function StudioMedallion({ logo }: { logo: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const frame = canvas.parentElement!;
    const logoImage = logo ? new Image() : null;
    let timer = 0,
      last = 0,
      clock = 0,
      visible = true,
      disposed = false;
    let width = 1,
      height = 1,
      pointerX = 0,
      pointerY = 0,
      viewX = 0,
      viewY = 0;

    function draw() {
      if (!ctx || disposed) return;
      const radius = Math.min(width * 0.29, height * 0.4);
      const cx = width * 0.51,
        cy = height * 0.5;
      const rot = -0.45 + viewX * 0.18 + Math.sin(clock * 0.44) * 0.055;
      const squash = 0.66 - viewY * 0.09 + Math.sin(clock * 0.5) * 0.035;
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.scale(1, squash);

      // Distant orbits pass behind the medallion. Their centres share its tilt.
      ctx.lineWidth = 0.8;
      for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = ["#4d4673", "#36495b", "#39334c"][i];
        ctx.beginPath();
        ctx.ellipse(
          0,
          0,
          radius * (1.29 + i * 0.27),
          radius * (1.08 + i * 0.18),
          -0.23 + i * 0.07,
          0,
          Math.PI * 2,
        );
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(0, radius * 0.1);
      ctx.fillStyle = "#4d4289";
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      for (let k = 0; k <= 68; k++) {
        const a = (k / 68) * Math.PI;
        const x = radius * Math.cos(a),
          y = radius * Math.sin(a);
        ctx.strokeStyle = k % 3 === 0 ? "#bdaaff" : "#635e93";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y - radius * 0.1);
        ctx.stroke();
      }
      ctx.restore();

      const foil = ctx.createLinearGradient(-radius, -radius, radius, radius);
      [
        [0, "#48bcc9"],
        [0.24, "#c0e8ec"],
        [0.42, "#6d6ba6"],
        [0.55, "#373557"],
        [0.74, "#ac91dc"],
        [0.92, "#9cdde8"],
        [1, "#53466b"],
      ].forEach(([s, c]) => foil.addColorStop(Number(s), String(c)));
      ctx.fillStyle = foil;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      for (let k = 0; k < 5; k++) {
        ctx.strokeStyle = [
          "#ebe1f7",
          "#292a41",
          "#d6c6e7",
          "#514e72",
          "#c1a6de",
        ][k];
        ctx.lineWidth = Math.max(1, radius * 0.012);
        ctx.beginPath();
        ctx.arc(0, 0, radius * (0.99 - k * 0.027), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, radius * 0.83, 0, Math.PI * 2);
      ctx.clip();
      ctx.globalAlpha = 0.25;
      ctx.strokeStyle = "#161724";
      ctx.lineWidth = 0.75;
      for (let j = -2 * radius; j <= radius * 2; j += 4.5) {
        ctx.beginPath();
        ctx.moveTo(j, -radius);
        ctx.lineTo(j + radius * 0.75, radius);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      if (logoImage?.complete && logoImage.naturalWidth) {
        const size = radius * 1.26;
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(logoImage, -size / 2, -size / 2, size, size);
        ctx.restore();
      } else {
        // The two angled strokes echo the Elysio mark on the minted face.
        const facet = (coords: number[][], fill: string) => {
          ctx.fillStyle = fill;
          ctx.beginPath();
          coords.forEach(([x, y], i) =>
            i
              ? ctx.lineTo(x * radius, y * radius)
              : ctx.moveTo(x * radius, y * radius),
          );
          ctx.closePath();
          ctx.fill();
        };
        facet(
          [
            [-0.18, -0.43],
            [0.13, -0.43],
            [-0.13, 0.17],
            [-0.44, 0.17],
          ],
          "#282842",
        );
        facet(
          [
            [-0.12, 0.25],
            [0.46, 0.25],
            [0.38, 0.44],
            [-0.2, 0.44],
          ],
          "#24243d",
        );
        facet(
          [
            [-0.19, -0.46],
            [0.12, -0.46],
            [-0.14, 0.14],
            [-0.45, 0.14],
          ],
          "#f4e9f2",
        );
        facet(
          [
            [-0.13, 0.21],
            [0.45, 0.21],
            [0.37, 0.4],
            [-0.21, 0.4],
          ],
          "#eee3f8",
        );
      }
      ctx.restore();
      ctx.restore();
    }
    function animate(now: number) {
      if (disposed || !visible || document.hidden || reduced.matches) return;
      if (now - last > 45) {
        clock += Math.min(now - last, 90) / 1000;
        last = now;
        viewX += (pointerX - viewX) * 0.19;
        viewY += (pointerY - viewY) * 0.19;
        draw();
      }
      timer = requestAnimationFrame(animate);
    }
    function restart() {
      cancelAnimationFrame(timer);
      draw();
      if (visible && !document.hidden && !reduced.matches) {
        last = performance.now();
        timer = requestAnimationFrame(animate);
      }
    }
    function resize() {
      if (!canvas || !ctx) return;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      if (!width || !height) return;
      const density = Math.min(1.5, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
      ctx.setTransform(density, 0, 0, density, 0, 0);
      draw();
    }
    function move(e: PointerEvent) {
      if (e.pointerType !== "mouse" || reduced.matches) return;
      const box = frame.getBoundingClientRect();
      pointerX = ((e.clientX - box.left) / box.width) * 2 - 1;
      pointerY = ((e.clientY - box.top) / box.height) * 2 - 1;
    }
    function leave() {
      pointerX = pointerY = 0;
    }
    if (logoImage) {
      logoImage.onload = draw;
      logoImage.src = logo;
    }
    const ro = new ResizeObserver(resize);
    ro.observe(frame);
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      restart();
    });
    io.observe(frame);
    frame.addEventListener("pointermove", move);
    frame.addEventListener("pointerleave", leave);
    reduced.addEventListener("change", restart);
    document.addEventListener("visibilitychange", restart);
    resize();
    restart();
    return () => {
      disposed = true;
      cancelAnimationFrame(timer);
      ro.disconnect();
      io.disconnect();
      if (logoImage) logoImage.onload = null;
      frame.removeEventListener("pointermove", move);
      frame.removeEventListener("pointerleave", leave);
      reduced.removeEventListener("change", restart);
      document.removeEventListener("visibilitychange", restart);
    };
  }, [logo]);
  return <canvas ref={ref} className="medallion-canvas" aria-hidden="true" />;
}
