import { walletSql as connection } from "./neon";
import type { Address } from "viem";
export type WalletProfile = {
  id: string;
  address: Address;
  signingChain: number | null;
  displayName: string;
  createdAt: number;
};
function profile(
  row: Record<string, unknown> | undefined,
): WalletProfile | null {
  return row
    ? {
        id: String(row.wallet_id),
        address: String(row.wallet_id).split(":").at(-1) as Address,
        signingChain: String(row.wallet_id).startsWith("eip155:")
          ? Number(String(row.wallet_id).split(":")[1])
          : null,
        displayName: String(row.name),
        createdAt: Number(row.created),
      }
    : null;
}
export async function findProfile(key: string, origin: string) {
  const sql = connection();
  const rows =
    await sql`SELECT p.wallet_id,p.name,p.created FROM wallet_sessions s JOIN wallet_profiles p ON p.wallet_id=s.wallet_id WHERE s.digest=${key} AND s.origin=${origin} AND s.expires>${Date.now()}`;
  return profile(rows[0]);
}
export async function addChallenge(
  key: string,
  previous: string,
  address: string,
  chain: number,
  message: string,
  origin: string,
  expires: number,
) {
  const sql = connection(),
    now = Date.now();
  await sql.transaction([
    sql`DELETE FROM wallet_challenges WHERE expires<=${now} OR digest=${previous}`,
    sql`DELETE FROM wallet_sessions WHERE expires<=${now}`,
    sql`INSERT INTO wallet_challenges(digest,address,chain,message,origin,expires) VALUES(${key},${address},${chain},${message},${origin},${expires})`,
  ]);
}
export async function takeChallenge(key: string, origin: string) {
  const sql = connection();
  const [r] =
    await sql`DELETE FROM wallet_challenges WHERE digest=${key} AND origin=${origin} AND expires>${Date.now()} RETURNING address,chain,message,expires`;
  return r
    ? {
        address: r.address as Address,
        chain: Number(r.chain),
        message: String(r.message),
        expires: Number(r.expires),
      }
    : null;
}
export async function startSession(
  key: string,
  previous: string,
  walletId: string,
  origin: string,
  expires: number,
) {
  const sql = connection();
  const results = await sql.transaction([
    sql`INSERT INTO wallet_profiles(wallet_id,created) VALUES(${walletId},${Date.now()}) ON CONFLICT(wallet_id) DO NOTHING`,
    sql`DELETE FROM wallet_sessions WHERE digest=${previous}`,
    sql`INSERT INTO wallet_sessions(digest,wallet_id,origin,expires) VALUES(${key},${walletId},${origin},${expires})`,
    sql`SELECT wallet_id,name,created FROM wallet_profiles WHERE wallet_id=${walletId}`,
  ]);
  return profile(results[3][0]);
}
export async function endSession(session: string, challenge: string) {
  if (!session && !challenge) return;
  const sql = connection();
  await sql.transaction([
    sql`DELETE FROM wallet_sessions WHERE digest=${session}`,
    sql`DELETE FROM wallet_challenges WHERE digest=${challenge}`,
  ]);
}
export async function renameProfile(walletId: string, name: string) {
  const sql = connection();
  await sql`UPDATE wallet_profiles SET name=${name} WHERE wallet_id=${walletId}`;
}
export async function saveWalletTrade(
  walletId: string,
  route: string,
  trade: {
    hash: string;
    token: string;
    side: "Buy" | "Sell";
    symbol: string;
    amount: string;
    at: number;
  },
) {
  const sql = connection();
  await sql`INSERT INTO wallet_trades(wallet_id,route,hash,token,side,symbol,amount,occurred) VALUES(${walletId},${route},${trade.hash},${trade.token},${trade.side},${trade.symbol},${trade.amount},${trade.at}) ON CONFLICT DO NOTHING`;
}
export async function savedWalletTrades(walletId: string, route: string) {
  const sql = connection();
  const rows =
    await sql`SELECT hash,token,side,symbol,amount,occurred FROM wallet_trades WHERE wallet_id=${walletId} AND route=${route} ORDER BY occurred DESC LIMIT 200`;
  return rows.map((r) => ({
    hash: String(r.hash),
    token: String(r.token),
    side: r.side as "Buy" | "Sell",
    symbol: String(r.symbol),
    amount: String(r.amount),
    at: Number(r.occurred),
    market: true,
  }));
}
