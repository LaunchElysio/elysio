import { verifyMessage } from "viem";
import { readFile } from "node:fs/promises";
import {
  algorithm,
  enrollmentMessage,
  digestPlan,
  verifyApproval,
} from "../lib/plan-signature.ts";
try {
  const proof = JSON.parse(await readFile(process.argv[2], "utf8"));
  const { statement, plan, publicKey, signature } = proof;
  if (
    proof.algorithm !== algorithm ||
    !statement ||
    typeof statement.origin !== "string" ||
    typeof statement.owner !== "string" ||
    typeof statement.project !== "string" ||
    !Number.isSafeInteger(statement.revision) ||
    statement.revision < 1 ||
    statement.digest !== (await digestPlan(plan)) ||
    !verifyApproval(statement, publicKey, signature)
  )
    throw Error("Invalid launch plan proof.");
  const owner = /^wallet:(?:(eip155:[1-9][0-9]*):)?(0x[0-9a-f]{40})$/.exec(
    statement.owner,
  );
  if (
    !owner ||
    !proof.registration?.origin ||
    !proof.registration?.walletSignature
  )
    throw Error("Missing wallet key registration.");
  const message = await enrollmentMessage(
    proof.registration.origin,
    statement.owner,
    publicKey,
  );
  let registration = "Confirmed by the signing wallet";
  if (owner[1]) {
    registration =
      "Check the contract wallet registration on " +
      owner[1] +
      " using ERC-1271";
  } else if (
    !(await verifyMessage({
      address: owner[2],
      message,
      signature: proof.registration.walletSignature,
    }))
  ) {
    throw Error("Invalid wallet key registration.");
  }
  console.log(
    JSON.stringify(
      {
        planSignatureVerified: true,
        walletRegistration: registration,
        algorithm,
        ...statement,
        keyFingerprint: await digestPlan(publicKey),
      },
      null,
      2,
    ),
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : "Invalid proof.");
  process.exitCode = 1;
}
