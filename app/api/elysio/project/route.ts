import { getAddress, isAddressEqual, parseEventLogs, zeroAddress } from "viem";
import { z } from "zod";
import { walletOwner } from "@/lib/wallet-session";
import { db, readBody, sameOrigin, reply } from "@/lib/site-db";
import { factory, chainReader, installed } from "@/lib/elysio/network";
import { factoryAbi, marketAbi } from "@/lib/elysio/artifact";
import { projectLaunchId } from "@/lib/elysio/project";

export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const owner = await walletOwner(req);
  if (!owner || !sameOrigin(req))
    return reply({ error: "Sign in to check this project." }, 403);
  const input = z
    .object({
      project: z.string().uuid(),
      hash: z
        .string()
        .regex(/^0x[0-9a-f]{64}$/i)
        .optional(),
    })
    .safeParse(await readBody(req, 2048).catch(() => null));
  if (!input.success) return reply({ error: "Invalid launch reference." }, 400);
  const { project, hash } = input.data;
  const store = db();
  const draft = await store
    .prepare("SELECT revision FROM projects WHERE id=? AND owner=?")
    .bind(project, owner)
    .first<{ revision: number }>();
  if (!draft) return reply({ error: "Project not found." }, 404);
  try {
    if (!(await installed()))
      return reply({ error: "The Elysio factory is unavailable." }, 503);
    const creator = getAddress(owner.split(":").at(-1)!),
      launchId = projectLaunchId(project);
    const blockNumber = (await chainReader.getBlockNumber()) - 1n;
    const market = await chainReader.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: "launches",
      args: [creator, launchId],
      blockNumber,
    });
    if (isAddressEqual(market, zeroAddress))
      return hash
        ? reply(
            { error: "Waiting for the confirmed Elysium launch. Check again." },
            409,
          )
        : reply({ token: null });
    if (hash) {
      const receipt = await chainReader.getTransactionReceipt({
        hash: hash as `0x${string}`,
      });
      const event = parseEventLogs({
        abi: factoryAbi,
        eventName: "MarketCreated",
        logs: receipt.logs,
      }).find(
        (e) =>
          isAddressEqual(e.address, factory) &&
          e.args.launchId === launchId &&
          isAddressEqual(e.args.creator, creator) &&
          isAddressEqual(e.args.market, market),
      );
      if (
        receipt.status !== "success" ||
        receipt.blockNumber > blockNumber ||
        !event
      )
        return reply(
          { error: "The receipt does not match this project." },
          409,
        );
    }
    const profile = await chainReader.readContract({
      address: market,
      abi: marketAbi,
      functionName: "profile",
      blockNumber,
    });
    await store
      .prepare(
        "INSERT INTO route_launches(project,route,ref,revision,quote,state,hash,token,evidence,updated) VALUES(?,'elysio',?,?,?,'issued',?,?,?,?) ON CONFLICT(project,route) DO UPDATE SET hash=coalesce(route_launches.hash,excluded.hash) WHERE route_launches.token=excluded.token",
      )
      .bind(
        project,
        project,
        draft.revision,
        JSON.stringify({ name: profile.name, symbol: profile.symbol }),
        hash ?? null,
        market.toLowerCase(),
        "MarketCreated · " + factory,
        Date.now(),
      )
      .run();
    return reply({ token: market });
  } catch {
    return reply(
      { error: "Could not verify the Elysio launch. Check again." },
      503,
    );
  }
}
