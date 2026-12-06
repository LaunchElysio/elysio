import { z } from "zod";
import { settingsSchema } from "./launch-settings";

export const routes = [
  {
    id: "montra",
    name: "Montra",
    chain: "Elysium",
    chainId: 99901,
    fee: "HYPE",
    url: "https://montramarkets.xyz",
    color: "#915ad8",
    initials: "M",
  },
  {
    id: "pons",
    name: "Pons",
    chain: "Robinhood Chain",
    chainId: 4663,
    fee: "ETH",
    url: "https://docs.ponsfamily.com/v2",
    color: "#4c9345",
    initials: "P",
  },
  {
    id: "bankr",
    name: "Bankr",
    chain: "Base",
    chainId: 8453,
    fee: "ETH",
    url: "https://bankr.bot",
    color: "#2866df",
    initials: "B",
  },
  {
    id: "flap",
    name: "Flap",
    chain: "BNB Smart Chain",
    chainId: 56,
    fee: "BNB",
    url: "https://flap.sh",
    color: "#a57514",
    initials: "F",
  },
] as const;
export type RouteId = (typeof routes)[number]["id"];
export const launchpads = [
  {
    id: "elysio",
    name: "Elysio",
    chain: "Elysium",
    chainId: 99901,
    fee: "HYPE",
  },
  ...routes,
] as const;
export type LaunchpadId = (typeof launchpads)[number]["id"];
const destination = z.enum(["elysio", "montra", "pons", "bankr", "flap"]);
export const draftSchema = z.object({
  name: z.string().max(32),
  ticker: z
    .string()
    .max(10)
    .regex(/^[A-Z0-9]*$/),
  description: z.string().max(240),
  website: z.string().max(250),
  publicLogoUrl: z.string().trim().max(2000).default(""),
  logo: z
    .string()
    .max(240000)
    .regex(/^(?:|data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+)$/),
  settings: settingsSchema.prefault({}),
  selected: z
    .array(destination)
    .max(launchpads.length)
    .refine((a) => new Set(a).size === a.length),
  simulation: z
    .object({
      time: z.number().int().positive(),
      version: z.literal(2).optional(),
      montra: z
        .object({
          id: z.string().max(10),
          quote: z.string().max(42),
          symbol: z.string().max(64),
          fee: z.number(),
          early: z.number(),
          seconds: z.number(),
        })
        .optional(),
      routes: z.array(destination).max(launchpads.length),
    })
    .nullable(),
});
export type Draft = z.infer<typeof draftSchema>;
export type Project = {
  id: string;
  revision: number;
  updated: number;
  profile: Draft;
};
export type Live = {
  project: string;
  creator: string;
  factory: string;
  predicted: string;
  hash: string | null;
  state: string;
};
export const blank = (): Draft => ({
  name: "",
  ticker: "",
  description: "",
  website: "",
  publicLogoUrl: "",
  logo: "",
  settings: settingsSchema.parse({}),
  selected: [],
  simulation: null,
});
export function profileIssue(p: Draft) {
  if (!p.name.trim()) return "Enter a token name first.";
  if (!p.ticker) return "Enter a token ticker first.";
  if (p.website) {
    try {
      const u = new URL(p.website);
      if (u.protocol !== "https:" || u.username || u.password) throw Error();
    } catch {
      return "Use a website URL starting with https://.";
    }
  }
  return "";
}
