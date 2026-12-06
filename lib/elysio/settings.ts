import { z } from "zod";
import type { Draft } from "../studio";

export const elysioSettings = z.object({
  buyFee: z.string().max(5).default("1"),
  sellFee: z.string().max(5).default("1"),
  logoUrl: z.string().max(300).default(""),
  social: z.string().max(250).default(""),
});
export function nativePayload(draft: Draft) {
  const { buyFee, sellFee, logoUrl, social } = draft.settings.elysio;
  for (const fee of [buyFee, sellFee]) {
    if (!/^\d{1,2}(\.\d{1,2})?$/.test(fee))
      throw Error(
        "Enter buy and sell fees from 0 to 99.99% with up to two decimals.",
      );
  }
  const profile = {
    name: draft.name.trim(),
    symbol: draft.ticker,
    description: draft.description,
    logo: logoUrl.trim(),
    website: draft.website.trim(),
    social: social.trim(),
  };
  if (!profile.name || !/^[A-Z0-9]{1,10}$/.test(profile.symbol))
    throw Error("Enter a name and ticker in Token profile.");
  if (draft.logo && !profile.logo)
    throw Error(
      "Enter a public HTTPS URL for the logo you added in Token profile.",
    );
  for (const [key, limit] of Object.entries({
    name: 64,
    description: 500,
    logo: 300,
    website: 250,
    social: 250,
  })) {
    if (
      new TextEncoder().encode(profile[key as keyof typeof profile]).length >
      limit
    )
      throw Error(
        "The " + key + " exceeds the contract limit of " + limit + " bytes.",
      );
  }
  for (const link of [profile.logo, profile.website, profile.social].filter(
    Boolean,
  )) {
    let url;
    try {
      url = new URL(link);
    } catch {}
    if (
      !url ||
      url.protocol !== "https:" ||
      !url.hostname ||
      url.username ||
      url.password
    )
      throw Error("Use public HTTPS URLs for the token links.");
  }
  return {
    profile,
    buyFeeBps: Math.round(Number(buyFee) * 100),
    sellFeeBps: Math.round(Number(sellFee) * 100),
  };
}
