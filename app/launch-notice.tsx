"use client";
import { useEffect, useRef, useState } from "react";
import { CircleCheck, X } from "lucide-react";
import type { LaunchRecord } from "@/lib/mainnet";
import {launchpads} from "@/lib/studio";
import { marketPath } from "@/lib/token-pages";
import type { Project } from "@/lib/studio";
const seen = new Set<string>();
type Issued = LaunchRecord & { token: string };
export function LaunchNotice({
  records,
  projects,
  paused,
  refresh,
}: {
  refresh: () => Promise<unknown>;
  records: LaunchRecord[];
  projects: Project[];
  paused: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    [current, setCurrent] = useState<Issued | null>(null);
  const storageKey = (r: Issued) =>
    "lintas:opened-token:" +
    r.project +
    ":" +
    r.route +
    ":" +
    r.token.toLowerCase();
  useEffect(() => {
    const queue = records.filter(
      (r) =>
        r.hash &&
        (r.state === "pending" ||
          (r.route === "montra" && r.state === "issued")),
    );
    if (!queue.length) return;
    let running = false,
      stop = false,
      offset = 0;
    const check = async () => {
      if (stop || running || document.hidden) return;
      running = true;
      try {
        const batch = Array.from(
          { length: Math.min(3, queue.length) },
          (_, i) => queue[(offset + i) % queue.length],
        );
        offset = (offset + batch.length) % queue.length;
        const changes = await Promise.all(
          batch.map(async (r) => {
            try {
              const res = await fetch(
                r.route === "montra" ? "/api/attempts" : "/api/launch",
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    id: r.project,
                    route: r.route,
                    action: "check",
                  }),
                },
              );
              const out = (await res.json()) as { state?: string };
              return res.ok && !!out.state && r.state !== out.state;
            } catch {
              return false;
            }
          }),
        );
        if (!stop && changes.some(Boolean)) await refresh();
      } catch {
      } finally {
        running = false;
      }
    };
    void check();
    const timer = window.setInterval(check, 18000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [records, refresh]);
  useEffect(() => {
    if (paused || current) return;
    const next = records.find((r): r is Issued => {
      if (!r.token || !["issued", "listed"].includes(r.state)) return false;
      const k = storageKey(r as Issued);
      if (seen.has(k)) return false;
      try {
        return !localStorage.getItem(k);
      } catch {
        return true;
      }
    });
    if (next) setCurrent(next);
  }, [records, current, paused]);
  useEffect(() => {
    const el = dialog.current;
    if (!current || paused) {
      el?.close();
      return;
    }
    if (el && !el.open) el.showModal();
  }, [current, paused]);
  function dismiss() {
    if (current) {
      const key = storageKey(current);
      seen.add(key);
      try {
        localStorage.setItem(key, "1");
      } catch {}
    }
    setCurrent(null);
  }
  const p = projects.find((p) => p.id === current?.project);
  return (
    <dialog
      ref={dialog}
      className="token-notice"
      aria-labelledby="issued-title"
      onCancel={(e) => {
        e.preventDefault();
        dismiss();
      }}
    >
      {current && (
        <>
          <button
            className="notice-close"
            aria-label="Close launch notification"
            onClick={dismiss}
          >
            <X size={19} />
          </button>
          <CircleCheck size={35} color="#7053c1" />
          <h2 id="issued-title">{p?.profile.name ?? "Your token"} is live</h2>
          <p>
            The launch was verified on {launchpads.find(p=>p.id===current.route)?.chain}. Your
            token page is ready to share.
          </p>
          <code>{current.token}</code>
          <a
            className="notice-primary"
            href={marketPath(current.route, current.token)}
            onClick={dismiss}
          >
            Open token page
          </a>
          <button className="text-btn" onClick={dismiss}>
            Back to Studio
          </button>
        </>
      )}
    </dialog>
  );
}
