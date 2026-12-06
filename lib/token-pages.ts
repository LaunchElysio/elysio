import type { SocialLinks } from "./token-profile";
import type { RouteId } from "./studio";
import type { Address, Hex } from "viem";

export const examples = {
  montra: {
    token: "0xe3a7af851f566aee7b8ae0bcca1b03e2400636bc",
    name: "Farm Coin",
    symbol: "FARMCOIN",
    hash: "0x34aa20176cd9f5575f0430c505a8543120fce58a611946fd20f5d1df47fdda86",
    pair: "HYPE",
  },
  pons: {
    token: "0x6511c233790Ec10f7d673c64DC82C3F941D57828",
    name: "Oak",
    symbol: "OAK",
    hash: "0xa4523ace3b9001ea9caad3158cb6e3b4b5537f8c76f01974885f218752a2be58",
    pair: "ETH",
  },
  bankr: {
    token: "0x1c0db39f0993dc6b72da408f49ebe6d61eb88ba3",
    name: "TUKO",
    symbol: "TUCO",
    hash: "0xc8a3a9364193cd2849dfb15ff04d90db36c0235857dccc7269b8327c720109d7",
    pair: "ETH",
  },
  flap: {
    token: "0x835B956D836cF597D2436Af5A987c629f86C7777",
    name: "肥狗",
    symbol: "肥狗",
    hash: "0x8ae648b04e4ce2436914ce693fe5b2bc37cdff83391e31ae084007589a91a148",
    pair: "FXIon",
  },
} as const;
export type TokenIdentity = {
  route: RouteId;
  token: Address;
  name: string;
  symbol: string;
  hash: Hex | null;
  external?: boolean;
  pair: string | null;
  socials?: SocialLinks;
  description: string;
  logo: string;
  example: boolean;
};
export function marketPath(route: RouteId | "elysio", token: string) {
  return "/token/" + route + "/" + token.toLowerCase();
}
export function isRoute(v: string | null): v is RouteId {
  return v === "montra" || v === "pons" || v === "bankr" || v === "flap";
}
export function explorer(route: RouteId, kind: "tx" | "address", id: string) {
  const base = {
    montra: "https://explorer.bitquery.io/elysium",
    pons: "https://robinhoodchain.blockscout.com",
    bankr: "https://basescan.org",
    flap: "https://bscscan.com",
  }[route];
  return base + "/" + kind + "/" + id;
}
export function historical(route: RouteId): TokenIdentity {
  return {
    route,
    ...examples[route],
    description: "",
    logo: "",
    example: true,
  };
}

export const activeBankr: TokenIdentity = {
  route: "bankr",
  token: "0x9b2911577245512fd404de346db6631577fc0ba3",
  name: "OK, Pump",
  symbol: "OKP",
  hash: "0x57c9b779d6a3e031c9c9978a8530deecb17017f74929f785df2eb263abd7ab66",
  pair: "ETH",
  description: "",
  logo: "",
  example: true,
};
