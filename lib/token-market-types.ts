import type { WalletTx } from "./mainnet";

export type TradePlan = {
  chainId: number;
  venue: string;
  inputSymbol: string;
  outputSymbol: string;
  inputAmount: string;
  expectedOut: string;
  minOut: string;
  expires: number; // Unix milliseconds, quote validity in the UI
  fees: string[]; // Already formatted, including gas estimate if available
  note?: string;
  action: "approve" | "swap";
  tx: WalletTx;
};

export type MarketInterval = "5m" | "1h" | "1d";
export type MarketData = {
  name: string | null;
  symbol: string | null;
  priceUsd: number | null;
  marketCap: number | null;
  fdv: number | null;
  liquidityUsd: number | null;
  volume24h: number | null;
  change24h: number | null; // percentage points
  buys24h: number | null;
  sells24h: number | null;
  holders: number | null;
  fees: { label: string; value: string }[];
  candles: {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
  }[];
  candleUnit: string;
  trades: {
    hash: string;
    time: number;
    side: "buy" | "sell";
    wallet: string | null;
    tokenAmount: number | null;
    usd: number | null;
    priceUsd?: number | null;
    quoteAmount?: number | null;
    quoteSymbol?: string;
    logIndex?: number;
  }[];
  sources: { name: string; url: string }[];
  notes: string[];
  asOf: number; // Unix seconds
};
