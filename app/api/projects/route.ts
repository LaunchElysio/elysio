import { walletOwner as owner } from "@/lib/wallet-session";
import { z } from "zod";
import { routeIssue, routePayload } from "@/lib/launch-settings";
import { catalog } from "@/lib/montra";
import { draftSchema, profileIssue } from "@/lib/studio";
import { db, reply, readBody, sameOrigin } from "@/lib/site-db";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const id = await owner(req);
  if (!id) return reply({ error: "Sign in to access your projects." }, 401);
  const items = await db()
    .prepare(
      "SELECT id,revision,updated,profile FROM projects WHERE owner=? ORDER BY updated DESC",
    )
    .bind(id)
    .all<{ id: string; revision: number; updated: number; profile: string }>();
  const live = await db()
    .prepare(
      "SELECT project,creator,factory,predicted,hash,state FROM montra_attempts WHERE owner=?",
    )
    .bind(id)
    .all();
  const other = await db()
    .prepare(
      "SELECT a.project,a.route,a.state,a.hash,a.token,a.evidence FROM route_launches a JOIN projects p ON p.id=a.project WHERE p.owner=?",
    )
    .bind(id)
    .all<{
      project: string;
      route: string;
      state: string;
      hash: string | null;
      token: string | null;
      evidence: string | null;
    }>();
  const labels = await db()
    .prepare(
      "SELECT l.project,l.route,l.token,l.checked,l.state,l.label,l.platform_id AS \"platformId\" FROM terminal_labels l JOIN projects p ON p.id=l.project WHERE p.owner=?",
    )
    .bind(id)
    .all<{ project: string; route: string; token: string }>();
  const byRoute = new Map(
    labels.results.map((l) => [l.project + "/" + l.route, l]),
  );
  const records = [
    ...other.results,
    ...live.results.map((a) => ({
      project: String(a.project),
      route: "montra",
      state: String(a.state),
      hash: a.hash,
      token: ["issued", "listed"].includes(String(a.state))
        ? String(a.predicted)
        : null,
      evidence: ["issued", "listed"].includes(String(a.state))
        ? "TokenLaunched · " + a.factory
        : null,
    })),
  ].map((a) => ({
    ...a,
    gmgn: a.token ? (byRoute.get(a.project + "/" + a.route) ?? null) : null,
  }));
  return reply({
    projects: items.results.map((v) => ({
      ...v,
      profile: draftSchema.parse(JSON.parse(v.profile)),
    })),
    attempts: live.results,
    launches: records,
    gmgnConfigured: Boolean(process.env.GMGN_API_KEY),
  });
}
export async function POST(req: Request) {
  const id = await owner(req);
  if (!id || !sameOrigin(req))
    return reply({ error: "A valid signed-in session is required." }, 403);
  const schema = z.object({
    id: z.string().uuid(),
    revision: z.number().int().nonnegative(),
    profile: draftSchema,
  });
  let value;
  try {
    value = schema.parse(await readBody(req));
  } catch {
    return reply({ error: "Invalid draft." }, 400);
  }
  const { id: key, revision, profile } = value;
  const now = Date.now();
  if (!profile.name.trim())
    return reply({ error: "Enter a token name first." }, 400);
  if (profile.simulation) {
    const error = profileIssue(profile);
    if (
      error ||
      !profile.selected.length ||
      profile.selected.length !== profile.simulation.routes.length ||
      !profile.selected.every(
        (route, i) => route === profile.simulation?.routes[i],
      )
    ) {
      return reply(
        { error: error || "The simulation and selected launchpads do not match." },
        400,
      );
    }
    let row;
    if (profile.selected.includes("montra")) {
      try {
        row = (await catalog()).options.find(
          (o) => o.id === profile.settings.montra.configId,
        );
      } catch {
        return reply(
          {
            error:
              "The Montra registry is unavailable. Run the simulation again.",
          },
          503,
        );
      }
      if (!row)
        return reply(
          {
            error:
              "This Montra configuration is no longer active. Select an available configuration.",
          },
          400,
        );
    }
    for (const id of profile.selected) {
      const issue = routeIssue(id, profile, row);
      if (issue) return reply({ error: issue }, 400);
      try {
        routePayload(id, profile);
      } catch {
        return reply(
          {
            error:
              "The settings for " +
              id +
              " could not be used to prepare this launch.",
          },
          400,
        );
      }
    }
    profile.simulation.version = 2;
    profile.simulation.montra = row;
    profile.simulation.time = now;
  }
  const q =
    revision === 0
      ? db()
          .prepare(
            "INSERT INTO projects(id,owner,revision,profile,updated) VALUES(?,?,1,?,?) ON CONFLICT(id) DO NOTHING",
          )
          .bind(key, id, JSON.stringify(profile), now)
      : db()
          .prepare(
            "UPDATE projects SET revision=revision+1,profile=?,updated=? WHERE id=? AND owner=? AND revision=? AND NOT EXISTS(SELECT 1 FROM montra_attempts WHERE project=? AND state NOT IN ('failed','prepared')) AND NOT EXISTS(SELECT 1 FROM route_launches WHERE project=? AND state NOT IN ('failed','prepared'))",
          )
          .bind(JSON.stringify(profile), now, key, id, revision, key, key);
  const result = await q.run();
  if (!result.meta.changes)
    return reply(
      {
        error:
          "This draft is in use or has changed in another tab. Reload to see the latest version.",
      },
      409,
    );
  return reply({ id: key, revision: revision + 1, updated: now, profile });
}
