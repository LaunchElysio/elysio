import type { RouteId } from "./studio";
import type { Address, Hex } from "viem";

export const mainnets = {
  montra: {
    chain: "elysium",
    id: 99901,
    name: "Elysium",
    symbol: "HYPE",
    rpc: "https://rpc.montramarkets.xyz",
  },
  pons: {
    chain: "robinhood",
    id: 4663,
    name: "Robinhood Chain",
    symbol: "ETH",
    rpc: "https://rpc.mainnet.chain.robinhood.com",
  },
  bankr: {
    chain: "base",
    id: 8453,
    name: "Base",
    symbol: "ETH",
    rpc: "https://mainnet.base.org",
  },
  flap: {
    chain: "bsc",
    id: 56,
    name: "BNB Smart Chain",
    symbol: "BNB",
    rpc: "https://bsc-dataseed.bnbchain.org",
  },
} as const;
export type WalletTx = {
  from: Address;
  to: Address;
  data: Hex;
  value: Hex;
  chainId: Hex;
  gas: Hex;
  gasPrice?: Hex;
};
export type LabelResult = {
  state: "matched" | "different" | "unlabeled";
  label: string | null;
  platformId: string | null;
  checked: number;
  token: string;
};
export type LaunchRecord = {
  project: string;
  route: import("./studio").LaunchpadId;
  state: string;
  hash: string | null;
  token: string | null;
  evidence: string | null;
  gmgn: LabelResult | null;
};
export const terminalUrl = (route: RouteId, token: string) =>
  "https://gmgn.ai/" +
  mainnets[route].chain +
  "/token/" +
  encodeURIComponent(token);
export const launchpadUrl = (route: RouteId, token: string) =>
  ({
    montra: "https://montramarkets.xyz/token/",
    pons: "https://ponsfamily.com/launchpad/",
    bankr: "https://bankr.bot/trade/",
    flap: "https://flap.sh/bnb/",
  })[route] + encodeURIComponent(token);
