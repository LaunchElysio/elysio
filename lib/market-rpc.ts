import {
  createPublicClient,
  custom,
  http,
  fallback,
  type PublicClient,
} from "viem";
import type { Provider } from "./browser-wallet";
export type ReadProvider = Pick<Provider, "request">;
const walletReadMethods = [
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBalance",
  "eth_call",
  "eth_gasPrice",
  "eth_getTransactionReceipt",
  "eth_getLogs",
  "eth_estimateGas",
];
const rpcUrls = {
  montra: ["https://rpc.elysium.kinetiq.xyz", "https://rpc.montramarkets.xyz"],
  bankr: [
    "https://base.drpc.org",
    "https://base.gateway.tenderly.co",
    "https://base-rpc.publicnode.com",
    "https://mainnet.base.org",
  ],
  flap: [
    "https://bsc-rpc.publicnode.com",
    "https://bsc-dataseed.bnbchain.org",
    "https://bsc.drpc.org",
    "https://bsc.rpc.sentio.xyz",
  ],
};
export function marketClient(
  route: keyof typeof rpcUrls,
  walletProvider?: ReadProvider,
): PublicClient {
  const transport = walletProvider
    ? custom(
        {
          request: async (args: { method: string; params?: unknown[] }) => {
            let timer: ReturnType<typeof setTimeout> | undefined;
            try {
              return await Promise.race([
                walletProvider.request(args),
                new Promise<never>((_, reject) => {
                  timer = setTimeout(
                    () => reject(Error("Wallet RPC request timed out.")),
                    10000,
                  );
                }),
              ]);
            } finally {
              clearTimeout(timer);
            }
          },
        },
        { retryCount: 0, methods: { include: walletReadMethods } },
      )
    : fallback(
        rpcUrls[route].map((url) =>
          http(url, {
            timeout: 4500,
            retryCount: 0,
            fetchOptions: { redirect: "manual" },
          }),
        ),
        { retryCount: 0 },
      );
  return createPublicClient({ transport, cacheTime: 0 });
}
