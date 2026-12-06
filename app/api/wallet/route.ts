import { requestOrigin } from "@/lib/request-origin";
import { renameProfile } from "@/lib/wallet-db";
import { z } from "zod";
import { readBody, reply } from "@/lib/site-db";
import {
  logOut,
  makeChallenge,
  sessionProfile,
  verifyChallenge,
} from "@/lib/wallet-session";
import type { Hex } from "viem";
export const dynamic = "force-dynamic";
const action = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("challenge"),
    address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    chainId: z.number().int().positive().safe(),
  }),
  z.object({
    action: z.literal("verify"),
    signature: z
      .string()
      .regex(/^0x(?:[0-9a-fA-F]{2})+$/)
      .max(16386),
  }),
  z.object({ action: z.literal("logout") }),
  z.object({
    action: z.literal("rename"),
    displayName: z.string().trim().max(48),
  }),
]);
function response(body: unknown, cookies: string[]) {
  const res = reply(body);
  for (const cookie of cookies) res.headers.append("Set-Cookie", cookie);
  return res;
}
export async function GET(req: Request) {
  return reply({ profile: await sessionProfile(req) });
}
export async function POST(req: Request) {
  try {
    return await handle(req);
  } catch {
    return reply(
      { error: "Wallet verification is temporarily unavailable. Try again." },
      503,
    );
  }
}
async function handle(req: Request) {
  if (req.headers.get("origin") !== requestOrigin(req).origin)
    return reply(
      { error: "Open this page on the Elysio domain and try again." },
      403,
    );
  let input;
  try {
    input = action.parse(await readBody(req, 20000));
  } catch {
    return reply({ error: "Invalid wallet request." }, 400);
  }
  if (input.action === "challenge") {
    const result = await makeChallenge(req, input.address, input.chainId);
    return response({ message: result.message }, [result.cookie]);
  }
  if (input.action === "verify") {
    const result = await verifyChallenge(req, input.signature as Hex);
    return result
      ? response({ profile: result.profile }, result.cookies)
      : reply(
          {
            error:
              "Signature could not be verified. Connect your wallet and sign again.",
          },
          401,
        );
  }
  if (input.action === "logout")
    return response({ ok: true }, await logOut(req));
  const profile = await sessionProfile(req);
  if (!profile) return reply({ error: "Sign in with your wallet." }, 401);
  await renameProfile(profile.id, input.displayName);
  return reply({ profile: { ...profile, displayName: input.displayName } });
}
