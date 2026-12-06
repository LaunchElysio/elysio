import {
  createPublicClient,
  defineChain,
  fallback,
  getCreate2Address,
  http,
  keccak256,
  parseAbi,
  stringToHex,
  type Address,
  type Hex,
} from "viem";
import { bytecode, runtimeHash } from "./artifact";

export const elysium = defineChain({
  id: 99901,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: {
    default: {
      http: [
        "https://rpc.elysium.kinetiq.xyz",
        "https://elysium-rpc.publicnode.com",
      ],
    },
  },
});
export const hyperEvm = defineChain({
  id: 999,
  name: "HyperEVM",
  nativeCurrency: elysium.nativeCurrency,
  rpcUrls: { default: { http: ["https://rpc.hyperliquid.xyz/evm"] } },
});
export const chainReader = createPublicClient({
  chain: elysium,
  transport: fallback(
    elysium.rpcUrls.default.http.map((url) =>
      http(url, { timeout: 6500, retryCount: 0 }),
    ),
  ),
  cacheTime: 1000,
});
export const deployer = "0x4e59b44847b379578588920cA78FbF26c0B4956C" as Address;
const proxyCode =
  "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
export const salt = keccak256(stringToHex("elysio.io/native-launchpad/v1"));
export const factory = getCreate2Address({ from: deployer, salt, bytecode });
export const inbox = "0xce59f8B65ad41C9DAE4c07A0571a39824bD92cff" as Address;
export const forwardAbi = parseAbi([
  "function nonces(address) view returns (uint256)",
  "function execute((address from,address to,uint256 value,uint256 gas,uint48 deadline,bytes data,bytes signature) request) payable",
]);
export type Action = { to: Address; data: Hex; value: bigint };
export async function installed() {
  const [chain, proxy, code] = await Promise.all([
    chainReader.getChainId(),
    chainReader.getCode({ address: deployer }),
    chainReader.getCode({ address: factory }),
  ]);
  if (chain !== elysium.id || proxy !== proxyCode)
    throw Error("Could not verify the Elysium deployment proxy.");
  if (!code || code === "0x") return false;
  if (keccak256(code) !== runtimeHash)
    throw Error("The factory code does not match this release.");
  return true;
}
