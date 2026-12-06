import {
  decodeAbiParameters,
  erc20Abi,
  formatUnits,
  isAddress,
  pad,
  parseAbiParameters,
  toEventSelector,
  type Address,
  type Hex,
} from "viem";
import { db } from "./site-db";
import { marketClient } from "./market-rpc";
import { flapPortal, flapDirectPortal } from "./flap-abi";
import type { WalletActivity } from "./portfolio-types";

const transfer = toEventSelector("Transfer(address,address,uint256)"),
  bought = toEventSelector(
    "TokenBought(uint256,address,address,uint256,uint256,uint256,uint256)",
  ),
  sold = toEventSelector(
    "TokenSold(uint256,address,address,uint256,uint256,uint256,uint256)",
  );
const swapV2 = toEventSelector(
    "Swap(address,uint256,uint256,uint256,uint256,address)",
  ),
  swapV3 = toEventSelector(
    "Swap(address,address,int256,int256,uint160,uint128,int24)",
  ),
  swapV4 = toEventSelector(
    "Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)",
  ),
  modify = toEventSelector(
    "ModifyLiquidity(bytes32,address,int24,int24,int256,bytes32)",
  );
const routers: Record<"bankr" | "flap", Set<string>> = {
  bankr: new Set(["0x6ff5693b99212da76ad316178a184ab56d299b43"]),
  flap: new Set([
    "0x10ed43c718714eb63d5aa57b78b54704e256024e",
    "0x6131b5fae19ea4f9d964eac0408e4408b66337b5",
  ]),
};
type Log = {
  address: string;
  topics: string[];
  data: Hex;
  transactionHash: string;
  transactionIndex: number;
  logIndex: number;
};
type Tx = {
  hash: string;
  from: string;
  to?: string;
  value: string;
  status: number | string;
  transactionIndex: number;
  input?: string;
};
type Block = {
  header: { number: number; timestamp: number };
  transactions?: Tx[];
  logs?: Log[];
};
type Event = {
  token: string;
  hash: string;
  at: number;
  side: WalletActivity["side"];
  raw: bigint;
};
function events(
  block: Block,
  wallet: string,
  route: "bankr" | "flap",
): Event[] {
  const transactions = new Map(
    (block.transactions ?? []).map((t) => [t.transactionIndex, t]),
  );
  const groups = new Map<number, Log[]>();
  for (const l of block.logs ?? []) {
    const g = groups.get(l.transactionIndex) ?? [];
    g.push(l);
    groups.set(l.transactionIndex, g);
  }
  const out: Event[] = [];
  for (const [index, logs] of groups) {
    const tx = transactions.get(index),
      hash = logs[0]?.transactionHash || tx?.hash;
    if (
      !hash ||
      !/^0x[0-9a-f]{64}$/i.test(hash) ||
      (tx && Number(tx.status) !== 1)
    )
      continue;
    const net = new Map<string, bigint>(),
      curves = new Map<string, WalletActivity["side"]>(),
      swapPeers = new Set<string>(),
      peers = new Map<string, Set<string>>();
    let liquidity = false,
      unwrapped = false;
    for (const l of logs) {
      const topic = l.topics[0]?.toLowerCase(),
        contract = l.address.toLowerCase();
      if (
        topic === toEventSelector("Withdrawal(address,uint256)") &&
        (contract === "0x4200000000000000000000000000000000000006" ||
          contract === "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c") &&
        tx?.to &&
        l.topics[1]?.slice(-40).toLowerCase() === tx.to.toLowerCase().slice(2)
      )
        unwrapped = true;
      if (
        topic === swapV2 ||
        topic === swapV3 ||
        (topic === swapV4 &&
          contract === "0x498581ff718922c3f8e6a244956af099b2652b2b")
      )
        swapPeers.add(contract);
      if (
        topic === modify ||
        topic === toEventSelector("Mint(address,uint256,uint256)") ||
        topic === toEventSelector("Burn(address,uint256,uint256,address)")
      )
        liquidity = true;
      if (
        route === "flap" &&
        (contract === flapPortal.toLowerCase() ||
          contract === flapDirectPortal.toLowerCase()) &&
        (topic === bought || topic === sold)
      ) {
        try {
          const [, token, trader] = decodeAbiParameters(
            parseAbiParameters(
              "uint256,address,address,uint256,uint256,uint256,uint256",
            ),
            l.data,
          );
          if (trader.toLowerCase() === wallet)
            curves.set(token.toLowerCase(), topic === bought ? "Buy" : "Sell");
        } catch {}
      }
      if (
        topic !== transfer ||
        l.topics.length !== 3 ||
        !/^0x[0-9a-f]{64}$/i.test(l.data)
      )
        continue;
      const from = "0x" + l.topics[1].slice(-40).toLowerCase(),
        to = "0x" + l.topics[2].slice(-40).toLowerCase();
      if (from !== wallet && to !== wallet) continue;
      const value = BigInt(l.data);
      net.set(
        contract,
        (net.get(contract) ?? 0n) +
          (to === wallet ? value : 0n) -
          (from === wallet ? value : 0n),
      );
      const p = peers.get(contract) ?? new Set();
      p.add(from === wallet ? to : from);
      peers.set(contract, p);
    }
    const sender = tx?.from.toLowerCase() === wallet,
      router = tx?.to?.toLowerCase() ?? "",
      paidNative = !!tx && BigInt(tx.value || 0) > 0n;
    // Restrict swap inference to swap entrypoints. Liquidity changes and one-sided transfers remain labelled as transfers.
    const selector = tx?.input?.slice(0, 10).toLowerCase();
    const knownSwap =
      selector &&
      new Set([
        "0x3593564c",
        "0x24856bc3",
        "0x38ed1739",
        "0x7ff36ab5",
        "0x18cbafe5",
        "0x5c11d795",
        "0xb6f9de95",
        "0x791ac947",
        "0xe21fd0e9",
      ]).has(selector);
    for (const [token, v] of net) {
      if (!v) continue;
      const incoming = v > 0n,
        matched = [...(peers.get(token) ?? [])].some((x) => swapPeers.has(x)),
        counterflow = [...net.entries()].some(
          ([k, delta]) => k !== token && (incoming ? delta < 0n : delta > 0n),
        );
      const swap =
        sender &&
        routers[route].has(router) &&
        knownSwap &&
        !liquidity &&
        matched &&
        (counterflow || (incoming && paidNative) || (!incoming && unwrapped));
      const curve = curves.get(token);
      const side =
        curve === (incoming ? "Buy" : "Sell")
          ? curve
          : swap
            ? incoming
              ? "Buy"
              : "Sell"
            : incoming
              ? "Received"
              : "Sent";
      out.push({
        token,
        raw: incoming ? v : -v,
        side,
        hash,
        at: block.header.timestamp * 1000,
      });
    }
  }
  return out;
}
export async function archiveActivity(
  route: "bankr" | "flap",
  wallet: Address,
  until: number | null,
) {
  const origin =
    "https://portal.sqd.dev/datasets/" +
    (route === "bankr" ? "base-mainnet" : "binance-mainnet");
  if (until === null) {
    const r = await fetch(origin + "/finalized-head", {
      signal: AbortSignal.timeout(5500),
    });
    if (!r.ok) throw Error();
    until = ((await r.json()) as { number: number }).number;
  }
  if (!Number.isSafeInteger(until) || until < 0) throw Error();
  const from = Math.max(0, until - 3999),
    topic = pad(wallet).toLowerCase();
  let start = from;
  const out: Event[] = [];
  for (let i = 0; i < 8 && start <= until; i++) {
    const response = await fetch(origin + "/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(7500),
      body: JSON.stringify({
        type: "evm",
        fromBlock: start,
        toBlock: until,
        fields: {
          block: { number: true, timestamp: true },
          transaction: {
            transactionIndex: true,
            hash: true,
            from: true,
            to: true,
            value: true,
            status: true,
            input: true,
          },
          log: {
            address: true,
            topics: true,
            data: true,
            transactionIndex: true,
            transactionHash: true,
            logIndex: true,
          },
        },
        transactions: [{ from: [wallet], logs: true }],
        logs: [
          { topic0: [transfer], topic1: [topic] },
          { topic0: [transfer], topic2: [topic] },
        ],
      }),
    });
    if (!response.ok) throw Error();
    const lines = (await response.text()).trim().split("\n").filter(Boolean);
    let last = start - 1;
    for (const line of lines) {
      const block = JSON.parse(line) as Block;
      if (
        !Number.isSafeInteger(block.header.number) ||
        block.header.number <= last ||
        block.header.number > until
      )
        throw Error();
      last = block.header.number;
      out.push(...events(block, wallet, route));
    }
    if (last < start) throw Error();
    start = last + 1;
  }
  if (start <= until) throw Error();
  const keys = [
      ...new Set(out.map((x) => x.token).filter((x) => isAddress(x))),
    ],
    metadata = new Map<
      string,
      { symbol: string; decimals: number | null; market: boolean }
    >();
  for (let i = 0; i < keys.length; i += 48) {
    const batch = keys.slice(i, i + 48) as Address[],
      rpc = marketClient(route);
    const [rows, dec, sym] = await Promise.all([
      db()
        .prepare(
          "SELECT token,symbol FROM launch_catalog WHERE route=? AND token IN (" +
            batch.map(() => "?").join(",") +
            ")",
        )
        .bind(route, ...batch)
        .all<{ token: string; symbol: string }>(),
      rpc
        .multicall({
          multicallAddress: "0xca11bde05977b3631167028862be2a173976ca11",
          contracts: batch.map((address) => ({
            address,
            abi: erc20Abi,
            functionName: "decimals" as const,
          })),
        })
        .catch(() => []),
      rpc
        .multicall({
          multicallAddress: "0xca11bde05977b3631167028862be2a173976ca11",
          contracts: batch.map((address) => ({
            address,
            abi: erc20Abi,
            functionName: "symbol" as const,
          })),
        })
        .catch(() => []),
    ]);
    const known = new Map(rows.results.map((t) => [t.token, t.symbol]));
    batch.forEach((t, j) =>
      metadata.set(t, {
        symbol: known.get(t) || sym[j]?.result?.slice(0, 40) || t.slice(0, 10),
        decimals: dec[j]?.result ?? null,
        market: known.has(t),
      }),
    );
  }
  const activity: WalletActivity[] = out.reverse().map(({ raw, ...e }) => {
    const m = metadata.get(e.token);
    return {
      ...e,
      symbol: m?.symbol ?? e.token.slice(0, 10),
      market: m?.market ?? false,
      amount: m?.decimals != null ? formatUnits(raw, m.decimals) : null,
    };
  });
  return { activity, next: from > 0 ? from - 1 : null, from, to: until };
}

// Keep confirmed trades accessible after their blocks leave the recent activity window.
export async function readWalletTrade(
  route: "bankr" | "flap",
  wallet: Address,
  token: Address,
  hash: Hex,
) {
  const rpc = marketClient(route);
  const [receipt, tx] = await Promise.all([
    rpc.getTransactionReceipt({ hash }),
    rpc.getTransaction({ hash }),
  ]);
  if (
    receipt.status !== "success" ||
    tx.from.toLowerCase() !== wallet ||
    tx.blockHash !== receipt.blockHash
  )
    return null;
  const block = await rpc.getBlock({ blockHash: receipt.blockHash });
  const result = events(
    {
      header: {
        number: Number(receipt.blockNumber),
        timestamp: Number(block.timestamp),
      },
      transactions: [
        {
          hash,
          from: tx.from,
          to: tx.to ?? undefined,
          value: String(tx.value),
          status: 1,
          transactionIndex: receipt.transactionIndex,
          input: tx.input,
        },
      ],
      logs: receipt.logs.map((l) => ({
        address: l.address,
        topics: l.topics,
        data: l.data,
        transactionHash: hash,
        transactionIndex: receipt.transactionIndex,
        logIndex: l.logIndex,
      })),
    },
    wallet,
    route,
  ).find((e) => e.token === token.toLowerCase());
  if (!result || (result.side !== "Buy" && result.side !== "Sell")) return null;
  const [decimals, symbol] = await Promise.all([
    rpc.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "decimals",
    }),
    rpc.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }),
  ]);
  return {
    hash,
    token: result.token,
    side: result.side,
    symbol: symbol.slice(0, 48),
    amount: formatUnits(result.raw, decimals),
    at: result.at,
  };
}
