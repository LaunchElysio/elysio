import { zeroAddress, type Address } from "viem";
import {
  catalogColumns,
  decodeStored,
  indexedTokens,
  type StoredToken,
} from "./profile-index";
import { imageUrl, socialLinks, cleanText } from "./token-profile";
import { db } from "./site-db";
import type { RouteId } from "./studio";
import type {
  CatalogPage,
  CatalogResult,
  CatalogToken,
  CatalogStage,
} from "./catalog-types";
import { catalogLane } from "./catalog-types";
import { montraPage, montraDetail, montraStages } from "./catalog-montra";
import { ponsPage, ponsDetail } from "./catalog-pons";
import { bankrPage, bankrDetail } from "./catalog-bankr";
import {
  flapPage,
  flapDetail,
  flapStages,
  flapCurveBonds,
} from "./catalog-flap";

const pages = {
  montra: montraPage,
  pons: ponsPage,
  bankr: bankrPage,
  flap: flapPage,
};
const details = {
  montra: montraDetail,
  pons: ponsDetail,
  bankr: bankrDetail,
  flap: flapDetail,
};
const memory = new Map<string, { until: number; result: CatalogResult }>();
const shortText = (v: unknown, limit: number) =>
  typeof v === "string"
    ? v
        .replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, "")
        .trim()
        .slice(0, limit)
    : "";
// Only data returned by a launchpad adapter can enter this table.
function normalize(route: RouteId, row: CatalogToken): CatalogToken | null {
  if (
    row.route !== route ||
    !/^0x[a-f0-9]{40}$/i.test(row.token) ||
    row.token.toLowerCase() === zeroAddress
  )
    return null;
  const token = row.token.toLowerCase() as Address;
  return {
    route,
    token,
    name:
      shortText(row.name, 128) ||
      shortText(row.symbol, 64) ||
      token.slice(0, 10),
    symbol: shortText(row.symbol, 64) || "—",
    hash: row.hash && /^0x[a-f0-9]{64}$/i.test(row.hash) ? row.hash : null,
    pair: shortText(row.pair, 64) || null,
    logo: imageUrl(row.logo, route),
    socials: socialLinks(row.socials),
    profileRef:
      row.profileRef && row.profileRef.length <= 2048
        ? row.profileRef
        : undefined,
    profileCheckedAt: row.profileCheckedAt ?? 0,
    description: cleanText(row.description, 4000),
    ...(row.bond ? { bond: row.bond } : {}),
    createdAt:
      row.createdAt && Number.isSafeInteger(row.createdAt) && row.createdAt > 0
        ? row.createdAt
        : null,
  };
}
async function remember(rows: CatalogToken[], at: number) {
  if (!rows.length) return;
  const database = db(),
    statements = [];
  for (let i = 0; i < rows.length; i += 7) {
    const batch = rows.slice(i, i + 7),
      placeholders = batch
        .map(() => "(?,?,?,?,?,?,?,?,?,?,?,?,?,?::jsonb,?)")
        .join(",");
    statements.push(
      database
        .prepare(
          "INSERT INTO launch_catalog(route,token,name,symbol,hash,pair,logo,description,created_at,observed_at,socials,profile_ref,profile_checked_at,bond,bond_observed_at) VALUES " +
            placeholders +
            " ON CONFLICT(route,token) DO UPDATE SET name=CASE WHEN lower(excluded.name)=excluded.token THEN launch_catalog.name ELSE excluded.name END,symbol=CASE WHEN excluded.symbol='—' THEN launch_catalog.symbol ELSE excluded.symbol END,hash=COALESCE(excluded.hash,launch_catalog.hash),pair=COALESCE(excluded.pair,launch_catalog.pair),logo=COALESCE(NULLIF(excluded.logo,''),launch_catalog.logo),description=COALESCE(NULLIF(excluded.description,''),launch_catalog.description),created_at=COALESCE(excluded.created_at,launch_catalog.created_at),observed_at=GREATEST(launch_catalog.observed_at,excluded.observed_at),socials=(launch_catalog.socials::jsonb || excluded.socials::jsonb)::text,profile_ref=COALESCE(excluded.profile_ref,launch_catalog.profile_ref),profile_checked_at=GREATEST(launch_catalog.profile_checked_at,excluded.profile_checked_at)," +
            "bond=CASE WHEN launch_catalog.bond->>'kind'='graduated' AND (excluded.bond->>'kind' IS DISTINCT FROM 'graduated' OR excluded.bond->>'at' IS NULL) THEN launch_catalog.bond " +
            "WHEN excluded.bond_observed_at >= COALESCE(launch_catalog.bond_observed_at,0) THEN excluded.bond ELSE launch_catalog.bond END," +
            "bond_observed_at=GREATEST(launch_catalog.bond_observed_at,excluded.bond_observed_at)",
        )
        .bind(
          ...batch.flatMap((t) => [
            t.route,
            t.token,
            t.name,
            t.symbol,
            t.hash,
            t.pair,
            t.logo,
            t.description,
            t.createdAt,
            at,
            JSON.stringify(t.socials ?? {}),
            t.profileRef || null,
            t.profileCheckedAt ?? 0,
            t.bond ? JSON.stringify(t.bond) : null,
            t.bond ? at : null,
          ]),
        ),
    );
  }
  await database.batch(statements);
}
// A quiet Flap curve may not emit a progress event in the latest block window.
async function recheckFlapCandidates() {
  const rows = await db()
    .prepare(
      "SELECT " +
        catalogColumns +
        " FROM launch_catalog WHERE route='flap' AND bond->>'kind' IN ('near','pending') ORDER BY (bond->>'progressBps')::integer DESC,token LIMIT 48",
    )
    .all<StoredToken>();
  const candidates = rows.results.map(decodeStored);
  const states = await flapCurveBonds(candidates.map((t) => t.token));
  return candidates.flatMap((t, i) =>
    states[i] ? [{ ...t, bond: states[i] }] : [],
  );
}

export async function readCatalog(
  route: RouteId,
  cursor: string | null,
  stage: CatalogStage = "new",
): Promise<CatalogResult> {
  if (route === "bankr" && stage !== "new")
    return { tokens: [], next: null, stale: false, asOf: Date.now() };
  const tag = route + "/" + stage + "/" + (cursor ?? ""),
    at = Date.now(),
    hit = memory.get(tag);
  if (hit && hit.until > at) return hit.result;
  let page: CatalogPage;
  try {
    if (stage === "new") page = await pages[route](cursor);
    else if (route === "montra") page = await montraStages(stage, cursor);
    else if (route === "pons") page = await ponsPage(cursor, stage);
    else if (stage === "almost" && !cursor) {
      const [recent, tracked] = await Promise.all([
        flapStages(stage, cursor),
        recheckFlapCandidates(),
      ]);
      page = { ...recent, tokens: [...recent.tokens, ...tracked] };
    } else page = await flapStages(stage, cursor);
  } catch (e) {
    if (cursor) throw e;
    if (hit && at - hit.result.asOf < 300000)
      return { ...hit.result, stale: true };
    const condition =
      stage === "new"
        ? "created_at IS NOT NULL AND COALESCE(bond->>'kind','curve') IN ('curve','direct')"
        : stage === "almost"
          ? "bond->>'kind' IN ('near','pending') AND bond_observed_at >= ?"
          : "bond->>'kind'='graduated'";
    const order =
      stage === "new"
        ? "created_at DESC NULLS LAST"
        : stage === "almost"
          ? "(bond->>'progressBps')::integer DESC"
          : "(bond->>'at')::bigint DESC NULLS LAST";
    const observed = stage === "new" ? "observed_at" : "bond_observed_at";
    const rows = await db()
      .prepare(
        "SELECT " +
          catalogColumns +
          "," +
          observed +
          ' AS "observedAt" FROM launch_catalog WHERE route=? AND ' +
          condition +
          " ORDER BY " +
          order +
          ",token LIMIT 24",
      )
      .bind(route, ...(stage === "almost" ? [at - 300000] : []))
      .all<StoredToken & { observedAt: number }>();
    if (!rows.results.length) throw e;
    return {
      tokens: rows.results.map(decodeStored),
      next: null,
      stale: true,
      asOf: Math.min(...rows.results.map((t) => t.observedAt)),
    };
  }
  if (page.next !== null && (page.next === cursor || page.next.length > 4096))
    throw Error("Invalid provider cursor.");
  const unique = new Map<string, CatalogToken>();
  for (const raw of page.tokens) {
    const t = normalize(route, raw);
    if (t) unique.set(t.token, t);
  }
  const tokens = [...unique.values()];
  await remember(tokens, at);
  const stored = await indexedTokens(
    route,
    tokens.map((t) => t.token),
  );
  const byToken = new Map(stored.map((t) => [t.token, t]));
  const result = {
    tokens: tokens
      .map((t) => ({ ...t, ...byToken.get(t.token) }))
      .filter((t) => catalogLane(t.bond) === stage),
    next: page.next,
    asOf: at,
    stale: false,
  };
  if (stage === "bonding" && !cursor) {
    const saved = await db()
      .prepare(
        "SELECT " +
          catalogColumns +
          " FROM launch_catalog WHERE route=? AND bond->>'kind'='graduated' ORDER BY (bond->>'at')::bigint DESC NULLS LAST,token LIMIT 24",
      )
      .bind(route)
      .all<StoredToken>();
    const merged = new Map(result.tokens.map((t) => [t.token, t]));
    for (const row of saved.results)
      if (!merged.has(row.token)) merged.set(row.token, decodeStored(row));
    const when = (t: CatalogToken) =>
      t.bond?.kind === "graduated" ? (t.bond.at ?? 0) : 0;
    result.tokens = [...merged.values()].sort(
      (a, b) => when(b) - when(a) || a.token.localeCompare(b.token),
    );
  }
  if (memory.size >= 160) memory.delete(memory.keys().next().value!);
  memory.set(tag, { result, until: at + (cursor ? 120000 : 20000) });
  return result;
}
export async function externalLaunch(
  route: RouteId,
  address: Address,
): Promise<CatalogToken | null> {
  const token = address.toLowerCase() as Address;
  const [known] = await indexedTokens(route, [token]);
  if (known?.hash) return known;
  let fetched;
  try {
    fetched = await details[route](token);
  } catch (e) {
    if (known) return known;
    throw e;
  }
  if (!fetched || fetched.token.toLowerCase() !== token) return known ?? null;
  const row = normalize(route, fetched);
  if (row) await remember([row], Date.now());
  return row
    ? ((await indexedTokens(route, [token]))[0] ?? row)
    : (known ?? null);
}
