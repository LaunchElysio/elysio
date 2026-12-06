import { isAddress, zeroAddress, type Address } from "viem";
import { z } from "zod";
import { tokenKey, publishedToken } from "@/lib/published-tokens";
import { quoteNative } from "@/lib/market-swap-native";
import { quoteEvm, QuoteReadError } from "@/lib/market-swap-evm";
import { reply, readBody, sameOrigin } from "@/lib/site-db";
export const dynamic = "force-dynamic";
const input = z.object({
  route: z.string(),
  token: z.string(),
  account: z
    .string()
    .refine((a) => isAddress(a) && a.toLowerCase() !== zeroAddress),
  side: z.enum(["buy", "sell"]),
  amount: z
    .string()
    .max(62)
    .regex(/^(?:0|[1-9]\d{0,35})(?:\.\d{1,24})?$/),
  slippageBps: z.number().int().min(1).max(2000),
});
export async function POST(req: Request) {
  if (!sameOrigin(req))
    return reply(
      { error: "The request origin does not match this site." },
      403,
    );
  const parsed = input.safeParse(await readBody(req, 2048).catch(() => null));
  if (!parsed.success)
    return reply(
      { error: "Check the amount, wallet address, and slippage limit." },
      400,
    );
  const { route, token, account, side, amount, slippageBps } = parsed.data,
    key = tokenKey(route, token);
  if (!key || Number(amount) <= 0)
    return reply({ error: "Enter a valid token and a positive amount." }, 400);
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
    const quote =
      key.route === "montra" || key.route === "pons"
        ? await quoteNative(
            key.route,
            key.token,
            account as Address,
            side,
            amount,
            slippageBps,
          )
        : await quoteEvm(
            key.route,
            key.token,
            account as Address,
            side,
            amount,
            slippageBps,
          );
    return reply(quote);
  } catch (e) {
    const message = e instanceof Error ? e.message : "";
    const providerFailure =
      e instanceof QuoteReadError ||
      /Rpc|HttpRequest|Timeout|ChainMismatch/i.test(
        e instanceof Error ? e.name : "",
      ) ||
      message.length >= 440 ||
      /https?:\/\/|\n|RPC|pool record is unavailable/i.test(message);
    return reply(
      {
        retryWithWallet: key.route !== "pons" && providerFailure,
        error:
          message.length > 0 &&
          message.length < 440 &&
          !/https?:\/\/|\n|0x[a-f0-9]{80}/i.test(message)
            ? message
            : "A quote is unavailable. Check the amount, balance, and available liquidity.",
      },
      422,
    );
  }
}
