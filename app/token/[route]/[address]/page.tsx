import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicTokenProfile, tokenKey } from "@/lib/published-tokens";
import { TokenTerminal } from "@/app/token-terminal";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ route: string; address: string }> };
const resolvedLaunch = cache(publicTokenProfile);
async function identity({ params }: Params) {
  const { route, address } = await params;
  const key = tokenKey(route, address);
  if (!key) return null;
  return resolvedLaunch(key.route, key.token);
}
export async function generateMetadata(props: Params): Promise<Metadata> {
  const item = await identity(props);
  return item
    ? {
        title: item.name + " (" + item.symbol + ") · Elysio",
        description:
          item.description ||
          "Price, trades, fees, and swaps for " +
            item.symbol +
            " on Elysio.",
      }
    : { title: "Token not found · Elysio" };
}
export default async function TokenPage(props: Params) {
  const info = await identity(props);
  if (!info) notFound();
  return <TokenTerminal info={info} />;
}
