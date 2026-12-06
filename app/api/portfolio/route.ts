import { requestOrigin } from "@/lib/request-origin";
import { savedWalletTrades, saveWalletTrade } from "@/lib/wallet-db";
import { readBody, reply } from "@/lib/site-db";
import { readWalletTrade, archiveActivity } from "@/lib/portfolio-activity";
import { z } from "zod";
import { isAddress, type Address, type Hex } from "viem";
import { sessionProfile } from "@/lib/wallet-session";
import { publishedToken } from "@/lib/published-tokens";
import { isRoute } from "@/lib/token-pages";
import { walletPortfolio } from "@/lib/wallet-portfolio";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const profile = await sessionProfile(req);
  if (!profile)
    return reply(
      { error: "Sign in with your wallet to view its portfolio." },
      401,
    );
  const params = requestOrigin(req).searchParams,
    route = params.get("route"),
    cursor = params.get("cursor");
  if (!isRoute(route)) return reply({ error: "Unknown network." }, 400);
  if (params.get("view") === "history") {
    if (
      (route !== "bankr" && route !== "flap") ||
      (cursor !== null && !/^\d{1,10}$/.test(cursor))
    )
      return reply({ error: "Invalid history page." }, 400);
    try {
      return reply(
        await archiveActivity(
          route,
          profile.address,
          cursor === null ? null : Number(cursor),
        ),
      );
    } catch {
      return reply(
        {
          error: "The transaction index is temporarily unavailable. Try again.",
        },
        503,
      );
    }
  }
  if (
    cursor !== null &&
    (route === "pons" ||
      (route === "montra"
        ? !/^[1-9]\d{0,6}$/.test(cursor)
        : !isAddress(cursor, { strict: false })))
  )
    return reply({ error: "Invalid holdings page." }, 400);
  const [page, saved] = await Promise.all([
    walletPortfolio(route, profile.address, cursor),
    !cursor && (route === "bankr" || route === "flap")
      ? savedWalletTrades(profile.id, route)
      : Promise.resolve([]),
  ]);
  page.activity.push(...saved);
  return reply(page);
}

const tradeReceipt = z.object({
  route: z.enum(["bankr", "flap"]),
  token: z.string().regex(/^0x[0-9a-f]{40}$/i),
  hash: z.string().regex(/^0x[0-9a-f]{64}$/i),
});
export async function POST(req: Request) {
  if (req.headers.get("origin") !== requestOrigin(req).origin)
    return reply({ error: "Invalid request origin." }, 403);
  const profile = await sessionProfile(req);
  if (!profile) return reply({ saved: false });
  const input = tradeReceipt.safeParse(
    await readBody(req, 512).catch(() => null),
  );
  if (!input.success) return reply({ error: "Invalid receipt." }, 400);
  const { route, token, hash } = input.data;
  try {
    if (!(await publishedToken(route, token.toLowerCase() as Address)))
      return reply({ saved: false });
    const trade = await readWalletTrade(
      route,
      profile.address,
      token.toLowerCase() as Address,
      hash.toLowerCase() as Hex,
    );
    if (!trade) return reply({ saved: false });
    await saveWalletTrade(profile.id, route, trade);
    return reply({ saved: true });
  } catch {
    return reply({ error: "The receipt is temporarily unavailable." }, 503);
  }
}
