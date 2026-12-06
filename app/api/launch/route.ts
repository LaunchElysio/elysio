import { approvalRequired, readPlan } from "@/lib/plan-approval-store";
import { requestOrigin } from "@/lib/request-origin";
import { walletOwner as owner } from "@/lib/wallet-session";
import { z } from "zod";
import {
  decodeFunctionData,
  erc20Abi,
  isAddress,
  type Address,
  type Hex,
} from "viem";
import { db, readBody, sameOrigin, reply } from "@/lib/site-db";
import { draftSchema, profileIssue } from "@/lib/studio";
import { routeIssue } from "@/lib/launch-settings";
import { prepareFlap, flapApproval, verifyFlap } from "@/lib/live-flap";
import {
  preparePons,
  PonsAllowanceRequired,
  verifyPons,
} from "@/lib/live-pons";
import {
  prepareBankr,
  deployBankr,
  verifyBankr,
  BankrNotSubmittedError,
  type BankrPrepared,
} from "@/lib/live-bankr";
import type { WalletTx } from "@/lib/mainnet";
export const dynamic = "force-dynamic";
type WalletQuote = {
  tx: WalletTx;
  predicted?: Address;
  summary: Record<string, string>;
};
type Stored = {
  ref: string;
  revision: number;
  state: string;
  quote: string;
  hash: Hex | null;
  token: Address | null;
};
type Envelope = { expires: number; quote: WalletQuote | BankrPrepared };
const input = z.object({
  id: z.string().uuid(),
  route: z.enum(["pons", "flap", "bankr"]),
  action: z.enum(["prepare", "reserve", "submit", "sent", "rejected", "check"]),
  address: z
    .string()
    .refine((v) => isAddress(v))
    .optional(),
  revision: z.number().int().optional(),
  salt: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/)
    .optional(),
  hash: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/)
    .optional(),
  ref: z.string().uuid().optional(),
  consent: z.boolean().optional(),
});
export async function POST(req: Request) {
  const uid = await owner(req);
  if (!uid || !sameOrigin(req))
    return reply({ error: "A valid signed-in session is required." }, 403);
  const key = req.headers.get("X-Lintas-Bankr")?.trim() ?? "";
  try {
    const parsed = input.safeParse(await readBody(req, 4096));
    if (!parsed.success)
      return reply({ error: "Invalid launch request." }, 400);
    const {
      id,
      route,
      action,
      address,
      revision,
      salt,
      hash,
      ref,
      consent,
    } = parsed.data;
    const store = db();
    const project = await store
      .prepare("SELECT revision,profile FROM projects WHERE id=? AND owner=?")
      .bind(id, uid)
      .first<{ revision: number; profile: string }>();
    if (!project) return reply({ error: "Project not found." }, 404);
    if (["prepare", "reserve", "submit"].includes(action)) {
      const plan = await readPlan(requestOrigin(req).origin, uid, id);
      if (!plan?.approved || plan.statement.revision !== project.revision)
        return reply({ error: approvalRequired }, 409);
    }
    const current = await store
      .prepare(
        "SELECT ref,revision,state,quote,hash,token FROM route_launches WHERE project=? AND route=?",
      )
      .bind(id, route)
      .first<Stored>();
    if (action === "prepare") {
      if (!consent || revision !== project.revision)
        return reply(
          { error: "Save the latest draft and approve metadata preparation." },
          409,
        );
      if (current && !["prepared", "failed"].includes(current.state))
        return reply(
          { error: "This launch is already in progress. Check its history." },
          409,
        );
      const p = draftSchema.parse(JSON.parse(project.profile));
      const publicLogoUrl = p.publicLogoUrl;
      const issue = profileIssue(p) || routeIssue(route, p);
      if (issue || !p.selected.includes(route))
        return reply({ error: issue || "Select this launchpad in your draft." }, 400);
      if (route === "bankr" && !key)
        return reply(
          { error: "Enter a Bankr API key with Token Launch permission." },
          400,
        );
      if (route !== "bankr" && (!address || uid.split(":").at(-1) !== address.toLowerCase()))
        return reply({ error: "Connect the creator wallet." }, 400);
      if (route === "flap") {
        if (!salt)
          return reply({ error: "Generate the Flap address salt first." }, 400);
        const approval = await flapApproval(p, address as Address);
        if (approval) return reply({ approval });
      }
      let q: WalletQuote | BankrPrepared;
      try {
        q =
          route === "bankr"
            ? await prepareBankr(p, key, publicLogoUrl)
            : route === "flap"
              ? await prepareFlap(
                  p,
                  id,
                  address as Address,
                  publicLogoUrl,
                  salt as Hex,
                )
              : await preparePons(p, id, address as Address, publicLogoUrl);
      } catch (e) {
        if (e instanceof PonsAllowanceRequired) {
          const { args } = decodeFunctionData({
            abi: erc20Abi,
            data: e.approval.data,
          });
          return reply({
            approval: {
              tx: e.approval,
              summary: {
                "ERC-20 allowance": e.message,
                Spender: String(args?.[0]),
                "Asset contract": e.approval.to,
              },
            },
          });
        }
        throw e;
      }
      const ticket = crypto.randomUUID(),
        expires = Date.now() + 180000;
      const result = await store
        .prepare(
          "INSERT INTO route_launches(project,route,ref,revision,quote,state,updated) SELECT ?,?,?,?,?, 'prepared',? WHERE EXISTS(SELECT 1 FROM projects WHERE id=? AND owner=? AND revision=?) ON CONFLICT(project,route) DO UPDATE SET ref=excluded.ref,revision=excluded.revision,quote=excluded.quote,state='prepared',hash=NULL,token=NULL,evidence=NULL,updated=excluded.updated WHERE route_launches.state IN ('prepared','failed')",
        )
        .bind(
          id,
          route,
          ticket,
          revision,
          JSON.stringify({ expires, quote: q }),
          Date.now(),
          id,
          uid,
          revision,
        )
        .run();
      if (!result.meta.changes)
        return reply(
          { error: "The draft or launch status changed. Reload to continue." },
          409,
        );
      return reply({
        ref: ticket,
        expires,
        summary: q.summary,
        from: "tx" in q ? q.tx.from : null,
      });
    }
    if (!current)
      return reply({ error: "No transaction has been prepared for this launchpad." }, 404);
    const envelope = JSON.parse(current.quote) as Envelope;
    if (action === "reserve" || action === "submit") {
      if (
        (route === "bankr") !== (action === "submit") ||
        ref !== current.ref ||
        current.revision !== project.revision ||
        envelope.expires < Date.now() ||
        current.state !== "prepared"
      )
        return reply(
          {
            error:
              "This quote expired or was already used. Prepare a new quote.",
          },
          409,
        );
      if (action === "submit" && (!key || consent !== true))
        return reply(
          { error: "Confirm the Bankr launch using the same API key." },
          400,
        );
      const reserved = await store
        .prepare(
          "UPDATE route_launches SET state='signing',updated=? WHERE project=? AND route=? AND state='prepared' AND ref=? AND revision=(SELECT revision FROM projects WHERE id=?)",
        )
        .bind(Date.now(), id, route, ref, id)
        .run();
      if (!reserved.meta.changes)
        return reply({ error: "This launch was already processed or the draft changed." }, 409);
      if (action === "reserve")
        return reply({ tx: (envelope.quote as WalletQuote).tx });
      let deployed;
      try {
        deployed = await deployBankr(envelope.quote as BankrPrepared, key);
      } catch (e) {
        if (e instanceof BankrNotSubmittedError) {
          await store
            .prepare(
              "UPDATE route_launches SET state='failed',updated=? WHERE project=? AND route=? AND ref=? AND state='signing'",
            )
            .bind(Date.now(), id, route, ref)
            .run();
          throw e;
        }
        return reply(
          {
            error:
              "Bankr has not confirmed the submission. Check your Bankr history and enter the transaction hash. Duplicate submissions are locked.",
          },
          502,
        );
      }
      await store
        .prepare(
          "UPDATE route_launches SET state='pending',hash=?,token=?,updated=? WHERE project=? AND route=? AND ref=? AND state='signing'",
        )
        .bind(deployed.hash, deployed.token, Date.now(), id, route, ref)
        .run();
      return reply({ state: "pending", hash: deployed.hash });
    }
    if (action === "sent" || action === "rejected") {
      if (
        route === "bankr" ||
        !ref ||
        ref !== current.ref ||
        current.state !== "signing" ||
        (action === "sent" && !hash)
      )
        return reply({ error: "The request status changed." }, 409);
      const state = action === "sent" ? "pending" : "failed";
      await store
        .prepare(
          "UPDATE route_launches SET state=?,hash=?,updated=? WHERE project=? AND route=? AND ref=? AND state='signing'",
        )
        .bind(
          state,
          action === "sent" ? hash : null,
          Date.now(),
          id,
          route,
          ref,
        )
        .run();
      return reply({ state });
    }
    if (["issued", "failed", "prepared"].includes(current.state))
      return reply({ state: current.state });
    const txHash = (
      route === "bankr" && current.hash ? current.hash : (hash ?? current.hash)
    ) as Hex | null;
    if (!txHash) return reply({ state: current.state });
    const receipt =
      route === "bankr"
        ? await verifyBankr(
            txHash,
            envelope.quote as BankrPrepared,
            current.token ?? undefined,
          )
        : route === "pons"
          ? await verifyPons(txHash, envelope.quote as WalletQuote)
          : await verifyFlap(txHash, envelope.quote as WalletQuote);
    if (receipt.state !== "pending") {
      await store
        .prepare(
          "UPDATE route_launches SET state=?,hash=?,token=?,evidence=?,updated=? WHERE project=? AND route=? AND ref=? AND state=?",
        )
        .bind(
          receipt.state,
          txHash,
          receipt.token ?? null,
          receipt.evidence ?? null,
          Date.now(),
          id,
          route,
          current.ref,
          current.state,
        )
        .run();
    }
    return reply({ state: receipt.state, token: receipt.token ?? null });
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    const safe =
      m &&
      m.length <= 420 &&
      !m.includes("Details:") &&
      !m.includes("http") &&
      (!key || !m.includes(key));
    return reply(
      {
        error: safe
          ? m
          : "The launchpad could not process this request. Check the settings, balance, and network.",
      },
      400,
    );
  }
}
