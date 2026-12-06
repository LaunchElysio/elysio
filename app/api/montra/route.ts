import { catalog } from "@/lib/montra";
import { reply } from "@/lib/site-db";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return reply(await catalog());
  } catch {
    return reply({ error: "Elysium configuration is unavailable." }, 503);
  }
}
