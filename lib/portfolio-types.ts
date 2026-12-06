import type { RouteId } from "./studio";
export type Holding = {
  token: string;
  name: string;
  symbol: string;
  amount: string;
  usd: number | null;
  logo?: string;
  market: boolean;
};
export type WalletActivity = {
  token: string;
  symbol: string;
  side: "Buy" | "Sell" | "Received" | "Sent";
  amount: string | null;
  hash: string | null;
  at: number | null;
  market: boolean;
  count?: number;
};
export type PortfolioPage = {
  route: RouteId;
  native: string | null;
  nativeUsd: number | null;
  holdings: Holding[];
  activity: WalletActivity[];
  next: string | null;
  notes: string[];
};
