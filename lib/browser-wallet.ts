import { mainnets } from "./mainnet";
import type { RouteId } from "./studio";
export type Provider = {
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (
    event: string,
    listener: (...args: unknown[]) => void,
  ) => void;
  request: (r: { method: string; params?: unknown[] }) => Promise<unknown>;
};
let preferred: Provider | undefined;
export function preferredWallet() {
  return preferred;
}
export function preferWallet(provider: Provider) {
  preferred = provider;
}
export function injectedProvider(): Provider | undefined {
  if (preferred) return preferred;
  const injected = (window as Window & { ethereum?: Provider }).ethereum;
  if (injected?.request) return injected;
  let announced: Provider | undefined;
  const discover = (event: Event) => {
    const candidate = (event as CustomEvent<{ provider?: Provider }>).detail
      ?.provider;
    if (!announced && typeof candidate?.request === "function")
      announced = candidate;
  };
  window.addEventListener("eip6963:announceProvider", discover);
  try {
    window.dispatchEvent(new Event("eip6963:requestProvider"));
  } finally {
    window.removeEventListener("eip6963:announceProvider", discover);
  }
  return announced;
}
export function provider() {
  const p = injectedProvider();
  if (!p)
    throw Error(
      "Open this page in your mobile wallet browser or enable an EVM wallet extension, then connect again.",
    );
  return p;
}
export async function selectNetwork(route: RouteId, account: string) {
  const p = provider(),
    net = mainnets[route],
    chainId = "0x" + net.id.toString(16);
  if (
    ((await p.request({ method: "eth_chainId" })) as string).toLowerCase() !==
    chainId
  ) {
    try {
      await p.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId }],
      });
    } catch (e) {
      if ((e as { code?: number }).code !== 4902) throw e;
      await p.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId,
            chainName: net.name,
            rpcUrls: [net.rpc],
            nativeCurrency: {
              name: net.symbol,
              symbol: net.symbol,
              decimals: 18,
            },
          },
        ],
      });
    }
  }
  const [active, chain] = await Promise.all([
    p.request({ method: "eth_accounts" }) as Promise<string[]>,
    p.request({ method: "eth_chainId" }) as Promise<string>,
  ]);
  if (
    active[0]?.toLowerCase() !== account.toLowerCase() ||
    chain.toLowerCase() !== chainId
  )
    throw Error("Select the wallet account and network shown in the review.");
}
