"use client";
import { useState, type ReactNode } from "react";
import { ipfsPath } from "@/lib/token-profile";

export function TokenLogo({
  src,
  label,
  children,
  lazy = false,
}: {
  src: string;
  label: string;
  children: ReactNode;
  lazy?: boolean;
}) {
  const [failure, setFailure] = useState({ src: "", count: 0 });
  const path =
    ipfsPath(src) ||
    (src.startsWith("https://dbk-vercel.vercel.app/api/ipfs/content/")
      ? ipfsPath(src.split("/content/")[1].split("?")[0])
      : "");
  const candidates = [
    ...new Set([
      src,
      ...(path
        ? [
            "https://ipfs.filebase.io/ipfs/" + path,
            "https://flap.mypinata.cloud/ipfs/" + path,
          ]
        : []),
    ]),
  ];
  const index = failure.src === src ? failure.count : 0;
  const url = candidates[index];
  return url ? (
    <img
      alt={label}
      src={url}
      referrerPolicy="no-referrer"
      loading={lazy ? "lazy" : "eager"}
      onError={() => setFailure({ src, count: index + 1 })}
    />
  ) : (
    <>{children}</>
  );
}
