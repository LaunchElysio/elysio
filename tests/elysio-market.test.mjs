import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import test from "node:test";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  concatHex,
  getCreate2Address,
  http,
  keccak256,
  parseEther,
  parseAbi,
  parseEventLogs,
  stringToHex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  bytecode,
  runtimeHash,
  factoryAbi,
  marketAbi,
} from "../lib/elysio/artifact.ts";

const enabled = spawnSync("anvil", ["--version"]).status === 0;
test(
  "native launch, trading, fee escrow and wallet attribution",
  { skip: !enabled, timeout: 150000 },
  async (t) => {
    const portFinder = net.createServer();
    portFinder.listen(0, "127.0.0.1");
    await once(portFinder, "listening");
    const port = portFinder.address().port;
    await new Promise((resolve) => portFinder.close(resolve));
    const process = spawn(
      "anvil",
      [
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--chain-id",
        "99901",
        "--silent",
        "--accounts",
        "0",
        ...(globalThis.process.env.ELYSIO_TEST_FORK_RPC
          ? ["--fork-url", globalThis.process.env.ELYSIO_TEST_FORK_RPC]
          : []),
      ],
      { stdio: "ignore" },
    );
    t.after(() => process.kill());
    const rpcUrl = `http://127.0.0.1:${port}`,
      chain = defineChain({
        id: 99901,
        name: "Local Elysium",
        nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
        rpcUrls: { default: { http: [rpcUrl] } },
      });
    const reader = createPublicClient({
      chain,
      transport: http(rpcUrl, { retryCount: 0, timeout: 60000 }),
      cacheTime: 0,
      pollingInterval: 75,
    });
    let version;
    for (let i = 0; i < 100 && !version; i++) {
      try {
        version = await reader.request({ method: "web3_clientVersion" });
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    assert.match(version, /anvil/i);
    const proxy = "0x4e59b44847b379578588920cA78FbF26c0B4956C",
      salt = keccak256(stringToHex("elysio.io/native-launchpad/v1"));
    const proxyCode =
      "0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
    if (!globalThis.process.env.ELYSIO_TEST_FORK_RPC)
      await reader.request({
        method: "anvil_setCode",
        params: [proxy, proxyCode],
      });
    assert.equal(await reader.getCode({ address: proxy }), proxyCode);
    const accounts = [
      privateKeyToAccount(generatePrivateKey()),
      privateKeyToAccount(generatePrivateKey()),
    ];
    const [creator, buyer] = accounts;
    for (const a of accounts)
      await reader.request({
        method: "anvil_setBalance",
        params: [a.address, "0x56bc75e2d63100000"],
      });
    const clients = accounts.map((account) =>
      createWalletClient({ chain, account, transport: http(rpcUrl) }),
    );
    const [creatorWallet, trader] = clients;
    const mined = async (hash) => {
      const r = await reader.waitForTransactionReceipt({ hash });
      assert.equal(r.status, "success");
      return r;
    };
    await mined(
      await creatorWallet.sendTransaction({
        to: proxy,
        data: concatHex([salt, bytecode]),
      }),
    );
    const factory = getCreate2Address({ from: proxy, salt, bytecode });
    assert.equal(
      keccak256(await reader.getCode({ address: factory })),
      runtimeHash,
    );
    const registry = { address: factory, abi: factoryAbi },
      id = keccak256(stringToHex("test launch"));
    const args = [
      id,
      {
        name: "Test",
        symbol: "TEST",
        description: "",
        logo: "",
        social: "",
        website: "",
      },
      125,
      250,
    ];
    const launchReceipt = await mined(
      await creatorWallet.writeContract({
        ...registry,
        functionName: "launch",
        args,
      }),
    );
    await assert.rejects(
      reader.simulateContract({
        ...registry,
        account: creator.address,
        functionName: "launch",
        args,
      }),
    );
    const market = await reader.readContract({
      ...registry,
      functionName: "markets",
      args: [0n],
    });
    assert.equal(
      await reader.readContract({
        ...registry,
        functionName: "isMarket",
        args: [market],
      }),
      true,
    );
    const token = { address: market, abi: marketAbi };
    const read = (functionName, ...args) =>
      reader.readContract({ ...token, functionName, args });
    assert.equal(
      await reader.readContract({ ...registry, functionName: "name" }),
      "Elysio",
    );
    assert.equal(
      (await read("launchpad")).toLowerCase(),
      factory.toLowerCase(),
    );
    assert.equal(
      await read("contractURI"),
      "https://www.elysio.io/api/elysio/tokens/" + market.toLowerCase(),
    );
    const [launch] = parseEventLogs({
      abi: factoryAbi,
      logs: launchReceipt.logs,
      eventName: "MarketCreated",
    });
    assert.equal(launch.address.toLowerCase(), factory.toLowerCase());
    assert.deepEqual(launch.args, {
      market,
      creator: creator.address,
      launchId: id,
    });
    assert.equal(await read("creator"), creator.address);
    assert.equal(await read("balanceOf", creator.address), 0n);
    assert.equal(await read("inventory"), parseEther("1000000000"));
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 2400),
      deposit = parseEther("1"),
      qty = await read("quoteBuy", deposit);
    await assert.rejects(
      reader.simulateContract({
        ...token,
        account: buyer.address,
        functionName: "buy",
        args: [qty + 1n, deadline],
        value: deposit,
      }),
    );
    await assert.rejects(
      reader.simulateContract({
        ...token,
        account: buyer.address,
        functionName: "buy",
        args: [qty, 0n],
        value: deposit,
      }),
    );
    const buyReceipt = await mined(
      await trader.writeContract({
        ...token,
        functionName: "buy",
        args: [qty, deadline],
        value: deposit,
      }),
    );
    assert.equal(await read("balanceOf", buyer.address), qty);
    const buyFee = (deposit * 125n) / 10000n;
    assert.equal(await read("reserve"), deposit - buyFee);
    const [swap] = parseEventLogs({
      abi: marketAbi,
      logs: buyReceipt.logs,
      eventName: "Swap",
    });
    assert.equal(swap.address.toLowerCase(), market.toLowerCase());
    assert.deepEqual(swap.args, {
      trader: buyer.address,
      buy: true,
      tokens: qty,
      hype: deposit,
      fee: buyFee,
      reserveAfter: deposit - buyFee,
      inventoryAfter: await read("inventory"),
    });
    // Exercise the same standard typed authorization used for inbox delivery, executed by a different account.
    const forward = await reader.readContract({
      ...registry,
      functionName: "trustedForwarder",
    });
    const fabi = parseAbi([
      "function execute((address from,address to,uint256 value,uint256 gas,uint48 deadline,bytes data,bytes signature) request) payable",
    ]);
    const sell = await read("quoteSell", qty);
    const data = encodeFunctionData({
      abi: marketAbi,
      functionName: "sell",
      args: [qty, sell, deadline],
    });
    const message = {
      from: buyer.address,
      to: market,
      value: 0n,
      gas: 800000n,
      nonce: 0n,
      deadline: Number(deadline),
      data,
    };
    const signature = await buyer.signTypedData({
      domain: {
        name: "Elysio Launchpad",
        version: "1",
        chainId: 99901,
        verifyingContract: forward,
      },
      primaryType: "ForwardRequest",
      types: {
        ForwardRequest: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "gas", type: "uint256" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint48" },
          { name: "data", type: "bytes" },
        ],
      },
      message,
    });
    const initialBalance = await reader.getBalance({ address: buyer.address });
    const request = {
      address: forward,
      abi: fabi,
      functionName: "execute",
      args: [{ ...message, signature }],
    };
    await mined(await creatorWallet.writeContract(request));
    await assert.rejects(
      reader.simulateContract({ ...request, account: creator.address }),
    );
    assert.equal(
      await reader.getBalance({ address: buyer.address }),
      initialBalance + sell,
    );
    assert.equal(await read("balanceOf", buyer.address), 0n);
    assert.equal(await read("inventory"), parseEther("1000000000"));
    assert.ok((await read("reserve")) <= 1n);
    const treasury = await read("TREASURY"),
      fees = await read("totalFees");
    assert.ok(fees > buyFee);
    assert.equal(await read("claimable", treasury), (fees * 4n) / 5n);
    assert.equal(
      await read("claimable", creator.address),
      fees - (fees * 4n) / 5n,
    );
    assert.equal((await read("history")).at(-1).trader, buyer.address);
    for (const recipient of [treasury, creator.address]) {
      const before = await reader.getBalance({ address: recipient }),
        amount = await read("claimable", recipient);
      await mined(
        await trader.writeContract({
          ...token,
          functionName: "payFees",
          args: [recipient],
        }),
      );
      assert.equal(
        await reader.getBalance({ address: recipient }),
        before + amount,
      );
      assert.equal(await read("claimable", recipient), 0n);
    }
    assert.equal(
      await reader.getBalance({ address: market }),
      await read("reserve"),
    );
  },
);
