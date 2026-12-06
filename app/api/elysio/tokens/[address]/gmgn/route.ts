import { getAddress, isAddress } from "viem";
import { unstable_cache } from "next/cache";
import { requestOrigin } from "@/lib/request-origin";
import { gmgnLabel } from "@/lib/gmgn";
import { factoryAbi } from "@/lib/elysio/artifact";
import { chainReader, factory, installed } from "@/lib/elysio/network";

export const dynamic = "force-dynamic";
const serverLookup = unstable_cache(
  async (token: string) =>
    gmgnLabel("elysio", token, process.env.GMGN_API_KEY!),
  ["elysio-native-gmgn-label-v1"],
  { revalidate: 300 },
);
type Context = { params: Promise<{ address: string }> };
async function check(req: Request, { params }: Context) {
  const { address } = await params;
  const reply = (body: unknown, status = 200) =>
    Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  if (!isAddress(address, { strict: false }))
    return reply({ error: "Invalid EVM address." }, 400);
  const token = getAddress(address);
  const personal =
    req.method === "POST" ? req.headers.get("X-Elysio-GMGN")?.trim() : null;
  if (
    req.method === "POST" &&
    (req.headers.get("Origin") !== requestOrigin(req).origin ||
      !personal ||
      personal.length > 1024)
  )
    return reply({ error: "Invalid label check." }, 400);
  try {
    if (
      !(await installed()) ||
      !(await chainReader.readContract({
        address: factory,
        abi: factoryAbi,
        functionName: "isMarket",
        args: [token],
      }))
    )
      return reply({ error: "Unknown Elysio market." }, 404);
    if (!personal && !process.env.GMGN_API_KEY)
      return reply({
        state: "unchecked",
        reason: "A GMGN market-data key is required for a live label check.",
      });
    return reply(
      personal
        ? await gmgnLabel("elysio", token, personal)
        : await serverLookup(token),
    );
  } catch (e) {
    const message =
      e instanceof Error && e.message.startsWith("GMGN")
        ? e.message
        : "Could not verify attribution right now.";
    return reply({ state: "unavailable", error: message }, 503);
  }
}
export const GET = check;
export const POST = check;
