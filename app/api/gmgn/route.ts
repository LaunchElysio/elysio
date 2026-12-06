import { walletOwner as owner } from "@/lib/wallet-session";
import { z } from "zod";
import { gmgnLabel } from "@/lib/gmgn";
import { db, readBody, sameOrigin, reply } from "@/lib/site-db";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const uid = await owner(req);
  if (!uid || !sameOrigin(req))
    return reply({ error: "A valid signed-in session is required." }, 403);
  const key = req.headers.get("X-Lintas-GMGN")?.trim() || process.env.GMGN_API_KEY;
  if (!key)
    return reply(
      {
        error: "Enter a GMGN market data API key to read its launchpad label.",
        requiresKey: true,
      },
      401,
    );
  try {
    const { id, route, token } = z
      .object({
        id: z.string().uuid().optional(),
        route: z.enum(["montra", "pons", "bankr", "flap"]),
        token: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
      })
      .parse(await readBody(req, 1024));
    if (id) {
      const statement =
        route === "montra"
          ? db()
              .prepare(
                "SELECT predicted AS token FROM montra_attempts WHERE project=? AND owner=? AND state IN ('issued','listed')",
              )
              .bind(id, uid)
          : db()
              .prepare(
                "SELECT a.token FROM route_launches a JOIN projects p ON p.id=a.project WHERE a.project=? AND p.owner=? AND a.route=? AND a.state='issued'",
              )
              .bind(id, uid, route);
      const row = await statement.first<{ token: string }>();
      if (!row?.token || row.token.toLowerCase() !== token.toLowerCase())
        return reply(
          { error: "Verify the launch on mainnet first." },
          409,
        );
    }
    const label = await gmgnLabel(route, token, key);
    if (id)
      await db()
        .prepare(
          "INSERT INTO terminal_labels(project,route,token,checked,state,label,platform_id) VALUES(?,?,?,?,?,?,?) ON CONFLICT(project,route) DO UPDATE SET token=excluded.token,checked=excluded.checked,state=excluded.state,label=excluded.label,platform_id=excluded.platform_id WHERE excluded.checked>=terminal_labels.checked",
        )
        .bind(
          id,
          route,
          token,
          label.checked,
          label.state,
          label.label,
          label.platformId,
        )
        .run();
    return reply(label);
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    return reply(
      {
        error:
          m.startsWith("GMGN") || m.startsWith("Rate limit")
            ? m
            : "The GMGN check could not be completed. Try again.",
      },
      400,
    );
  }
}
