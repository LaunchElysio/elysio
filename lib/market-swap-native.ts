import {
  encodeAbiParameters,
  encodeFunctionData,
  formatUnits,
  isAddressEqual,
  keccak256,
  parseAbi,
  parseAbiParameters,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";
import {
  ponsChainId,
  ponsFactory,
  ponsLaunchAbi,
  ponsPublicClient as client,
} from "./live-pons";
import {
  approvalNeeded,
  currency,
  minimum,
  plan,
  rawAmount,
  type Call,
} from "./market-swap-shared";
import { montraPair, quoteMontra } from "./market-swap-montra";
import { ponsDeployment } from "./catalog-pons";
import { legacyPonsQuote } from "./market-swap-pons-v1";
import type { TradePlan } from "./token-market-types";

// https://docs.ponsfamily.com/developers/contracts
const router = "0x8876789976dEcBfCbBbe364623C63652db8C0904";
const quoter = "0xe202BB8dd524eE9C5E679e5B5809f7A373a982Ef";
const permit2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const abi = parseAbi([
  "function readyToGraduate() view returns (bool)",
  "function getReserves() view returns (uint256 quoteReserve,uint256 tokenReserve)",
  "function sellableTokens() view returns (uint256)",
  "function feeBps() view returns (uint256)",
  "function creatorTaxBps() view returns (uint256)",
  "function currentSnipeTaxBps(address recipient) view returns (uint256)",
  "function buy(uint256 quoteIn,uint256 minTokensOut,address recipient) payable returns (uint256)",
  "function sell(uint256 tokensIn,uint256 minQuoteOut,address recipient) returns (uint256)",
  "function hookOf(address token) view returns (address)",
  "function currentSnipeTaxBps(bytes32 poolId,bool zeroForOne) view returns (uint256)",
  "function launches(bytes32 poolId) view returns (bool registered,bool memecoinIsCurrency0,address memecoin,address quoteToken,address creator,address buybackCreatorRecipient,uint16 creatorTaxBps,uint16 protocolFeeShareBps,uint16 buybackBurnBps,uint16 hookFeeBps,uint16 maxInternalPriceImpactBps,bool buybackEnabled,uint64 buybackVestingSeconds)",
  "function memeHook() view returns (address)",
  "struct FeePolicy { address protocolFeeRecipient; uint16 protocolFeeShareBps; uint16 buybackBurnBps; uint16 hookFeeBps; uint16 maxInternalPriceImpactBps; }",
  "function getLaunchFeePolicy(address token) view returns (FeePolicy)",
  "struct Key {address currency0;address currency1;uint24 fee;int24 tickSpacing;address hooks;}",
  "struct Quote {Key poolKey;bool zeroForOne;uint128 exactAmount;bytes hookData;}",
  "function quoteExactInputSingle(Quote params) returns (uint256 amountOut,uint256 gasEstimate)",
  "function execute(bytes commands,bytes[] inputs,uint256 deadline) payable",
  "function allowance(address owner,address token,address spender) view returns (uint160 amount,uint48 expiration,uint48 nonce)",
  "function approve(address token,address spender,uint160 amount,uint48 expiration)",
]);
async function ponsRecord(token: Address) {
  const [chain, blockNumber] = await Promise.all([
    client.getChainId(),
    client.getBlockNumber({ cacheTime: 0 }),
  ]);
  if (chain !== ponsChainId)
    throw Error("The RPC returned a chain other than Robinhood mainnet.");
  const getLaunch = (factory: Address) =>
    client.readContract({
      address: factory,
      abi: ponsLaunchAbi,
      functionName: "getLaunchedToken",
      args: [token],
      blockNumber,
    });
  // Keep the current factory usable even during an indexer outage.
  const direct = await getLaunch(ponsFactory).catch(() => null);
  if (
    direct?.exists &&
    isAddressEqual(direct.token, token) &&
    direct.curve !== zeroAddress
  )
    return {
      version: "v2" as const,
      factory: ponsFactory as Address,
      launch: direct,
      blockNumber,
    };
  const deployment = await ponsDeployment(token);
  if (!deployment) throw Error("Pons could not verify the launch factory.");
  if (deployment.version === "v1")
    return { version: "v1" as const, factory: deployment.factory, blockNumber };
  const launch = await getLaunch(deployment.factory);
  if (
    !launch.exists ||
    !isAddressEqual(launch.token, token) ||
    (deployment.version === "v2" && launch.curve === zeroAddress)
  )
    throw Error("The Pons factory could not verify this token.");
  return { ...deployment, version: deployment.version, launch, blockNumber };
}
export async function nativePair(route: "montra" | "pons", token: Address) {
  if (route === "montra") return montraPair(token);
  const record = await ponsRecord(token);
  return currency(
    client,
    record.version === "v1" ? zeroAddress : record.launch.pairToken,
    "ETH",
  );
}
async function ponsCurve(
  curve: Address,
  account: Address,
  buy: boolean,
  amount: bigint,
  blockNumber: bigint,
  hasOpeningTax: boolean,
) {
  const context = { address: curve, abi, blockNumber } as const;
  const [reserves, available, closed, baseTax, creatorTax, rawOpeningTax] =
    await Promise.all([
      client.readContract({ ...context, functionName: "getReserves" }),
      client.readContract({ ...context, functionName: "sellableTokens" }),
      client.readContract({ ...context, functionName: "readyToGraduate" }),
      client.readContract({ ...context, functionName: "feeBps" }),
      client.readContract({ ...context, functionName: "creatorTaxBps" }),
      buy && hasOpeningTax
        ? client.readContract({
            ...context,
            functionName: "currentSnipeTaxBps",
            args: [account],
          })
        : 0n,
    ]);
  if (closed || !available)
    throw Error(
      "The Pons curve is closed. Trading resumes once the Uniswap v4 pool is ready.",
    );
  const [q, t] = reserves,
    unit = 10000n;
  const cap = unit - baseTax - creatorTax - 100n,
    opening = rawOpeningTax > cap ? cap : rawOpeningTax;
  const fees = (v: bigint) =>
    (v * baseTax) / unit + (v * creatorTax) / unit + (v * opening) / unit;
  const gross = (amount * q) / (t + amount);
  const net = amount - fees(amount);
  const uncapped = buy ? (net * t) / (q + net) : gross - fees(gross);
  // In a partial buy the curve scales minTokensOut by actual spend. Use an
  // order within remaining depth so the displayed minimum protects the full quote.
  if (buy && uncapped > available) {
    const netAtEdge = (available * q) / (t - available) + 1n;
    const feeDenominator = unit - baseTax - creatorTax - opening;
    const grossAtEdge =
      (netAtEdge * unit + feeDenominator - 1n) / feeDenominator;
    return {
      out: available,
      baseTax,
      creatorTax,
      opening,
      maxSpend: grossAtEdge,
    };
  }
  return { out: uncapped, baseTax, creatorTax, opening, maxSpend: null };
}
const v4SwapParams = parseAbiParameters(
  "((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,bool zeroForOne,uint128 amountIn,uint128 amountOutMinimum,uint256 minHopPriceX36,bytes hookData)",
);
const settlement = parseAbiParameters("address,uint256");
type Key = {
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  hooks: Address;
};
function v4Call(
  key: Key,
  zeroForOne: boolean,
  amount: bigint,
  minOut: bigint,
  deadline: bigint,
): Call {
  const input = zeroForOne ? key.currency0 : key.currency1,
    output = zeroForOne ? key.currency1 : key.currency0;
  const native = isAddressEqual(input, zeroAddress);
  const actions = encodeAbiParameters(parseAbiParameters("bytes,bytes[]"), [
    "0x060c0f",
    [
      encodeAbiParameters(v4SwapParams, [
        {
          poolKey: key,
          zeroForOne,
          amountIn: amount,
          amountOutMinimum: minOut,
          minHopPriceX36: 0n,
          hookData: "0x",
        },
      ]),
      encodeAbiParameters(settlement, [input, amount]),
      encodeAbiParameters(settlement, [output, minOut]),
    ],
  ]);
  const inputs = [actions];
  if (native)
    inputs.push(
      encodeAbiParameters(parseAbiParameters("address,address,uint256"), [
        zeroAddress,
        "0x0000000000000000000000000000000000000001",
        0n,
      ]),
    );
  return {
    to: router,
    value: native ? amount : 0n,
    data: encodeFunctionData({
      abi,
      functionName: "execute",
      args: [native ? "0x1004" : "0x10", inputs, deadline],
    }),
  };
}
async function permitApproval(
  account: Address,
  token: Address,
  amount: bigint,
  deadline: number,
): Promise<Call | undefined> {
  const [allowed, expiration] = await client.readContract({
    address: permit2,
    abi,
    functionName: "allowance",
    args: [account, token, router],
  });
  if (allowed >= amount && expiration >= deadline) return;
  return {
    to: permit2,
    value: 0n,
    data: encodeFunctionData({
      abi,
      functionName: "approve",
      args: [token, router, amount, deadline + 900],
    }),
  };
}
export async function quoteNative(
  route: "montra" | "pons",
  token: Address,
  account: Address,
  side: "buy" | "sell",
  value: string,
  slippage: number,
): Promise<TradePlan> {
  if (
    isAddressEqual(account, zeroAddress) ||
    isAddressEqual(token, zeroAddress)
  )
    throw Error("Enter valid wallet and token addresses.");
  if (route === "montra")
    return quoteMontra(token, account, side, value, slippage);
  const record = await ponsRecord(token);
  if (record.version === "v1")
    return legacyPonsQuote(
      record.factory,
      token,
      account,
      side,
      value,
      slippage,
      record.blockNumber,
    );
  const { launch, blockNumber, factory, version } = record;
  const buy = side === "buy",
    graduated = version === "v3" || launch.phase === 2;
  if (launch.phase !== 0 && !graduated)
    throw Error(
      "Pons is migrating liquidity. Request a new quote once the pool is ready.",
    );
  const [asset, quote] = await Promise.all([
    currency(client, token, "ETH"),
    currency(client, launch.pairToken, "ETH"),
  ]);
  const input = buy ? quote : asset,
    output = buy ? asset : quote,
    amount = rawAmount(value, input.decimals);
  const expires = Date.now() + 60000,
    deadline = Math.floor(expires / 1000);
  const common = {
    client: client as PublicClient,
    chainId: ponsChainId,
    gasSymbol: "ETH",
    account,
    input,
    output,
    amount,
    expires,
  };
  if (!graduated) {
    const pricing = await ponsCurve(
      launch.curve,
      account,
      buy,
      amount,
      blockNumber,
      isAddressEqual(factory, ponsFactory),
    );
    if (pricing.maxSpend !== null)
      throw Error(
        "This amount exceeds the remaining curve depth. Enter less than " +
          formatUnits(pricing.maxSpend, input.decimals) +
          " " +
          input.symbol +
          ".",
      );
    const minOut = minimum(pricing.out, slippage);
    const args = [amount, minOut, account] as const;
    const call = {
      to: launch.curve,
      value: isAddressEqual(input.address, zeroAddress) ? amount : 0n,
      data: encodeFunctionData({
        abi,
        functionName: buy ? "buy" : "sell",
        args,
      }),
    };
    const approval = await approvalNeeded(
      client,
      account,
      input,
      amount,
      launch.curve,
    );
    return plan({
      ...common,
      venue: "Pons · bonding curve",
      out: pricing.out,
      minOut,
      call,
      approval,
      fees: [
        "Curve fee " + Number(pricing.baseTax) / 100 + "%",
        "Creator tax " + Number(pricing.creatorTax) / 100 + "%",
        ...(pricing.opening
          ? ["Opening tax " + Number(pricing.opening) / 100 + "%"]
          : []),
      ],
      note: buy
        ? "Near the end of the curve, Pons can fill part of a buy, refund the unused input, and scale the minimum output to match the fill."
        : undefined,
    });
  }
  const hook =
    version === "v3"
      ? await client.readContract({
          address: factory,
          abi,
          functionName: "hookOf",
          args: [token],
          blockNumber,
        })
      : await client.readContract({
          address: factory,
          abi,
          functionName: "memeHook",
          blockNumber,
        });
  const tokenFirst = BigInt(token) < BigInt(launch.pairToken);
  const key = {
    currency0: tokenFirst ? token : launch.pairToken,
    currency1: tokenFirst ? launch.pairToken : token,
    fee: launch.poolFee,
    tickSpacing: launch.tickSpacing,
    hooks: hook,
  };
  const zeroForOne = isAddressEqual(input.address, key.currency0);
  const fees: string[] = [];
  if (version === "v3") {
    const poolId = keccak256(
      encodeAbiParameters(
        parseAbiParameters("address,address,uint24,int24,address"),
        [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
      ),
    );
    const [policy, opening] = await Promise.all([
      client.readContract({
        address: hook,
        abi,
        functionName: "launches",
        args: [poolId],
        blockNumber,
      }),
      client.readContract({
        address: hook,
        abi,
        functionName: "currentSnipeTaxBps",
        args: [poolId, zeroForOne],
        blockNumber,
      }),
    ]);
    if (
      !policy[0] ||
      !isAddressEqual(policy[2], token) ||
      !isAddressEqual(policy[3], launch.pairToken)
    )
      throw Error("The Pons V3 hook could not verify this market.");
    fees.push(
      "Hook fee " + policy[9] / 100 + "%",
      "Creator tax " + policy[6] / 100 + "%",
    );
    if (opening) fees.push("Opening tax " + Number(opening) / 100 + "%");
  } else {
    const policy = await client.readContract({
      address: factory,
      abi,
      functionName: "getLaunchFeePolicy",
      args: [token],
      blockNumber,
    });
    fees.push(
      "Hook fee " + policy.hookFeeBps / 100 + "%",
      "Creator tax " + launch.creatorTaxBps / 100 + "%",
    );
  }
  if (launch.poolFee) fees.push("LP fee " + launch.poolFee / 10000 + "%");
  const {
    result: [out],
  } = await client.simulateContract({
    address: quoter,
    abi,
    functionName: "quoteExactInputSingle",
    args: [{ poolKey: key, zeroForOne, exactAmount: amount, hookData: "0x" }],
    blockNumber,
  });
  const minOut = minimum(out, slippage),
    call = v4Call(key, zeroForOne, amount, minOut, BigInt(deadline));
  let approval = await approvalNeeded(client, account, input, amount, permit2);
  if (!approval && !isAddressEqual(input.address, zeroAddress))
    approval = await permitApproval(account, input.address, amount, deadline);
  return plan({
    ...common,
    venue: "Pons · Uniswap v4",
    out,
    minOut,
    call,
    approval,
    fees,
    note: approval
      ? "This allowance covers the quoted amount. Request a new quote when approval confirms."
      : undefined,
  });
}
