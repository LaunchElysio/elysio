import { z } from "zod";
import { isAddress, zeroAddress, parseEther, type Address } from "viem";

export const montraSource = "https://montramarkets.xyz/docs/launching";
export type MontraOption = {
  id: string;
  quote: string;
  symbol: string;
  fee: number;
  early: number;
  seconds: number;
};
export const holdersAddress = "0x0000000000000000000000000000000000000001";
const amount = z.string().max(60);
export const montraSchema = z.object({
  configId: z
    .string()
    .regex(/^\d{1,10}$/)
    .default("0"),
  supply: amount.default("1000000000"),
  destination: z
    .enum(["creator", "holders", "wallet", "split"])
    .default("creator"),
  wallet: z.string().max(64).default(""),
  splits: z
    .array(
      z.object({ address: z.string().max(64), percent: z.string().max(3) }),
    )
    .min(2)
    .max(4)
    .default([
      { address: "", percent: "50" },
      { address: "", percent: "50" },
    ]),
  buy: amount.default("0"),
  minOut: amount.default("0"),
  twitter: z.string().max(250).default(""),
  telegram: z.string().max(250).default(""),
  discord: z.string().max(250).default(""),
});
export type MontraSettings = z.infer<typeof montraSchema>;
export function displayTier(row: MontraOption) {
  return (
    row.symbol +
    " · fee " +
    row.fee +
    "% · " +
    (row.seconds
      ? row.early + "% initially, falling over " + row.seconds + " sec"
      : "no additional opening buy fee")
  );
}
export function decimal(value: string) {
  return /^(?:0|[1-9]\d{0,35})(?:\.\d{1,18})?$/.test(value);
}
function realWallet(value: string) {
  return (
    isAddress(value) &&
    ![zeroAddress, holdersAddress].includes(value.toLowerCase())
  );
}
export function montraIssue(s: MontraSettings, row?: MontraOption) {
  if (
    !/^\d{1,16}$/.test(s.supply) ||
    BigInt(s.supply) < 1000000000n ||
    BigInt(s.supply) > 1000000000000000n
  )
    return "Montra supply must be a whole number between 1 billion and 1 quadrillion.";
  if (!decimal(s.buy) || !decimal(s.minOut))
    return "Enter the purchase amount and minimum output with up to 18 decimal places.";
  const buy = parseEther(s.buy),
    minimum = parseEther(s.minOut);
  if (buy > 0n && row && row.quote.toLowerCase() !== zeroAddress)
    return "Studio supports opening buys for HYPE pairs. Set this pair’s opening buy to 0.";
  if (buy > 0n && minimum <= 0n)
    return "Enter the minimum tokens to receive from the opening buy.";
  if (minimum > parseEther(s.supply))
    return "Minimum output exceeds the entire token supply.";
  if (buy === 0n && minimum !== 0n)
    return "Set minimum output to 0 when the opening purchase is 0.";
  if (s.destination === "wallet" && !realWallet(s.wallet))
    return "Enter a valid wallet address for the fee recipient.";
  if (s.destination === "split") {
    if (
      s.splits.some(
        (r) =>
          !(realWallet(r.address) || r.address.toLowerCase() === "holders") ||
          !/^([1-9]\d?|100)$/.test(r.percent),
      )
    )
      return "Enter a wallet address or the word holders and a positive whole percentage for each recipient.";
    if (
      new Set(s.splits.map((x) => x.address.toLowerCase())).size !==
      s.splits.length
    )
      return "Each fee recipient must be unique.";
    if (s.splits.reduce((sum, x) => sum + Number(x.percent), 0) !== 100)
      return "Montra fee shares must total exactly 100%.";
  }
  for (const url of [s.twitter, s.telegram, s.discord]) {
    if (!url) continue;
    try {
      const u = new URL(url);
      if (u.protocol !== "https:" || !u.hostname || u.username || u.password)
        throw Error();
    } catch {
      return "Use HTTPS URLs for Montra social links.";
    }
  }
  return "";
}
export function feeRoute(s: MontraSettings): {
  feeRecipients: Address[];
  feeShares: number[];
} {
  if (s.destination === "creator") return { feeRecipients: [], feeShares: [] };
  if (s.destination === "split")
    return {
      feeRecipients: s.splits.map((r) =>
        r.address.toLowerCase() === "holders"
          ? holdersAddress
          : (r.address as Address),
      ),
      feeShares: s.splits.map((r) => Number(r.percent) * 100),
    };
  return {
    feeRecipients: [
      s.destination === "holders" ? holdersAddress : (s.wallet as Address),
    ],
    feeShares: [10000],
  };
}
export function montraPayload(
  s: MontraSettings,
  p: {
    name: string;
    ticker: string;
    description: string;
    website: string;
    logo: string;
  },
) {
  return {
    name: p.name.trim(),
    symbol: p.ticker,
    metadataURI: "(URI after upload)",
    profile: {
      logo: p.logo ? "(logo URI after upload)" : "",
      description: p.description,
      socials: {
        twitter: s.twitter,
        telegram: s.telegram,
        discord: s.discord,
        website: p.website,
        extra: "",
      },
    },
    configId: s.configId,
    supply: parseEther(s.supply).toString(),
    ...feeRoute(s),
    firstBuyAmount: parseEther(s.buy).toString(),
    firstBuyMinOut: parseEther(s.minOut).toString(),
  };
}
