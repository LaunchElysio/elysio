import { isAddress, type Address } from "viem";
import { factoryAbi, marketAbi } from "./artifact";
import { factory, chainReader as rpc, installed } from "./network";
import { webUrl } from "../token-profile";
async function marketInfo(address: Address) {
  if (
    !(await rpc.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: "isMarket",
      args: [address],
    }))
  )
    return null;
  const [profile, createdAt] = await Promise.all([
    rpc.readContract({ address, abi: marketAbi, functionName: "profile" }),
    rpc.readContract({ address, abi: marketAbi, functionName: "createdAt" }),
  ]);
  return {
    route: "elysio" as const,
    token: address.toLowerCase() as Address,
    name: profile.name,
    symbol: profile.symbol,
    description: profile.description,
    logo: webUrl(profile.logo),
    socials: {
      website: webUrl(profile.website),
      twitter: webUrl(profile.social),
    },
    pair: "HYPE",
    hash: null,
    createdAt: Number(createdAt) * 1000,
  };
}
export async function nativeCatalog(
  cursor: string | null,
  address?: string | null,
) {
  if (address && !isAddress(address, { strict: false }))
    throw Error("Invalid contract address.");
  const empty = { tokens: [], next: null, asOf: Date.now(), stale: false };
  if (!(await installed())) return address ? null : empty;
  if (address) return marketInfo(address as Address);
  const count = await rpc.readContract({
    address: factory,
    abi: factoryAbi,
    functionName: "count",
  });
  const end = cursor ? BigInt(cursor) : count;
  if (end > count) throw new RangeError("Unknown market cursor.");
  const start = end > 12n ? end - 12n : 0n;
  const tokens = await Promise.all(
    Array.from({ length: Number(end - start) }, async (_, i) => {
      const token = await rpc.readContract({
        address: factory,
        abi: factoryAbi,
        functionName: "markets",
        args: [end - 1n - BigInt(i)],
      });
      const item = await marketInfo(token);
      if (!item) throw Error("Market registry changed.");
      return item;
    }),
  );
  return { ...empty, tokens, next: start > 0n ? String(start) : null };
}
