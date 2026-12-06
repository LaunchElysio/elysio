import test from "node:test";
import assert from "node:assert/strict";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  digestPlan,
  planMessage,
  toBase64,
  verifyApproval,
} from "../lib/plan-signature.ts";
import { createKeyFile, openKeyFile } from "../lib/approval-key-file.ts";
import { planContents } from "../lib/launch-plan.ts";
import { blank } from "../lib/studio.ts";
test("the displayed plan binds every selected destination, chain, fee and image", async () => {
  const draft = blank();
  draft.name = "Orbit";
  draft.ticker = "ORB";
  draft.selected = ["elysio", "montra", "pons", "bankr", "flap"];
  const plan = planContents(draft);
  assert.deepEqual(
    plan.destinations.map((r) => r.chainId),
    [99901, 99901, 4663, 8453, 56],
  );
  const digest = await digestPlan(plan);
  assert.equal(
    await digestPlan(Object.fromEntries(Object.entries(plan).reverse())),
    digest,
  );
  const keys = ml_dsa65.keygen(),
    s = {
      origin: "https://elysio.io",
      owner: "wallet:example",
      project: "p",
      revision: 3,
      digest,
    };
  const key = toBase64(keys.publicKey),
    sig = toBase64(ml_dsa65.sign(planMessage(s), keys.secretKey));
  assert.ok(verifyApproval(s, key, sig));
  for (const edit of [
    { origin: "https://example.com" },
    { owner: "wallet:other" },
    { project: "q" },
    { revision: 4 },
  ])
    assert.equal(verifyApproval({ ...s, ...edit }, key, sig), false);
  for (const mutate of [
    (x) => x.destinations.pop(),
    (x) => x.destinations[0].chainId++,
    (x) => (x.destinations[0].settings.buyFee = "4"),
    (x) => (x.artwork = "changed"),
    (x) => (x.publicLogoUrl = "https://example.org/a.png"),
  ]) {
    const other = structuredClone(plan);
    mutate(other);
    assert.equal(
      verifyApproval({ ...s, digest: await digestPlan(other) }, key, sig),
      false,
    );
  }
  assert.equal(
    verifyApproval(s, toBase64(ml_dsa65.keygen().publicKey), sig),
    false,
  );
  assert.equal(verifyApproval(s, key, "invalid"), false);
});
test("password-encrypted approval key can be restored on another device", async () => {
  const password = "a portable passphrase";
  const file = await createKeyFile(password),
    raw = JSON.stringify(file);
  const seed = await openKeyFile(raw, password);
  assert.equal(seed.length, 32);
  assert.ok(!raw.includes(toBase64(seed)));
  assert.deepEqual(seed, await openKeyFile(raw, password));
  await assert.rejects(openKeyFile(raw, "different passphrase"));
  await assert.rejects(
    openKeyFile(JSON.stringify({ ...file, iv: "bad" }), password),
  );
});
