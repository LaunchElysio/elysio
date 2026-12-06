import { keccak256, stringToHex } from "viem";
export const projectLaunchId = (project: string) =>
  keccak256(stringToHex("elysio:studio:" + project));
