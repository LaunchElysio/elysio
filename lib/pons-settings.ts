import { isAddress, parseUnits, zeroAddress } from "viem";
import { z } from "zod";

export const ponsSource = "https://docs.ponsfamily.com/developers/launching";

// Entries from the Pons create form on Robinhood Chain. A live launch must
// re-read approvedPairTokens and pairTokenEconomics before using one.
const quotes = {
  ETH: { address: zeroAddress, decimals: 18 },
  USDG: { address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", decimals: 6 },
  cbBTC: { address: "0xCEC185eB182c47d1bA1EFc84e6959e18cd620Be4", decimals: 8 },
  TAO: { address: "0xf3081494B87e8D5fb7960f066E931D1D0e6E3d67", decimals: 18 },
  AAPL: { address: "0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9", decimals: 18 },
  NVDA: { address: "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", decimals: 18 },
  TSLA: { address: "0x322F0929c4625eD5bAd873c95208D54E1c003b2d", decimals: 18 },
  SPY: { address: "0x117cc2133c37B721F49dE2A7a74833232B3B4C0C", decimals: 18 },
} as const;
const onOff = z.enum(["off", "on"]);
const onOffOptions = [
  { value: "off", label: "Off" },
  { value: "on", label: "On" },
];

export const ponsSchema = z.object({
  quote: z
    .enum(["ETH", "USDG", "cbBTC", "TAO", "AAPL", "NVDA", "TSLA", "SPY"])
    .default("ETH"),
  creatorTax: z.string().max(12).default("0"),
  feeDestination: z.enum(["creator", "wallet", "holders"]).default("creator"),
  feeWallet: z.string().max(120).default(""),
  buyback: onOff.default("off"),
  buyMode: onOff.default("off"),
  openingAmount: z.string().max(80).default(""),
  minimumOut: z.string().max(80).default("0"),
  twitter: z.string().max(256).default(""),
  telegram: z.string().max(256).default(""),
  discord: z.string().max(256).default(""),
  farcaster: z.string().max(256).default(""),
});
export type PonsSettings = z.infer<typeof ponsSchema>;
type Field = {
  key: keyof PonsSettings;
  label: string;
  kind: "number" | "text" | "select";
  options?: { value: string; label: string }[];
  hint?: string;
  when?: { key: keyof PonsSettings; value: string };
};
type Profile = {
  name: string;
  ticker: string;
  description: string;
  website: string;
  logo: string;
};
export const ponsFields: Field[] = [
  {
    key: "quote",
    label: "Quote asset",
    kind: "select",
    options: Object.keys(quotes).map((value) => ({ value, label: value })),
    hint: "Prices and fees use this asset. The launch fee and gas are paid in ETH.",
  },
  {
    key: "creatorTax",
    label: "Creator tax per trade (%)",
    kind: "number",
    hint: "0–10%, with up to two decimal places. Pons also charges a 1% base fee.",
  },
  {
    key: "feeDestination",
    label: "Creator fee recipient",
    kind: "select",
    options: [
      { value: "creator", label: "Launcher wallet" },
      { value: "wallet", label: "Another wallet" },
      { value: "holders", label: "Token holders" },
    ],
    hint: "Sharing fees with holders requires two confirmations on Pons after launch. Once activated, this choice is permanent.",
  },
  {
    key: "feeWallet",
    label: "Fee recipient address",
    kind: "text",
    when: { key: "feeDestination", value: "wallet" },
  },
  {
    key: "buyback",
    label: "Buyback and vesting",
    kind: "select",
    options: onOffOptions,
    hint: "A portion of the fees buys back tokens. The purchased tokens vest over five years.",
  },
  {
    key: "buyMode",
    label: "Opening purchase",
    kind: "select",
    options: onOffOptions,
    hint: "The launcher buys tokens in the launch transaction through the Pons V2 router.",
  },
  {
    key: "openingAmount",
    label: "Purchase amount in quote asset",
    kind: "number",
    when: { key: "buyMode", value: "on" },
  },
  {
    key: "minimumOut",
    label: "Minimum tokens received",
    kind: "number",
    when: { key: "buyMode", value: "on" },
    hint: "Enter whole-token units. A minimum of 0 accepts any output.",
  },
  ...(["twitter", "telegram", "discord", "farcaster"] as const).map((key) => ({
    key,
    label:
      {
        twitter: "X link",
        telegram: "Telegram link",
        discord: "Discord link",
        farcaster: "Farcaster link",
      }[key] + " (optional)",
    kind: "text" as const,
  })),
];

function validUnits(input: string, decimals: number) {
  if (
    !/^\d+(?:\.\d+)?$/.test(input) ||
    (input.split(".")[1]?.length ?? 0) > decimals
  )
    return false;
  return parseUnits(input, decimals) < 2n ** 256n;
}
export function ponsIssue(s: PonsSettings, profile?: Profile): string {
  if (!validUnits(s.creatorTax, 2) || parseUnits(s.creatorTax, 2) > 1000n)
    return "Pons accepts a 0–10% creator tax with up to two decimal places.";
  if (
    s.feeDestination === "wallet" &&
    (!isAddress(s.feeWallet) || s.feeWallet.toLowerCase() === zeroAddress)
  )
    return "Enter a valid EVM address for the Pons fee recipient.";
  if (s.buyMode === "on") {
    const decimals = quotes[s.quote].decimals;
    if (
      !validUnits(s.openingAmount, decimals) ||
      parseUnits(s.openingAmount, decimals) === 0n
    )
      return (
        "The Pons purchase amount must be positive and fit the precision of " +
        s.quote +
        " (" +
        decimals +
        ")."
      );
    if (!validUnits(s.minimumOut, 18))
      return "Minimum Pons output must be zero or positive with up to 18 decimal places.";
  }
  const bytes = (value: string) => new TextEncoder().encode(value).length;
  if (
    profile &&
    (bytes(profile.name.trim()) > 64 ||
      bytes(profile.ticker) > 16 ||
      bytes(profile.description) > 2048 ||
      bytes(profile.website) > 256)
  )
    return "Pons V2 supports names up to 64 bytes, tickers up to 16 bytes, descriptions up to 2,048 bytes, and website URLs up to 256 bytes.";
  for (const key of ["twitter", "telegram", "discord", "farcaster"] as const) {
    if (!s[key]) continue;
    try {
      const url = new URL(s[key]);
      if (
        bytes(s[key]) > 256 ||
        url.protocol !== "https:" ||
        url.username ||
        url.password
      )
        throw Error();
    } catch {
      return "Use an HTTPS URL of up to 256 bytes for " + key + " on Pons.";
    }
  }
  return "";
}

export function ponsPayload(s: PonsSettings, p: Profile) {
  const issue = ponsIssue(s, p);
  if (issue) throw new Error(issue);
  const quote = quotes[s.quote],
    withBuy = s.buyMode === "on";
  const creatorFeeRecipient =
    s.feeDestination === "wallet"
      ? s.feeWallet
      : withBuy
        ? { source: "wallet.address" }
        : zeroAddress;
  const quoteIn = withBuy
    ? parseUnits(s.openingAmount, quote.decimals).toString()
    : undefined;
  return {
    chainId: 4663,
    protocol: "Pons V2",
    contract: withBuy ? "PonsV2LaunchAndBuy" : "PonsV2LaunchFactory",
    functionName: withBuy ? "launchAndBuy" : "launchToken",
    args: {
      params: {
        name: p.name.trim(),
        symbol: p.ticker,
        description: p.description,
        logo: p.logo
          ? { source: "profile.logo", requires: "HTTPS or IPFS URL" }
          : "",
        socials: {
          twitter: s.twitter,
          telegram: s.telegram,
          discord: s.discord,
          website: p.website,
          farcaster: s.farcaster,
        },
        creatorFeeRecipient,
        creatorTaxBps: Number(parseUnits(s.creatorTax, 2)),
        buybackEnabled: s.buyback === "on",
        expectedEconomics: {
          read: "previewLaunchEconomics(launchConfigId, pairToken)",
        },
        salt: { generate: "bytes32" },
      },
      launchConfigId: 0,
      pairToken: quote.address,
      ...(withBuy
        ? {
            quoteIn,
            minTokensOut: parseUnits(s.minimumOut, 18).toString(),
            recipient: { source: "wallet.address" },
            snipeTaxExemptions: [],
          }
        : {}),
    },
    valueWei: {
      read: "launchFee()",
      add: withBuy && s.quote === "ETH" ? quoteIn : "0",
    },
    ...(withBuy && s.quote !== "ETH"
      ? {
          approval: {
            asset: quote.address,
            spender: "PonsV2LaunchAndBuy",
            amount: quoteIn,
          },
        }
      : {}),
    ...(s.feeDestination === "holders"
      ? {
          afterLaunch: [
            "Create the holder fee distributor",
            "Route all creator fees to the distributor",
          ],
        }
      : {}),
  };
}
