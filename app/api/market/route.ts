import { marketData } from "@/lib/token-market-data";
import { tokenKey, publishedToken } from "@/lib/published-tokens";
import { db, reply } from "@/lib/site-db";
import type { MarketData } from "@/lib/token-market-types";
export const dynamic = "force-dynamic";
const recent = new Map<string, { data: MarketData; until: number }>();
const retention = 3 * 3600;
async function savedHistory(tag: string, local?: MarketData) {
  if (
    local &&
    !local.notes.some((note) =>
      note.startsWith("Historical chart or trade data was last recorded"),
    ) &&
    local.candles.length &&
    local.trades.length &&
    Date.now() / 1000 - local.asOf < retention
  )
    return local;
  try {
    const cached = await db()
      .prepare(
        "SELECT snapshot FROM market_history WHERE market_key=? AND observed_at>?",
      )
      .bind(tag, Math.floor(Date.now() / 1000) - retention)
      .first<{ snapshot: MarketData }>();
    return cached?.snapshot ?? null;
  } catch {}
  return null;
}
function historyNote(saved: MarketData) {
  return (
    "Historical chart or trade data was last recorded at " +
    new Date(saved.asOf * 1000).toISOString().replace("T", " ").slice(0, 19) +
    " UTC."
  );
}
export async function GET(req: Request) {
  const p = new URL(req.url).searchParams,
    key = tokenKey(p.get("route"), p.get("token")),
    interval = p.get("interval") ?? "1h";
  if (!key || (interval !== "5m" && interval !== "1h" && interval !== "1d"))
    return reply({ error: "Invalid address, network, or interval." }, 400);
  const tag = [key.route, key.token, interval].join("/");
  const hit = recent.get(tag);
  if (hit && hit.until > Date.now())
    return Response.json(hit.data, {
      headers: { "Cache-Control": "public, max-age=10" },
    });
  let identity;
  try {
    identity = await publishedToken(key.route, key.token);
  } catch {
    return reply(
      {
        error: "Launch verification is temporarily unavailable. Please retry.",
      },
      503,
    );
  }
  if (!identity)
    return reply(
      { error: "No verified launch was found for this token." },
      404,
    );
  try {
    const data = await marketData(
      key.route,
      key.token,
      interval,
      identity.hash ?? undefined,
    );
    if (data.candles.length && data.trades.length) {
      try {
        const store = db();
        await store.batch([
          store
            .prepare("DELETE FROM market_history WHERE observed_at<?")
            .bind(Math.floor(Date.now() / 1000) - retention),
          store
            .prepare(
              "INSERT INTO market_history(market_key,observed_at,snapshot) VALUES(?,?,?::jsonb) ON CONFLICT(market_key) DO UPDATE SET observed_at=excluded.observed_at,snapshot=excluded.snapshot WHERE market_history.observed_at<=excluded.observed_at",
            )
            .bind(tag, data.asOf, JSON.stringify(data)),
        ]);
      } catch {}
    } else {
      const saved = await savedHistory(tag, hit?.data);
      if (saved) {
        if (!data.candles.length) {
          data.candles = saved.candles;
          data.candleUnit = saved.candleUnit;
        }
        if (!data.trades.length) data.trades = saved.trades;
        data.sources = Array.from(
          new Map(
            [...data.sources, ...saved.sources].map((s) => [s.url, s]),
          ).values(),
        );
        data.notes.push(historyNote(saved));
      }
    }
    if (recent.size >= 128) recent.delete(recent.keys().next().value!);
    recent.set(tag, { data, until: Date.now() + 15000 });
    return Response.json(data, {
      headers: { "Cache-Control": "public, max-age=10" },
    });
  } catch {
    const saved = await savedHistory(tag, hit?.data);
    if (saved)
      return Response.json(
        { ...saved, notes: [...saved.notes, historyNote(saved)] },
        { headers: { "Cache-Control": "public, max-age=10" } },
      );
    return reply(
      { error: "Market data providers did not respond. Refresh to try again." },
      503,
    );
  }
}
