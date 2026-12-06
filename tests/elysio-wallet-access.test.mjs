import assert from "node:assert/strict";
import test from "node:test";
import {
  connectWallet,
  discoverWallets,
  WalletPermissionError,
} from "../lib/elysio/wallet-access.ts";

const account = "0x1000000000000000000000000000000000000001";
const failed = (code) => Object.assign(new Error("Wallet error"), { code });

test("account access can be explicitly restored after a wallet returns 4100", async () => {
  const calls = [];
  let allowed = false;
  const wallet = {
    async request({ method, params }) {
      calls.push(method);
      if (method === "eth_accounts") return allowed ? [account] : [];
      if (method === "eth_requestAccounts") throw failed(4100);
      assert.equal(method, "wallet_requestPermissions");
      assert.deepEqual(params, [{ eth_accounts: {} }]);
      allowed = true;
      return [];
    },
  };
  await assert.rejects(connectWallet(wallet), WalletPermissionError);
  assert.deepEqual(calls, ["eth_accounts", "eth_requestAccounts"]);
  assert.equal(await connectWallet(wallet, true), account);
  assert.deepEqual(calls.slice(2), [
    "wallet_requestPermissions",
    "eth_accounts",
  ]);
  assert.equal(await connectWallet(wallet), account);
  assert.equal(calls.at(-1), "eth_accounts");
});
test("unsupported permission methods fall back to conventional account authorization", async () => {
  const calls = [];
  const wallet = {
    async request({ method }) {
      calls.push(method);
      if (method === "wallet_requestPermissions") throw failed(4200);
      if (method === "eth_accounts") throw failed(4100);
      return [account];
    },
  };
  assert.equal(await connectWallet(wallet, true), account);
  assert.deepEqual(calls, ["wallet_requestPermissions", "eth_requestAccounts"]);
});
test("a declined or pending prompt is not retried", async () => {
  for (const [code, match] of [
    [4001, /declined/],
    [-32002, /already open/],
  ]) {
    const calls = [];
    const wallet = {
      async request({ method }) {
        calls.push(method);
        throw failed(code);
      },
    };
    await assert.rejects(connectWallet(wallet, true), match);
    assert.deepEqual(calls, ["wallet_requestPermissions"]);
  }
});
test("announced wallets are kept distinct and duplicate legacy providers are deduplicated", () => {
  const a = { request: async () => [] },
    b = { request: async () => [] };
  const w = new EventTarget();
  w.ethereum = { providers: [a, b] };
  const announce = (provider, name) =>
    w.dispatchEvent(
      new CustomEvent("eip6963:announceProvider", {
        detail: { info: { name }, provider },
      }),
    );
  w.addEventListener("eip6963:requestProvider", () => announce(a, "First"));
  const original = globalThis.window;
  globalThis.window = w;
  let list;
  try {
    const stop = discoverWallets((value) => {
      list = value;
    });
    announce(b, "Second");
    assert.deepEqual(list, [
      { provider: a, name: "First" },
      { provider: b, name: "Second" },
    ]);
    stop();
    announce(a, "Changed");
    assert.equal(list[0].name, "First");
  } finally {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  }
});
