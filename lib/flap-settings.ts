import { z } from "zod";
import { isAddress, parseUnits, zeroAddress, zeroHash } from "viem";

export const flapSource =
  "https://docs.flap.sh/en/flap/v2/developers/bonding-curve/launch-tokens";

// BSC entries from https://flap.sh/api/launch/quote-tokens (all three use 18 decimals).
const quoteAssets = {
  BNB: zeroAddress,
  USDT: "0x55d398326f99059fF775485246999027B3197955",
  USDC: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
} as const;
const selfDividend = "0xfEEDFEEDfeEDFEedFEEdFEEDFeEdfEEdFeEdFEEd";

const amount = z.string().max(80);
export const flapSchema = z.object({
  mode: z.enum(["standard", "taxed"]).default("standard"),
  quoteAsset: z.enum(["BNB", "USDT", "USDC"]).default("BNB"),
  firstBuy: amount.default("0"),
  buyTax: amount.default("3"),
  sellTax: amount.default("5"),
  taxDays: amount.default("365"),
  protectionDays: amount.default("30"),
  beneficiaryShare: amount.default("0"),
  burnShare: amount.default("0"),
  dividendShare: amount.default("100"),
  lpShare: amount.default("0"),
  beneficiary: z.string().max(42).default(""),
  minimumHolding: amount.default("10000"),
  dividendAsset: z.enum(["quote", "self"]).default("quote"),
});
export type FlapSettings = z.infer<typeof flapSchema>;

type Field = {
  key: keyof FlapSettings;
  label: string;
  kind: "select" | "text" | "number";
  options?: { value: string; label: string }[];
  hint?: string;
  when?: { key: keyof FlapSettings; value: string };
};
const taxed = { key: "mode", value: "taxed" } as const;

export const flapFields: Field[] = [
  {
    key: "mode",
    label: "Flap token type",
    kind: "select",
    options: [
      { value: "standard", label: "Standard · no token tax" },
      { value: "taxed", label: "Buy and sell taxes" },
    ],
    hint: "This Flap bonding curve has no vault. For standard tokens, all LP revenue after migration goes to holders.",
  },
  {
    key: "quoteAsset",
    label: "Quote asset",
    kind: "select",
    options: Object.keys(quoteAssets).map((value) => ({ value, label: value })),
    hint: "The curve and the creator’s opening buy use this asset.",
  },
  {
    key: "firstBuy",
    label: "Opening buy (quote asset)",
    kind: "number",
    hint: "Enter 0 to skip the opening buy.",
  },
  {
    key: "buyTax",
    label: "Buy tax (%)",
    kind: "number",
    when: taxed,
    hint: "1–10%, with up to two decimal places.",
  },
  {
    key: "sellTax",
    label: "Sell tax (%)",
    kind: "number",
    when: taxed,
    hint: "1–10%, with up to two decimal places.",
  },
  {
    key: "taxDays",
    label: "Tax period (days)",
    kind: "number",
    when: taxed,
    hint: "365 to 36,500 days.",
  },
  {
    key: "protectionDays",
    label: "Anti-farmer protection (days)",
    kind: "number",
    when: taxed,
    hint: "Enter 0 to disable protection. Maximum 365 days.",
  },
  {
    key: "beneficiaryShare",
    label: "Beneficiary share (%)",
    kind: "number",
    when: taxed,
    hint: "These four shares must total 100% of tax proceeds after protocol fees.",
  },
  {
    key: "burnShare",
    label: "Burn share (%)",
    kind: "number",
    when: taxed,
  },
  {
    key: "dividendShare",
    label: "Holder dividend share (%)",
    kind: "number",
    when: taxed,
  },
  {
    key: "lpShare",
    label: "Liquidity share (%)",
    kind: "number",
    when: taxed,
  },
  {
    key: "beneficiary",
    label: "Tax beneficiary wallet",
    kind: "text",
    when: taxed,
    hint: "Leave blank to use the creator’s wallet.",
  },
  {
    key: "dividendAsset",
    label: "Holder dividend asset",
    kind: "select",
    when: taxed,
    options: [
      { value: "quote", label: "Quote asset" },
      { value: "self", label: "Launch token" },
    ],
    hint: "The launch token can pay dividends on BNB pairs with a dividend allocation.",
  },
  {
    key: "minimumHolding",
    label: "Minimum balance for dividends (tokens)",
    kind: "number",
    hint: "At least 10,000 tokens when dividends are active.",
  },
];

const shareKeys = [
  "beneficiaryShare",
  "burnShare",
  "dividendShare",
  "lpShare",
] as const;
const uint256Max = (1n << 256n) - 1n;

function tokenUnits(value: string) {
  if (value.length > 80 || !/^\d+(?:\.\d{1,18})?$/.test(value)) return null;
  const parsed = parseUnits(value, 18);
  return parsed <= uint256Max ? parsed : null;
}

function percentBps(value: string) {
  if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value)) return -1;
  return Number(parseUnits(value, 2));
}

export function flapIssue(s: FlapSettings): string {
  if (tokenUnits(s.firstBuy) === null)
    return "Enter a valid opening purchase on Flap with up to 18 decimal places.";
  if (s.mode === "taxed") {
    for (const rate of [s.buyTax, s.sellTax]) {
      const bps = percentBps(rate);
      if (bps < 100 || bps > 1000)
        return "Flap buy and sell taxes must each be 1–10%, with up to two decimal places.";
    }
    if (
      !/^\d{1,5}$/.test(s.taxDays) ||
      Number(s.taxDays) < 365 ||
      Number(s.taxDays) > 36500
    )
      return "The Flap tax period must be a whole number from 365 to 36,500 days.";
    if (
      !/^\d{1,3}$/.test(s.protectionDays) ||
      Number(s.protectionDays) > 365 ||
      Number(s.protectionDays) >= Number(s.taxDays)
    )
      return "Flap anti-farmer protection must last 0–365 days and end before the tax period expires.";
    const allocations = shareKeys.map((key) => percentBps(s[key]));
    if (
      allocations.some((bps) => bps < 0 || bps > 10000) ||
      allocations.reduce((a, b) => a + b, 0) !== 10000
    )
      return "Flap beneficiary, burn, dividend, and liquidity shares must total exactly 100%.";
    if (
      s.beneficiary &&
      (!isAddress(s.beneficiary) || s.beneficiary.toLowerCase() === zeroAddress)
    )
      return "Enter a valid Flap beneficiary address, or leave it blank to use the creator’s wallet.";
    if (allocations[2] === 0) return "";
    if (s.quoteAsset !== "BNB" && s.dividendAsset === "self")
      return "For a Flap stablecoin pair, select the quote asset for dividends.";
  }
  const minimum = tokenUnits(s.minimumHolding);
  if (minimum === null || minimum < 10000n * 10n ** 18n)
    return "Flap requires at least 10,000 tokens to receive dividends.";
  return "";
}

type TokenProfile = {
  name: string;
  ticker: string;
  description: string;
  website: string;
  logo: string;
};

export function flapPayload(s: FlapSettings, profile: TokenProfile) {
  const issue = flapIssue(s);
  if (issue) throw new Error(issue);
  const isTaxed = s.mode === "taxed";
  const quoteToken = quoteAssets[s.quoteAsset];
  const quoteAmt = tokenUnits(s.firstBuy)!.toString();
  const payDividends = !isTaxed || percentBps(s.dividendShare) > 0;
  const minimum = payDividends ? tokenUnits(s.minimumHolding)!.toString() : "0";
  const emptySlot = {
    feeType: 0,
    bps: 0,
    marketingAddress: zeroAddress,
    dividendToken: zeroAddress,
    minimumShareBalance: "0",
  };
  const form = {
    name: profile.name.trim(),
    symbol: profile.ticker.trim(),
    meta: null,
    salt: null,
    dexThresh: 1,
    dexId: 0,
    quoteToken,
    quoteAmt,
    permitData: "0x",
    extensionID: zeroHash,
    extensionData: "0x",
    commissionReceiver: zeroAddress,
  };

  return {
    chainId: 56,
    entrypoint: isTaxed ? "Portal.newTokenV6" : "Portal.newTokenV7",
    params: isTaxed
      ? {
          ...form,
          tokenVersion: 6,
          migratorType: 1,
          lpFeeProfile: 0,
          beneficiary: s.beneficiary || null,
          buyTaxRate: percentBps(s.buyTax),
          sellTaxRate: percentBps(s.sellTax),
          taxDuration: Number(s.taxDays) * 86400,
          antiFarmerDuration: Number(s.protectionDays) * 86400,
          mktBps: percentBps(s.beneficiaryShare),
          deflationBps: percentBps(s.burnShare),
          dividendBps: percentBps(s.dividendShare),
          lpBps: percentBps(s.lpShare),
          minimumShareBalance: minimum,
          dividendToken:
            payDividends && s.dividendAsset === "self"
              ? selfDividend
              : quoteToken,
        }
      : {
          ...form,
          tokenVersion: 7,
          migratorType: 3,
          buyTaxRate: 0,
          sellTaxRate: 0,
          taxDuration: 0,
          antiFarmerDuration: 0,
          feeConfigs: [
            {
              ...emptySlot,
              feeType: 2,
              bps: 10000,
              dividendToken: quoteToken,
              minimumShareBalance: minimum,
            },
            emptySlot,
            emptySlot,
            emptySlot,
          ],
        },
    value: s.quoteAsset === "BNB" ? quoteAmt : "0",
    metadataUpload: {
      file: profile.logo
        ? { source: "profile.logo", status: "pending_upload" }
        : null,
      meta: {
        description: profile.description,
        website: profile.website || null,
        creator: null,
      },
    },
    pending: {
      meta: "CID of the uploaded Flap metadata",
      salt: "Salt for the address suffix " + (isTaxed ? "7777" : "8888"),
      creator: "Creator wallet for the metadata",
      ...(isTaxed && !s.beneficiary ? { beneficiary: "Creator wallet" } : {}),
      ...(quoteAmt !== "0" && s.quoteAsset !== "BNB"
        ? {
            allowance:
              "Portal allowance for the opening buy with " + s.quoteAsset,
          }
        : {}),
    },
  };
}
