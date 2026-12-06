import {
  createPublicClient,
  fallback,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  parseAbiItem,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { profileFields, socialLinks } from "./token-profile";
import type { CatalogPage, CatalogToken } from "./catalog-types";

const origin = "https://api.bankr.bot";
const poolManager = "0x498581ff718922c3f8e6a244956af099b2652b2b";
const initialize = parseAbiItem(
  "event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)",
);
const rpc = createPublicClient({
  transport: fallback(
    [
      "https://base-rpc.publicnode.com",
      "https://base.drpc.org",
      "https://mainnet.base.org",
    ].map((url) => http(url, { retryCount: 0, timeout: 4000 })),
    { retryCount: 0 },
  ),
});
type Data = Record<string, unknown>;
function record(value: unknown): Data {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Data)
    : {};
}
function address(value: unknown): Address | null {
  return typeof value === "string" &&
    isAddress(value, { strict: false }) &&
    value.toLowerCase() !== zeroAddress
    ? getAddress(value.toLowerCase())
    : null;
}
function hash(value: unknown): Hex | null {
  return typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value)
    ? (value as Hex)
    : null;
}
function text(value: unknown, limit: number) {
  return typeof value === "string" ? value.trim().slice(0, limit) : "";
}
function date(value: unknown) {
  const t =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Date.parse(value)
        : NaN;
  return Number.isFinite(t) && t > 0 ? t : null;
}
async function request(
  url: URL | string,
  allowMissing = false,
): Promise<Data | null> {
  const r = await fetch(url, {
    signal: AbortSignal.timeout(7000),
    redirect: "manual",
    headers: { Accept: "application/json" },
  });
  if (allowMissing && r.status === 404) return null;
  if (!r.ok) throw Error("The Bankr index is temporarily unavailable.");
  return record(await r.json());
}
const quoteLabels: Record<string, string> = {
  [zeroAddress]: "ETH",
  "0x4200000000000000000000000000000000000006": "ETH",
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913": "USDC",
  "0x22af33fe49fd1fa80c7149773dde5890d3c76f3b": "BNKR",
};
function tokenFrom(row: Data): CatalogToken | null {
  const token = address(row.tokenAddress);
  if (!token || row.chain !== "base") return null;
  return {
    route: "bankr",
    token,
    name: text(row.name ?? row.tokenName, 120) || token,
    symbol: text(row.symbol ?? row.tokenSymbol, 48) || "—",
    hash: hash(row.txHash),
    pair: quoteLabels[text(row.quoteAddress, 42).toLowerCase()] ?? null,
    ...profileFields("bankr", row),
    profileRef: text(row.metadataUri, 2048),
    createdAt: date(row.deployedAt ?? row.timestamp),
  };
}
function withPool(t: CatalogToken, row: Data): CatalogToken {
  const pool = typeof row.poolId === "string" ? row.poolId : "";
  if (
    !t.createdAt ||
    !/^0x(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(pool) ||
    /^0x0+$/i.test(pool)
  )
    return t;
  return { ...t, bond: { kind: "direct", at: t.createdAt } };
}
function isDeployed(row: Data, token: Address) {
  return (
    row.status === "deployed" &&
    row.chain === "base" &&
    address(row.tokenAddress) === token &&
    (row.launchType === "doppler" || row.launchType === "bankr_v3") &&
    Boolean(hash(row.txHash))
  );
}
async function legacy(token: Address) {
  return record(
    (await request(origin + "/token-launches/" + token.toLowerCase(), true))
      ?.launch,
  );
}
export async function bankrLegacyProfile(token: Address) {
  const row = await legacy(token);
  if (
    typeof row.tokenAddress !== "string" ||
    row.tokenAddress.toLowerCase() !== token.toLowerCase()
  )
    return null;
  return { ...profileFields("bankr", row), ref: text(row.metadataUri, 2048) };
}
type Stream = "discover" | "launches";
type Cursor = [string | null | false, string | null | false];
const perPage = 12;
function readPosition(value: string | null): Cursor {
  if (!value) return [null, null];
  try {
    const x = JSON.parse(value);
    if (
      Array.isArray(x) &&
      x.length === 2 &&
      x.every(
        (v) =>
          v === false ||
          v === null ||
          (typeof v === "string" && /^[A-Za-z\d+/_=-]{1,1400}$/.test(v)),
      )
    )
      return x as Cursor;
  } catch {}
  throw Error("Invalid Bankr page cursor.");
}
type Batch = { rows: Data[]; next: string | null };
async function getBatch(
  source: Stream,
  pos: Cursor[number],
  size: number,
): Promise<Batch> {
  if (pos === false) return { rows: [], next: null };
  const url = new URL("/" + source, origin);
  url.searchParams.set("chain", "base");
  url.searchParams.set("limit", String(size));
  if (source === "discover") {
    url.searchParams.set("sortBy", "deployedAt");
    url.searchParams.set("order", "desc");
  } else url.searchParams.set("visibility", "all");
  if (pos) url.searchParams.set("cursor", pos);
  const result = await request(url);
  const entries = result?.[source === "discover" ? "results" : "launches"];
  if (!Array.isArray(entries) || result?.incomplete)
    throw Error("The complete Bankr index is temporarily unavailable.");
  return {
    rows: entries.map(record),
    next: typeof result?.nextCursor === "string" ? result.nextCursor : null,
  };
}
// Bankr Discover has older first-party Doppler launches absent from the SDK index.
// The SDK index also includes launches on its third-party and unlisted SDK launchpads.
// Consume only the common time window so neither stream skips newer or older tokens.
export async function bankrPage(cursor: string | null): Promise<CatalogPage> {
  const position = readPosition(cursor),
    sources: Stream[] = ["discover", "launches"];
  const pages = await Promise.all(
    sources.map((s, i) => getBatch(s, position[i], perPage)),
  );
  const cutoff = Math.max(
    0,
    ...pages.map((p) => (p.next ? (date(p.rows.at(-1)?.deployedAt) ?? 0) : 0)),
  );
  const next: Cursor = [false, false],
    tokens: CatalogToken[] = [];
  await Promise.all(
    pages.map(async (p, i) => {
      const take = p.rows.filter(
        (r) => !cutoff || (date(r.deployedAt) ?? 0) >= cutoff,
      );
      if (take.length === p.rows.length) next[i] = p.next ?? false;
      else if (!take.length) next[i] = position[i];
      else {
        const prefix = await getBatch(sources[i], position[i], take.length);
        if (
          prefix.rows.at(-1)?.tokenAddress !== take.at(-1)?.tokenAddress ||
          !prefix.next
        )
          throw Error("Bankr updated this page. Refresh the feed to continue.");
        next[i] = prefix.next;
      }
      const found = await Promise.all(
        take.map(async (r) => {
          const t = tokenFrom(r);
          if (!t) return null;
          if (
            i === 1 &&
            (r.provider === "bankr_v4" || r.provider === "bankr_v3")
          )
            return withPool(t, r);
          if (i === 1 && r.provider !== "doppler") return null;
          // An SDK builder credit by itself does not establish a native Bankr
          // Doppler launch. The legacy deployment record binds the token and hash.
          const proof = await legacy(t.token);
          return isDeployed(proof, t.token)
            ? withPool(
                {
                  ...t,
                  ...tokenFrom({ ...r, ...proof }),
                  hash: hash(proof.txHash),
                },
                proof,
              )
            : null;
        }),
      );
      for (const t of found) if (t) tokens.push(t);
    }),
  );
  const unique = new Map<string, CatalogToken>();
  for (const t of tokens) {
    const key = t.token.toLowerCase();
    const prev = unique.get(key);
    unique.set(key, {
      ...t,
      logo: t.logo || prev?.logo || "",
      description: t.description || prev?.description || "",
      socials: socialLinks(t.socials, prev?.socials),
      profileRef: t.profileRef || prev?.profileRef,
      hash: prev?.hash ?? t.hash,
      bond: prev?.bond ?? t.bond,
    });
  }
  return {
    tokens: [...unique.values()].sort(
      (a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0),
    ),
    next: next.every((x) => x === false) ? null : JSON.stringify(next),
  };
}
export async function bankrBlockAt(time: number): Promise<bigint | null> {
  const hint = await request(
    "https://coins.llama.fi/block/base/" + Math.floor(time / 1000),
  );
  if (
    typeof hint?.height !== "number" ||
    !Number.isSafeInteger(hint.height) ||
    hint.height < 0
  )
    return null;
  return BigInt(hint.height);
}
// A timestamp lookup is only a block hint; require the exact Base PoolManager,
// indexed pool ID and currency in its actual Initialize log before using the hash.
async function findCreation(
  client: PublicClient,
  id: Hex,
  token: Address,
  time: number,
): Promise<Hex | null> {
  const h = await bankrBlockAt(time);
  if (h === null) return null;
  const logs = await client.getLogs({
    address: poolManager,
    event: initialize,
    args: { id },
    fromBlock: h > 40n ? h - 40n : 0n,
    toBlock: h + 40n,
    strict: true,
  });
  return (
    logs.find(
      (l) =>
        !l.removed &&
        (isAddressEqual(l.args.currency0, token) ||
          isAddressEqual(l.args.currency1, token)),
    )?.transactionHash ?? null
  );
}
export async function bankrLaunchRecord(
  tokenAddress: Address,
  client: PublicClient = rpc,
) {
  const token = getAddress(tokenAddress.toLowerCase());
  const [oldResult, indexResult] = await Promise.allSettled([
    legacy(token),
    request(origin + "/launches/base/" + token.toLowerCase(), true),
  ]);
  const old = oldResult.status === "fulfilled" ? oldResult.value : {},
    indexed = indexResult.status === "fulfilled" ? indexResult.value : null;
  if (isDeployed(old, token)) {
    return {
      info: tokenFrom({ ...indexed, ...old })!,
      poolId: hash(old.poolId),
      provider: String(old.launchType),
    };
  }
  const info = indexed && tokenFrom(indexed),
    id = hash(indexed?.poolId);
  if (
    !info ||
    info.token !== token ||
    !indexed ||
    !["bankr_v4", "bankr_v3"].includes(String(indexed.provider))
  ) {
    if (oldResult.status === "rejected" || indexResult.status === "rejected")
      throw Error("The Bankr launch index is temporarily unavailable.");
    return null;
  }
  if (info.createdAt && id)
    info.hash = await findCreation(client, id, token, info.createdAt).catch(
      () => null,
    );
  return { info, poolId: id, provider: String(indexed.provider) };
}
export async function bankrDetail(
  token: Address,
): Promise<CatalogToken | null> {
  return (await bankrLaunchRecord(token))?.info ?? null;
}
