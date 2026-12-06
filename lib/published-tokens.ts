import type { MarketEntry } from "./market-library";
import { externalLaunch } from "./launch-catalog";
import { indexedTokens, readProfiles } from "./profile-index";
import { socialLinks } from "./token-profile";
import { db } from "./site-db";
import {
  activeBankr,
  examples,
  historical,
  isRoute,
  type TokenIdentity,
} from "./token-pages";
import type { RouteId } from "./studio";
import type { Address, Hex } from "viem";

const addr = /^0x[0-9a-fA-F]{40}$/;
export function tokenKey(
  route: string | null,
  token: string | null,
): { route: RouteId; token: Address } | null {
  return isRoute(route) && token && addr.test(token)
    ? { route, token: token.toLowerCase() as Address }
    : null;
}
type Row = {
  name: string;
  symbol: string;
  logo: string;
  description: string;
  hash: Hex;
  route: RouteId;
  token: Address;
  pair: string | null;
  website?: string;
  twitter?: string;
  telegram?: string;
  discord?: string;
  farcaster?: string;
  post?: string;
};
const publicFields =
  "p.profile::jsonb #>> '{name}' AS name,p.profile::jsonb #>> '{ticker}' AS symbol";
const tokenFields =
  ",p.profile::jsonb #>> '{logo}' AS logo,p.profile::jsonb #>> '{description}' AS description";
export async function publishedToken(
  route: RouteId,
  token: Address,
): Promise<TokenIdentity | null> {
  if (
    route === "bankr" &&
    token.toLowerCase() === activeBankr.token.toLowerCase()
  )
    return activeBankr;
  if (examples[route].token.toLowerCase() === token.toLowerCase())
    return historical(route);
  const publicLinks =
    ",p.profile::jsonb #>> '{website}' AS website" +
    (route === "pons" || route === "montra"
      ? [
          "twitter",
          "telegram",
          "discord",
          ...(route === "pons" ? ["farcaster"] : []),
        ]
          .map(
            (key) =>
              `,p.profile::jsonb #>> '{settings,${route},${key}}' AS ${key}`,
          )
          .join("")
      : route === "bankr"
        ? ",p.profile::jsonb #>> '{settings,bankr,tweetUrl}' AS post"
        : "");
  const query =
    route === "montra"
      ? "SELECT " +
        publicFields +
        tokenFields +
        publicLinks +
        ",'montra' AS route,a.predicted AS token,a.hash,a.quote::jsonb #>> '{pair}' AS pair FROM montra_attempts a JOIN projects p ON p.id=a.project WHERE lower(a.predicted)=? AND a.state IN ('issued','listed') AND a.hash IS NOT NULL"
      : "SELECT " +
        publicFields +
        tokenFields +
        publicLinks +
        ",a.route,a.token,a.hash,CASE a.route WHEN 'pons' THEN p.profile::jsonb #>> '{settings,pons,quote}' WHEN 'flap' THEN p.profile::jsonb #>> '{settings,flap,quoteAsset}' WHEN 'bankr' THEN coalesce(a.quote::jsonb #>> '{quote,summary,Pair}',a.quote::jsonb #>> '{quote,summary,Pasangan}') END AS pair FROM route_launches a JOIN projects p ON p.id=a.project WHERE a.route=? AND lower(a.token)=? AND a.state='issued' AND a.hash IS NOT NULL";
  const args =
    route === "montra" ? [token.toLowerCase()] : [route, token.toLowerCase()];
  const row = await db()
    .prepare(query)
    .bind(...args)
    .first<Row>();
  if (!row) {
    const found = await externalLaunch(route, token);
    return found ? { ...found, example: false, external: true } : null;
  }
  return {
    name: row.name,
    symbol: row.symbol,
    route: row.route,
    token: row.token,
    hash: row.hash,
    description: row.description,
    logo: row.logo,
    socials: socialLinks(row),
    pair: row.pair === "WETH" && route === "bankr" ? "ETH" : row.pair,
    example: false,
  };
}
export async function publicTokenProfile(
  route: RouteId,
  token: Address,
): Promise<TokenIdentity | null> {
  const info = await publishedToken(route, token);
  if (!info) return null;
  try {
    let [indexed] = await indexedTokens(route, [token]);
    if (!indexed) {
      // This address already passed the public launch-identity check above.
      await db()
        .prepare(
          "INSERT INTO launch_catalog(route,token,name,symbol,hash,pair,logo,description,observed_at,socials) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (route,token) DO NOTHING",
        )
        .bind(
          route,
          token.toLowerCase(),
          info.name,
          info.symbol,
          info.hash,
          info.pair,
          info.logo || "",
          info.description || "",
          Date.now(),
          JSON.stringify(info.socials ?? {}),
        )
        .run();
      [indexed] = await indexedTokens(route, [token]);
    }
    if (indexed) {
      const [profile] = await readProfiles([indexed]);
      return {
        ...info,
        logo: profile.logo || info.logo,
        description: profile.description || info.description,
        socials: socialLinks(profile.socials, info.socials),
      };
    }
  } catch {
    /* Charts and swaps remain available during profile-provider outages. */
  }
  return info;
}
export async function listedTokens(): Promise<Omit<MarketEntry, "example">[]> {
  const sql =
    "SELECT " +
    publicFields +
    ",'montra' AS route,a.predicted AS token,p.updated AS updated FROM montra_attempts a JOIN projects p ON p.id=a.project WHERE a.state IN ('issued','listed') AND a.hash IS NOT NULL UNION ALL SELECT " +
    "CASE WHEN a.route='elysio' THEN a.quote::jsonb ->> 'name' ELSE p.profile::jsonb #>> '{name}' END AS name,CASE WHEN a.route='elysio' THEN a.quote::jsonb ->> 'symbol' ELSE p.profile::jsonb #>> '{ticker}' END AS symbol" +
    ",a.route,a.token,a.updated FROM route_launches a JOIN projects p ON p.id=a.project WHERE a.state='issued' AND (a.hash IS NOT NULL OR a.route='elysio') AND a.token IS NOT NULL ORDER BY updated DESC LIMIT 60";
  return (await db().prepare(sql).all<Row>()).results;
}
