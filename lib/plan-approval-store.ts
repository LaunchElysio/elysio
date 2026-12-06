import { db } from "./site-db";
import { draftSchema } from "./studio";
import { launchPlanDigest } from "./launch-plan";
import { verifyApproval } from "./plan-signature";

export const approvalRequired =
  "Approve the current launch plan with your post-quantum key in Studio.";
export async function readPlan(origin: string, owner: string, project: string) {
  const row = await db()
    .prepare(
      `SELECT p.profile,p.revision,k.public_key,k.wallet_signature,k.enrolled_origin,a.signature,a.digest
    FROM projects p LEFT JOIN launch_approval_keys k ON k.owner=p.owner
    LEFT JOIN launch_plan_approvals a ON a.project=p.id AND a.owner=p.owner AND a.revision=p.revision AND a.origin=?
    WHERE p.id=? AND p.owner=?`,
    )
    .bind(origin, project, owner)
    .first<{
      profile: string;
      revision: number;
      public_key: string | null;
      wallet_signature: string | null;
      enrolled_origin: string | null;
      signature: string | null;
      digest: string | null;
    }>();
  if (!row) return null;
  const draft = draftSchema.parse(JSON.parse(row.profile));
  const statement = {
    origin,
    owner,
    project,
    revision: row.revision,
    digest: await launchPlanDigest(draft),
  };
  const approved = !!(
    row.public_key &&
    row.signature &&
    row.digest === statement.digest &&
    verifyApproval(statement, row.public_key, row.signature)
  );
  return {
    draft,
    statement,
    approved,
    publicKey: row.public_key,
    registration: row.public_key
      ? { origin: row.enrolled_origin, walletSignature: row.wallet_signature }
      : null,
    signature: approved ? row.signature : null,
  };
}
