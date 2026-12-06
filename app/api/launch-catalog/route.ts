import { publishedToken, tokenKey } from "@/lib/published-tokens";
import {
  indexedTokens,
  readProfiles,
  profileBatchSize,
  profileLifetime,
} from "@/lib/profile-index";
import { readCatalog } from "@/lib/launch-catalog";
import { isRoute } from "@/lib/token-pages";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const route = query.get("launchpad"),
    cursor = query.get("cursor");
  if (
    !isRoute(route) ||
    (cursor !== null &&
      (!cursor.length || cursor.length > 4096 || /[\x00-\x1f]/.test(cursor)))
  )
    return Response.json(
      { error: "Invalid launchpad or page cursor." },
      { status: 400 },
    );
  const stage = query.get("stage") || "new";
  if (stage !== "new" && stage !== "almost" && stage !== "bonding")
    return Response.json({ error: "Invalid launch stage." }, { status: 400 });
  const address = query.get("address");
  if (address !== null) {
    const key = tokenKey(route, address);
    if (!key || cursor || stage !== "new")
      return Response.json(
        { error: "Invalid contract lookup." },
        { status: 400 },
      );
    try {
      const t = await publishedToken(key.route, key.token);
      if (!t)
        return Response.json(
          { error: "No matching launch was found." },
          { status: 404 },
        );
      return Response.json(
        { name: t.name, symbol: t.symbol, route: t.route, token: t.token },
        { headers: { "Cache-Control": "public, max-age=60" } },
      );
    } catch {
      return Response.json(
        {
          error: "The launchpad could not verify this contract. Please retry.",
        },
        { status: 503 },
      );
    }
  }
  try {
    const page = await readCatalog(route, cursor, stage);
    let tokens = page.tokens;
    if (
      query.get("profiles") !== "deferred" &&
      tokens.some(
        (t) => (t.profileCheckedAt ?? 0) < Date.now() - profileLifetime,
      )
    ) {
      const stored = await indexedTokens(
        route,
        tokens.map((t) => t.token),
      );
      for (let i = 0; i < stored.length; i += profileBatchSize) {
        const updates = await readProfiles(
          stored.slice(i, i + profileBatchSize),
        );
        const profiles = new Map(updates.map((t) => [t.token, t]));
        tokens = tokens.map((t) => ({ ...t, ...profiles.get(t.token) }));
      }
    }
    return Response.json(
      { ...page, tokens: tokens.map(({ profileRef: _, ...t }) => t) },
      {
        headers: {
          "Cache-Control": page.stale ? "no-store" : "public, max-age=15",
        },
      },
    );
  } catch {
    return Response.json(
      { error: "The launchpad feed is temporarily unavailable. Please retry." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
