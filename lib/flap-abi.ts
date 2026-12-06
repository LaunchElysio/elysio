import {
  bytesToHex,
  concatHex,
  getAddress,
  getContractAddress,
  hexToBytes,
  keccak256,
  parseAbi,
  stringToHex,
  type Address,
  type Hex,
} from "viem";

// https://docs.flap.sh/en/flap/v2/developers/deployed-contract-addresses
export const flapPortal = "0xe2cE6ab80874Fa9Fa2aAE65D277Dd6B8e65C9De0" as const;
export const flapDirectPortal =
  "0x000042108465206185A077Edc3F3fd2b49060000" as const;
export const flapDirectStateAbi = parseAbi([
  "struct LaunchState {uint8 kind; uint8 tokenVersion; uint8 externalVenue; uint8 dexId; uint8 quoteTokenType; address quoteTokenAddress; uint8 status; uint256 circulatingSupply; uint256 pendingRemainder; address pool; uint8 poolType; bytes venueData; uint256 totalSupply;}",
  "function getLaunchToken(address token) view returns (LaunchState state)",
  "function buyTaxRate() view returns (uint256)",
  "function sellTaxRate() view returns (uint256)",
]);
export const portalAbi = parseAbi([
  "struct TokenState { uint8 status; uint256 reserve; uint256 circulatingSupply; uint256 price; uint8 tokenVersion; uint256 r; uint256 h; uint256 k; uint256 dexSupplyThresh; address quoteTokenAddress; bool nativeToQuoteSwapEnabled; bytes32 extensionID; uint256 buyTaxRate; uint256 sellTaxRate; address pool; uint256 progress; uint8 lpFeeProfile; uint8 dexId; }",
  "error TokenNotFound(address token)",
  "function getTokenV8Safe(address token) view returns (TokenState state)",
  "function getFeeRate() view returns (uint256 buyFeeRate,uint256 sellFeeRate)",
  "function quoteExactInput((address inputToken,address outputToken,uint256 inputAmount) params) returns (uint256)",
  "function swapExactInput((address inputToken,address outputToken,uint256 inputAmount,uint256 minOutputAmount,bytes permitData) params) payable returns (uint256)",
]);
const implementations = {
  standard: "0x88881b6f03090462a969eC7f48385744Eeb63333",
  taxed: "0x024f18294970B5c76c0691b87f138A0317156422",
} as const;
type Mode = keyof typeof implementations;
export const flapAbi = parseAbi([
  "struct FeeConfig { uint8 feeType; uint16 bps; address marketingAddress; address dividendToken; uint256 minimumShareBalance; }",
  "struct NewTokenV6Params { string name; string symbol; string meta; uint8 dexThresh; bytes32 salt; uint8 migratorType; address quoteToken; uint256 quoteAmt; address beneficiary; bytes permitData; bytes32 extensionID; bytes extensionData; uint8 dexId; uint8 lpFeeProfile; uint16 buyTaxRate; uint16 sellTaxRate; uint64 taxDuration; uint64 antiFarmerDuration; uint16 mktBps; uint16 deflationBps; uint16 dividendBps; uint16 lpBps; uint256 minimumShareBalance; address dividendToken; address commissionReceiver; uint8 tokenVersion; }",
  "struct NewTokenV7Params { string name; string symbol; string meta; uint8 dexThresh; bytes32 salt; uint8 migratorType; address quoteToken; uint256 quoteAmt; bytes permitData; bytes32 extensionID; bytes extensionData; uint8 dexId; uint16 buyTaxRate; uint16 sellTaxRate; uint64 taxDuration; uint64 antiFarmerDuration; address commissionReceiver; uint8 tokenVersion; FeeConfig[4] feeConfigs; }",
  "function newTokenV6(NewTokenV6Params params) payable returns (address token)",
  "function newTokenV7(NewTokenV7Params params) payable returns (address token)",
  "event TokenCreated(uint256 ts,address creator,uint256 nonce,address token,string name,string symbol,string meta)",
]);

function initHash(mode: Mode) {
  return keccak256(
    concatHex([
      "0x3d602d80600a3d3981f3363d3d373d3d3d363d73",
      implementations[mode],
      "0x5af43d82803e903d91602b57fd5bf3",
    ]),
  );
}
export function predictedFlapAddress(salt: Hex, mode: Mode) {
  return getContractAddress({
    from: flapPortal,
    opcode: "CREATE2",
    salt,
    bytecodeHash: initHash(mode),
  });
}
export function validFlapSalt(salt: Hex, mode: Mode) {
  return (
    /^0x[0-9a-f]{64}$/i.test(salt) &&
    predictedFlapAddress(salt, mode)
      .toLowerCase()
      .endsWith(mode === "taxed" ? "7777" : "8888")
  );
}
// Seed the high 28 bytes from the project and wallet, then vary only the low word.
// Yield between batches on browsers so the wallet dialog stays interactive.
export async function mineFlapSalt(
  project: string,
  creator: Address,
  mode: Mode,
): Promise<Hex> {
  const seed = keccak256(
    stringToHex(
      "lintas:flap:56:" + project + ":" + getAddress(creator) + ":" + mode,
    ),
  );
  const preimage = hexToBytes(
    concatHex(["0xff", flapPortal, seed, initHash(mode)]),
  );
  const view = new DataView(
    preimage.buffer,
    preimage.byteOffset,
    preimage.byteLength,
  );
  const suffix = mode === "taxed" ? 0x77 : 0x88;
  for (let nonce = 0; nonce <= 0xffffffff; nonce++) {
    view.setUint32(49, nonce);
    const hash = keccak256(preimage, "bytes");
    if (hash[30] === suffix && hash[31] === suffix)
      return bytesToHex(preimage.subarray(21, 53));
    if (nonce % 2048 === 2047 && typeof window !== "undefined")
      await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw Error("No matching Flap salt was found. Create a draft with a new ID.");
}
