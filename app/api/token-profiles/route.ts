import { db } from "@/lib/site-db";
import {
  catalogColumns,
  decodeStored,
  indexedTokens,
  profileBatchSize,
  readProfiles,
  type StoredToken,
} from "@/lib/profile-index";
import { isRoute } from "@/lib/token-pages";
export const dynamic = "force-dynamic";
const validAddress = /^0x[0-9a-f]{40}$/i;
export async function GET(request: Request) {
  const q = new URL(request.url).searchParams,
    route = q.get("launchpad");
  if (!isRoute(route))
    return Response.json({ error: "Invalid launchpad." }, { status: 400 });
  const keys = q.get("tokens"),
    after = q.get("after");
  if (
    (keys !== null && after !== null) ||
    (after !== null && after !== "" && !validAddress.test(after))
  )
    return Response.json({ error: "Invalid token query." }, { status: 400 });
  let rows,
    next: string | null = null;
  if (keys !== null) {
    const addresses = [...new Set(keys.toLowerCase().split(","))];
    if (
      addresses.length > profileBatchSize ||
      addresses.some((t) => !validAddress.test(t))
    )
      return Response.json(
        { error: "Invalid token selection." },
        { status: 400 },
      );
    rows = await indexedTokens(route, addresses);
  } else {
    const page = await db()
      .prepare(
        "SELECT " +
          catalogColumns +
          " FROM launch_catalog WHERE route=? AND token>? ORDER BY token LIMIT ?",
      )
      .bind(route, (after ?? "").toLowerCase(), profileBatchSize + 1)
      .all<StoredToken>();
    rows = page.results.slice(0, profileBatchSize).map(decodeStored);
    if (page.results.length > profileBatchSize)
      next = rows[rows.length - 1].token;
  }
  const profiles = await readProfiles(rows);
  return Response.json(
    { profiles, next },
    { headers: { "Cache-Control": "no-store" } },
  );
}
