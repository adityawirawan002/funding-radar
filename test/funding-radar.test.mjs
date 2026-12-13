import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PassThrough } from "node:stream";

import worker, {
  normalizeSymbol,
  rateToAprPct,
  computeNetSpread,
  scoreArbitrage,
  buildOpportunities,
  filterOpportunities,
  loadSnapshot,
  signKey,
  verifyKey,
  verifyBasePayment,
  verifySolanaPayment,
  validateAlertInput,
  matchesAlertSubscription,
  formatDiscordEmbed,
  formatTelegramHtml,
  scheduled,
  __resetSnapshotCache,
  __resetMemoryStore
} from "../dist/worker.mjs";

import {
  parseCliArgs,
  forwardJsonRpc,
  startStdioBridge
} from "../bin/funding-radar-mcp.mjs";

const TEST_SECRET = "test-funding-radar-hmac-secret-2026";
const PAY_BASE = "0x9FEBfE0faE405d8A150E4734bf65B02565B28D3C";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_SOL = "AWLoj1kvKdq5BGWVa4BVhUyyp7RUpwYDBS6sfUdHa8DA";
const USDC_SOL = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function createMockKv() {
  const store = new Map();
  return {
    store,
    async get(key) {
      const entry = store.get(key);
      return entry ? entry.value : null;
    },
    async put(key, value, opts = {}) {
      store.set(key, { value: String(value), opts });
    },
    async delete(key) {
      store.delete(key);
    },
    async list({ prefix = "" } = {}) {
      const keys = [];
      for (const name of store.keys()) {
        if (name.startsWith(prefix)) keys.push({ name });
      }
      return { keys, list_complete: true };
    }
  };
}

function mockUpstreamFetch(overrides = {}) {
  const nowTs = Math.floor(Date.now() / 1000);
  const hlMeta = [
    {
      universe: [
        { name: "BTC", szDecimals: 5 },
        { name: "XMR", szDecimals: 3 },
        { name: "kPEPE", szDecimals: 0 },
        { name: "TINY", szDecimals: 1 }
      ]
    },
    [
      { funding: "0.000010", openInterest: "1000", markPx: "50000", dayNtlVlm: "900000000" },
      { funding: "0.0000125", openInterest: "200000", markPx: "200", dayNtlVlm: "18000000" },
      { funding: "0.000050", openInterest: "100000000", markPx: "0.02", dayNtlVlm: "40000000" },
      { funding: "0.000200", openInterest: "1000", markPx: "10", dayNtlVlm: "5000" }
    ]
  ];
  const hlPred = [
    [
      "BTC",
      [
        ["HlPerp", { fundingRate: "0.000010", fundingIntervalHours: 1, nextFundingTime: 1800000000000 }],
        ["BinPerp", { fundingRate: "0.000050", fundingIntervalHours: 8, nextFundingTime: 1800000000000 }],
        ["BybitPerp", { fundingRate: "0.000030", fundingIntervalHours: 8, nextFundingTime: 1800000000000 }]
      ]
    ],
    [
      "XMR",
      [
        ["HlPerp", { fundingRate: "0.0000125", fundingIntervalHours: 1, nextFundingTime: 1800000000000 }],
        ["BinPerp", { fundingRate: "0.000100", fundingIntervalHours: 8, nextFundingTime: 1800000000000 }],
        ["BybitPerp", { fundingRate: "-0.000800", fundingIntervalHours: 8, nextFundingTime: 1800000000000 }]
      ]
    ],
    [
      "kPEPE",
      [
        ["HlPerp", { fundingRate: "0.000050", fundingIntervalHours: 1, nextFundingTime: 1800000000000 }],
        ["BinPerp", { fundingRate: "-0.000100", fundingIntervalHours: 4, nextFundingTime: 1800000000000 }]
      ]
    ],
    [
      "TINY",
      [
        ["HlPerp", { fundingRate: "0.000200", fundingIntervalHours: 1, nextFundingTime: 1800000000000 }],
        ["BybitPerp", { fundingRate: "-0.001000", fundingIntervalHours: 8, nextFundingTime: 1800000000000 }]
      ]
    ]
  ];
  const lighter = {
    code: 200,
    funding_rates: [
      { exchange: "lighter", symbol: "BTC", rate: -0.00005 },
      { exchange: "lighter", symbol: "XMR", rate: -0.0006 },
      { exchange: "lighter", symbol: "1000PEPE", rate: -0.0002 }
    ]
  };
  const dydx = {
    markets: {
      "BTC-USD": { ticker: "BTC-USD", status: "ACTIVE", oraclePrice: "50000", openInterest: "100", nextFundingRate: "0.000005" },
      "PEPE-USD": { ticker: "PEPE-USD", status: "ACTIVE", oraclePrice: "0.02", openInterest: "5000000", nextFundingRate: "-0.00001" }
    }
  };
  const asterPremium = [
    { symbol: "BTCUSDT", markPrice: "50000", lastFundingRate: "0.00002" },
    { symbol: "1000PEPEUSDT", markPrice: "0.02", lastFundingRate: "0.00001" }
  ];
  const asterInfo = [{ symbol: "BTCUSDT", fundingIntervalHours: 8 }];
  const bitgetTickers = {
    data: [
      { symbol: "BTCUSDT", markPrice: "50000", fundingRate: "0.00004", holdingAmount: "100" },
      { symbol: "XMRUSDT", markPrice: "200", fundingRate: "-0.0002", holdingAmount: "10000" }
    ]
  };
  const bitgetContracts = { data: [{ symbol: "BTCUSDT", fundInterval: "8" }] };
  const gateContracts = [
    { name: "BTC_USDT", funding_rate: "0.00006", funding_interval: 28800, mark_price: "50000", position_size: 100, quanto_multiplier: "1", in_delisting: false }
  ];

  const calls = [];
  const impl = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, method: init.method || "GET", body: init.body });
    if (overrides.handler) {
      const custom = await overrides.handler(u, init);
      if (custom) return custom;
    }
    if (u.includes("api.hyperliquid.xyz/info")) {
      const body = JSON.parse(String(init.body || "{}"));
      if (body.type === "metaAndAssetCtxs") return new Response(JSON.stringify(hlMeta), { status: 200 });
      if (body.type === "predictedFundings") return new Response(JSON.stringify(hlPred), { status: 200 });
    }
    if (u.includes("zklighter")) return new Response(JSON.stringify(lighter), { status: 200 });
    if (u.includes("dydx.trade")) return new Response(JSON.stringify(dydx), { status: 200 });
    if (u.includes("asterdex.com/fapi/v1/premiumIndex")) return new Response(JSON.stringify(asterPremium), { status: 200 });
    if (u.includes("asterdex.com/fapi/v1/fundingInfo")) return new Response(JSON.stringify(asterInfo), { status: 200 });
    if (u.includes("bitget.com/api/v2/mix/market/tickers")) return new Response(JSON.stringify(bitgetTickers), { status: 200 });
    if (u.includes("bitget.com/api/v2/mix/market/contracts")) return new Response(JSON.stringify(bitgetContracts), { status: 200 });
    if (u.includes("gateio.ws")) return new Response(JSON.stringify(gateContracts), { status: 200 });
    if (u.includes("discord.com/api/webhooks")) return new Response("", { status: 204 });
    if (u.includes("api.telegram.org/bot")) return new Response(JSON.stringify({ ok: true }), { status: 200 });
    if (u.includes("base.publicnode.com") || u.includes("mainnet.base.org")) {
      const rpc = JSON.parse(String(init.body || "{}"));
      if (rpc.method === "eth_getBlockByNumber") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: { timestamp: `0x${nowTs.toString(16)}` } }),
          { status: 200 }
        );
      }
    }
    return new Response("not mocked", { status: 404 });
  };
  return { impl, calls };
}

describe("FundingRadar — Math & Normalization", () => {
  it("normalizes symbols across Hyperliquid, Lighter, dYdX, Aster, Bitget, Gate", () => {
    assert.equal(normalizeSymbol("BTC", "hyperliquid"), "BTC");
    assert.equal(normalizeSymbol("kPEPE", "hyperliquid"), "PEPE");
    assert.equal(normalizeSymbol("kBONK", "hyperliquid"), "BONK");
    assert.equal(normalizeSymbol("1000PEPE", "lighter"), "PEPE");
    assert.equal(normalizeSymbol("1000SHIB", "lighter"), "SHIB");
    assert.equal(normalizeSymbol("BTC-USD", "dydx"), "BTC");
    assert.equal(normalizeSymbol("PEPE-USD", "dydx"), "PEPE");
    assert.equal(normalizeSymbol("1000BONKUSDT", "aster"), "BONK");
    assert.equal(normalizeSymbol("SHIELD1000PEPEUSDT", "aster"), null);
    assert.equal(normalizeSymbol("BTCUSDT", "bitget"), "BTC");
    assert.equal(normalizeSymbol("ETH_USDT", "gate"), "ETH");
    assert.equal(normalizeSymbol("1000FLOKI_USDT", "gate"), "FLOKI");
    assert.equal(normalizeSymbol("BTC-260327", "dydx"), null);
  });

  it("normalizes 1h, 4h, and 8h funding rates to annualized APR %", () => {
    // 0.0001 per 8h -> 0.0001 * 3 * 365 * 100 = 10.95%
    assert.equal(rateToAprPct(0.0001, 8), 10.95);
    // 0.0001 per 4h -> 0.0001 * 6 * 365 * 100 = 21.9%
    assert.equal(rateToAprPct(0.0001, 4), 21.9);
    // 0.0000125 per 1h -> 0.0000125 * 24 * 365 * 100 = 10.95%
    assert.equal(rateToAprPct(0.0000125, 1), 10.95);
    // Negative rate
    assert.equal(rateToAprPct(-0.0008, 8), -87.6);
    // Invalid interval / sentinel outlier
    assert.equal(rateToAprPct(0.0001, 0), null);
    assert.equal(rateToAprPct(10, 1), null);
  });

  it("computes conservative 7d taker-fee-adjusted net spread APR and breakeven days", () => {
    const res = computeNetSpread({
      shortVenue: "hyperliquid", // 3.5 bps
      longVenue: "bybit", // 5.5 bps
      shortApr: 10.95,
      longApr: -87.6
    });
    assert.equal(res.grossSpreadApr, 98.55);
    // Round-trip: 2 * (3.5 + 5.5) = 18 bps = 0.18%
    assert.equal(res.roundTripFeePct, 0.18);
    // Fee drag over 7d: 0.18 * (365/7) = 9.39% APR
    assert.equal(res.feeDragApr7d, 9.39);
    assert.equal(res.netSpreadApr, 89.16);
    assert.equal(res.breakevenDays, 0.67);
  });

  it("scores higher-OI and higher-spread multi-venue arbs higher (0–100)", () => {
    const high = scoreArbitrage({
      netSpreadApr: 90,
      grossSpreadApr: 100,
      hlOpenInterestUsd: 40_000_000,
      venuesCount: 6
    });
    const low = scoreArbitrage({
      netSpreadApr: 5,
      grossSpreadApr: 15,
      hlOpenInterestUsd: 100_000,
      venuesCount: 2
    });
    assert.ok(high >= 80 && high <= 100, `expected high score >=80, got ${high}`);
    assert.ok(low < high && low >= 0);
  });

  it("builds all-venue and pure DEX-only opportunities and filters by OI", () => {
    const coins = new Map([
      [
        "XMR",
        {
          symbol: "XMR",
          hlOpenInterestUsd: 40_000_000,
          totalOpenInterestUsd: 42_000_000,
          ratesByVenue: {
            hyperliquid: { venue: "hyperliquid", type: "dex", apr: 11.0, rate: 0.0000125, intervalHours: 1 },
            bybit: { venue: "bybit", type: "cex", apr: -89.0, rate: -0.00081, intervalHours: 8 },
            lighter: { venue: "lighter", type: "dex", apr: -64.0, rate: -0.00058, intervalHours: 8 }
          }
        }
      ],
      [
        "TINY",
        {
          symbol: "TINY",
          hlOpenInterestUsd: 25_000,
          totalOpenInterestUsd: 25_000,
          ratesByVenue: {
            hyperliquid: { venue: "hyperliquid", type: "dex", apr: 200, rate: 0.00023, intervalHours: 1 },
            bybit: { venue: "bybit", type: "cex", apr: -100, rate: -0.00091, intervalHours: 8 }
          }
        }
      ]
    ]);

    const all = buildOpportunities(coins, { dexOnly: false });
    const xmrAll = all.find((x) => x.symbol === "XMR");
    assert.equal(xmrAll.shortVenue, "hyperliquid");
    assert.equal(xmrAll.longVenue, "bybit");
    assert.equal(xmrAll.grossSpreadApr, 100);

    const dex = buildOpportunities(coins, { dexOnly: true });
    const xmrDex = dex.find((x) => x.symbol === "XMR");
    assert.equal(xmrDex.shortVenue, "hyperliquid");
    assert.equal(xmrDex.longVenue, "lighter");
    assert.equal(xmrDex.grossSpreadApr, 75);

    const liquid = filterOpportunities(all, { minOiUsd: 500_000 });
    assert.equal(liquid.length, 1);
    assert.equal(liquid[0].symbol, "XMR");
  });
});

describe("FundingRadar — Pro Auth, USDC Activation & Replay Protection", () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    __resetMemoryStore();
    __resetSnapshotCache();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it("signs, verifies, rejects tampered and expired funding_ keys", async () => {
    const now = Math.floor(Date.now() / 1000);
    const key = await signKey({ v: 1, t: "pro", exp: now + 3600, iat: now }, TEST_SECRET);
    assert.ok(key.startsWith("funding_"));

    const ok = await verifyKey(key, TEST_SECRET, now);
    assert.equal(ok.ok, true);
    assert.equal(ok.payload.t, "pro");

    const tampered = `${key.slice(0, -2)}AA`;
    const bad = await verifyKey(tampered, TEST_SECRET, now);
    assert.equal(bad.ok, false);

    const expired = await verifyKey(key, TEST_SECRET, now + 7200);
    assert.equal(expired.ok, false);
    assert.equal(expired.reason, "expired");
  });

  it("verifies Base ERC-20 USDC ($9 pass & $25 pro) with FUNDING_KV idempotent replay protection", async () => {
    const now = Math.floor(Date.now() / 1000);
    const tx25 = "0x" + "a".repeat(64);
    const tx9 = "0x" + "b".repeat(64);
    const txLow = "0x" + "c".repeat(64);
    const paddedTo = "0x" + "0".repeat(24) + PAY_BASE.slice(2).toLowerCase();

    globalThis.fetch = async (_url, init) => {
      const rpc = JSON.parse(String(init.body || "{}"));
      if (rpc.method === "eth_getBlockByNumber") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: { timestamp: `0x${now.toString(16)}` } }),
          { status: 200 }
        );
      }
      const hash = rpc.params?.[0];
      const amtHex =
        hash === tx25 ? "0x17d7840" : hash === tx9 ? "0x895440" : "0x4c4b40"; // 25, 9, 5 USDC
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            status: "0x1",
            blockNumber: "0x100",
            logs: [
              {
                address: USDC_BASE,
                topics: [TRANSFER_TOPIC, "0x" + "1".repeat(64), paddedTo],
                data: amtHex
              }
            ]
          }
        }),
        { status: 200 }
      );
    };

    // Direct helper check for $5 (below $9 min)
    const lowRes = await verifyBasePayment(txLow, { now });
    assert.equal(lowRes.ok, false);
    assert.equal(lowRes.status, 402);
    assert.equal(lowRes.code, "insufficient_amount");

    const kv = createMockKv();
    const env = { SIGNING_SECRET: TEST_SECRET, FUNDING_KV: kv };

    // Activate $9 pass
    const r9 = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", txHash: tx9 })
      }),
      env
    );
    assert.equal(r9.status, 200);
    const d9 = await r9.json();
    assert.equal(d9.tier, "pass");
    assert.equal(d9.expiresInDays, 7);
    assert.equal(d9.replayProtection, true);
    assert.equal(d9.replayed, false);
    assert.ok(d9.apiKey.startsWith("funding_"));

    // Idempotent replay of same active tx returns identical key
    const r9Again = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", txHash: tx9 })
      }),
      env
    );
    const d9Again = await r9Again.json();
    assert.equal(r9Again.status, 200);
    assert.equal(d9Again.replayed, true);
    assert.equal(d9Again.apiKey, d9.apiKey);

    // Expired KV entry rejects replay with 409
    kv.store.set(`tx:base:${tx9}`, {
      value: JSON.stringify({ apiKey: d9.apiKey, exp: now - 10 })
    });
    const r9Expired = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", txHash: tx9 })
      }),
      env
    );
    assert.equal(r9Expired.status, 409);

    // Activate $25 Pro 30
    const r25 = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", txHash: tx25 })
      }),
      env
    );
    const d25 = await r25.json();
    assert.equal(r25.status, 200);
    assert.equal(d25.tier, "pro");
    assert.equal(d25.expiresInDays, 30);
  });

  it("verifies Solana SPL USDC payment ($9 pass & $25 pro) and rejects insufficient amount", async () => {
    const now = Math.floor(Date.now() / 1000);
    const sig25 = "5".repeat(87);
    const sigLow = "4".repeat(87);

    globalThis.fetch = async (_url, init) => {
      const rpc = JSON.parse(String(init.body || "{}"));
      const sig = rpc.params?.[0];
      const postAmt = sig === sig25 ? "35000000" : "15000000"; // +25 vs +5 over 10M pre
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            slot: 123456,
            blockTime: now,
            meta: {
              err: null,
              preTokenBalances: [{ mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: "10000000" } }],
              postTokenBalances: [{ mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: postAmt } }]
            }
          }
        }),
        { status: 200 }
      );
    };

    const ok25 = await verifySolanaPayment(sig25, { now });
    assert.equal(ok25.ok, true);
    assert.equal(ok25.amountUsdc, 25);

    const low = await verifySolanaPayment(sigLow, { now });
    assert.equal(low.ok, false);
    assert.equal(low.status, 402);
  });
});

describe("FundingRadar — Alerts, SSRF Blocking, Scheduled Dedup & MCP", () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    __resetMemoryStore();
    __resetSnapshotCache();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it("blocks non-Discord SSRF webhook URLs and accepts valid Discord/Telegram targets", () => {
    const ssrfUrls = [
      "http://127.0.0.1:8080/hook",
      "https://169.254.169.254/latest/meta-data/",
      "https://evil.example/api/webhooks/123/abc",
      "https://discord.com/api/webhooks/123/abc?wait=true",
      "http://discord.com/api/webhooks/123/abc"
    ];
    for (const url of ssrfUrls) {
      const res = validateAlertInput({ discordWebhookUrl: url });
      assert.equal(res.ok, false, `expected SSRF URL rejected: ${url}`);
      assert.equal(res.code, "invalid_webhook_url");
    }

    const valid = validateAlertInput({
      discordWebhookUrl: "https://discord.com/api/webhooks/123456789012345678/AbCdEfGh_123-xyz",
      telegramChatId: "-1001234567890",
      minApr: 50,
      minOiUsd: 1_000_000,
      dexOnly: true
    });
    assert.equal(valid.ok, true);
    assert.equal(valid.config.minApr, 50);
    assert.equal(valid.config.dexOnly, true);
  });

  it("runs Pro alerts CRUD, test delivery, and scheduled() cron with 6h KV dedup", async () => {
    const { impl, calls } = mockUpstreamFetch();
    globalThis.fetch = impl;
    const kv = createMockKv();
    const env = {
      SIGNING_SECRET: TEST_SECRET,
      FUNDING_KV: kv,
      FUNDING_TG_BOT_TOKEN: "123:test-bot-token"
    };
    const now = Math.floor(Date.now() / 1000);
    const proKey = await signKey({ v: 1, t: "pro", exp: now + 86400, iat: now }, TEST_SECRET);
    const authHeader = { authorization: `Bearer ${proKey}`, "content-type": "application/json" };

    // Save alert
    const saveRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/pro/alerts", {
        method: "POST",
        headers: authHeader,
        body: JSON.stringify({
          discordWebhookUrl: "https://discord.com/api/webhooks/999888777/token_ABC123",
          telegramChatId: "-100999888777",
          minApr: 60,
          minOiUsd: 500_000,
          dexOnly: false
        })
      }),
      env
    );
    assert.equal(saveRes.status, 200);

    // Send test alert
    const testRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/pro/alerts/test", {
        method: "POST",
        headers: authHeader
      }),
      env
    );
    assert.equal(testRes.status, 200);
    const testJson = await testRes.json();
    assert.equal(testJson.delivered, true);
    assert.equal(testJson.results.length, 2);

    // Run scheduled() tick 1 -> sends alert for XMR (>60% APR, $40M OI)
    const tick1 = await scheduled({}, env, {});
    assert.equal(tick1.ok, true);
    assert.equal(tick1.subscribersChecked, 1);
    assert.ok(tick1.alertsSent >= 1);

    // Run scheduled() tick 2 -> deduped (0 new alerts sent!)
    const tick2 = await scheduled({}, env, {});
    assert.equal(tick2.ok, true);
    assert.equal(tick2.alertsSent, 0);
    assert.ok(tick2.alertsDeduped >= 1);

    // Verify Discord embed & Telegram HTML formatting
    const embed = formatDiscordEmbed({
      symbol: "XMR",
      dexOnly: false,
      shortVenueLabel: "Binance",
      shortApr: 10.95,
      longVenueLabel: "Bybit",
      longApr: -87.6,
      grossSpreadApr: 98.55,
      netSpreadApr: 87.58,
      breakevenDays: 0.78,
      hlOpenInterestUsd: 40_000_000,
      venuesCount: 5,
      arbScore: 86
    });
    assert.equal(embed.embeds.length, 1);
    assert.match(embed.embeds[0].title, /XMR/);
    const tgHtml = formatTelegramHtml({
      symbol: "XMR",
      dexOnly: true,
      shortVenueLabel: "Hyperliquid",
      shortApr: 11,
      longVenueLabel: "Lighter",
      longApr: -65,
      grossSpreadApr: 76,
      netSpreadApr: 70.3,
      breakevenDays: 0.53,
      hlOpenInterestUsd: 40_000_000,
      venuesCount: 4,
      arbScore: 81
    });
    assert.match(tgHtml, /DEX-ONLY/);
    assert.ok(calls.some((c) => c.url.includes("discord.com/api/webhooks")));
    assert.ok(calls.some((c) => c.url.includes("api.telegram.org")));

    // Delete alert
    const delRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/pro/alerts", {
        method: "DELETE",
        headers: authHeader
      }),
      env
    );
    assert.equal(delRes.status, 200);
    assert.equal((await delRes.json()).deleted, true);
  });

  it("serves /api/opportunities (free), /api/pro/opportunities (CSV + full), MCP 3 tools, and discovery docs", async () => {
    const { impl } = mockUpstreamFetch();
    globalThis.fetch = impl;
    const kv = createMockKv();
    const env = { SIGNING_SECRET: TEST_SECRET, FUNDING_KV: kv };
    const now = Math.floor(Date.now() / 1000);
    const proKey = await signKey({ v: 1, t: "pro", exp: now + 86400, iat: now }, TEST_SECRET);

    // Health
    const health = await (await worker.fetch(new Request("https://funding.monis.dpdns.org/api/health"), env)).json();
    assert.equal(health.ok, true);
    assert.equal(health.version, "1.0.0");
    assert.equal(health.storage, "kv");
    assert.equal(health.signingSecret, true);
    assert.equal(health.replayProtection, true);
    assert.ok(health.venues.length >= 6);

    // Dashboard HTML & Glama backlink
    const htmlRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/"), env);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('href="https://glama.ai/mcp/connectors/io.github.adityawirawan002/funding-radar"'));
    assert.ok(html.includes("https://sharp.monis.dpdns.org"));
    assert.ok(html.includes("https://route.monis.dpdns.org"));
    assert.ok(html.includes("https://tools.monis.dpdns.org"));

    // server.json check (<= 100 chars description)
    const srv = await (await worker.fetch(new Request("https://funding.monis.dpdns.org/server.json"), env)).json();
    assert.equal(srv.name, "io.github.adityawirawan002/funding-radar");
    assert.ok(srv.description.length <= 100, `server.json description too long: ${srv.description.length}`);

    // Free opportunities (filtered >=$500K OI -> excludes TINY)
    const freeData = await (await worker.fetch(new Request("https://funding.monis.dpdns.org/api/opportunities"), env)).json();
    assert.equal(freeData.ok, true);
    assert.equal(freeData.tier, "free");
    assert.equal(freeData.count, 3, "default GET /api/opportunities without ?limit must not collapse to 1");
    assert.ok(freeData.opportunities.some((o) => o.symbol === "XMR"));
    assert.ok(!freeData.opportunities.some((o) => o.symbol === "TINY"));

    // Pro opportunities unauthorized -> 401
    const unauth = await worker.fetch(new Request("https://funding.monis.dpdns.org/api/pro/opportunities"), env);
    assert.equal(unauth.status, 401);

    // Pro opportunities JSON + CSV
    const proJson = await (
      await worker.fetch(
        new Request("https://funding.monis.dpdns.org/api/pro/opportunities?minOiUsd=0", {
          headers: { authorization: `Bearer ${proKey}` }
        }),
        env
      )
    ).json();
    assert.equal(proJson.ok, true);
    assert.ok(proJson.opportunities[0].ratesByVenue);

    const proCsvRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/pro/opportunities?format=csv", {
        headers: { authorization: `Bearer ${proKey}` }
      }),
      env
    );
    assert.equal(proCsvRes.status, 200);
    assert.match(proCsvRes.headers.get("content-type"), /text\/csv/);
    assert.match(await proCsvRes.text(), /^symbol,short_venue,/);

    // MCP initialize + tools/list + all 3 tools/call
    const mcpPost = (body, headers = {}) =>
      worker.fetch(
        new Request("https://funding.monis.dpdns.org/mcp", {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(body)
        }),
        env
      );

    const initRes = await (await mcpPost({ jsonrpc: "2.0", id: 1, method: "initialize" })).json();
    assert.equal(initRes.result.protocolVersion, "2025-03-26");

    const listRes = await (await mcpPost({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
    assert.deepEqual(
      listRes.result.tools.map((t) => t.name),
      ["get_top_funding_arbs", "get_symbol_funding_rates", "get_pro_funding_arbs"]
    );

    const topCall = await (
      await mcpPost({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "get_top_funding_arbs", arguments: { dexOnly: true, limit: 5 } }
      })
    ).json();
    assert.equal(topCall.result.structuredContent.tier, "free");
    assert.ok(topCall.result.structuredContent.opportunities.every((o) => o.dexOnly === true));

    const symCall = await (
      await mcpPost({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "get_symbol_funding_rates", arguments: { symbol: "kPEPE" } }
      })
    ).json();
    assert.equal(symCall.result.structuredContent.symbol, "PEPE");
    assert.ok(symCall.result.structuredContent.venuesCount >= 4);

    const proCallDenied = await (
      await mcpPost({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "get_pro_funding_arbs", arguments: {} }
      })
    ).json();
    assert.equal(proCallDenied.error.code, -32001);

    const proCallOk = await (
      await mcpPost(
        {
          jsonrpc: "2.0",
          id: 6,
          method: "tools/call",
          params: { name: "get_pro_funding_arbs", arguments: { limit: 20 } }
        },
        { authorization: `Bearer ${proKey}` }
      )
    ).json();
    assert.equal(proCallOk.result.structuredContent.tier, "pro");
    assert.ok(proCallOk.result.structuredContent.opportunities.length >= 1);
  });

  it("embedded stdio MCP bridge parses args and forwards JSON-RPC cleanly", async () => {
    const opts = parseCliArgs(["--url", "https://example.test/mcp", "--pro-key", "funding_abc"], {});
    assert.equal(opts.endpoint, "https://example.test/mcp");
    assert.equal(opts.proKey, "funding_abc");

    const input = new PassThrough();
    const output = new PassThrough();
    const chunks = [];
    output.on("data", (c) => chunks.push(c.toString("utf8")));

    const fakeFetch = async (_u, init) => {
      const req = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { ok: true } }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    };

    const { done } = startStdioBridge({ input, output, fetchImpl: fakeFetch });
    input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
    input.end();
    await done;
    const line = JSON.parse(chunks.join("").trim());
    assert.equal(line.id, 1);
    assert.equal(line.result.ok, true);

    const forwarded = await forwardJsonRpc(
      { jsonrpc: "2.0", id: 2, method: "ping" },
      { fetchImpl: fakeFetch }
    );
    assert.equal(forwarded[0].id, 2);
  });
});

describe("FundingRadar — Build Integrity & LIVE Read-Only Smoke Test", () => {
  it("dist/worker.mjs is < 450 KB, zero-dependency, and exports fetch + scheduled", () => {
    const manifest = JSON.parse(
      readFileSync(new URL("../dist/manifest.json", import.meta.url), "utf8")
    );
    assert.ok(manifest.bytes > 10_000 && manifest.bytes < 450 * 1024);
    assert.equal(manifest.zeroRuntimeDependencies, true);
    assert.equal(manifest.exportsFetch, true);
    assert.equal(manifest.exportsScheduled, true);
  });

  it("LIVE SMOKE: fetches >= 5 real perp venues and computes liquid spreads (OI >= $500K)", async () => {
    __resetSnapshotCache();
    const snap = await loadSnapshot({ UPSTREAM_TIMEOUT_MS: 10000, GATE_TIMEOUT_MS: 4500 });

    assert.ok(
      snap.activeVenuesCount >= 5,
      `expected >= 5 live venues, got ${snap.activeVenuesCount}: ${snap.activeVenues.join(", ")}`
    );
    const liquid = filterOpportunities(snap.opportunities, { minOiUsd: 500_000 });
    assert.ok(liquid.length >= 10, `expected >= 10 liquid pairs (OI >= $500K), got ${liquid.length}`);

    const liquidDex = filterOpportunities(snap.dexOpportunities, { minOiUsd: 500_000 });
    assert.ok(liquidDex.length >= 5, `expected >= 5 liquid DEX-only pairs, got ${liquidDex.length}`);

    // Verify BTC is present on >= 4 venues with sane APR
    const btc = snap.coins.BTC;
    assert.ok(btc, "BTC must be present in live snapshot");
    assert.ok(Object.keys(btc.ratesByVenue).length >= 4, "BTC should span >= 4 live venues");

    console.log(
      `\n[LIVE SMOKE] Venues live (${snap.activeVenuesCount}): ${snap.activeVenues.join(", ")}`
    );
    console.log(
      `[LIVE SMOKE] Symbols: ${snap.stats.symbolsTracked} | Liquid pairs (OI>=$500K): ${liquid.length} | Liquid DEX-only: ${liquidDex.length}`
    );
    console.log("[LIVE SMOKE] Top 5 Liquid Funding Arbitrage Spreads (OI >= $500K):");
    for (const o of liquid.slice(0, 5)) {
      console.log(
        `  - ${o.symbol.padEnd(8)} Short ${o.shortVenueLabel} (${o.shortApr.toFixed(1)}%) / Long ${o.longVenueLabel} (${o.longApr.toFixed(1)}%) | Gross ${o.grossSpreadApr.toFixed(1)}% | Net7d ${o.netSpreadApr.toFixed(1)}% | HL OI $${(o.hlOpenInterestUsd / 1e6).toFixed(2)}M | ${o.venuesCount} venues | Score ${o.arbScore}`
      );
    }
  });
});
