import { getAddress, isAddress } from "viem";
import { nativeCatalog } from "@/lib/elysio/catalog";
import { chainReader, elysium, factory } from "@/lib/elysio/network";
import { marketAbi } from "@/lib/elysio/artifact";

export const dynamic = "force-dynamic";
const base = "https://www.elysio.io";
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const headers = { "Access-Control-Allow-Origin": "*" };
  if (!isAddress(address, { strict: false }))
    return Response.json(
      { error: "Invalid EVM address." },
      { status: 400, headers },
    );
  try {
    const token = getAddress(address);
    const item = await nativeCatalog(null, token);
    if (!item || !("token" in item))
      return Response.json(
        { error: "Unknown Elysio market." },
        { status: 404, headers },
      );
    const contract = { address: token, abi: marketAbi } as const;
    const [origin, creator, buyFeeBps, sellFeeBps, treasury] =
      await Promise.all([
        chainReader.readContract({ ...contract, functionName: "launchpad" }),
        chainReader.readContract({ ...contract, functionName: "creator" }),
        chainReader.readContract({ ...contract, functionName: "buyFeeBps" }),
        chainReader.readContract({ ...contract, functionName: "sellFeeBps" }),
        chainReader.readContract({ ...contract, functionName: "TREASURY" }),
      ]);
    if (origin.toLowerCase() !== factory.toLowerCase()) throw Error("Factory mismatch");
    return Response.json(
      {
        name: item.name,
        symbol: item.symbol,
        description: item.description,
        image: item.logo || null,
        external_url: base + "/token/elysio/" + token,
        socials: item.socials,
        chain_id: elysium.id,
        address: token,
        creator,
        created_at: new Date(item.createdAt).toISOString(),
        launchpad: {
          id: "elysio",
          name: "Elysio",
          factory: origin,
          manifest: base + "/api/elysio/launchpad",
        },
        market: {
          address: token,
          quote_asset: "HYPE",
          buy_fee_bps: buyFeeBps,
          sell_fee_bps: sellFeeBps,
          protocol_share_bps: 8000,
          protocol_recipient: treasury,
          creator_share_bps: 2000,
          creator_recipient: creator,
        },
      },
      { headers: { ...headers, "Cache-Control": "public, s-maxage=300" } },
    );
  } catch {
    return Response.json(
      { error: "Could not verify this market on Elysium." },
      { status: 503, headers },
    );
  }
}
