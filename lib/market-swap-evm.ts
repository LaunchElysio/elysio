// Build calldata locally from official pool state and the visitor's exact input.
import {
  BaseError,
  ContractFunctionRevertedError,
  parseAbi,
  parseEventLogs,
  parseAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  decodeFunctionData,
  formatUnits,
  formatEther,
  toHex,
  getAddress,
  isAddress,
  isAddressEqual,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { marketClient, type ReadProvider } from "./market-rpc";
import { bankrLaunchRecord } from "./catalog-bankr";
import {
  flapPortal,
  flapDirectPortal,
  flapDirectStateAbi,
  portalAbi,
} from "./flap-abi";
import {
  currency as asset,
  rawAmount as quantity,
  minimum as minimumOutput,
  approvalNeeded,
  type Currency as Asset,
} from "./market-swap-shared";
import type { TradePlan } from "./token-market-types";

export class QuoteReadError extends Error {}
// Distinguish a contract rejection (including insufficient funds) from a service
// failure. Only the latter can be resolved by choosing another read provider.
function rpcUnavailable(error: unknown) {
  let detail = "";
  for (
    let current = error, depth = 0;
    current && typeof current === "object" && depth < 12;
    depth++
  ) {
    const e = current as {
      name?: string;
      message?: string;
      code?: number;
      status?: number;
      cause?: unknown;
    };
    detail +=
      " " +
      (e.name ?? "") +
      " " +
      (e.message ?? "") +
      " " +
      String(e.code ?? "") +
      " " +
      String(e.status ?? "");
    current = e.cause;
  }
  if (
    /reverted|revert reason|insufficient funds|exceeds (the )?balance|intrinsic gas|allowance exceeded/i.test(
      detail,
    )
  )
    return false;
  return /request|rpc|rate.?limit|gateway|fetch|timeout|time.?out|network|socket|failed to connect|no response|unsupported method|service unavailable|blocked|too many|unauthorized|429|403|503/i.test(
    detail,
  );
}
function readFailed(
  error: unknown,
  operation: string,
  unavailable: string,
): never {
  if (rpcUnavailable(error))
    throw new QuoteReadError(
      "The network provider could not " +
        operation +
        ". Try another RPC or your connected wallet.",
    );
  throw Error(unavailable);
}

// Bankr's Base deployments use a Uniswap V4 pool. Addresses are published by Uniswap and Bankr.
const manager = "0x498581ff718922c3f8e6a244956af099b2652b2b";
const router = "0x6fF5693b99212Da76ad316178A184AB56D299b43";
const quoter = "0x0d5e0F971ED27FBfF6c2837bf31316121532048D";
const permit2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const weth = "0x4200000000000000000000000000000000000006";
const poolStruct =
  "struct PoolKey {address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks;}";
const uniAbi = parseAbi([
  poolStruct,
  "struct QuoteInput {PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData;}",
  "function quoteExactInputSingle(QuoteInput params) returns (uint256 amountOut,uint256 gasEstimate)",
  "function execute(bytes commands,bytes[] inputs,uint256 deadline) payable",
  "event Initialize(bytes32 indexed id,address indexed currency0,address indexed currency1,uint24 fee,int24 tickSpacing,address hooks,uint160 sqrtPriceX96,int24 tick)",
]);
const permitAbi = parseAbi([
  "function allowance(address user,address token,address spender) view returns (uint160 amount,uint48 expiration,uint48 nonce)",
  "function approve(address token,address spender,uint160 amount,uint48 expiration)",
]);

type Side = "buy" | "sell";
type Step = {
  action: TradePlan["action"];
  to: Address;
  data: Hex;
  value: bigint;
  note?: string;
};
type RouteQuote = {
  input: Asset;
  output: Asset;
  raw: bigint;
  expected: bigint;
  minimum: bigint;
  step: Step;
  venue: string;
  fees: string[];
};

async function ercApproval(
  rpc: Pick<PublicClient, "readContract">,
  token: Asset,
  account: Address,
  spender: Address,
  raw: bigint,
): Promise<Step | null> {
  const approval = await approvalNeeded(rpc, account, token, raw, spender);
  if (!approval) return null;
  return {
    ...approval,
    action: "approve",
    note:
      "Approve " +
      formatUnits(raw, token.decimals) +
      " " +
      token.symbol +
      " for " +
      spender +
      ". Get a fresh quote after the approval confirms.",
  };
}
async function baseApproval(
  baseRpc: PublicClient,
  input: Asset,
  account: Address,
  raw: bigint,
  deadline: number,
): Promise<Step | null> {
  if (isAddressEqual(input.address, zeroAddress)) return null;
  const tokenApproval = await ercApproval(
    baseRpc,
    input,
    account,
    permit2,
    raw,
  );
  if (tokenApproval) return tokenApproval;
  const [allowed, expiration] = await baseRpc.readContract({
    address: permit2,
    abi: permitAbi,
    functionName: "allowance",
    args: [account, input.address, router],
  });
  if (allowed >= raw && expiration >= deadline) return null;
  // Give the next refreshed quote time to complete without requesting a new permit in a loop.
  const permitExpiry = deadline + 600;
  return {
    action: "approve",
    to: permit2,
    value: 0n,
    data: encodeFunctionData({
      abi: permitAbi,
      functionName: "approve",
      args: [input.address, router, raw, permitExpiry],
    }),
    note:
      "Approve the Universal Router through Permit2 for " +
      formatUnits(raw, input.decimals) +
      " " +
      input.symbol +
      ". Approval expires at " +
      new Date(permitExpiry * 1000).toISOString() +
      ".",
  };
}
async function bankrPool(baseRpc: PublicClient, token: Address) {
  const launch = await bankrLaunchRecord(token, baseRpc).catch(() => {
    throw new QuoteReadError(
      "The Bankr launch index is unavailable. Refresh the quote.",
    );
  });
  if (!launch)
    throw Error(
      "This token's pool could not be verified as a Bankr launch on Base.",
    );
  if (launch.provider === "bankr_v3" || !launch.poolId)
    throw Error("This Bankr pool does not use the Base Uniswap v4 router.");
  if (!launch.info.hash)
    throw new QuoteReadError(
      "The Base node has not returned this Bankr pool's launch event. Refresh or use your wallet connection.",
    );
  const receipt = await baseRpc
    .getTransactionReceipt({ hash: launch.info.hash })
    .catch((e) => {
      if (e?.name === "TransactionReceiptNotFoundError")
        throw new QuoteReadError(
          "This Base node has not returned the Bankr launch receipt. Try another RPC or your connected wallet.",
        );
      return readFailed(
        e,
        "read the Bankr launch receipt on Base",
        "The Bankr launch receipt could not be verified.",
      );
    });
  if (receipt.status !== "success")
    throw Error("The Bankr pool creation transaction was unsuccessful.");
  const event = parseEventLogs({
    abi: uniAbi,
    eventName: "Initialize",
    logs: receipt.logs,
  }).find(
    (log) =>
      isAddressEqual(log.address, manager) &&
      log.args.id.toLowerCase() === launch.poolId?.toLowerCase() &&
      [log.args.currency0, log.args.currency1].some((v) =>
        isAddressEqual(v, token),
      ),
  );
  if (!event)
    throw Error("The Bankr pool does not match the official Initialize event.");
  const { currency0, currency1, fee, tickSpacing, hooks } = event.args;
  return { currency0, currency1, fee, tickSpacing, hooks };
}
const encodeSwapAction = parseAbiParameters([
  poolStruct,
  "struct SwapInput {PoolKey poolKey; bool zeroForOne; uint128 amountIn; uint128 amountOutMinimum; bytes hookData;}",
  "SwapInput",
]);
async function bankrSwap(
  baseRpc: PublicClient,
  token: Address,
  account: Address,
  side: Side,
  amount: string,
  bps: number,
  deadline: number,
): Promise<RouteQuote> {
  const key = await bankrPool(baseRpc, token);
  const quoteAsset = isAddressEqual(key.currency0, token)
    ? key.currency1
    : key.currency0;
  const inputCurrency = side === "buy" ? quoteAsset : token,
    outputCurrency = side === "buy" ? token : quoteAsset;
  const wrap = isAddressEqual(inputCurrency, weth),
    unwrap = isAddressEqual(outputCurrency, weth);
  const [input, output] = await Promise.all([
    asset(baseRpc, wrap ? zeroAddress : inputCurrency, "ETH"),
    asset(baseRpc, unwrap ? zeroAddress : outputCurrency, "ETH"),
  ]);
  const raw = quantity(amount, input.decimals),
    zeroForOne = isAddressEqual(inputCurrency, key.currency0);
  const quote = await baseRpc
    .simulateContract({
      account,
      address: quoter,
      abi: uniAbi,
      functionName: "quoteExactInputSingle",
      args: [{ poolKey: key, zeroForOne, exactAmount: raw, hookData: "0x" }],
      blockTag: "latest",
    })
    .catch((e) =>
      readFailed(
        e,
        "read the Base Uniswap v4 quote",
        "The Uniswap v4 quoter could not quote this amount on the launch pool.",
      ),
    );
  const expected = quote.result[0],
    minimum = minimumOutput(expected, bps);
  const approval = await baseApproval(baseRpc, input, account, raw, deadline);
  const encodedActions = encodeAbiParameters(
    parseAbiParameters("bytes,bytes[]"),
    [
      unwrap ? "0x0b060e" : "0x0b060f",
      [
        encodeAbiParameters(parseAbiParameters("address,uint256,bool"), [
          inputCurrency,
          raw,
          !wrap,
        ]),
        encodeAbiParameters(encodeSwapAction, [
          {
            poolKey: key,
            zeroForOne,
            amountIn: raw,
            amountOutMinimum: minimum,
            hookData: "0x",
          },
        ]),
        unwrap
          ? encodeAbiParameters(parseAbiParameters("address,address,uint256"), [
              outputCurrency,
              router,
              0n,
            ])
          : encodeAbiParameters(parseAbiParameters("address,uint256"), [
              outputCurrency,
              minimum,
            ]),
      ],
    ],
  );
  const commands = wrap ? "0x0b10" : unwrap ? "0x100c" : "0x10";
  const inputs: Hex[] = [encodedActions];
  if (wrap)
    inputs.unshift(
      encodeAbiParameters(parseAbiParameters("address,uint256"), [router, raw]),
    );
  if (unwrap)
    inputs.push(
      encodeAbiParameters(parseAbiParameters("address,uint256"), [
        account,
        minimum,
      ]),
    );
  const step = approval ?? {
    action: "swap",
    to: router,
    value: isAddressEqual(input.address, zeroAddress) ? raw : 0n,
    data: encodeFunctionData({
      abi: uniAbi,
      functionName: "execute",
      args: [commands, inputs, BigInt(deadline)],
    }),
  };
  return {
    input,
    output,
    raw,
    expected,
    minimum,
    step,
    venue: "Bankr · Uniswap v4",
    fees: [
      key.fee === 0x800000
        ? "This pool uses a dynamic fee. The quote includes the Uniswap hook."
        : "Pool LP fee: " +
          key.fee / 10000 +
          "%. The quote includes the Uniswap hook.",
    ],
  };
}
// Official MetaAggregationRouterV2 and AggregationExecutorProxy on BNB Chain.
// https://docs.kyberswap.com/developer-guide/aggregator-api/contracts
const kyberRouter = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5";
const kyberExecutor = "0x8F10B468b06c6FD214B65F87778827F7D113f996";
const kyberNative = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const kyberAbi = parseAbi([
  "struct Description {address srcToken;address dstToken;address[] srcReceivers;uint256[] srcAmounts;address[] feeReceivers;uint256[] feeAmounts;address dstReceiver;uint256 amount;uint256 minReturnAmount;uint256 flags;bytes permit;}",
  "struct Execution {address callTarget;address approveTarget;bytes targetData;Description desc;bytes clientData;}",
  "function swap(Execution execution) payable returns (uint256 returnAmount,uint256 gasUsed)",
]);
type DexSummary = {
  tokenIn: Address;
  tokenOut: Address;
  amountIn: string;
  amountOut: string;
  route?: { exchange: string }[][];
};
type DexRoute = { routeSummary: DexSummary; routerAddress: Address };
type DexTx = {
  data: Hex;
  amountIn: string;
  amountOut: string;
  transactionValue: string;
  routerAddress: Address;
};
async function kyberRequest<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(
    "https://aggregator-api.kyberswap.com/bsc/api/v1/" + path,
    {
      method: body ? "POST" : "GET",
      headers: {
        "x-client-id": "lintas-studio",
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(9500),
    },
  ).catch(() => {
    throw new QuoteReadError(
      "The KyberSwap route service could not be reached. Retry using your wallet connection.",
    );
  });
  if (r.status === 429 || r.status >= 500)
    throw new QuoteReadError(
      "The KyberSwap route service is unavailable (HTTP " +
        r.status +
        "). Refresh the quote.",
    );
  const result = (await r.json().catch(() => null)) as {
    code: number;
    data?: T;
  } | null;
  if (!r.ok || !result || result.code !== 0 || !result.data)
    throw Error(
      "KyberSwap could not find an executable route for this Flap pool.",
    );
  return result.data;
}
async function migratedFlap(
  bscRpc: PublicClient,
  input: Asset,
  output: Asset,
  account: Address,
  raw: bigint,
  bps: number,
  deadline: number,
  taxFee: string,
  directLaunch = false,
): Promise<RouteQuote> {
  const native = isAddressEqual(input.address, zeroAddress);
  const tokenIn = native ? kyberNative : input.address,
    tokenOut = isAddressEqual(output.address, zeroAddress)
      ? kyberNative
      : output.address;
  const query = new URLSearchParams({
    tokenIn,
    tokenOut,
    amountIn: raw.toString(),
    onlySinglePath: "true",
    onlyDirectPools: "true",
  });
  const route = await kyberRequest<DexRoute>("routes?" + query);
  const summary = route.routeSummary;
  if (
    !isAddressEqual(route.routerAddress, kyberRouter) ||
    !isAddressEqual(summary.tokenIn, tokenIn) ||
    !isAddressEqual(summary.tokenOut, tokenOut) ||
    BigInt(summary.amountIn) !== raw
  )
    throw Error("The DEX quote does not match the reviewed route.");
  const built = await kyberRequest<DexTx>("route/build", {
    routeSummary: summary,
    sender: account,
    recipient: account,
    slippageTolerance: bps,
    deadline,
    source: "lintas-studio",
    enableGasEstimation: false,
  });
  if (
    !isAddressEqual(built.routerAddress, kyberRouter) ||
    BigInt(built.transactionValue) !== (native ? raw : 0n) ||
    BigInt(built.amountIn) !== raw
  )
    throw Error("The DEX transaction differs from the original quote.");
  const expected = BigInt(built.amountOut),
    minimum = minimumOutput(expected, bps);
  const {
    args: [{ desc, callTarget, approveTarget }],
  } = decodeFunctionData({ abi: kyberAbi, data: built.data });
  const transfers = desc.srcAmounts.reduce((sum, v) => sum + v, 0n);
  const validTransfers =
    desc.srcAmounts.length === desc.srcReceivers.length &&
    (native ? transfers === 0n : transfers === raw);
  if (
    !isAddressEqual(callTarget, kyberExecutor) ||
    !isAddressEqual(approveTarget, zeroAddress) ||
    !isAddressEqual(desc.srcToken, tokenIn) ||
    !isAddressEqual(desc.dstToken, tokenOut) ||
    !isAddressEqual(desc.dstReceiver, account) ||
    desc.amount !== raw ||
    desc.minReturnAmount < minimum ||
    desc.minReturnAmount > expected ||
    !validTransfers ||
    desc.permit !== "0x" ||
    desc.feeAmounts.length ||
    desc.feeReceivers.length ||
    (desc.flags !== 512n && desc.flags !== 0n)
  )
    throw Error(
      "The DEX call could not verify the assets, recipient, input limit and minimum output.",
    );
  const approval = await ercApproval(bscRpc, input, account, kyberRouter, raw);
  const step = approval ?? {
    action: "swap",
    to: kyberRouter,
    value: native ? raw : 0n,
    data: built.data,
  };
  return {
    input,
    output,
    raw,
    expected,
    minimum: desc.minReturnAmount,
    step,
    venue: directLaunch
      ? "Flap Pool Launch · KyberSwap"
      : "Flap · KyberSwap (migrated pool)",
    fees: [
      taxFee,
      "The DEX quote includes pool fees. Elysio adds no trading fee.",
    ],
  };
}

// PancakeSwap BSC V2. The factory's verified pair must equal the pool reported by the Flap Portal.
const pancakeRouter = "0x10ED43C718714eb63d5aA57B78B54704E256024E" as const;
const pancakeFactory = "0xcA143Ce32Fe78f1f7019d7d551a6402fC5350c73" as const;
const wrappedBnb = "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c" as const;
const pancakeAbi = parseAbi([
  "function getPair(address tokenA,address tokenB) view returns (address pair)",
  "function getAmountsOut(uint256 amountIn,address[] path) view returns (uint256[] amounts)",
  "function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256 amountOutMin,address[] path,address to,uint256 deadline) payable",
  "function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256 amountIn,uint256 amountOutMin,address[] path,address to,uint256 deadline)",
  "function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 amountIn,uint256 amountOutMin,address[] path,address to,uint256 deadline)",
]);
async function flapV2(
  rpc: PublicClient,
  pool: Address,
  input: Asset,
  output: Asset,
  account: Address,
  raw: bigint,
  side: Side,
  bps: number,
  deadline: number,
  tax: bigint | null,
  taxFee: string,
  direct: boolean,
): Promise<RouteQuote | null> {
  if (tax === null || tax >= 10000n || isAddressEqual(pool, zeroAddress))
    return null;
  const nativeIn = isAddressEqual(input.address, zeroAddress),
    nativeOut = isAddressEqual(output.address, zeroAddress);
  const path = [
    nativeIn ? wrappedBnb : input.address,
    nativeOut ? wrappedBnb : output.address,
  ] as const;
  const pair = await rpc.readContract({
    address: pancakeFactory,
    abi: pancakeAbi,
    functionName: "getPair",
    args: path,
  });
  if (!isAddressEqual(pool, pair)) return null;
  // The transfer into the pair is taxed when selling, and the transfer out of the pair is taxed when buying.
  const afterTax = (value: bigint) => value - (value * tax) / 10000n;
  const amounts = await rpc
    .readContract({
      address: pancakeRouter,
      abi: pancakeAbi,
      functionName: "getAmountsOut",
      args: [side === "sell" ? afterTax(raw) : raw, path],
    })
    .catch((e) =>
      readFailed(
        e,
        "quote the PancakeSwap pool",
        "This Flap pool cannot fill the requested amount.",
      ),
    );
  const expected = side === "buy" ? afterTax(amounts[1]) : amounts[1],
    minimum = minimumOutput(expected, bps);
  const args = [minimum, path, account, BigInt(deadline)] as const;
  const data = nativeIn
    ? encodeFunctionData({
        abi: pancakeAbi,
        functionName: "swapExactETHForTokensSupportingFeeOnTransferTokens",
        args,
      })
    : encodeFunctionData({
        abi: pancakeAbi,
        functionName: nativeOut
          ? "swapExactTokensForETHSupportingFeeOnTransferTokens"
          : "swapExactTokensForTokensSupportingFeeOnTransferTokens",
        args: [raw, ...args],
      });
  const approval = await ercApproval(rpc, input, account, pancakeRouter, raw);
  return {
    input,
    output,
    raw,
    expected,
    minimum,
    step: approval ?? {
      action: "swap",
      to: pancakeRouter,
      value: nativeIn ? raw : 0n,
      data,
    },
    venue: direct
      ? "Flap Pool Launch · PancakeSwap V2"
      : "Flap · PancakeSwap V2 (migrated pool)",
    fees: [
      taxFee,
      "The quoted output includes the PancakeSwap pool fee and the token's configured transfer tax.",
    ],
  };
}

async function flapSwap(
  bscRpc: PublicClient,
  token: Address,
  account: Address,
  side: Side,
  amount: string,
  bps: number,
  deadline: number,
): Promise<RouteQuote> {
  const [curve, feeRates] = await Promise.all([
    bscRpc
      .readContract({
        address: flapPortal,
        abi: portalAbi,
        functionName: "getTokenV8Safe",
        args: [token],
      })
      .catch((error: unknown) => {
        const revert =
          error instanceof BaseError
            ? error.walk((e) => e instanceof ContractFunctionRevertedError)
            : undefined;
        if (
          revert instanceof ContractFunctionRevertedError &&
          revert.data?.errorName === "TokenNotFound"
        )
          return null;
        return readFailed(
          error,
          "read the Flap bonding curve",
          "The Flap bonding curve could not verify this token.",
        );
      }),
    bscRpc
      .readContract({
        address: flapPortal,
        abi: portalAbi,
        functionName: "getFeeRate",
      })
      .catch(() => null),
  ]);
  // Pool Launch tokens live on a separate Portal and begin trading on a DEX immediately.
  const direct = curve
    ? null
    : await bscRpc
        .readContract({
          address: flapDirectPortal,
          abi: flapDirectStateAbi,
          functionName: "getLaunchToken",
          args: [token],
        })
        .catch((error: unknown) =>
          readFailed(
            error,
            "read the Flap Pool Launch contract",
            "Flap has no verified trading pool for this token.",
          ),
        );
  const state = curve ?? direct;
  if (
    !state ||
    (state.status !== 1 && state.status !== 4) ||
    (direct &&
      (direct.kind !== 0 || direct.status !== 4 || direct.pool === zeroAddress))
  )
    throw Error("The Flap Portal has not opened trading for this token.");
  const inToken = side === "buy" ? state.quoteTokenAddress : token,
    outToken = side === "buy" ? token : state.quoteTokenAddress;
  const [input, output] = await Promise.all([
    asset(bscRpc, inToken, "BNB"),
    asset(bscRpc, outToken, "BNB"),
  ]);
  const raw = quantity(amount, input.decimals);
  const tax = curve
    ? side === "buy"
      ? curve.buyTaxRate
      : curve.sellTaxRate
    : await bscRpc
        .readContract({
          address: token,
          abi: flapDirectStateAbi,
          functionName: side === "buy" ? "buyTaxRate" : "sellTaxRate",
        })
        .catch(() => null);
  const taxFee =
    tax === null
      ? "The token's transfer tax could not be read."
      : "Token " + side + " tax setting: " + formatUnits(tax, 2) + "%.";
  if (state.status === 4) {
    const v2 = await flapV2(
      bscRpc,
      state.pool,
      input,
      output,
      account,
      raw,
      side,
      bps,
      deadline,
      tax,
      taxFee,
      !!direct,
    );
    if (v2) return v2;
    return migratedFlap(
      bscRpc,
      input,
      output,
      account,
      raw,
      bps,
      deadline,
      taxFee,
      !!direct,
    );
  }
  const params = {
    inputToken: inToken,
    outputToken: outToken,
    inputAmount: raw,
  };
  const q = await bscRpc
    .simulateContract({
      account,
      address: flapPortal,
      abi: portalAbi,
      functionName: "quoteExactInput",
      args: [params],
      blockTag: "latest",
    })
    .catch((e) =>
      readFailed(
        e,
        "read the Flap Portal quote",
        "The Flap Portal could not quote this amount.",
      ),
    );
  const expected = q.result,
    minimum = minimumOutput(expected, bps);
  const approval = await ercApproval(bscRpc, input, account, flapPortal, raw);
  const value = isAddressEqual(inToken, zeroAddress) ? raw : 0n;
  const step = approval ?? {
    action: "swap",
    to: flapPortal,
    value,
    data: encodeFunctionData({
      abi: portalAbi,
      functionName: "swapExactInput",
      args: [{ ...params, minOutputAmount: minimum, permitData: "0x" }],
    }),
    note: "Flap enforces the minimum output. The Portal swap has no on-chain deadline.",
  };
  const fees = [taxFee];
  if (state.status === 1 && feeRates)
    fees.push(
      "Base Portal fee: " +
        formatUnits(feeRates[side === "buy" ? 0 : 1], 2) +
        "% before applicable exemptions.",
    );
  return {
    input,
    output,
    raw,
    expected,
    minimum,
    step,
    venue: "Flap Portal · bonding curve",
    fees,
  };
}
export async function quoteEvm(
  route: "bankr" | "flap",
  token: Address,
  account: Address,
  side: Side,
  amount: string,
  slippageBps: number,
  walletProvider?: ReadProvider,
): Promise<TradePlan> {
  try {
    return await quoteWithClient(
      marketClient(route, walletProvider),
      route,
      token,
      account,
      side,
      amount,
      slippageBps,
    );
  } catch (e) {
    if (e instanceof QuoteReadError) throw e;
    if (rpcUnavailable(e) && e instanceof Error && e.name !== "Error") {
      throw new QuoteReadError(
        "The " +
          (route === "bankr" ? "Base" : "BNB Smart Chain") +
          " provider could not read the pool, token or wallet state. Try another RPC or your connected wallet.",
      );
    }
    throw e;
  }
}
async function quoteWithClient(
  rpc: PublicClient,
  route: "bankr" | "flap",
  token: Address,
  account: Address,
  side: Side,
  amount: string,
  slippageBps: number,
): Promise<TradePlan> {
  if (
    !isAddress(token) ||
    !isAddress(account) ||
    isAddressEqual(account, zeroAddress) ||
    isAddressEqual(token, zeroAddress)
  )
    throw Error("Invalid token or wallet address.");
  if (!Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > 2000)
    throw Error("Use slippage between 0.01% and 20%.");
  const bankr = route === "bankr",
    chainId = bankr ? 8453 : 56;
  const network = await rpc.getChainId().catch(() => {
    throw new QuoteReadError(
      "The " +
        (bankr ? "Base" : "BNB Smart Chain") +
        " provider did not return a chain ID. Try another RPC or your connected wallet.",
    );
  });
  if (network !== chainId)
    throw new QuoteReadError(
      "The connected RPC is on the wrong network. Select " +
        (bankr ? "Base" : "BNB Smart Chain") +
        " in your wallet and refresh the quote.",
    );
  const expires = Date.now() + 60000,
    deadline = Math.floor(expires / 1000);
  const q = bankr
    ? await bankrSwap(rpc, token, account, side, amount, slippageBps, deadline)
    : await flapSwap(rpc, token, account, side, amount, slippageBps, deadline);
  const { step } = q;
  const [balance, gasPrice] = await Promise.all([
    rpc.getBalance({ address: account }),
    rpc.getGasPrice(),
  ]);
  const gasSymbol = bankr ? "ETH" : "BNB";
  if (balance <= step.value)
    throw Error(
      "The " +
        gasSymbol +
        " balance does not cover the transaction value and gas.",
    );
  const units = await rpc
    .estimateGas({
      account,
      to: step.to,
      data: step.data,
      value: step.value,
      blockTag: "latest",
    })
    .catch((e) =>
      readFailed(
        e,
        "estimate swap gas on " + (bankr ? "Base" : "BSC"),
        "The wallet simulation failed. Check the balance, token approval, liquidity and trading permissions.",
      ),
    );
  const gas = (units * 120n + 99n) / 100n;
  if (balance < step.value + gas * gasPrice)
    throw Error(
      "The " + gasSymbol + " balance does not cover the estimated gas.",
    );
  const fees = [
    ...q.fees,
    "Estimated " +
      (step.action === "approve" ? "approval" : "swap") +
      " gas: " +
      formatEther(units * gasPrice) +
      " " +
      gasSymbol +
      (bankr ? " (L2 execution, excluding the L1 data fee)." : "."),
  ];
  return {
    chainId,
    venue: q.venue,
    inputSymbol: q.input.symbol,
    outputSymbol: q.output.symbol,
    inputAmount: formatUnits(q.raw, q.input.decimals),
    expectedOut: formatUnits(q.expected, q.output.decimals),
    minOut: formatUnits(q.minimum, q.output.decimals),
    expires,
    fees,
    action: step.action,
    note: step.note,
    tx: {
      from: getAddress(account),
      to: getAddress(step.to),
      data: step.data,
      value: toHex(step.value),
      chainId: toHex(chainId),
      gas: toHex(gas),
    },
  };
}
