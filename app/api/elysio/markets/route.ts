import { isAddress } from "viem";
import { nativeCatalog } from "@/lib/elysio/catalog";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams,
    cursor = q.get("cursor"),
    address = q.get("address");
  if (
    (cursor !== null && !/^\d{1,16}$/.test(cursor)) ||
    (address !== null && !isAddress(address, { strict: false }))
  )
    return Response.json(
      { error: "Invalid address or cursor." },
      { status: 400 },
    );
  try {
    const result = await nativeCatalog(cursor, address);
    return result
      ? Response.json(result, {
          headers: {
            "Cache-Control": "public, s-maxage=5",
            "Access-Control-Allow-Origin": "*",
          },
        })
      : Response.json({ error: "Unknown Elysio market." }, { status: 404 });
  } catch (e) {
    if (e instanceof RangeError)
      return Response.json(
        { error: "Unknown market cursor." },
        { status: 400 },
      );
    return Response.json(
      { error: "Elysium market data is temporarily unavailable." },
      { status: 503 },
    );
  }
}
