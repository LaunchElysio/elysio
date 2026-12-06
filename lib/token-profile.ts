import type { RouteId } from "./studio";

export const socialLabels = {
  twitter: "X",
  telegram: "Telegram",
  discord: "Discord",
  farcaster: "Farcaster",
  github: "GitHub",
  youtube: "YouTube",
  debox: "DeBox",
  website: "Website",
  post: "Launch post",
} as const;
export type SocialLinks = Partial<Record<keyof typeof socialLabels, string>>;
export type TokenProfile = {
  logo: string;
  description: string;
  socials: SocialLinks;
};
export function recordOf(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}
export function cleanText(input: unknown, limit: number) {
  return typeof input === "string"
    ? input
        .replace(
          /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g,
          "",
        )
        .trim()
        .slice(0, limit)
    : "";
}
export function webUrl(input: unknown) {
  if (
    typeof input !== "string" ||
    !input ||
    input.length > 2048 ||
    /[\s\\\u0000-\u001f]/.test(input.trim())
  )
    return "";
  try {
    const url = new URL(input.trim());
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      !url.hostname.includes(".") ||
      /(?:^|\.)(?:localhost|local|internal)$|^\d+\.\d+\.\d+\.\d+$/.test(
        url.hostname,
      )
    )
      return "";
    return url.href;
  } catch {
    return "";
  }
}
export function ipfsPath(input: unknown) {
  if (typeof input !== "string" || input.length > 2048) return "";
  let path = input.trim();
  if (/^https?:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      if (!url.pathname.startsWith("/ipfs/")) return "";
      path = url.pathname.slice(6);
    } catch {
      return "";
    }
  } else path = path.replace(/^ipfs:\/\/(?:ipfs\/)?/i, "");
  return /^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{30,120})(?:\/[\w.~-]+)*$/.test(
    path,
  ) && !path.split("/").some((p) => p === "." || p === "..")
    ? path
    : "";
}
export function imageUrl(input: unknown, route: RouteId) {
  if (typeof input !== "string") return "";
  if (
    input.length <= 240000 &&
    /^data:image\/(?:png|jpeg|webp);base64,[a-z\d+/]+=*$/i.test(input)
  )
    return input;
  const path = ipfsPath(input);
  if (path) {
    if (route === "pons")
      return (
        "https://dbk-vercel.vercel.app/api/ipfs/content/" +
        path +
        "?variant=card"
      );
    const gateway =
      route === "flap"
        ? "flap.mypinata.cloud"
        : route === "montra"
          ? "gateway.pinata.cloud"
          : "ipfs.filebase.io";
    return "https://" + gateway + "/ipfs/" + path;
  }
  const url = webUrl(input);
  return url.startsWith("https://") ? url : "";
}
const domains: Partial<Record<keyof SocialLinks, string[]>> = {
  twitter: ["x.com", "twitter.com"],
  post: ["x.com", "twitter.com"],
  telegram: ["t.me", "telegram.me", "telegram.org"],
  discord: ["discord.gg", "discord.com", "discordapp.com"],
  farcaster: ["farcaster.xyz", "warpcast.com"],
  github: ["github.com"],
  youtube: ["youtube.com", "youtu.be"],
  debox: ["debox.pro"],
};
export function socialLinks(...inputs: unknown[]): SocialLinks {
  const found: SocialLinks = {},
    seen = new Set<string>();
  for (const input of inputs) {
    const row = recordOf(input);
    for (const key of Object.keys(socialLabels) as (keyof SocialLinks)[]) {
      if (found[key]) continue;
      let raw =
        row[key] ??
        (key === "twitter"
          ? row.x
          : key === "post"
            ? (row.tweet_url ?? row.tweetUrl)
            : key === "website"
              ? (row.external_url ?? row.websiteUrl)
              : null);
      if (
        typeof raw === "string" &&
        ["twitter", "telegram"].includes(key) &&
        /^@[A-Za-z0-9_]{1,32}$/.test(raw)
      )
        raw =
          (key === "twitter" ? "https://x.com/" : "https://t.me/") +
          raw.slice(1);
      const url = webUrl(raw);
      if (!url) continue;
      const host = new URL(url).hostname;
      if (
        domains[key] &&
        !domains[key]!.some((d) => host === d || host.endsWith("." + d))
      )
        continue;
      const id = url
        .replace(/^https?:\/\/(?:www\.)?(?:twitter|x)\.com\//, "https://x.com/")
        .replace(/\/$/, "");
      if (!seen.has(id)) {
        found[key] = url;
        seen.add(id);
      }
    }
  }
  return found;
}
export function profileFields(route: RouteId, source: unknown): TokenProfile {
  const row = recordOf(source);
  return {
    logo: imageUrl(
      row.image ?? row.imageUrl ?? row.imageUri ?? row.artwork,
      route,
    ),
    description: cleanText(row.description, 4000),
    socials: socialLinks(row.socials, row.links, row),
  };
}
