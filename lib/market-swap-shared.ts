import {
  encodeFunctionData,
  erc20Abi,
  formatEther,
  formatUnits,
  isAddressEqual,
  parseUnits,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import type { TradePlan } from "./token-market-types";

export type Currency = { address: Address; symbol: string; decimals: number };
export type Call = { to: Address; data: Hex; value: bigint };
export async function currency(
  client: Pick<PublicClient, "readContract">,
  address: Address,
  gasSymbol: string,
) {
  if (isAddressEqual(address, zeroAddress))
    return { address, symbol: gasSymbol, decimals: 18 };
  const [symbol, decimals] = await Promise.all([
    client.readContract({ address, abi: erc20Abi, functionName: "symbol" }),
    client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
  ]);
  if (!symbol.trim() || decimals > 36)
    throw Error("The quote asset uses unsupported units.");
  return { address, symbol: symbol.slice(0, 40), decimals };
}
export function rawAmount(value: string, decimals: number) {
  if (
    !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value) ||
    value.length > 80 ||
    (value.split(".")[1]?.length ?? 0) > decimals
  ) {
    throw Error("Enter a valid amount within this asset’s decimal precision.");
  }
  const amount = parseUnits(value, decimals);
  if (amount <= 0n || amount >= 1n << 128n)
    throw Error("This amount is outside the swap contract’s range.");
  return amount;
}
export function minimum(out: bigint, slippage: number) {
  if (!Number.isInteger(slippage) || slippage < 1 || slippage >= 10000)
    throw Error("Slippage tolerance must be between 0.01% and 99.99%.");
  const result = (out * (10000n - BigInt(slippage))) / 10000n;
  if (!result || out >= 1n << 128n)
    throw Error(
      "The estimated output is too small or exceeds the contract limit.",
    );
  return result;
}
export async function approvalNeeded(
  client: Pick<PublicClient, "readContract">,
  account: Address,
  input: Currency,
  amount: bigint,
  spender: Address,
): Promise<Call | undefined> {
  if (isAddressEqual(input.address, zeroAddress)) return;
  const erc = { address: input.address, abi: erc20Abi } as const;
  const [balance, allowance] = await Promise.all([
    client.readContract({ ...erc, functionName: "balanceOf", args: [account] }),
    client.readContract({
      ...erc,
      functionName: "allowance",
      args: [account, spender],
    }),
  ]);
  if (balance < amount)
    throw Error(
      "Your " + input.symbol + " balance is too low for this amount.",
    );
  if (allowance < amount)
    return {
      to: input.address,
      value: 0n,
      data: encodeFunctionData({
        abi: erc20Abi,
        functionName: "approve",
        args: [spender, amount],
      }),
    };
}
type Final = {
  client: PublicClient;
  chainId: number;
  gasSymbol: string;
  venue: string;
  account: Address;
  input: Currency;
  output: Currency;
  amount: bigint;
  out: bigint;
  minOut: bigint;
  expires: number;
  call: Call;
  approval?: Call;
  fees: string[];
  note?: string;
};
export async function plan(p: Final): Promise<TradePlan> {
  const call = p.approval ?? p.call;
  const [gasEstimate, gasPrice, balance] = await Promise.all([
    p.client.estimateGas({ account: p.account, ...call }).catch(() => {
      throw Error(
        "Transaction simulation failed. Check the gas balance, token allowance, and available liquidity, then refresh the quote.",
      );
    }),
    p.client.getGasPrice(),
    p.client.getBalance({ address: p.account }),
  ]);
  const gas = (gasEstimate * 12n + 9n) / 10n;
  if (balance < call.value + gas * gasPrice)
    throw Error(
      "Your " +
        p.gasSymbol +
        " balance is too low to cover the transaction and gas.",
    );
  return {
    chainId: p.chainId,
    venue: p.venue,
    inputSymbol: p.input.symbol,
    outputSymbol: p.output.symbol,
    inputAmount: formatUnits(p.amount, p.input.decimals),
    expectedOut: formatUnits(p.out, p.output.decimals),
    minOut: formatUnits(p.minOut, p.output.decimals),
    expires: p.expires,
    fees: [
      ...p.fees,
      "Estimated gas for " +
        (p.approval ? "approval" : "swap") +
        " ~" +
        formatEther(gasEstimate * gasPrice) +
        " " +
        p.gasSymbol,
    ],
    note: p.note,
    action: p.approval ? "approve" : "swap",
    tx: {
      from: p.account,
      to: call.to,
      data: call.data,
      value: toHex(call.value),
      gas: toHex(gas),
      chainId: toHex(p.chainId),
    },
  };
}
