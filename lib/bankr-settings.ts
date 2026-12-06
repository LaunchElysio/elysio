import { isAddress, zeroAddress } from "viem";
import { z } from "zod";

export const bankrSource =
  "https://docs.bankr.bot/token-launching/api-reference/deploy-token-launch/";

// The fixed Base pairs supported by Doppler on the retail deployment endpoint.
const pairedTokens = {
  BNKR: "0x22af33fe49fd1fa80c7149773dde5890d3c76f3b",
  ba3Pump: "0x5577a294ae5a21446a11b0e4100ca83803995720",
  cbHYPE: "0xB200000000000000000000451d033a5000cb479e",
  cbZEC: "0xB2000000000000000000008501b13360000cb2EC",
  TAO: "0xf3081494b87e8d5fb7960f066e931d1d0e6e3d67",
} as const;

export const bankrSchema = z.object({
  account: z.enum(["personal", "partner"]).default("personal"),
  quote: z
    .enum(["WETH", "BNKR", "ba3Pump", "cbHYPE", "cbZEC", "TAO"])
    .default("WETH"),
  valuation: z.enum(["standard", "degen"]).default("standard"),
  vesting: z.enum(["default", "off"]).default("default"),
  feeAsset: z.enum(["both", "quote"]).default("both"),
  feeDestination: z.enum(["account", "custom"]).default("account"),
  recipientKind: z.enum(["wallet", "x", "farcaster", "ens"]).default("wallet"),
  recipientValue: z.string().max(255).default(""),
  tweetUrl: z.string().max(250).default(""),
});
export type BankrSettings = z.infer<typeof bankrSchema>;
type Field = {
  key: keyof BankrSettings;
  label: string;
  kind: "number" | "text" | "select";
  options?: { value: string; label: string }[];
  hint?: string;
  when?: { key: keyof BankrSettings; value: string };
};
type Profile = {
  name: string;
  ticker: string;
  description: string;
  website: string;
  logo: string;
};
const personal = { key: "account", value: "personal" } as const;
const custom = { key: "feeDestination", value: "custom" } as const;
export const bankrFields: Field[] = [
  {
    key: "account",
    label: "Bankr launch mode",
    kind: "select",
    options: [
      { value: "personal", label: "Personal Bankr wallet" },
      { value: "partner", label: "Partner organization" },
    ],
    hint: "Partner launches use a WETH pair, standard valuation, and allocate the entire supply to the pool.",
  },
  {
    key: "quote",
    label: "Base quote asset",
    kind: "select",
    when: personal,
    options: ["WETH", ...Object.keys(pairedTokens)].map((value) => ({
      value,
      label: value,
    })),
  },
  {
    key: "valuation",
    label: "Starting valuation",
    kind: "select",
    when: personal,
    options: [
      { value: "standard", label: "Bankr standard" },
      { value: "degen", label: "Degen · $2,500 starting market cap" },
    ],
  },
  {
    key: "vesting",
    label: "Creator allocation",
    kind: "select",
    when: personal,
    options: [
      { value: "default", label: "15% vested over 1 year" },
      { value: "off", label: "100% of supply to the pool" },
    ],
    hint: "Creator vesting starts after a 30-day cliff.",
  },
  {
    key: "feeAsset",
    label: "Fee payout asset",
    kind: "select",
    options: [
      { value: "both", label: "Project token and quote asset" },
      { value: "quote", label: "Quote asset only" },
    ],
  },
  {
    key: "feeDestination",
    label: "Creator fee recipient",
    kind: "select",
    options: [
      { value: "account", label: "Personal Bankr wallet" },
      { value: "custom", label: "Custom recipient" },
    ],
    hint: "Partner mode requires a custom recipient.",
  },
  {
    key: "recipientKind",
    label: "Recipient identifier type",
    kind: "select",
    when: custom,
    options: [
      { value: "wallet", label: "EVM address" },
      { value: "x", label: "X username" },
      { value: "farcaster", label: "Farcaster username" },
      { value: "ens", label: "ENS name" },
    ],
  },
  {
    key: "recipientValue",
    label: "Recipient address or identifier",
    kind: "text",
    when: custom,
    hint: "Bankr resolves the recipient when it processes the launch.",
  },
  {
    key: "tweetUrl",
    label: "X post URL (optional)",
    kind: "text",
    hint: "Bankr may include this post in the token metadata.",
  },
];

export function bankrIssue(s: BankrSettings, profile?: Profile): string {
  if (
    profile &&
    (profile.name.trim().length > 100 ||
      profile.ticker.length > 20 ||
      profile.description.length > 500)
  )
    return "Bankr limits names to 100 characters, tickers to 20 characters, and descriptions to 500 characters.";
  if (s.account === "partner" && s.feeDestination !== "custom")
    return "Choose a custom fee recipient for a Bankr partner launch.";
  if (s.feeDestination === "custom") {
    const value = s.recipientValue.trim();
    if (!value) return "Enter a Bankr fee recipient.";
    if (
      s.recipientKind === "wallet" &&
      (!isAddress(value) || value.toLowerCase() === zeroAddress)
    )
      return "Enter a valid EVM address for the Bankr fee recipient.";
    if (s.recipientKind === "x" && !/^@?[a-zA-Z0-9_]{1,15}$/.test(value))
      return "Enter a valid X username for the Bankr fee recipient.";
    if (
      s.recipientKind === "farcaster" &&
      !/^@?[a-z0-9][a-z0-9.-]*$/i.test(value)
    )
      return "Enter a valid Farcaster username for the Bankr fee recipient.";
    if (
      s.recipientKind === "ens" &&
      (!value.includes(".") ||
        value.split(".").some((label) => !label) ||
        /[\s/:@?#]/.test(value))
    )
      return "Enter the Bankr fee recipient’s ENS name, such as project.eth.";
  }
  if (s.tweetUrl) {
    try {
      const url = new URL(s.tweetUrl);
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        !["x.com", "twitter.com", "www.x.com", "www.twitter.com"].includes(
          url.hostname,
        ) ||
        !/^\/(?:i\/web|[^/]+)\/status\/\d+\/?$/.test(url.pathname)
      )
        throw Error();
    } catch {
      return "Use an HTTPS post URL on x.com or twitter.com.";
    }
  }
  return "";
}
export function bankrPayload(s: BankrSettings, p: Profile) {
  const issue = bankrIssue(s, p);
  if (issue) throw new Error(issue);
  const personal = s.account === "personal";
  const raw = s.recipientValue.trim();
  const recipient =
    s.recipientKind === "x" || s.recipientKind === "farcaster"
      ? raw.replace(/^@/, "")
      : raw;
  return {
    endpoint: "POST /token-launches/deploy",
    account: s.account,
    body: {
      chain: "base",
      provider: "doppler",
      tokenName: p.name.trim(),
      tokenSymbol: p.ticker,
      ...(p.description ? { description: p.description } : {}),
      ...(p.website ? { websiteUrl: p.website } : {}),
      ...(p.logo
        ? {
            image: {
              source: "profile.logo",
              requires: "HTTP(S) raster image URL",
            },
          }
        : {}),
      ...(s.tweetUrl ? { tweetUrl: s.tweetUrl } : {}),
      ...(s.feeDestination === "custom"
        ? { feeRecipient: { type: s.recipientKind, value: recipient } }
        : {}),
      quoteOnlyFees: s.feeAsset === "quote",
      ...(personal
        ? {
            disableVesting: s.vesting === "off",
            degenMode: s.valuation === "degen",
          }
        : {}),
      ...(personal && s.quote !== "WETH"
        ? { pairedTokenAddress: pairedTokens[s.quote] }
        : {}),
      simulateOnly: true,
    },
  };
}
