import { z } from "zod";
import { encodeFunctionData, type Address, type Hex } from "viem";
import { db, readBody, reply, sameOrigin } from "@/lib/site-db";
import { sessionProfile, verifyWalletMessage } from "@/lib/wallet-session";
import { requestOrigin } from "@/lib/request-origin";
import { enrollmentMessage, verifyApproval } from "@/lib/plan-signature";
import { readPlan, approvalRequired } from "@/lib/plan-approval-store";
import { profileIssue } from "@/lib/studio";
import { nativePayload } from "@/lib/elysio/settings";
import { projectLaunchId } from "@/lib/elysio/project";
import { factory } from "@/lib/elysio/network";
import { factoryAbi } from "@/lib/elysio/artifact";

const request = z.object({
  project: z.string().uuid(),
  revision: z.number().int().positive(),
  action: z.enum(["status", "approve", "native"]),
  publicKey: z.string().length(2604).optional(),
  signature: z.string().length(4412).optional(),
  walletSignature: z
    .string()
    .regex(/^0x(?:[a-f\d]{2})+$/i)
    .max(16384)
    .optional(),
});
export async function POST(req: Request) {
  const profile = await sessionProfile(req);
  if (!profile || !sameOrigin(req))
    return reply({ error: "Sign in with the project wallet." }, 403);
  const parsed = request.safeParse(
    await readBody(req, 26000).catch(() => null),
  );
  if (!parsed.success)
    return reply({ error: "Invalid launch approval request." }, 400);
  const { action, project, revision, publicKey, signature, walletSignature } =
    parsed.data;
  const origin = requestOrigin(req).origin,
    owner = "wallet:" + profile.id;
  const plan = await readPlan(origin, owner, project);
  if (!plan) return reply({ error: "Project not found." }, 404);
  if (plan.statement.revision !== revision)
    return reply(
      { error: "This draft changed. Reload the saved revision." },
      409,
    );
  const { draft, ...status } = plan;
  if (action === "status") return reply(status);
  if (action === "native") {
    if (!plan.approved || !draft.selected.includes("elysio"))
      return reply({ error: approvalRequired }, 409);
    const payload = nativePayload(draft);
    return reply({
      to: factory,
      data: encodeFunctionData({
        abi: factoryAbi,
        functionName: "launch",
        args: [
          projectLaunchId(project),
          payload.profile,
          payload.buyFeeBps,
          payload.sellFeeBps,
        ],
      }),
    });
  }
  if (profileIssue(draft) || !draft.selected.length)
    return reply(
      { error: "Complete your token profile and select a launchpad." },
      400,
    );
  if (
    !publicKey ||
    !signature ||
    (plan.publicKey && publicKey !== plan.publicKey) ||
    !verifyApproval(plan.statement, publicKey, signature)
  )
    return reply(
      {
        error:
          "The signature must match the saved plan and the wallet’s registered approval key.",
      },
      403,
    );
  if (!plan.publicKey) {
    if (!walletSignature)
      return reply(
        { error: "Sign the key registration with your project wallet." },
        403,
      );
    const { valid, eoa } = await verifyWalletMessage(
      profile.address as Address,
      profile.signingChain ?? 0,
      await enrollmentMessage(origin, owner, publicKey),
      walletSignature as Hex,
    );
    if (!valid || (!profile.signingChain && !eoa))
      return reply(
        { error: "Wallet key registration could not be verified." },
        403,
      );
    await db()
      .prepare(
        `INSERT INTO launch_approval_keys(owner,public_key,wallet_signature,enrolled_origin,enrolled_at)
      VALUES(?,?,?,?,?) ON CONFLICT(owner) DO NOTHING`,
      )
      .bind(owner, publicKey, walletSignature, origin, Date.now())
      .run();
  }
  await db()
    .prepare(
      `INSERT INTO launch_plan_approvals(project,revision,owner,origin,digest,signature,approved_at)
    SELECT p.id,p.revision,p.owner,?,?,?,? FROM projects p JOIN launch_approval_keys k ON k.owner=p.owner
    WHERE p.id=? AND p.owner=? AND p.revision=? AND k.public_key=? ON CONFLICT DO NOTHING`,
    )
    .bind(
      origin,
      plan.statement.digest,
      signature,
      Date.now(),
      project,
      owner,
      revision,
      publicKey,
    )
    .run();
  const stored = await readPlan(origin, owner, project);
  if (
    !stored?.approved ||
    stored.statement.revision !== revision ||
    stored.publicKey !== publicKey
  )
    return reply(
      { error: "The draft or registered key changed. Reload the approval." },
      409,
    );
  return reply({
    approved: true,
    statement: stored.statement,
    publicKey: stored.publicKey,
    signature: stored.signature,
    registration: stored.registration,
  });
}
