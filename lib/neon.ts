import { neon, types, type HTTPQueryOptions } from "@neondatabase/serverless";

function databaseUrl() {
  const url =
    process.env.NEON_DATABASE_URL || process.env.NEON_WALLET_DATABASE_URL;
  if (!url) throw Error("Neon database is unavailable.");
  return url;
}

export function walletSql() {
  return neon(databaseUrl(), { fetchOptions: { cache: "no-store" } });
}

export function studioSql() {
  return neon(databaseUrl(), {
    fullResults: true,
    fetchOptions: { cache: "no-store" },
  });
}

// Neon applies custom parsers to individual query options. Studio int8s are timestamps and counts.
export const studioReadOptions: HTTPQueryOptions<false, true> = {
  types: {
    getTypeParser(oid, format) {
      return oid === 20 ? Number : types.getTypeParser(oid, format);
    },
  },
};
