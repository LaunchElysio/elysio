import { ParentToChildMessageCreator } from "@arbitrum/sdk/dist/lib/message/ParentToChildMessageCreator";
import {
  ParentToChildMessageStatus,
  ParentTransactionReceipt,
  registerCustomArbitrumNetwork,
} from "@arbitrum/sdk";
import { ethers } from "ethers";
import {
  encodeFunctionData,
  getAddress,
  recoverTypedDataAddress,
  type Address,
  type Hex,
} from "viem";
import type { Provider } from "../browser-wallet";
import { walletCall } from "./wallet-access";
import { factoryAbi } from "./artifact";
import {
  chainReader,
  deployer,
  factory,
  forwardAbi,
  elysium,
  hyperEvm,
  inbox,
  type Action,
} from "./network";
import { switchNetwork } from "./wallet";
const parent = new ethers.providers.StaticJsonRpcProvider(
  hyperEvm.rpcUrls.default.http[0],
  999,
);
const child = new ethers.providers.StaticJsonRpcProvider(
  elysium.rpcUrls.default.http[0],
  99901,
);
registerCustomArbitrumNetwork({
  chainId: 99901,
  parentChainId: 999,
  name: "Elysium",
  isTestnet: false,
  isCustom: true,
  confirmPeriodBlocks: 86400,
  ethBridge: {
    inbox,
    bridge: "0x503D572157113fAaaD4DbeD2647Bb10b949216B6",
    rollup: "0x508C173dFe5F737B3493195Bf785d71fA76fD217",
    sequencerInbox: "0x7f3Ff53aecB87261206ad3bDc27A88b6D8420fa6",
    outbox: "0xeC6B106DfA14428FE5Eec2a4065a7be599f02728",
  },
});
const types = {
  ForwardRequest: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "gas", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint48" },
    { name: "data", type: "bytes" },
  ],
} as const;
export async function inboxAction(
  action: Action,
  from: Address,
  signer: Provider,
): Promise<Action> {
  let to = action.to,
    data = action.data;
  if (to.toLowerCase() !== deployer.toLowerCase()) {
    // The ticket executes from an aliased address. Sign the exact market call so tokens and fees belong to the wallet.
    const forwarder = await chainReader.readContract({
      address: factory,
      abi: factoryAbi,
      functionName: "trustedForwarder",
    });
    const [nonce, gas] = await Promise.all([
      chainReader.readContract({
        address: forwarder,
        abi: forwardAbi,
        functionName: "nonces",
        args: [from],
      }),
      chainReader.estimateGas({
        account: from,
        ...action,
        stateOverride: [{ address: from, balance: action.value + 10n ** 18n }],
      }),
    ]);
    const message = {
      from,
      to: action.to,
      value: action.value,
      gas: (gas * 14n) / 10n,
      nonce,
      deadline: Math.floor(Date.now() / 1000) + 1200,
      data: action.data,
    };
    const domain = {
      name: "Elysio Launchpad",
      version: "1",
      chainId: 99901,
      verifyingContract: forwarder,
    };
    await switchNetwork(elysium, from, signer);
    const typed = {
      domain,
      types: {
        EIP712Domain: [
          { name: "name", type: "string" },
          { name: "version", type: "string" },
          { name: "chainId", type: "uint256" },
          { name: "verifyingContract", type: "address" },
        ],
        ...types,
      },
      primaryType: "ForwardRequest",
      message,
    };
    const signature = (await walletCall(signer, {
      method: "eth_signTypedData_v4",
      params: [
        from,
        JSON.stringify(typed, (_, v) =>
          typeof v === "bigint" ? v.toString() : v,
        ),
      ],
    })) as Hex;
    if (
      getAddress(
        await recoverTypedDataAddress({
          domain,
          types,
          primaryType: "ForwardRequest",
          message,
          signature,
        }),
      ) !== getAddress(from)
    )
      throw Error("The authorization does not match the selected account.");
    to = forwarder;
    data = encodeFunctionData({
      abi: forwardAbi,
      functionName: "execute",
      args: [{ ...message, signature }],
    });
  }
  const req = await ParentToChildMessageCreator.getTicketCreationRequest(
    {
      from,
      to,
      data,
      l2CallValue: ethers.BigNumber.from(action.value.toString()),
      excessFeeRefundAddress: from,
      callValueRefundAddress: from,
    },
    parent,
    child,
  );
  if (req.txRequest.to.toLowerCase() !== inbox.toLowerCase())
    throw Error("Unexpected Elysium inbox.");
  return {
    to: inbox,
    data: req.txRequest.data as Hex,
    value: BigInt(req.txRequest.value.toString()),
  };
}
export async function inboxStatus(hash: Hex, from: Address) {
  const receipt = await parent.getTransactionReceipt(hash);
  if (!receipt) return { state: "pending" as const };
  if (receipt.status !== 1) return { state: "failed" as const };
  if (
    receipt.to?.toLowerCase() !== inbox.toLowerCase() ||
    receipt.from.toLowerCase() !== from.toLowerCase()
  )
    return { state: "failed" as const };
  const [ticket] = await new ParentTransactionReceipt(
    receipt,
  ).getParentToChildMessages(child);
  if (!ticket) throw Error("No Elysium ticket in the HyperEVM receipt.");
  const r = await ticket.getSuccessfulRedeem();
  if (r.status === ParentToChildMessageStatus.REDEEMED)
    return {
      state: "confirmed" as const,
      hash: r.childTxReceipt.transactionHash as Hex,
    };
  if (
    r.status === ParentToChildMessageStatus.CREATION_FAILED ||
    r.status === ParentToChildMessageStatus.EXPIRED
  )
    return { state: "failed" as const };
  return {
    state: "pending" as const,
    ticket: ticket.retryableCreationId,
    redeemable:
      r.status === ParentToChildMessageStatus.FUNDS_DEPOSITED_ON_CHILD,
  };
}

export async function redeemTicket(
  hash: Hex,
  from: Address,
  expectedId: string,
  signer: Provider,
) {
  const receipt = await parent.getTransactionReceipt(hash);
  if (
    !receipt ||
    receipt.status !== 1 ||
    receipt.to?.toLowerCase() !== inbox.toLowerCase() ||
    receipt.from.toLowerCase() !== from.toLowerCase()
  )
    throw Error("Could not verify the original Elysium ticket.");
  await switchNetwork(elysium, from, signer);
  const wallet = new ethers.providers.Web3Provider(signer, elysium.id);
  const [ticket] = await new ParentTransactionReceipt(
    receipt,
  ).getParentToChildMessages(wallet.getSigner(from));
  if (!ticket || ticket.retryableCreationId !== expectedId)
    throw Error("The retryable ticket has changed.");
  return (await ticket.redeem()).hash;
}
