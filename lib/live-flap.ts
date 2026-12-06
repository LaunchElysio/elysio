import {
  createPublicClient,
  fallback,
  http,
  erc20Abi,
  decodeEventLog,
  decodeFunctionData,
  encodeFunctionData,
  formatEther,
  getAddress,
  isAddressEqual,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
  TransactionReceiptNotFoundError,
} from "viem";
import { bsc } from "viem/chains";
import type { Draft } from "./studio";
import { flapIssue, flapPayload } from "./flap-settings";
import {
  flapAbi,
  flapPortal,
  mineFlapSalt,
  predictedFlapAddress,
  validFlapSalt,
} from "./flap-abi";

export const flapChainId = 56;
export const flapRpcUrl = "https://bsc-dataseed.bnbchain.org";
const client = createPublicClient({
  chain: bsc,
  transport: fallback(
    [
      http(flapRpcUrl, { timeout: 9000, retryCount: 0 }),
      http("https://bsc-rpc.publicnode.com", { timeout: 9000, retryCount: 0 }),
    ],
    { retryCount: 0 },
  ),
});
type Tx = {
  from: Address;
  to: Address;
  data: Hex;
  value: Hex;
  chainId: Hex;
  gas: Hex;
};
type QuoteRef = {
  tx: { from: string; to: string; data: string; value: string };
};
type Verification = {
  state: "pending" | "failed" | "issued";
  token?: Address;
  evidence?: string;
};
const chain = toHex(flapChainId);
async function estimate(from: Address, to: Address, data: Hex, value: bigint) {
  const [gas, price, balance] = await Promise.all([
    client.estimateGas({ account: from, to, data, value }),
    client.getGasPrice(),
    client.getBalance({ address: from }),
  ]);
  const limit = (gas * 120n + 99n) / 100n;
  if (balance < value + limit * price)
    throw Error(
      "The BNB balance does not cover the transaction value and estimated Flap gas.",
    );
  return {
    tx: {
      from,
      to,
      data,
      value: toHex(value),
      gas: toHex(limit),
      chainId: chain,
    } satisfies Tx,
    fee: formatEther(limit * price),
  };
}
async function ensureChain() {
  if ((await client.getChainId()) !== 56)
    throw Error("The Flap RPC could not verify the BNB Smart Chain network.");
}

export async function flapApproval(p: Draft, creator: Address) {
  const settings = p.settings.flap;
  const launch = flapPayload(settings, p);
  const token = launch.params.quoteToken;
  const amount = BigInt(launch.params.quoteAmt);
  if (isAddressEqual(token, zeroAddress) || amount === 0n) return null;
  await ensureChain();
  const [allowance, balance] = await Promise.all([
    client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "allowance",
      args: [creator, flapPortal],
    }),
    client.readContract({
      address: token,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [creator],
    }),
  ]);
  if (balance < amount)
    throw Error(
      "The " +
        settings.quoteAsset +
        " balance does not cover the opening Flap buy.",
    );
  if (allowance >= amount) return null;
  const data = encodeFunctionData({
    abi: erc20Abi,
    functionName: "approve",
    args: [flapPortal, amount],
  });
  const { tx, fee } = await estimate(creator, token, data, 0n);
  return {
    tx,
    summary: {
      "ERC-20 approval": settings.firstBuy + " " + settings.quoteAsset,
      Spender: flapPortal,
      "Estimated gas": fee + " BNB",
    },
  };
}
async function upload(p: Draft, creator: Address) {
  const parsed =
    /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(p.logo);
  if (!parsed)
    throw Error("Add a PNG, JPEG or WebP logo to upload the metadata to Flap.");
  const bytes = Uint8Array.from(atob(parsed[2]), (c) => c.charCodeAt(0));
  const body = new FormData();
  body.append(
    "operations",
    JSON.stringify({
      query:
        "mutation Create($file: Upload!, $meta: MetadataInput!) { create(file: $file, meta: $meta) }",
      variables: {
        file: null,
        meta: {
          description: p.description,
          website: p.website || null,
          twitter: null,
          telegram: null,
          creator,
        },
      },
    }),
  );
  body.append("map", JSON.stringify({ "0": ["variables.file"] }));
  body.append(
    "0",
    new Blob([bytes], { type: parsed[1] }),
    "logo." + parsed[1].split("/")[1],
  );
  const res = await fetch("https://funcs.flap.sh/api/upload", {
    method: "POST",
    body,
    signal: AbortSignal.timeout(18000),
  });
  if (!res.ok)
    throw Error(
      "Flap did not accept the token metadata (HTTP " + res.status + ").",
    );
  const result = (await res.json()) as {
    data?: { create?: string };
    errors?: unknown[];
  };
  const cid = result.data?.create;
  if (
    result.errors?.length ||
    !cid ||
    !/^(?:b[a-z2-7]{16,110}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(cid)
  )
    throw Error("Flap did not return a valid metadata CID.");
  return cid;
}
export async function prepareFlap(
  p: Draft,
  project: string,
  creator: Address,
  _publicLogoUrl: string,
  saltHint?: Hex,
) {
  const s = p.settings.flap;
  const issue = flapIssue(s);
  if (issue) throw Error(issue);
  await ensureChain();
  if (await flapApproval(p, creator))
    throw Error(
      "Approve the opening purchase of " +
        s.quoteAsset +
        " for the Flap Portal first.",
    );
  const salt = saltHint ?? (await mineFlapSalt(project, creator, s.mode));
  if (!validFlapSalt(salt, s.mode))
    throw Error("The salt does not match the Flap token type.");
  const predicted = predictedFlapAddress(salt, s.mode);
  if (await client.getCode({ address: predicted }))
    throw Error(
      "This Flap token address is already in use. Check the project transactions.",
    );
  const cid = await upload(p, creator);
  const launch = flapPayload(s, p),
    params = launch.params;
  const common = {
    name: params.name,
    symbol: params.symbol,
    meta: cid,
    salt,
    quoteAmt: BigInt(params.quoteAmt),
    quoteToken: params.quoteToken,
    dexThresh: params.dexThresh,
    dexId: params.dexId,
    migratorType: params.migratorType,
    permitData: params.permitData as Hex,
    extensionID: params.extensionID,
    extensionData: params.extensionData as Hex,
    commissionReceiver: params.commissionReceiver,
    buyTaxRate: params.buyTaxRate,
    sellTaxRate: params.sellTaxRate,
    taxDuration: BigInt(params.taxDuration),
    antiFarmerDuration: BigInt(params.antiFarmerDuration),
    tokenVersion: params.tokenVersion,
  };
  let data: Hex;
  if ("feeConfigs" in params) {
    const slots = params.feeConfigs.map((f) => ({
      ...f,
      minimumShareBalance: BigInt(f.minimumShareBalance),
    }));
    if (slots.length !== 4) throw Error("Flap V7 requires four fee slots.");
    data = encodeFunctionData({
      abi: flapAbi,
      functionName: "newTokenV7",
      args: [
        { ...common, feeConfigs: [slots[0], slots[1], slots[2], slots[3]] },
      ],
    });
  } else {
    data = encodeFunctionData({
      abi: flapAbi,
      functionName: "newTokenV6",
      args: [
        {
          ...common,
          beneficiary: getAddress(params.beneficiary || creator),
          lpFeeProfile: params.lpFeeProfile,
          mktBps: params.mktBps,
          deflationBps: params.deflationBps,
          dividendBps: params.dividendBps,
          lpBps: params.lpBps,
          minimumShareBalance: BigInt(params.minimumShareBalance),
          dividendToken: getAddress(params.dividendToken),
        },
      ],
    });
  }
  const { tx, fee } = await estimate(
    creator,
    flapPortal,
    data,
    BigInt(launch.value),
  );
  const summary: Record<string, string> = {
    "Token type": s.mode === "taxed" ? "Taxed V6" : "Standard V7",
    Pair: s.quoteAsset,
    "Opening buy": s.firstBuy + " " + s.quoteAsset,
    "Metadata CID": cid,
    "Token address": predicted,
    "Official Portal": flapPortal,
    "Transaction value": formatEther(BigInt(launch.value)) + " BNB",
    "Estimated gas": fee + " BNB",
  };
  if (s.mode === "taxed") {
    summary["Buy / sell tax"] = s.buyTax + "% / " + s.sellTax + "%";
    summary["Recipient / burn / dividends / LP"] =
      [s.beneficiaryShare, s.burnShare, s.dividendShare, s.lpShare].join(
        "% / ",
      ) + "%";
  }
  return { tx, summary, predicted };
}

export async function verifyFlap(
  hash: Hex,
  quote: QuoteRef,
): Promise<Verification> {
  await ensureChain();
  const receipt = await client
    .getTransactionReceipt({ hash })
    .catch((e: unknown) => {
      if (e instanceof TransactionReceiptNotFoundError) return null;
      throw e;
    });
  if (!receipt) return { state: "pending" };
  const from = getAddress(quote.tx.from),
    to = getAddress(quote.tx.to);
  if (
    !isAddressEqual(to, flapPortal) ||
    !receipt.to ||
    !isAddressEqual(receipt.to, flapPortal) ||
    !isAddressEqual(receipt.from, from)
  )
    throw Error(
      "The transaction destination or creator does not match this Flap launch.",
    );
  const original = await client.getTransaction({ hash });
  if (
    original.input.toLowerCase() !== quote.tx.data.toLowerCase() ||
    original.value !== BigInt(quote.tx.value)
  )
    throw Error(
      "The Flap transaction data differs from the approved configuration.",
    );
  const [canonical, final] = await Promise.all([
    client.getBlock({ blockNumber: receipt.blockNumber }),
    client.getBlock({ blockTag: "finalized" }),
  ]);
  if (
    canonical.hash !== receipt.blockHash ||
    final.number < receipt.blockNumber
  )
    return { state: "pending" };
  if (receipt.status !== "success") return { state: "failed" };
  const decoded = decodeFunctionData({ abi: flapAbi, data: original.input });
  const params = decoded.args[0];
  const predicted = predictedFlapAddress(
    params.salt,
    decoded.functionName === "newTokenV6" ? "taxed" : "standard",
  );
  for (const log of receipt.logs) {
    if (!isAddressEqual(log.address, flapPortal)) continue;
    try {
      const { args } = decodeEventLog({
        abi: flapAbi,
        eventName: "TokenCreated",
        topics: log.topics,
        data: log.data,
      });
      if (
        isAddressEqual(args.creator, from) &&
        isAddressEqual(args.token, predicted) &&
        args.symbol === params.symbol &&
        args.name === params.name &&
        args.meta === params.meta
      )
        return {
          state: "issued",
          token: args.token,
          evidence:
            "Flap Portal · TokenCreated · block " +
            receipt.blockNumber +
            " · log " +
            log.logIndex,
        };
    } catch {
      /* Other Portal events share this receipt. */
    }
  }
  throw Error(
    "A matching TokenCreated event has not been found in the Flap Portal.",
  );
}
