import { getAddress, isAddress, type Address } from "viem";
import type { Provider } from "../browser-wallet";

export type WalletChoice = { provider: Provider; name: string };
type Legacy = Provider & { providers?: Provider[] };

export function discoverWallets(update: (choices: WalletChoice[]) => void) {
  const announced = new Map<Provider, string>();
  function publish() {
    const injected = (window as Window & { ethereum?: Legacy }).ethereum;
    const choices = new Map(announced);
    const legacy =
      Array.isArray(injected?.providers) && injected.providers.length
        ? injected.providers
        : injected
          ? [injected]
          : [];
    for (const p of legacy) {
      if (typeof p?.request === "function" && !choices.has(p))
        choices.set(
          p,
          choices.size
            ? "Browser wallet " + (choices.size + 1)
            : "Browser wallet",
        );
    }
    update(Array.from(choices, ([provider, name]) => ({ provider, name })));
  }
  function announce(event: Event) {
    const detail = (event as CustomEvent).detail;
    if (
      typeof detail?.provider?.request !== "function" ||
      typeof detail.info?.name !== "string"
    )
      return;
    announced.set(
      detail.provider,
      detail.info.name.trim().slice(0, 64) || "Browser wallet",
    );
    publish();
  }
  window.addEventListener("eip6963:announceProvider", announce);
  window.addEventListener("ethereum#initialized", publish);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  publish();
  return () => {
    window.removeEventListener("eip6963:announceProvider", announce);
    window.removeEventListener("ethereum#initialized", publish);
  };
}

function rpcCode(error: unknown) {
  const e = error as {
    code?: number;
    data?: { originalError?: { code?: number } };
    cause?: { code?: number };
  };
  return Number(e?.data?.originalError?.code ?? e?.cause?.code ?? e?.code);
}
export class WalletPermissionError extends Error {
  readonly method: string;
  constructor(method = "eth_requestAccounts") {
    super(
      "Unlock your wallet and choose Reconnect wallet to grant this site access to the account. If no prompt opens, check the site's connection in your wallet.",
    );
    this.method = method;
  }
}
export async function walletCall(
  p: Provider,
  request: Parameters<Provider["request"]>[0],
) {
  try {
    return await p.request(request);
  } catch (e) {
    const code = rpcCode(e);
    if (code === 4001)
      throw Error(
        "You declined the wallet request. You can try again when ready.",
      );
    if (code === -32002)
      throw Error(
        "A wallet request is already open. Open your wallet extension to finish it.",
      );
    if (
      code === 4100 ||
      /(?:account|method).*not (?:been )?authorized/i.test(
        (e as Error)?.message || "",
      )
    )
      throw new WalletPermissionError(request.method);
    throw e;
  }
}
export function firstAccount(values: unknown): Address | null {
  const first = Array.isArray(values) ? values[0] : null;
  return typeof first === "string" && isAddress(first, { strict: false })
    ? getAddress(first)
    : null;
}
export async function connectWallet(
  p: Provider,
  renew = false,
): Promise<Address> {
  async function requestAccount() {
    const account = firstAccount(
      await walletCall(p, { method: "eth_requestAccounts" }),
    );
    if (!account) throw new WalletPermissionError();
    return account;
  }
  if (renew) {
    try {
      await walletCall(p, {
        method: "wallet_requestPermissions",
        params: [{ eth_accounts: {} }],
      });
    } catch (e) {
      if (
        ![4200, -32601].includes(rpcCode(e)) &&
        !/method.*(not supported|unsupported|not found|does not exist)/i.test(
          (e as Error)?.message || "",
        )
      )
        throw e;
      return requestAccount();
    }
  }
  let current: Address | null = null;
  try {
    current = firstAccount(await walletCall(p, { method: "eth_accounts" }));
  } catch (e) {
    if (
      !(e instanceof WalletPermissionError) &&
      ![4200, -32601].includes(rpcCode(e))
    )
      throw e;
  }
  return current ?? requestAccount();
}
