import {
  encodeFunctionData,
  getAddress,
  isAddressEqual,
  parseAbi,
  stringToHex,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";
import { chainId, montraRegistry } from "./montra";
import { marketClient, type ReadProvider } from "./market-rpc";
import {
  approvalNeeded,
  currency,
  minimum,
  plan,
  rawAmount,
} from "./market-swap-shared";

// Published signatures and PoolView layout: https://montramarkets.xyz/docs/abis.json
const abi = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "struct PoolConfig { uint24 totalFeePips; uint24 lpFeePips; uint24 protocolFeePips; bool exists; bool quoteIsCurrency0; bool liquiditySealed; bool seeded; bool feeLocked; uint40 earlyBuyFeeUntil; int24 graduationTick; int24 lpLineTick; uint8 stage; uint32 lpCrossedAt; uint16 lpHeldSeconds; uint24 totalFeeMinPips; uint24 totalFeeMaxPips; address liquidityPolicy; int24 seedTickLower; int24 seedTickUpper; uint24 earlyBuyFeeStartPips; uint32 earlyBuyFeeWindow; uint128 seedLiquidity; address recipient; }",
  "struct PoolView { PoolKey key; PoolConfig config; uint160 sqrtPriceX96; int24 tick; uint24 poolLpFee; uint128 activeLiquidity; uint24 totalFee; uint24 lpFee; uint24 protocolFee; uint24 creatorFee; uint256 effectiveTotalFee; uint24 buyFee; uint256 buyEffectiveTotalFee; uint24 coreProtocolFeeZeroForOne; uint24 coreProtocolFeeOneForZero; uint256 pendingCreator; uint256 tab; uint256 harvestableQuote; uint256 harvestableToken; uint256 pendingProtocol; uint256 graduationProgressBps; uint256 lpLineProgressBps; uint256 lpLineHeldSeconds; uint256 lpLineHoldSeconds; }",
  "function tokenView(address token) view returns (PoolView)",
  "function isKnownHook(address hook) view returns (bool)",
  "function get(bytes32 name) view returns (address)",
  "function factory() view returns (address)",
  "function quoteExactIn(PoolKey key,bool zeroForOne,uint128 amountIn) returns (uint256)",
  "struct Swap { PoolKey key; bool zeroForOne; uint128 amountIn; uint128 minAmountOut; address recipient; uint256 deadline; }",
  "function swapExactIn(Swap s) payable returns (uint256)",
]);
const lookup = (client: PublicClient, name: string, blockNumber: bigint) =>
  client.readContract({
    address: montraRegistry,
    abi,
    functionName: "get",
    args: [stringToHex(name, { size: 32 })],
    blockNumber,
  });
async function pool(client: PublicClient, token: Address) {
  const [chain, blockNumber] = await Promise.all([
    client.getChainId(),
    client.getBlockNumber({ cacheTime: 0 }),
  ]);
  if (chain !== chainId)
    throw Error("The RPC returned a chain other than Elysium mainnet.");
  const [router, lens, factory, issuer] = await Promise.all([
    lookup(client, "router", blockNumber),
    lookup(client, "lens", blockNumber),
    lookup(client, "factory", blockNumber),
    client.readContract({
      address: token,
      abi,
      functionName: "factory",
      blockNumber,
    }),
  ]);
  if (
    !isAddressEqual(issuer, factory) ||
    router === zeroAddress ||
    lens === zeroAddress
  )
    throw Error("The Montra registry could not confirm this contract.");
  const view = await client.readContract({
    address: lens,
    abi,
    functionName: "tokenView",
    args: [token],
    blockNumber,
  });
  const known = await client.readContract({
    address: montraRegistry,
    abi,
    functionName: "isKnownHook",
    args: [view.key.hooks],
    blockNumber,
  });
  const tokenInPool = view.config.quoteIsCurrency0
    ? view.key.currency1
    : view.key.currency0;
  if (
    !known ||
    !view.config.exists ||
    !view.config.seeded ||
    !isAddressEqual(tokenInPool, token)
  )
    throw Error("Montra could not verify a pool for this token.");
  const pair = view.config.quoteIsCurrency0
    ? view.key.currency0
    : view.key.currency1;
  return { view, router, pair, blockNumber };
}
export async function montraPair(token: Address) {
  const client = marketClient("montra");
  return currency(client, (await pool(client, token)).pair, "HYPE");
}
export async function quoteMontra(
  token: Address,
  account: Address,
  side: "buy" | "sell",
  value: string,
  slippage: number,
  wallet?: ReadProvider,
) {
  const client = marketClient("montra", wallet);
  const { view, router, pair, blockNumber } = await pool(client, token);
  const [asset, quote] = await Promise.all([
    currency(client, token, "HYPE"),
    currency(client, pair, "HYPE"),
  ]);
  const buy = side === "buy",
    input = buy ? quote : asset,
    output = buy ? asset : quote;
  const amount = rawAmount(value, input.decimals),
    zeroForOne = buy === view.config.quoteIsCurrency0;
  const { result: out } = await client.simulateContract({
    address: router,
    abi,
    functionName: "quoteExactIn",
    args: [view.key, zeroForOne, amount],
    blockNumber,
  });
  const minOut = minimum(out, slippage),
    expires = Date.now() + 60000;
  const data = encodeFunctionData({
    abi,
    functionName: "swapExactIn",
    args: [
      {
        key: view.key,
        zeroForOne,
        amountIn: amount,
        minAmountOut: minOut,
        recipient: getAddress(account),
        deadline: BigInt(Math.floor(expires / 1000)),
      },
    ],
  });
  const approval = await approvalNeeded(client, account, input, amount, router);
  const pips = buy ? view.buyEffectiveTotalFee : view.effectiveTotalFee;
  const coreFee = zeroForOne
    ? view.coreProtocolFeeZeroForOne
    : view.coreProtocolFeeOneForZero;
  return plan({
    client,
    chainId,
    gasSymbol: "HYPE",
    venue: "Montra · Uniswap v4",
    account,
    input,
    output,
    amount,
    out,
    minOut,
    expires,
    call: {
      to: router,
      data,
      value: isAddressEqual(input.address, zeroAddress) ? amount : 0n,
    },
    approval,
    fees: [
      "Pool and hook fee " + Number(pips) / 10000 + "%",
      ...(coreFee ? ["Uniswap protocol fee " + coreFee / 10000 + "%"] : []),
    ],
  });
}
