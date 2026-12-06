import type { Address } from "viem";
import type { RouteId } from "./studio";
import { db } from "./site-db";
import { fetchTokenProfile } from "./profile-documents";
import {
  cleanText,
  imageUrl,
  socialLinks,
  type TokenProfile,
} from "./token-profile";
import type { CatalogToken } from "./catalog-types";

export const profileLifetime = 24 * 60 * 60 * 1000;
export const profileBatchSize = 8;
export type StoredToken = Omit<CatalogToken, "socials" | "profileRef"> & {
  socials: string;
  profileCheckedAt: number;
  profileRef: string | null;
};
export const catalogColumns =
  'route,token,name,symbol,hash,pair,logo,description,socials,profile_ref AS "profileRef",profile_checked_at AS "profileCheckedAt",created_at AS "createdAt",bond';
export function decodeStored(row: StoredToken): CatalogToken {
  let links: unknown = {};
  try {
    links = JSON.parse(row.socials);
  } catch {
    /* Old rows may have no links. */
  }
  return {
    ...row,
    profileRef: row.profileRef ?? undefined,
    socials: socialLinks(links),
  };
}
export async function indexedTokens(route: RouteId, tokens: string[]) {
  if (!tokens.length) return [];
  const rows = await db()
    .prepare(
      "SELECT " +
        catalogColumns +
        " FROM launch_catalog WHERE route=? AND token IN (" +
        tokens.map(() => "?").join(",") +
        ")",
    )
    .bind(route, ...tokens.map((t) => t.toLowerCase()))
    .all<StoredToken>();
  return rows.results.map(decodeStored);
}
export async function readProfiles(rows: CatalogToken[]) {
  const now = Date.now();
  return Promise.all(
    rows.map(async (row) => {
      let profile: TokenProfile = {
        logo: row.logo,
        description: row.description,
        socials: row.socials ?? {},
      };
      let checkedAt = row.profileCheckedAt ?? 0;
      if (checkedAt < now - profileLifetime) {
        try {
          const fetched = await fetchTokenProfile(
            row.route,
            row.token,
            row.profileRef ?? "",
          );
          const logo = imageUrl(fetched.logo, row.route),
            description = cleanText(fetched.description, 4000);
          const links = socialLinks(fetched.socials);
          const result = await db()
            .prepare(
              "UPDATE launch_catalog SET logo=COALESCE(NULLIF(?,''),logo),description=COALESCE(NULLIF(?,''),description),socials=(socials::jsonb || ?::jsonb)::text,profile_checked_at=? WHERE route=? AND token=? AND profile_checked_at<=?",
            )
            .bind(
              logo,
              description,
              JSON.stringify(links),
              now,
              row.route,
              row.token.toLowerCase(),
              checkedAt,
            )
            .run();
          if (result.meta.changes) {
            profile = {
              logo: logo || row.logo,
              description: description || row.description,
              socials: socialLinks(links, row.socials),
            };
            checkedAt = now;
          } else {
            const [saved] = await indexedTokens(row.route, [row.token]);
            if (saved) {
              profile = {
                logo: saved.logo,
                description: saved.description,
                socials: saved.socials ?? {},
              };
              checkedAt = saved.profileCheckedAt ?? 0;
            }
          }
        } catch {
          /* Preserve the indexed profile when its publisher is unavailable. Retry on a later read. */
        }
      }
      return {
        token: row.token as Address,
        ...profile,
        profileCheckedAt: checkedAt,
      };
    }),
  );
}
