import { listedTokens } from "@/lib/published-tokens";
import { buildLibrary } from "@/lib/market-library";
import { launchpads } from "@/lib/studio";
import { ConsoleHeader } from "../market-header";
import { MarketGallery } from "../market-gallery";
import "../directory.css";
export const dynamic = "force-dynamic";
export const metadata = { title: "Token markets · Elysio" };
export default async function Markets({
  searchParams,
}: {
  searchParams: Promise<{ launchpad?: string | string[] }>;
}) {
  const [issued, params] = await Promise.all([
    listedTokens().catch(() => null),
    searchParams,
  ]);
  const value = typeof params.launchpad === "string" ? params.launchpad : null;
  const items = buildLibrary(issued ?? []);
  return (
    <>
      <ConsoleHeader active="markets" entries={items} />
      <MarketGallery
        studioAvailable={issued !== null}
        items={items}
        venue={launchpads.find((r) => r.id === value)?.id ?? null}
      />
    </>
  );
}
