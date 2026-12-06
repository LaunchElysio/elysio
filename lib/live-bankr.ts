// Bankr owns the signing wallet. This module is called only by the server.
// https://docs.bankr.bot/token-launching/api-reference/deploy-token-launch/
import {
  createPublicClient,
  http,
  getAddress,
  isAddress,
  isAddressEqual,
  zeroHash,
  parseAbiItem,
  parseEventLogs,
  type Address,
  type Hex,
} from "viem";
import { base } from "viem/chains";
import {
  entryPoint07Address,
  entryPoint08Address,
} from "viem/account-abstraction";
import { bankrPayload, type BankrSettings } from "./bankr-settings";
import type { Draft } from "./studio";

const api = "https://api.bankr.bot";
const rpc = createPublicClient({
  chain: base,
  transport: http("https://mainnet.base.org", {
    retryCount: 0,
    timeout: 12000,
  }),
});
const manager = "0x498581ff718922c3f8e6a244956af099b2652b2b";
const weth = "0x4200000000000000000000000000000000000006";
const events = [
  parseAbiItem(
    "event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)",
  ),
  parseAbiItem(
    "event Transfer(address indexed from,address indexed to,uint256 value)",
  ),
  parseAbiItem(
    "event UserOperationEvent(bytes32 indexed userOpHash,address indexed sender,address indexed paymaster,uint256 nonce,bool success,uint256 actualGasCost,uint256 actualGasUsed)",
  ),
] as const;

type Account = BankrSettings["account"];
type Body = Record<string, unknown>;
type Review = {
  body: Body;
  summary: Record<string, string>;
  account: Account;
  keyId: string;
  predicted: Address;
  recipient: Address;
  signer?: Address;
  preparedAt: number;
};
export type BankrPrepared = Review;
export type BankrEvidence = {
  state: "pending" | "failed" | "issued";
  token?: Address;
  evidence?: string;
};
export class BankrNotSubmittedError extends Error {}
const address = (v: unknown): v is Address =>
  typeof v === "string" && isAddress(v, { strict: false });
const hash = (v: unknown): v is Hex =>
  typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v);
function record(v: unknown): Body {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Body)
    : {};
}

function credential(account: Account, key: string) {
  const parts =
    /^bk_(usr|ptr)_([a-zA-Z0-9-]{1,64})_([^\s\x00-\x1F\x7F]{1,400})$/.exec(key);
  const partner = account === "partner";
  if (!parts || (parts[1] === "ptr") !== partner)
    throw new BankrNotSubmittedError(
      "Use a Bankr key for this account type: " +
        (partner ? "partner." : "personal."),
    );
  return { id: parts[2], header: partner ? "X-Partner-Key" : "X-API-Key" };
}
async function bankrFetch(
  path: string,
  init: RequestInit = {},
  timeout = 12000,
) {
  try {
    return await fetch(api + path, {
      ...init,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw Error(
      "Connection to Bankr timed out. Check your launch history before submitting again.",
    );
  }
}
function requestFailure(status: number) {
  const messages: Record<number, string> = {
    400: "Check the parameters, fee recipient and gas balance of the Bankr wallet.",
    401: "The Bankr key is invalid or has expired.",
    403: "Check the Token Launch API permission, wallet eligibility and destination allowlist.",
    409: "The token pair is unavailable or another launch request is in progress.",
    429: "Bankr's quota or rate limit has been reached.",
    503: "The Bankr launch service is currently unavailable.",
  };
  const msg =
    "Bankr (" +
    status +
    "). " +
    (messages[status] ?? "Check your Bankr launch history.");
  // These published client-side failures are known to precede any submission.
  if ([400, 401, 403, 409, 429].includes(status))
    return new BankrNotSubmittedError(msg);
  return Error(msg);
}
async function submit(
  body: Body,
  header: string,
  key: string,
  simulation: boolean,
) {
  const r = await bankrFetch(
    "/token-launches/deploy",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", [header]: key },
      body: JSON.stringify({
        ...body,
        chain: "base",
        provider: "doppler",
        simulateOnly: simulation,
      }),
    },
    simulation ? 30000 : 60000,
  );
  if (!r.ok) throw requestFailure(r.status);
  const result = record(await r.json().catch(() => null));
  if (
    result.success !== true ||
    result.chain !== "base" ||
    result.provider !== "doppler" ||
    !address(result.tokenAddress) ||
    (simulation
      ? r.status !== 200 || result.simulated !== true || Boolean(result.txHash)
      : r.status !== 201 || result.simulated === true || !hash(result.txHash))
  ) {
    throw Error(
      "The Bankr response is missing the expected confirmation. Check your launch history before trying again.",
    );
  }
  return {
    ...result,
    tokenAddress: getAddress(result.tokenAddress),
    txHash: result.txHash as Hex | undefined,
    distribution: record(result.feeDistribution),
  };
}
async function personalSigner(header: string, key: string) {
  const res = await bankrFetch("/wallet/me", { headers: { [header]: key } });
  if (!res.ok) throw requestFailure(res.status);
  const data = record(await res.json());
  const wallet = (Array.isArray(data.wallets) ? data.wallets : [])
    .map(record)
    .find((w) => w.chain === "evm");
  if (!address(wallet?.address))
    throw Error("Bankr did not return a signing wallet address.");
  return getAddress(wallet.address);
}
function logoUrl(value: string) {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BankrNotSubmittedError(
      "Enter a public HTTPS URL for the selected token logo.",
    );
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    value.length > 2048 ||
    !parsed.hostname.includes(".") ||
    parsed.hostname.endsWith(".local") ||
    parsed.hostname.endsWith(".localhost") ||
    /^\d+\.\d+\.\d+\.\d+$/.test(parsed.hostname)
  )
    throw new BankrNotSubmittedError(
      "Bankr needs a public HTTPS URL for the logo image file.",
    );
  return parsed.href;
}
export async function prepareBankr(
  profile: Draft,
  apiKey: string,
  publicLogoUrl: string,
): Promise<Review> {
  const settings = profile.settings.bankr;
  const auth = credential(settings.account, apiKey);
  const { body: plan } = bankrPayload(settings, profile);
  const { image: _pending, simulateOnly: _simulation, ...rest } = plan;
  const body: Body = { ...rest };
  if (profile.logo || publicLogoUrl) body.image = logoUrl(publicLogoUrl);
  const signer =
    settings.account === "personal"
      ? await personalSigner(auth.header, apiKey)
      : undefined;
  const result = await submit(body, auth.header, apiKey, true);
  const recipient = record(result.distribution.creator).address;
  if (!address(recipient))
    throw Error("Bankr did not return a creator fee recipient.");
  if (
    signer &&
    settings.feeDestination === "account" &&
    !isAddressEqual(signer, recipient)
  )
    throw Error("The default fee recipient does not match the Bankr wallet.");
  // Resolve social/ENS identities once. The real call uses the exact reviewed address.
  if (settings.feeDestination === "custom")
    body.feeRecipient = { type: "wallet", value: getAddress(recipient) };
  const summary: Record<string, string> = {
    Launchpad: "Bankr · Doppler on Base (8453)",
    "Signing wallet": signer ?? "Bankr organization deployment wallet",
    Token: profile.name + " (" + profile.ticker + ")",
    Pair: settings.account === "partner" ? "WETH" : settings.quote,
    Vesting:
      settings.account === "personal" && settings.vesting === "default"
        ? "15% over one year with a 30-day cliff"
        : "Entire supply to the pool",
    "Starting valuation":
      settings.account === "personal" && settings.valuation === "degen"
        ? "Degen · USD 2,500"
        : "Bankr standard",
    "Fee asset":
      settings.feeAsset === "quote" ? "Quote asset" : "Both pool assets",
    Gas: "Gas sponsorship depends on the Bankr wallet's eligibility. The API simulation omits a gas limit.",
    "Predicted address": result.tokenAddress,
  };
  for (const [role, value] of Object.entries(result.distribution)) {
    const fee = record(value);
    if (
      !["creator", "protocol", "bankr", "partner", "alt"].includes(role) ||
      !address(fee.address) ||
      typeof fee.bps !== "number" ||
      !Number.isInteger(fee.bps) ||
      fee.bps < 0 ||
      fee.bps > 10000
    )
      throw Error("Bankr's fee distribution could not be verified.");
    summary["Fee " + role] = fee.bps / 100 + "% · " + getAddress(fee.address);
  }
  if (body.image) summary["Submitted logo"] = String(body.image);
  return {
    account: settings.account,
    keyId: auth.id,
    signer,
    predicted: result.tokenAddress,
    recipient: getAddress(recipient),
    preparedAt: Date.now(),
    summary,
    body,
  };
}
export async function deployBankr(
  prepared: Review,
  apiKey: string,
): Promise<{ hash: Hex; token: Address }> {
  const auth = credential(prepared.account, apiKey);
  if (auth.id !== prepared.keyId)
    throw new BankrNotSubmittedError(
      "Use the Bankr key used for the simulation.",
    );
  const actual = await submit(prepared.body, auth.header, apiKey, false);
  return { hash: actual.txHash!, token: actual.tokenAddress };
}
export async function verifyBankr(
  txHash: Hex,
  prepared: Review,
  actualToken?: Address,
): Promise<BankrEvidence> {
  if (!hash(txHash)) throw Error("Invalid Base transaction hash.");
  // actualToken is trusted only from the stored authenticated deployment response.
  const token = actualToken ?? prepared.predicted;
  const lookup = "/token-launches/" + token.toLowerCase();
  const [network, index, receipt] = await Promise.all([
    rpc.getChainId(),
    bankrFetch(lookup),
    rpc.getTransactionReceipt({ hash: txHash }).catch((e) => {
      if (e?.name === "TransactionReceiptNotFoundError") return null;
      throw Error("The Base RPC could not retrieve the receipt.");
    }),
  ]);
  if (network !== 8453)
    throw Error("The RPC returned a different chain ID from Base mainnet.");
  if (!receipt) return { state: "pending" };
  const [safe, block] = await Promise.all([
    rpc.getBlock({ blockTag: "safe" }),
    rpc.getBlock({ blockNumber: receipt.blockNumber }),
  ]);
  if (
    safe.number === null ||
    safe.number < receipt.blockNumber ||
    block.hash !== receipt.blockHash
  )
    return { state: "pending" };
  if (!index.ok && index.status !== 404) throw requestFailure(index.status);
  if (actualToken && receipt.status === "reverted") return { state: "failed" };
  if (index.status === 404) return { state: "pending" };
  const entry = record(record(await index.json()).launch);
  if (entry.status !== "deployed") return { state: "pending" };
  const signer = record(entry.deployer).walletAddress,
    recipient = record(entry.feeRecipient).walletAddress;
  if (
    entry.chain !== "base" ||
    entry.launchType !== "doppler" ||
    !address(entry.tokenAddress) ||
    !isAddressEqual(entry.tokenAddress, token) ||
    !hash(entry.txHash) ||
    entry.txHash.toLowerCase() !== txHash.toLowerCase() ||
    !hash(entry.poolId) ||
    !address(signer) ||
    !address(recipient) ||
    !isAddressEqual(recipient, prepared.recipient) ||
    (prepared.signer && !isAddressEqual(signer, prepared.signer)) ||
    entry.tokenName !== prepared.body.tokenName ||
    entry.tokenSymbol !== prepared.body.tokenSymbol
  ) {
    throw Error("The Bankr launch evidence does not match this project.");
  }
  if (receipt.status !== "success") return { state: "failed" };
  if (block.timestamp < BigInt(Math.floor(prepared.preparedAt / 1000)))
    throw Error("This transaction predates the project's launch review.");
  const minted = receipt.logs.some(
    (log) =>
      isAddressEqual(log.address, token) &&
      log.topics[0] ===
        "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" &&
      log.topics[1] === zeroHash &&
      BigInt(log.data) > 0n,
  );
  const pools = parseEventLogs({
    abi: events,
    eventName: "Initialize",
    logs: receipt.logs,
  });
  const pair =
    typeof prepared.body.pairedTokenAddress === "string" &&
    address(prepared.body.pairedTokenAddress)
      ? prepared.body.pairedTokenAddress
      : weth;
  const pool = pools.some(
    (log) =>
      isAddressEqual(log.address, manager) &&
      log.args.id.toLowerCase() === String(entry.poolId).toLowerCase() &&
      ((isAddressEqual(log.args.currency0, token) &&
        isAddressEqual(log.args.currency1, pair)) ||
        (isAddressEqual(log.args.currency1, token) &&
          isAddressEqual(log.args.currency0, pair))),
  );
  const ops = parseEventLogs({
    abi: events,
    eventName: "UserOperationEvent",
    logs: receipt.logs,
  });
  const signed =
    isAddressEqual(receipt.from, signer) ||
    ops.some(
      (log) =>
        log.args.success &&
        isAddressEqual(log.args.sender, signer) &&
        (isAddressEqual(log.address, entryPoint07Address) ||
          isAddressEqual(log.address, entryPoint08Address)),
    );
  if (!minted || !pool || !signed)
    throw Error(
      "The Base receipt does not confirm the mint, signer and registered Bankr pool.",
    );
  return {
    state: "issued",
    token,
    evidence:
      "The token, transaction hash, creator and pool match Bankr's record. Base confirmed the mint and Initialize event in a safe block." +
      (prepared.body.image && !entry.imageUri
        ? " Bankr has not indexed the logo yet."
        : ""),
  };
}
