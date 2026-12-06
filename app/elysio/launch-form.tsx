"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ActionPanel, findLaunch } from "./action-panel";
import { marketPath } from "@/lib/token-pages";

const studio = "/?launchpad=elysio";
// Old bookmarks may have an outstanding direct or inbox receipt in this browser.
export function LaunchForm() {
  const router = useRouter();
  const [recover, setRecover] = useState(false),
    [issued, setIssued] = useState("");
  useEffect(() => {
    let pending;
    try {
      pending = JSON.parse(
        localStorage.getItem("elysio:native:pending:launch") || "null",
      );
    } catch {}
    if (
      pending &&
      /^0x[0-9a-f]{64}$/i.test(pending.hash) &&
      ["launch", "install"].includes(pending.kind)
    )
      queueMicrotask(() => setRecover(true));
    else router.replace(studio);
  }, [router]);
  return (
    <main className="native-page">
      {recover && !issued && (
        <>
          <h1>Pending Elysio launch</h1>
          <ActionPanel
            scope="launch"
            identity="recovery"
            label="Check transaction"
            disabled
            recoveryOnly
            plan={async () => {
              throw Error("Open Launch studio to create a new token.");
            }}
            onDone={(p, r) => {
              const market = p.kind === "launch" && findLaunch(r, p.from);
              if (market) setIssued(market);
              else router.replace(studio);
            }}
          />
        </>
      )}
      {issued && (
        <p>
          <a href={marketPath("elysio", issued)}>Open token page</a>
        </p>
      )}
      <Link href={studio} prefetch={false}>Open Launch studio</Link>
    </main>
  );
}
