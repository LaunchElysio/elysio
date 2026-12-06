import {
  encodeFunctionData,
  isAddressEqual,
  parseAbi,
  zeroAddress,
  type Address,
  type PublicClient,
} from "viem";
import { ponsPublicClient as client, ponsChainId } from "./live-pons";
import {
  approvalNeeded,
  currency,
  minimum,
  plan,
  rawAmount,
} from "./market-swap-shared";

// docs.ponsfamily.com/developers/v1-tokens and Uniswap/contracts deployments/4663.md.
const router = "0xCaf681a66D020601342297493863E78C959E5cb2";
const quoter = "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7";
const v3Factory = "0x1f7d7550b1b028f7571e69a784071f0205fd2efa";
const weth = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const abi = parseAbi([
  "function getLaunchedToken(address token) view returns ((address token,address deployer,address pairedToken,address positionManager,uint256 positionId,uint256 dexId,uint256 launchConfigId,uint256 restrictionsEndBlock,uint256 supply,bool isToken0,uint24 poolFee,bool exists,uint256 initialBuyAmount))",
  "function getPool(address tokenA,address tokenB,uint24 fee) view returns(address)",
  "function liquidityPool() view returns(address)",
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns(uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)",
  "function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96) params) payable returns(uint256)",
  "function unwrapWETH9(uint256 amountMinimum,address recipient) payable",
  "function multicall(uint256 deadline,bytes[] calls) payable returns(bytes[])",
]);
export async function legacyPonsQuote(
  factory: Address,
  token: Address,
  account: Address,
  side: "buy" | "sell",
  value: string,
  slippage: number,
  blockNumber: bigint,
) {
  const launch = await client.readContract({
    address: factory,
    abi,
    functionName: "getLaunchedToken",
    args: [token],
    blockNumber,
  });
  if (
    !launch.exists ||
    !isAddressEqual(launch.token, token) ||
    !isAddressEqual(launch.pairedToken, weth)
  )
    throw Error("The Pons V1 factory could not verify this WETH market.");
  const [pool, reported, asset] = await Promise.all([
    client.readContract({
      address: v3Factory,
      abi,
      functionName: "getPool",
      args: [token, weth, launch.poolFee],
      blockNumber,
    }),
    client.readContract({
      address: token,
      abi,
      functionName: "liquidityPool",
      blockNumber,
    }),
    currency(client, token, "ETH"),
  ]);
  if (pool === zeroAddress || !isAddressEqual(pool, reported))
    throw Error("The Pons V1 pool could not be verified.");
  const buy = side === "buy",
    eth = { address: zeroAddress, symbol: "ETH", decimals: 18 },
    input = buy ? eth : asset,
    output = buy ? asset : eth,
    amount = rawAmount(value, input.decimals);
  const tokenIn = buy ? weth : token,
    tokenOut = buy ? token : weth;
  const {
    result: [out],
  } = await client.simulateContract({
    address: quoter,
    abi,
    functionName: "quoteExactInputSingle",
    args: [
      {
        tokenIn,
        tokenOut,
        amountIn: amount,
        fee: launch.poolFee,
        sqrtPriceLimitX96: 0n,
      },
    ],
    blockNumber,
  });
  const expires = Date.now() + 60000,
    minOut = minimum(out, slippage);
  const swap = encodeFunctionData({
    abi,
    functionName: "exactInputSingle",
    args: [
      {
        tokenIn,
        tokenOut,
        fee: launch.poolFee,
        recipient: buy ? account : router,
        amountIn: amount,
        amountOutMinimum: minOut,
        sqrtPriceLimitX96: 0n,
      },
    ],
  });
  const calls = buy
    ? [swap]
    : [
        swap,
        encodeFunctionData({
          abi,
          functionName: "unwrapWETH9",
          args: [minOut, account],
        }),
      ];
  const call = {
    to: router as Address,
    value: buy ? amount : 0n,
    data: encodeFunctionData({
      abi,
      functionName: "multicall",
      args: [BigInt(Math.floor(expires / 1000)), calls],
    }),
  };
  const approval = await approvalNeeded(client, account, input, amount, router);
  return plan({
    client: client as PublicClient,
    chainId: ponsChainId,
    gasSymbol: "ETH",
    venue: "Pons · Uniswap v3",
    account,
    input,
    output,
    amount,
    out,
    minOut,
    expires,
    call,
    approval,
    fees: ["Pool fee " + launch.poolFee / 10000 + "%"],
    note: "The router wraps or unwraps ETH for this WETH pool.",
  });
}
