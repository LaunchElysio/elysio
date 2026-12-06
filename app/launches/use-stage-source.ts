"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CatalogStage } from "@/lib/catalog-types";
import type { TokenProfile } from "@/lib/token-profile";
import {
  catalogEndpoint,
  type FeedVenue as RouteId,
  type FeedToken as CatalogToken,
  type FeedResult as CatalogResult,
} from "@/lib/feed-venues";

type Snapshot = CatalogResult & { loading: boolean; failed: boolean };
const empty: Snapshot = {
  tokens: [],
  next: null,
  asOf: 0,
  stale: false,
  loading: true,
  failed: false,
};

export function useStageSource(
  route: RouteId,
  stage: CatalogStage,
  selected: RouteId[],
) {
  const enabled =
    selected.includes(route) &&
    (stage === "new" || (route !== "bankr" && route !== "elysio"));
  const [data, setData] = useState<Snapshot>(empty);
  const pending = useRef<AbortController | null>(null);
  const enrichments = useRef(new Set<AbortController>());
  const failedCursor = useRef<string | null>(null);
  const loadedPages = useRef(1);
  const read = useCallback(
    async (cursor: string | null) => {
      if (!enabled || pending.current) return;
      const controller = new AbortController();
      pending.current = controller;
      setData((prev) => ({ ...prev, loading: true, failed: false }));
      try {
        const query = new URLSearchParams({
          launchpad: route,
          stage,
          profiles: "deferred",
        });
        const targetPages = cursor ? 1 : loadedPages.current;
        const combined = new Map<string, CatalogToken>();
        const seen = new Set<string>();
        let next = cursor;
        let count = 0;
        let asOf = Infinity;
        let stale = false;
        do {
          if (next) query.set("cursor", next);
          const response = await fetch(catalogEndpoint(route) + "?" + query, {
            signal: controller.signal,
            cache: "no-store",
          });
          if (!response.ok) throw Error("Feed unavailable");
          const page: CatalogResult = await response.json();
          if (controller.signal.aborted) return;
          for (const token of page.tokens)
            combined.set(token.token.toLowerCase(), token);
          count++;
          asOf = Math.min(asOf, page.asOf);
          stale ||= page.stale;
          next = page.next;
          if (next && seen.has(next)) throw Error("Repeated feed cursor");
          if (next) seen.add(next);
        } while (next && !stale && count < targetPages);
        const result: CatalogResult = {
          tokens: [...combined.values()],
          next,
          asOf,
          stale,
        };
        if (!stale)
          loadedPages.current = cursor ? loadedPages.current + count : count;
        failedCursor.current = null;
        setData((prev) => {
          const unique = new Map<string, CatalogToken>();
          for (const token of [
            ...(cursor ? prev.tokens : []),
            ...result.tokens,
          ])
            unique.set(token.token.toLowerCase(), token);
          return {
            ...result,
            tokens: [...unique.values()],
            loading: false,
            failed: false,
          };
        });
        pending.current = null;
        if (route === "elysio") return; // The native factory stores token profiles on-chain.
        enrichments.current.add(controller);
        const due = result.tokens.filter(
          (t) => (t.profileCheckedAt ?? 0) < Date.now() - 86400000,
        );
        // Resolve every new entry in bounded batches while the board remains usable.
        for (let i = 0; i < due.length && !controller.signal.aborted; i += 8) {
          const addresses = due.slice(i, i + 8).map((t) => t.token);
          try {
            const params = new URLSearchParams({
              launchpad: route,
              tokens: addresses.join(","),
            });
            const response = await fetch("/api/token-profiles?" + params, {
              signal: controller.signal,
            });
            if (!response.ok) continue;
            const { profiles: records } = (await response.json()) as {
              profiles: (TokenProfile & {
                token: string;
                profileCheckedAt: number;
              })[];
            };
            if (controller.signal.aborted) return;
            const profiles = new Map(records.map((p) => [p.token, p]));
            setData((prev) => ({
              ...prev,
              tokens: prev.tokens.map((t) => {
                const profile = profiles.get(t.token);
                return profile &&
                  profile.profileCheckedAt >= (t.profileCheckedAt ?? 0)
                  ? {
                      ...t,
                      logo: profile.logo,
                      description: profile.description,
                      socials: profile.socials,
                      profileCheckedAt: profile.profileCheckedAt,
                    }
                  : t;
              }),
            }));
          } catch {
            /* A missing profile should never block pagination or market access. */
          }
        }
      } catch {
        if (!controller.signal.aborted) {
          failedCursor.current = cursor;
          setData((prev) => ({ ...prev, loading: false, failed: true }));
        }
      } finally {
        enrichments.current.delete(controller);
        if (pending.current === controller) pending.current = null;
      }
    },
    [route, stage, enabled],
  );
  useEffect(() => {
    if (!enabled) return;
    loadedPages.current = 1;
    failedCursor.current = null;
    void read(null);
    const timer = window.setInterval(() => {
      if (!document.hidden && !failedCursor.current) void read(null);
    }, 30000);
    return () => {
      clearInterval(timer);
      for (const ctrl of enrichments.current) ctrl.abort();
      enrichments.current.clear();
      pending.current?.abort();
      pending.current = null;
    };
  }, [enabled, read]);
  return {
    route,
    enabled,
    ...data,
    read,
    retry: () => read(failedCursor.current),
  };
}
