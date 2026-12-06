import { approvalRequired, readPlan } from "@/lib/plan-approval-store";
import { requestOrigin } from "@/lib/request-origin";
import { walletOwner as owner } from "@/lib/wallet-session";
import { z } from "zod";
import { isAddress, type Address, type Hex } from "viem";
import { prepare, verification, type Quote } from "@/lib/montra";
import { db, reply, readBody, sameOrigin } from "@/lib/site-db";
import { draftSchema, profileIssue } from "@/lib/studio";
export const dynamic = "force-dynamic";
type Stored = {
  ref: string;
  quote: string;
  state: string;
  hash: Hex | null;
  revision: number;
  creator: string;
};
export async function POST(req: Request) {
  const uid = await owner(req);
  if (!uid || !sameOrigin(req))
    return reply({ error: "A valid signed-in session is required." }, 403);
  try {
    const { action, id, revision, address, ref, hash } = z
      .object({
        action: z.enum(["prepare", "reserve", "rejected", "sent", "check"]),
        id: z.string().uuid(),
        revision: z.number().int().optional(),
        address: z.string().optional(),
        ref: z.string().uuid().optional(),
        hash: z
          .string()
          .regex(/^0x[0-9a-fA-F]{64}$/)
          .optional(),
      })
      .parse(await readBody(req, 2048));
    const store = db();
    const project = await store
      .prepare("SELECT revision,profile FROM projects WHERE id=? AND owner=?")
      .bind(id, uid)
      .first<{ revision: number; profile: string }>();
    if (!project) return reply({ error: "Project not found." }, 404);
    if (action === "prepare" || action === "reserve") {
      const plan = await readPlan(requestOrigin(req).origin, uid, id);
      if (!plan?.approved || plan.statement.revision !== project.revision)
        return reply({ error: approvalRequired }, 409);
    }
    const attempt = await store
      .prepare(
        "SELECT ref,quote,state,hash,revision,creator FROM montra_attempts WHERE project=? AND owner=?",
      )
      .bind(id, uid)
      .first<Stored>();
    if (action === "prepare") {
      if (revision !== project.revision || !address || !isAddress(address) || uid.split(":").at(-1) !== address.toLowerCase())
        return reply({ error: "Check the account and draft revision." }, 409);
      if (attempt && !["failed", "prepared"].includes(attempt.state))
        return reply(
          { error: "A transaction already exists for this project. Check its status." },
          409,
        );
      const draft = draftSchema.parse(JSON.parse(project.profile));
      if (!draft.selected.includes("montra") || profileIssue(draft))
        return reply({ error: "Select Montra and complete the token profile." }, 400);
      const q = await prepare(draft, id, address as Address),
        ticket = crypto.randomUUID();
      const result = await store
        .prepare(
          "INSERT INTO montra_attempts(project,owner,ref,creator,factory,predicted,state,revision,quote) VALUES(?,?,?,?,?,?,'prepared',?,?) ON CONFLICT(project) DO UPDATE SET ref=excluded.ref,creator=excluded.creator,factory=excluded.factory,predicted=excluded.predicted,state='prepared',revision=excluded.revision,quote=excluded.quote,hash=NULL WHERE montra_attempts.state IN ('failed','prepared') AND montra_attempts.owner=excluded.owner",
        )
        .bind(
          id,
          uid,
          ticket,
          address,
          q.factory,
          q.predicted,
          revision,
          JSON.stringify(q),
        )
        .run();
      if (!result.meta.changes)
        return reply({ error: "This project was already processed." }, 409);
      return reply({ quote: q, ref: ticket });
    }
    if (!attempt)
      return reply({ error: "No transaction has been prepared." }, 404);
    const q = JSON.parse(attempt.quote) as Quote;
    if (action === "reserve") {
      if (
        ref !== attempt.ref ||
        attempt.revision !== project.revision ||
        Date.now() > q.expires
      )
        return reply(
          { error: "The estimate expired. Prepare the transaction again." },
          409,
        );
      const result = await store
        .prepare(
          "UPDATE montra_attempts SET state='signing' WHERE project=? AND ref=? AND state='prepared' AND revision=(SELECT revision FROM projects WHERE id=?)",
        )
        .bind(id, ref, id)
        .run();
      return result.meta.changes
        ? reply({ tx: q.tx })
        : reply({ error: "The transaction was already processed or the draft changed." }, 409);
    }
    if (action === "rejected" || action === "sent") {
      if (
        ref !== attempt.ref ||
        attempt.state !== "signing" ||
        (action === "sent" && !hash)
      )
        return reply({ error: "The operation status changed." }, 409);
      const state = action === "sent" ? "pending" : "failed";
      await store
        .prepare(
          "UPDATE montra_attempts SET state=?,hash=? WHERE project=? AND ref=? AND state='signing'",
        )
        .bind(state, hash ?? null, id, ref)
        .run();
      return reply({ state });
    }
    if (["failed", "prepared", "listed"].includes(attempt.state))
      return reply({ state: attempt.state });
    const txHash = hash ?? attempt.hash;
    if (!txHash) return reply({ state: "signing" });
    const state = await verification(q, txHash as Hex);
    // A manually supplied hash must be positively matched before binding it to this launch.
    if (txHash === attempt.hash || state !== "pending")
      await store
        .prepare(
          "UPDATE montra_attempts SET state=?,hash=? WHERE project=? AND ref=? AND state=?",
        )
        .bind(state, txHash, id, attempt.ref, attempt.state)
        .run();
    return reply({
      state,
      hash:
        txHash === attempt.hash || state !== "pending" ? txHash : attempt.hash,
    });
  } catch (e) {
    const m = e instanceof Error ? e.message : "The service could not be reached.";
    return reply(
      {
        error:
          m.includes("Details:") || m.length > 360
            ? "The Montra RPC could not process this request. Check your HYPE balance and try again."
            : m,
      },
      400,
    );
  }
}
