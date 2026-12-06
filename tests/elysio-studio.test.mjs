import assert from "node:assert/strict";
import test from "node:test";
import { elysioSettings, nativePayload } from "../lib/elysio/settings.ts";
import { projectLaunchId } from "../lib/elysio/project.ts";

const draft = {
  name: "Elysium token",
  ticker: "NATIVE",
  website: "https://example.com",
  description: "From Launch Studio",
  logo: "",
  settings: { elysio: elysioSettings.parse({ buyFee: "0", sellFee: "3.25" }) },
};

test("the native route uses the shared profile and converts percentage fees to basis points", () => {
  const output = nativePayload(draft);
  assert.equal(output.buyFeeBps, 0);
  assert.equal(output.sellFeeBps, 325);
  assert.equal(output.profile.website, draft.website);
  assert.equal(output.profile.symbol, draft.ticker);
  assert.throws(
    () => nativePayload({ ...draft, logo: "data:image/png;base64,AAAA" }),
    /public HTTPS URL/,
  );
  assert.throws(
    () => nativePayload({ ...draft, name: "🪙".repeat(17) }),
    /64 bytes/,
  );
  assert.throws(
    () =>
      nativePayload({
        ...draft,
        settings: { elysio: { ...draft.settings.elysio, buyFee: "100" } },
      }),
    /fees from/,
  );
});

test("retrying a saved Studio project keeps the same factory launch ID", () => {
  const project = "0ef7472b-33ac-4ff4-ada5-a38ab79845cc";
  assert.equal(
    projectLaunchId(project),
    "0x94427b17d4c92d36cf23bc2380b66541580615e5972f9057fa5d7b1a2fb60ce1",
  );
  assert.notEqual(
    projectLaunchId(project),
    projectLaunchId("1d9e1f74-8a4a-48c7-a961-3dc4d9f229fb"),
  );
});
