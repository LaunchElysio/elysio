import {
  createPublicClient,
  http,
  encodeFunctionData,
  decodeEventLog,
  type Address,
  type Hex,
  keccak256,
  stringToHex,
  zeroAddress,
  zeroHash,
  formatEther,
  toHex,
} from "viem";
import { abis } from "./montra-abi";
import {
  montraPayload,
  montraSchema,
  montraIssue,
  type MontraOption,
} from "./montra-settings";
import { type Draft } from "./studio";
export const chainId = 99901;
export const chainHex = "0x1863d";
export const rpc = "https://rpc.montramarkets.xyz";
const api = "https://api.montramarkets.xyz";
const registry = "0xf1e2fa75422f889e565f3142bdbf60b28dce2aa7";
const client = createPublicClient({
  transport: http(rpc, { timeout: 9000, retryCount: 0 }),
});
const factoryAbi = abis.LaunchFactory;
type Catalog = {
  contracts: { factory: Address };
  chainId: number;
  launchEnabled: boolean;
  launchFee: string;
  quotes: { address: string; symbol: string; enabled: boolean }[];
  configs: {
    id: number;
    quote: string;
    enabled: boolean;
    totalFeePips: number;
    earlyBuyFeeStartPips: number;
    earlyBuyFeeWindow: number;
  }[];
};
export async function catalog() {
  const response = await fetch(api + "/api/config", {
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok)
    throw Error("Montra's configuration list is currently unavailable.");
  const data = (await response.json()) as Catalog;
  if (data.chainId !== chainId || !data.launchEnabled)
    throw Error("Montra launches are currently unavailable.");
  const symbols = new Map(
    data.quotes
      .filter((q) => q.enabled)
      .map((q) => [q.address.toLowerCase(), q.symbol]),
  );
  const options: MontraOption[] = data.configs
    .filter((r) => r.enabled && symbols.has(r.quote.toLowerCase()))
    .map((r) => ({
      id: String(r.id),
      quote: r.quote.toLowerCase(),
      symbol: symbols.get(r.quote.toLowerCase())!,
      fee: r.totalFeePips / 10000,
      early: r.earlyBuyFeeStartPips / 10000,
      seconds: r.earlyBuyFeeWindow,
    }));
  return {
    fee: formatEther(BigInt(data.launchFee)),
    factory: data.contracts.factory,
    configId: options.find((o) => o.quote === zeroAddress)?.id ?? null,
    options,
  };
}
export async function menu(selected = "0") {
  const [id, factory] = await Promise.all([
    client.getChainId(),
    client.readContract({
      address: registry,
      abi: abis.LaunchpadRegistry,
      functionName: "get",
      args: [stringToHex("factory", { size: 32 })],
    }),
  ]);
  if (id !== chainId || factory === zeroAddress)
    throw Error("The Montra registry is unavailable.");
  const configId = BigInt(selected);
  const [enabled, row, fee, index] = await Promise.all([
    client.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: "launchEnabled",
    }),
    client.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: "getConfig",
      args: [configId],
    }),
    client.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: "launchFee",
    }),
    catalog(),
  ]);
  const option = index.options.find((o) => o.id === selected);
  if (
    factory.toLowerCase() !== index.factory.toLowerCase() ||
    !enabled ||
    !row.exists ||
    !row.enabled ||
    !option ||
    option.quote !== row.quote.toLowerCase() ||
    option.fee !== row.totalFeePips / 10000 ||
    option.seconds !== row.earlyBuyFeeWindow ||
    option.early !== row.earlyBuyFeeStartPips / 10000
  )
    throw Error(
      "Montra's configuration has changed. Select an active configuration and try again.",
    );
  return { factory, fee, configId, row, option };
}
async function metadata(path: string, body: BodyInit, type: string) {
  const res = await fetch(api + path, {
    method: "POST",
    body,
    headers: { "content-type": type },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok)
    throw Error("Montra did not accept the metadata (" + res.status + ").");
  const data = (await res.json()) as { uri?: string };
  if (!data.uri || !/^ipfs:\/\/|^https:\/\//.test(data.uri))
    throw Error("Invalid Montra metadata URI.");
  return data.uri;
}
export async function prepare(
  profile: Draft,
  project: string,
  creator: Address,
) {
  if (!profile.logo) throw Error("Upload a logo for the Montra transaction.");
  const settings = montraSchema.parse(profile.settings?.montra ?? {});
  const { factory, fee, configId, row, option } = await menu(settings.configId);
  const issue = montraIssue(settings, option);
  if (issue) throw Error(issue);
  const planned = montraPayload(settings, profile);
  const firstBuy = BigInt(planned.firstBuyAmount);
  const minOut = BigInt(planned.firstBuyMinOut);
  const value = fee + firstBuy;
  const socials = planned.profile.socials;
  const salt = keccak256(stringToHex("lintas-montra-v1:" + project));
  const predicted = await client.readContract({
    address: factory,
    abi: factoryAbi,
    functionName: "predictTokenAddress",
    args: [creator, salt, configId],
  });
  if (await client.getCode({ address: predicted }))
    throw Error("This project's predicted token address is already in use.");
  const [header, encoded] = profile.logo.split(",");
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  const blob = new Blob([bytes], {
    type: header.slice(5, header.indexOf(";")),
  });
  const img = await metadata("/api/metadata/image", blob, blob.type);
  const uri = await metadata(
    "/api/metadata",
    JSON.stringify({
      name: profile.name.trim(),
      symbol: profile.ticker,
      description: profile.description,
      image: img,
      ...Object.fromEntries(
        Object.entries(socials).filter(([, value]) => value),
      ),
    }),
    "application/json",
  );
  const params = {
    ...planned,
    metadataURI: uri,
    profile: { ...planned.profile, logo: img },
    configId,
    supply: BigInt(planned.supply),
    salt,
    firstBuyAmount: firstBuy,
    firstBuyMinOut: minOut,
    permit: { deadline: 0n, v: 0, r: zeroHash, s: zeroHash },
  };
  const data = encodeFunctionData({
    abi: factoryAbi,
    functionName: "launch",
    args: [params],
  });
  const tx = { account: creator, to: factory, data, value };
  const [gas, unit, balance] = await Promise.all([
    client.estimateGas(tx),
    client.getGasPrice(),
    client.getBalance({ address: creator }),
  ]);
  const maxGas = (gas * 120n) / 100n,
    maxUnit = (unit * 120n) / 100n;
  if (balance < value + maxGas * maxUnit)
    throw Error("The HYPE balance does not cover the launch fee and gas.");
  return {
    factory,
    predicted,
    creator,
    fee: formatEther(fee),
    gasCap: formatEther(maxGas * maxUnit),
    supply: settings.supply,
    pair: option.symbol,
    firstBuy: formatEther(firstBuy),
    minOut: formatEther(minOut),
    totalValue: formatEther(value),
    feeRecipients: params.feeRecipients,
    feeShares: params.feeShares,
    tradingFee: row.totalFeePips / 10000,
    earlyFee: row.earlyBuyFeeStartPips / 10000,
    earlySeconds: row.earlyBuyFeeWindow,
    configId: String(configId),
    expires: Date.now() + 180000,
    tx: {
      from: creator,
      to: factory,
      data,
      value: toHex(value),
      gas: toHex(maxGas),
      gasPrice: toHex(maxUnit),
      chainId: chainHex,
    },
  };
}
export type Quote = Awaited<ReturnType<typeof prepare>>;
export async function verification(quote: Quote, hash: Hex) {
  const receipt = await client
    .getTransactionReceipt({ hash })
    .catch(() => null);
  if (!receipt) return "pending";
  if (
    receipt.from.toLowerCase() !== quote.creator.toLowerCase() ||
    receipt.to?.toLowerCase() !== quote.factory.toLowerCase()
  )
    throw Error("The transaction does not match this project's launch.");
  const original = await client.getTransaction({ hash });
  if (
    original.input !== quote.tx.data ||
    original.value !== BigInt(quote.tx.value)
  )
    throw Error(
      "The transaction parameters differ from the approved configuration.",
    );
  const head = await client.getBlockNumber();
  if (head < receipt.blockNumber + 1n) return "pending";
  const block = await client.getBlock({ blockNumber: receipt.blockNumber });
  if (block.hash !== receipt.blockHash) return "pending";
  if (receipt.status !== "success") return "failed";
  const match = receipt.logs.some((log) => {
    if (log.address.toLowerCase() !== quote.factory.toLowerCase()) return false;
    try {
      const e = decodeEventLog({
        abi: factoryAbi,
        eventName: "TokenLaunched",
        topics: log.topics,
        data: log.data,
      });
      return (
        e.args.token.toLowerCase() === quote.predicted.toLowerCase() &&
        e.args.creator.toLowerCase() === quote.creator.toLowerCase()
      );
    } catch {
      return false;
    }
  });
  if (!match)
    throw Error("The factory's launch evidence does not match this token.");
  try {
    const res = await fetch(
      api + "/api/tokens/" + quote.predicted.toLowerCase(),
      { signal: AbortSignal.timeout(7000) },
    );
    if (res.ok) {
      const d: any = await res.json();
      const t = d.token ?? d;
      if (
        t.address?.toLowerCase() === quote.predicted.toLowerCase() &&
        t.creator?.toLowerCase() === quote.creator.toLowerCase()
      )
        return "listed";
    }
  } catch {
    /* On-chain evidence remains valid when the public index is unavailable. */
  }
  return "issued";
}

export { client as montraPublicClient, registry as montraRegistry };
