import {
  createPublicClient,
  decodeFunctionResult,
  encodeFunctionData,
  erc20Abi,
  fallback,
  formatEther,
  formatUnits,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  keccak256,
  parseAbi,
  parseEventLogs,
  parseUnits,
  stringToHex,
  toHex,
  TransactionReceiptNotFoundError,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import type { Draft } from "./studio";
import { ponsPayload } from "./pons-settings";

// https://docs.ponsfamily.com/developers/contracts and /developers/launching
export const ponsChainId = 4663;
export const ponsRpc = "https://rpc.mainnet.chain.robinhood.com";
export const ponsFactory = "0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e";
export const ponsRouter = "0xe33E9E479dF8802cb0866d5d05258bEc4cF62948";
const client = createPublicClient({
  transport: fallback(
    [
      http("https://robinhood.drpc.org", { timeout: 6500, retryCount: 0 }),
      http("https://robinhood-rpc.publicnode.com", {
        timeout: 6500,
        retryCount: 0,
      }),
      http(ponsRpc, { timeout: 6500, retryCount: 0 }),
    ],
    { retryCount: 0 },
  ),
});

const abi = parseAbi([
  "struct Socials { string twitter; string telegram; string discord; string website; string farcaster; }",
  "struct TokenParams { string name; string symbol; string logo; string description; Socials socials; address creatorFeeRecipient; uint16 creatorTaxBps; bool buybackEnabled; bytes32 expectedEconomics; bytes32 salt; }",
  "struct LaunchConfig { uint256 supply; uint256 curveFeeBps; uint256 phantomQuote; uint256 graduationThreshold; uint24 poolFee; int24 tickSpacing; bool enabled; }",
  "struct LaunchedToken { address token; address curve; address deployer; address creatorFeeRecipient; address pairToken; uint256 graduationThreshold; uint24 poolFee; int24 tickSpacing; uint16 creatorTaxBps; bool buybackEnabled; uint8 phase; uint256 sweptQuote; uint256 sweptTokens; uint256 sweptAt; bool exists; }",
  "function canLaunch(address launcher) view returns (bool)",
  "function launchFee() view returns (uint256)",
  "function maxCreatorTaxBps() view returns (uint16)",
  "function getLaunchConfig(uint256 id) view returns (LaunchConfig)",
  "function previewLaunchEconomics(uint256 launchConfigId,address pairToken) view returns (bytes32)",
  "function approvedPairTokens(address pairToken) view returns (bool)",
  "function pairTokenEconomics(address pairToken) view returns (uint256 phantomQuote,uint256 graduationThreshold,uint8 decimals)",
  "function launchToken(TokenParams params,uint256 launchConfigId,address pairToken) payable returns (address token,address curve)",
  "function launchAndBuy(TokenParams params,uint256 launchConfigId,address pairToken,uint256 quoteIn,uint256 minTokensOut,address recipient,address[] snipeTaxExemptions) payable returns (address token,address curve,uint256 tokensOut)",
  "function getLaunchedToken(address token) view returns (LaunchedToken)",
  "event TokenLaunched(address indexed token,address indexed curve,address indexed deployer,address pairToken,uint256 launchConfigId,uint256 graduationThreshold)",
]);
type WalletTransaction = {
  from: Address;
  to: Address;
  data: Hex;
  value: Hex;
  gas: Hex;
  chainId: Hex;
};
type PonsQuote = {
  tx: WalletTransaction;
  summary: Record<string, string>;
  predicted: Address;
};
type Expected = {
  tx: { from: string; to: string; data: string; value: string };
  predicted?: string;
};
type Verification = {
  state: "pending" | "failed" | "issued";
  token?: Address;
  evidence?: string;
};

export class PonsAllowanceRequired extends Error {
  constructor(
    message: string,
    readonly approval: WalletTransaction,
  ) {
    super(message);
  }
}

function checkLogo(input: string, required: boolean) {
  if (!input) {
    if (required)
      throw Error(
        "Enter the draft logo's public HTTPS or IPFS URL. Pons stores the image URL in the token contract.",
      );
    return "";
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw Error("Invalid Pons logo URL.");
  }
  if (
    !["https:", "ipfs:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    new TextEncoder().encode(input).length > 512
  )
    throw Error(
      "Use a public HTTPS or IPFS logo URL of up to 512 bytes without credentials.",
    );
  return input;
}

export async function preparePons(
  profile: Draft,
  project: string,
  creator: Address,
  publicLogoUrl = "",
): Promise<PonsQuote> {
  const s = profile.settings.pons,
    plan = ponsPayload(s, profile);
  if (
    !project ||
    !isAddress(creator) ||
    isAddressEqual(creator, zeroAddress) ||
    !profile.name.trim() ||
    !profile.ticker.trim()
  )
    throw Error("Provide a draft, token name, ticker and creator wallet.");
  const logo = checkLogo(publicLogoUrl.trim(), Boolean(profile.logo));
  const pairToken = getAddress(plan.args.pairToken);
  const native = isAddressEqual(pairToken, zeroAddress),
    withBuy = s.buyMode === "on";
  const to: Address = withBuy ? ponsRouter : ponsFactory;
  const configId = BigInt(plan.args.launchConfigId);
  const context = { address: ponsFactory, abi } as const;
  const [chain, allowed, fee, config, terms, maxTax, price, balance] =
    await Promise.all([
      client.getChainId(),
      client.readContract({
        ...context,
        functionName: "canLaunch",
        args: [creator],
      }),
      client.readContract({ ...context, functionName: "launchFee" }),
      client.readContract({
        ...context,
        functionName: "getLaunchConfig",
        args: [configId],
      }),
      client.readContract({
        ...context,
        functionName: "previewLaunchEconomics",
        args: [configId, pairToken],
      }),
      client.readContract({ ...context, functionName: "maxCreatorTaxBps" }),
      client.getGasPrice(),
      client.getBalance({ address: creator }),
    ]);
  if (chain !== ponsChainId || !allowed || !config.enabled)
    throw Error(
      "The network, wallet permission or Pons launch configuration is inactive.",
    );
  if (plan.args.params.creatorTaxBps > maxTax)
    throw Error("The creator tax exceeds the current Pons limit.");
  let decimals = 18,
    threshold = config.graduationThreshold;
  // Native economics are stored on the config. The pair registry returns zeros for ETH.
  if (!native) {
    const [approved, pair] = await Promise.all([
      client.readContract({
        ...context,
        functionName: "approvedPairTokens",
        args: [pairToken],
      }),
      client.readContract({
        ...context,
        functionName: "pairTokenEconomics",
        args: [pairToken],
      }),
    ]);
    if (!approved || !pair[0] || !pair[1])
      throw Error("The quote asset is inactive in the Pons V2 factory.");
    decimals = pair[2];
    threshold = pair[1];
  }
  const quoteIn = withBuy ? parseUnits(s.openingAmount, decimals) : 0n;
  if (withBuy && quoteIn !== BigInt(plan.args.quoteIn!))
    throw Error(
      "The quote asset's decimals changed. Refresh the asset and check the amount again.",
    );
  const value = fee + (native ? quoteIn : 0n);
  if (balance < value)
    throw Error(
      "The ETH balance on Robinhood Chain does not cover the launch fee and opening buy.",
    );
  if (withBuy && !native) {
    const [holding, allowance] = await Promise.all([
      client.readContract({
        abi: erc20Abi,
        address: pairToken,
        functionName: "balanceOf",
        args: [creator],
      }),
      client.readContract({
        abi: erc20Abi,
        address: pairToken,
        functionName: "allowance",
        args: [creator, ponsRouter],
      }),
    ]);
    if (holding < quoteIn)
      throw Error(
        "The " + s.quote + " balance does not cover the opening Pons buy.",
      );
    if (allowance < quoteIn) {
      const data = encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [ponsRouter, quoteIn],
      });
      const gas = await client.estimateGas({
        account: creator,
        to: pairToken,
        data,
      });
      throw new PonsAllowanceRequired(
        "The opening buy requires a separate approval of " +
          s.openingAmount +
          " " +
          s.quote +
          " on contract " +
          pairToken +
          " for the Pons router " +
          ponsRouter +
          ". Prepare the launch again after the approval confirms.",
        {
          from: creator,
          to: pairToken,
          data,
          gas: toHex((gas * 12n) / 10n),
          value: "0x0",
          chainId: toHex(ponsChainId),
        },
      );
    }
  }
  const params = {
    ...plan.args.params,
    logo,
    creatorFeeRecipient:
      s.feeDestination === "wallet"
        ? getAddress(s.feeWallet)
        : withBuy
          ? creator
          : zeroAddress,
    expectedEconomics: terms,
    salt: keccak256(stringToHex("lintas-pons-v2:" + project)),
  };
  const minOut = withBuy ? BigInt(plan.args.minTokensOut!) : 0n;
  const data = withBuy
    ? encodeFunctionData({
        abi,
        functionName: "launchAndBuy",
        args: [params, configId, pairToken, quoteIn, minOut, creator, []],
      })
    : encodeFunctionData({
        abi,
        functionName: "launchToken",
        args: [params, configId, pairToken],
      });
  const call = { account: creator, to, data, value };
  const [simulation, gas] = await Promise.all([
    client.call(call),
    client.estimateGas(call),
  ]);
  if (!simulation.data)
    throw Error(
      "The Pons factory did not return a token address in the simulation.",
    );
  const result = withBuy
    ? decodeFunctionResult({
        abi,
        functionName: "launchAndBuy",
        data: simulation.data,
      })
    : decodeFunctionResult({
        abi,
        functionName: "launchToken",
        data: simulation.data,
      });
  const [predicted, curve] = result;
  if (
    isAddressEqual(predicted, zeroAddress) ||
    isAddressEqual(curve, zeroAddress)
  )
    throw Error("Invalid Pons simulation result.");
  const cap = (gas * 12n) / 10n;
  if (balance < value + cap * price)
    throw Error(
      "The ETH balance does not cover the launch fee and estimated gas on Robinhood Chain.",
    );
  const summary: Record<string, string> = {
    Token: profile.name + " · " + profile.ticker,
    Protocol: "Pons V2 · Robinhood Chain (4663)",
    "Official factory": ponsFactory,
    "Transaction destination": to,
    "Launch fee": formatEther(fee) + " ETH",
    "Quote asset": s.quote,
    "Graduation threshold": formatUnits(threshold, decimals) + " " + s.quote,
    Supply: formatUnits(config.supply, 18),
    "Creator tax": s.creatorTax + "%",
    "Fee recipient": s.feeDestination === "wallet" ? s.feeWallet : creator,
    Buyback: s.buyback === "on" ? "Enabled" : "Disabled",
    "Opening buy": formatUnits(quoteIn, decimals) + " " + s.quote,
    "Amount sent": formatEther(value) + " ETH",
    "Estimated gas": formatEther(cap * price) + " ETH",
    "Simulated token address": predicted,
    "Token logo": logo || "No logo",
  };
  if (s.feeDestination === "holders")
    summary["Holder distribution · activation pending"] =
      "The creator wallet receives fees at launch. Open the token on Pons with this wallet, choose Share fees with holders and confirm two transactions. Activation permanently redirects all creator fees and creator tax to holders.";
  if (withBuy)
    summary["Minimum tokens received"] =
      formatUnits(minOut, 18) + " " + profile.ticker;
  return {
    tx: {
      from: creator,
      to,
      data,
      value: toHex(value),
      chainId: toHex(ponsChainId),
      gas: toHex(cap),
    },
    summary,
    predicted,
  };
}

/** Require a receipt in a finalized L2 block and a token record from the exact Pons factory. */
export async function verifyPons(
  txHash: Hex,
  quote: Expected,
): Promise<Verification> {
  const expected = quote.tx;
  if ((await client.getChainId()) !== ponsChainId)
    throw Error(
      "The RPC is connected to a different network from Robinhood Chain.",
    );
  const receipt = await client
    .getTransactionReceipt({ hash: txHash })
    .catch((e: unknown) => {
      if (e instanceof TransactionReceiptNotFoundError) return null;
      throw e;
    });
  if (!receipt) return { state: "pending" };
  const actual = await client.getTransaction({ hash: txHash });
  if (
    !receipt.to ||
    !actual.to ||
    ![ponsFactory.toLowerCase(), ponsRouter.toLowerCase()].includes(
      receipt.to.toLowerCase(),
    ) ||
    receipt.to.toLowerCase() !== expected.to.toLowerCase() ||
    actual.to.toLowerCase() !== expected.to.toLowerCase() ||
    receipt.from.toLowerCase() !== expected.from.toLowerCase() ||
    actual.from.toLowerCase() !== expected.from.toLowerCase() ||
    actual.input.toLowerCase() !== expected.data.toLowerCase() ||
    actual.value !== BigInt(expected.value)
  )
    throw Error(
      "The transaction hash does not match the wallet, Pons destination, value or launch data.",
    );
  const finalized = await client.getBlock({ blockTag: "finalized" });
  if (finalized.number === null || finalized.number < receipt.blockNumber)
    return { state: "pending" };
  const block = await client.getBlock({ blockNumber: receipt.blockNumber });
  if (block.hash !== receipt.blockHash) return { state: "pending" };
  if (receipt.status === "reverted") return { state: "failed" };
  const logs = parseEventLogs({
    abi,
    eventName: "TokenLaunched",
    logs: receipt.logs.filter((l) => isAddressEqual(l.address, ponsFactory)),
  });
  const match = logs.filter(
    (l) =>
      l.args.deployer.toLowerCase() === expected.from.toLowerCase() &&
      (!quote.predicted ||
        l.args.token.toLowerCase() === quote.predicted.toLowerCase()),
  );
  if (match.length !== 1)
    throw Error(
      "A matching TokenLaunched event has not been found in the official Pons factory.",
    );
  const { token, curve, deployer, pairToken } = match[0].args;
  const record = await client.readContract({
    address: ponsFactory,
    abi,
    functionName: "getLaunchedToken",
    args: [token],
  });
  if (
    !record.exists ||
    !isAddressEqual(record.token, token) ||
    !isAddressEqual(record.curve, curve) ||
    !isAddressEqual(record.deployer, deployer) ||
    !isAddressEqual(record.pairToken, pairToken)
  )
    throw Error("The Pons factory record does not match the launch event.");
  return {
    state: "issued",
    token,
    evidence:
      "TokenLaunched · " +
      ponsFactory +
      " · block " +
      receipt.blockNumber +
      " · getLaunchedToken.exists",
  };
}

export { client as ponsPublicClient, abi as ponsLaunchAbi };
