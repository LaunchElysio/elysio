import { getAddress, isAddress } from "viem";
import { notFound } from "next/navigation";
import { ConsoleHeader } from "@/app/market-header";
import { NativeMarket } from "@/app/elysio/market";
import "@/app/token-market.css";
import "@/app/elysio/native.css";
export const metadata = { title: "Elysio token market · Elysium" };
export default async function MarketPage({
  params,
}: {
  params: Promise<{ address: string }>;
}) {
  const { address } = await params;
  if (!isAddress(address, { strict: false })) notFound();
  return (
    <>
      <ConsoleHeader active="native" />
      <NativeMarket address={getAddress(address)} />
    </>
  );
}
