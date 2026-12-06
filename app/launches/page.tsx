import { ConsoleHeader } from "../market-header";
import { LaunchDirectory } from "./launch-directory";
import { feedVenues as routes } from "@/lib/feed-venues";
import "./launches.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "All launches · Elysio",
  description:
    "Browse launchpad feeds and open token charts, trades, and wallet swaps.",
};
export default async function Launches({
  searchParams,
}: {
  searchParams: Promise<{ launchpad?: string | string[] }>;
}) {
  const { launchpad } = await searchParams;
  const requested = (
    Array.isArray(launchpad) ? launchpad : [launchpad ?? ""]
  ).flatMap((v) => v.split(","));
  const chosen = routes
    .filter((r) => requested.includes(r.id))
    .map((r) => r.id);
  const initial =
    chosen.length || requested.includes("none")
      ? chosen
      : routes.map((r) => r.id);
  return (
    <>
      <ConsoleHeader active="launches" />
      <LaunchDirectory initial={initial} />
    </>
  );
}
