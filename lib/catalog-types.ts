import type { Address, Hex } from "viem";
import type { SocialLinks } from "./token-profile";
import type { RouteId } from "./studio";

export const stages = ["new", "almost", "bonding"] as const;
export type CatalogStage = (typeof stages)[number];
export const almostBondBps = 8000;
export type BondInfo =
  | { kind: "curve" | "near" | "pending"; progressBps: number }
  | { kind: "graduated" | "direct"; at: number | null };

export function curveBond(progressBps: number): BondInfo | undefined {
  if (!Number.isInteger(progressBps) || progressBps < 0 || progressBps > 10000)
    return undefined;
  if (progressBps === 10000) return { kind: "pending", progressBps };
  return { kind: progressBps >= almostBondBps ? "near" : "curve", progressBps };
}

export function catalogLane(bond: BondInfo | undefined): CatalogStage {
  if (bond?.kind === "graduated") return "bonding";
  if (bond?.kind === "near" || bond?.kind === "pending") return "almost";
  return "new";
}

export type CatalogToken = {
  route: RouteId;
  token: Address;
  name: string;
  symbol: string;
  hash: Hex | null;
  pair: string | null;
  logo: string;
  description: string;
  socials?: SocialLinks;
  profileRef?: string;
  profileCheckedAt?: number;
  createdAt: number | null;
  bond?: BondInfo;
};
export type CatalogPage = { tokens: CatalogToken[]; next: string | null };
export type CatalogResult = CatalogPage & { asOf: number; stale: boolean };
