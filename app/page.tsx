import { launchpads } from "@/lib/studio";
import WalletAccess from "./profile/wallet-access";

export const dynamic = "force-dynamic";
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string | string[];
    launchpad?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const projects = params.view === "projects";
  const initialLaunchpad = launchpads.find(
    (r) => r.id === params.launchpad,
  )?.id;
  return (
    <WalletAccess
      initialLaunchpad={initialLaunchpad}
      screen={projects ? "projects" : "studio"}
    />
  );
}
