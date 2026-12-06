import {
  concatHex,
  createPublicClient,
  http,
  toHex,
  type Address,
  type Hex,
} from "viem";
import type { Provider } from "../browser-wallet";
import {
  firstAccount,
  walletCall,
  WalletPermissionError,
} from "./wallet-access";
import { factoryAbi, bytecode } from "./artifact";
import {
  chainReader,
  elysium,
  hyperEvm,
  salt,
  deployer,
  factory,
  installed,
  type Action,
} from "./network";

export type Delivery = "direct" | "inbox";
export const bootstrap: Action = {
  to: deployer,
  data: concatHex([salt, bytecode]),
  value: 0n,
};
export const treasury = "0x0aA6Ad9c88F570f0D70eC289Dc1bAba74C39dC51" as const;
export const parentReader = createPublicClient({
  chain: hyperEvm,
  transport: http(hyperEvm.rpcUrls.default.http[0]),
});
export async function switchNetwork(
  chain: typeof elysium | typeof hyperEvm,
  account: Address,
  p: Provider,
) {
  const id = toHex(chain.id);
  if (Number(await walletCall(p, { method: "eth_chainId" })) !== chain.id) {
    try {
      await walletCall(p, {
        method: "wallet_switchEthereumChain",
        params: [{ chainId: id }],
      });
    } catch (e) {
      if ((e as { code?: number }).code !== 4902) throw e;
      await walletCall(p, {
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: id,
            chainName: chain.name,
            nativeCurrency: chain.nativeCurrency,
            rpcUrls: [...chain.rpcUrls.default.http],
          },
        ],
      });
      if (Number(await walletCall(p, { method: "eth_chainId" })) !== chain.id)
        await walletCall(p, {
          method: "wallet_switchEthereumChain",
          params: [{ chainId: id }],
        });
    }
  }
  const active = firstAccount(await walletCall(p, { method: "eth_accounts" }));
  if (!active) throw new WalletPermissionError();
  if (
    active.toLowerCase() !== account.toLowerCase() ||
    Number(await walletCall(p, { method: "eth_chainId" })) !== chain.id
  )
    throw Error("Check the selected account and network in your wallet.");
}
export type Quote = {
  wallet: Provider;
  action: Action;
  account: Address;
  delivery: Delivery;
  fee: bigint;
  gas: bigint;
  expires: number;
};
export async function prepareAction(
  action: Action,
  account: Address,
  delivery: Delivery,
  wallet: Provider,
): Promise<Quote> {
  const ready = await installed();
  if (action.to.toLowerCase() === deployer.toLowerCase()) {
    if (ready || action.data !== bootstrap.data || action.value !== 0n)
      throw Error("Factory status changed. Refresh the launchpad.");
  } else if (
    !ready ||
    (action.to.toLowerCase() !== factory.toLowerCase() &&
      !(await chainReader.readContract({
        address: factory,
        abi: factoryAbi,
        functionName: "isMarket",
        args: [action.to],
      })))
  )
    throw Error("Unrecognized Elysio market.");
  const expires = Date.now() + 120000;
  const tx =
    delivery === "inbox"
      ? await (await import("./inbox")).inboxAction(action, account, wallet)
      : action;
  const rpc = delivery === "inbox" ? parentReader : chainReader;
  const [estimate, price, balance] = await Promise.all([
    rpc.estimateGas({ account, ...tx }),
    rpc.getGasPrice(),
    rpc.getBalance({ address: account }),
  ]);
  const gas = (estimate * 125n + 99n) / 100n,
    fee = gas * price;
  if (balance < tx.value + fee)
    throw Error(
      "Insufficient HYPE on " +
        (delivery === "inbox" ? "HyperEVM" : "Elysium") +
        " for value and estimated gas.",
    );
  return { wallet, account, delivery, action: tx, gas, fee, expires };
}
export async function submitQuote(q: Quote) {
  await switchNetwork(
    q.delivery === "inbox" ? hyperEvm : elysium,
    q.account,
    q.wallet,
  );
  if (Date.now() >= q.expires)
    throw Error("Quote expired. Review the current quote again.");
  const hash = await walletCall(q.wallet, {
    method: "eth_sendTransaction",
    params: [
      {
        from: q.account,
        to: q.action.to,
        data: q.action.data,
        value: toHex(q.action.value),
        gas: toHex(q.gas),
        chainId: toHex(q.delivery === "direct" ? 99901 : 999),
      },
    ],
  });
  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash))
    throw Error(
      "Wallet returned no transaction hash. Check the wallet activity before retrying.",
    );
  return hash as Hex;
}
