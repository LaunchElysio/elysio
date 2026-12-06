import { db } from "@/lib/site-db";
import { listedTokens } from "@/lib/published-tokens";
import { buildLibrary } from "@/lib/market-library";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const term = new URL(request.url).searchParams.get("q")?.trim();
  if (term) {
    if (term.length < 2 || term.length > 128) return Response.json([]);
    const escaped = term.replace(/[\\%_]/g, (c) => "\\" + c);
    const rows = await db()
      .prepare(
        "SELECT route,token,name,symbol FROM launch_catalog WHERE token=? OR name ILIKE ? ESCAPE '\\' OR symbol ILIKE ? ESCAPE '\\' ORDER BY (token=?) DESC,created_at DESC NULLS LAST LIMIT 30",
      )
      .bind(
        term.toLowerCase(),
        "%" + escaped + "%",
        "%" + escaped + "%",
        term.toLowerCase(),
      )
      .all();
    return Response.json(rows.results, {
      headers: { "Cache-Control": "public, max-age=15" },
    });
  }
  return Response.json(buildLibrary(await listedTokens()), {
    headers: { "Cache-Control": "public, max-age=15" },
  });
}
