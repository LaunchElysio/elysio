import {
  decodeEventLog,
  parseAbiItem,
  toEventSelector,
  formatUnits,
  type PublicClient,
  type Address,
  type Hex,
} from "viem";
import type { MarketData } from "./token-market-types";

const archive = "https://portal.sqd.dev/datasets/binance-mainnet";
const swap = parseAbiItem(
  "event Swap(address indexed sender,uint256 amount0In,uint256 amount1In,uint256 amount0Out,uint256 amount1Out,address indexed to)",
);
type Block = {
  header: { number: number; timestamp: number };
  transactions?: { hash: Hex; from: Address }[];
  logs?: {
    address: Address;
    logIndex: number;
    transactionHash: Hex;
    topics: [Hex, ...Hex[]];
    data: Hex;
  }[];
};
async function archiveBlocks(pool: Address) {
  const head = await fetch(archive + "/finalized-head", {
    signal: AbortSignal.timeout(4500),
    redirect: "manual",
  });
  if (!head.ok) throw Error("BNB Chain history unavailable.");
  const { number: end } = (await head.json()) as { number: number };
  if (!Number.isSafeInteger(end) || end <= 0)
    throw Error("Invalid BNB Chain height.");
  const blocks: Block[] = [];
  let from = Math.max(0, end - 4000);
  for (let i = 0; i < 6 && from <= end; i++) {
    const r = await fetch(archive + "/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        type: "evm",
        fromBlock: from,
        toBlock: end,
        fields: {
          block: { number: true, timestamp: true },
          log: {
            address: true,
            logIndex: true,
            transactionHash: true,
            topics: true,
            data: true,
          },
          transaction: { hash: true, from: true },
        },
        logs: [
          {
            address: [pool.toLowerCase()],
            topic0: [toEventSelector(swap)],
            transaction: true,
          },
        ],
      }),
    });
    if (!r.ok) throw Error("BNB Chain history unavailable.");
    const lines = (await r.text()).trim().split("\n").filter(Boolean);
    let last = from - 1;
    for (const line of lines) {
      const b: Block = JSON.parse(line);
      last = b.header.number;
      blocks.push(b);
    }
    if (last < from) break;
    from = last + 1;
  }
  return blocks;
}

async function rpcBlocks(
  client: PublicClient,
  pool: Address,
): Promise<Block[]> {
  const head = await client.getBlockNumber(),
    bounds = {
      address: pool,
      event: swap,
      toBlock: head,
      strict: true,
    } as const;
  const logs = await client
    .getLogs({ ...bounds, fromBlock: head - 1500n })
    .catch(() => client.getLogs({ ...bounds, fromBlock: head - 90n }));
  return Promise.all(
    logs.slice(-8).map(async (log) => {
      const [block, tx] = await Promise.all([
        client.getBlock({ blockNumber: log.blockNumber }),
        client.getTransaction({ hash: log.transactionHash }).catch(() => null),
      ]);
      return {
        header: {
          number: Number(log.blockNumber),
          timestamp: Number(block.timestamp),
        },
        transactions: tx ? [{ hash: tx.hash, from: tx.from }] : [],
        logs: [
          {
            address: log.address,
            logIndex: log.logIndex,
            transactionHash: log.transactionHash,
            topics: log.topics as [Hex, ...Hex[]],
            data: log.data,
          },
        ],
      };
    }),
  );
}
export async function recentV2Swaps(
  pool: Address,
  tokenFirst: boolean,
  tokenDecimals: number,
  quoteDecimals: number,
  quoteSymbol: string,
  client: PublicClient,
) {
  const blocks = await archiveBlocks(pool).catch(() => rpcBlocks(client, pool));
  const rows: Array<MarketData["trades"][number] & { rate: number }> = [];
  for (const b of blocks) {
    for (const log of b.logs ?? []) {
      if (log.address.toLowerCase() !== pool.toLowerCase()) continue;
      const { args } = decodeEventLog({
        abi: [swap],
        topics: log.topics,
        data: log.data,
      });
      const tokenIn = tokenFirst ? args.amount0In : args.amount1In,
        tokenOut = tokenFirst ? args.amount0Out : args.amount1Out;
      const quoteIn = tokenFirst ? args.amount1In : args.amount0In,
        quoteOut = tokenFirst ? args.amount1Out : args.amount0Out;
      const buy = tokenOut > 0n && quoteIn > 0n;
      if (!buy && !(tokenIn > 0n && quoteOut > 0n)) continue;
      const tokenAmount = Number(
          formatUnits(buy ? tokenOut : tokenIn, tokenDecimals),
        ),
        quoteAmount = Number(
          formatUnits(buy ? quoteIn : quoteOut, quoteDecimals),
        );
      if (!(tokenAmount > 0 && quoteAmount > 0)) continue;
      const origin =
        (b.transactions ?? []).find((t) => t.hash === log.transactionHash)
          ?.from ?? null;
      rows.push({
        hash: log.transactionHash,
        logIndex: log.logIndex,
        time: b.header.timestamp,
        side: buy ? "buy" : "sell",
        wallet: origin,
        tokenAmount,
        quoteAmount,
        quoteSymbol,
        rate: quoteAmount / tokenAmount,
        usd: null,
      });
    }
  }
  return rows;
}
