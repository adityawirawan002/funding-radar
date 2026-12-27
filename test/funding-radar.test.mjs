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
  parsePolymarketPerps,
  filterPolymarketPerps,
  escHtml,
  CURATED_FUNDING_SYMBOLS,
  renderSymbolFundingSeoHtml,
  loadSnapshot,
  signKey,
  verifyKey,
  signCheckoutToken,
  verifyCheckoutToken,
  verifyBasePayment,
  verifySolanaPayment,
  validateAlertInput,
  matchesAlertSubscription,
  formatDiscordEmbed,
  formatTelegramHtml,
  scheduled,
  __resetSnapshotCache,
  __resetMemoryStore,
  resetX402FeePayerCache,
  renderFundingRssXml,
  renderFundingJsonFeed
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
  const pmInstruments = [
    { instrument_id: 1, category: "crypto", symbol: "BTC-USD", display_symbol: "BTC-USD", base_asset: "BTC", funding_interval: "1h", max_leverage: 50 },
    { instrument_id: 2, category: "crypto", symbol: "KPEPE-USD", display_symbol: "1000PEPE-USD", base_asset: "KPEPE", funding_interval: "1h", max_leverage: 20 },
    { instrument_id: 3, category: "pre_ipo", symbol: "OPENAI-USD", display_symbol: "OPENAI-USD", base_asset: "OPENAI", funding_interval: "1h", max_leverage: 10 },
    { instrument_id: 4, category: "commodity", symbol: "H100-USD", display_symbol: "H100-USD", base_asset: "H100", funding_interval: "1h", max_leverage: 10 },
    { instrument_id: 5, category: "equity", symbol: "NVDA-USD", display_symbol: "NVDA-USD", base_asset: "NVDA", funding_interval: "1h", max_leverage: 20 }
  ];
  const pmTickers = [
    { instrument_id: 1, symbol: "BTC-USD", index_price: "50000", mark_price: "50010", last_price: "50005", open_interest: "160", long_count: 700, short_count: 250, funding_rate: "0.000065525", next_funding: 1800000000000 },
    { instrument_id: 2, symbol: "KPEPE-USD", index_price: "0.02", mark_price: "0.02", last_price: "0.02", open_interest: "25000000", long_count: 85, short_count: 42, funding_rate: "0.00002", next_funding: 1800000000000 },
    { instrument_id: 3, symbol: "OPENAI-USD", index_price: "1500", mark_price: "1501.6", last_price: "1501.6", open_interest: "375", long_count: 115, short_count: 89, funding_rate: "0.0002453", next_funding: 1800000000000 },
    { instrument_id: 4, symbol: "H100-USD", index_price: "2.67", mark_price: "2.67", last_price: "2.67", open_interest: "17100", long_count: 31, short_count: 30, funding_rate: "-0.0003627", next_funding: 1800000000000 },
    { instrument_id: 5, symbol: "NVDA-USD", index_price: "140", mark_price: "140", last_price: "140", open_interest: "15000", long_count: 500, short_count: 120, funding_rate: "0.0000084", next_funding: 1800000000000 }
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
    if (u.includes("api.perpetuals.polymarket.com/v1/info/instruments")) return new Response(JSON.stringify(pmInstruments), { status: 200 });
    if (u.includes("api.perpetuals.polymarket.com/v1/info/tickers")) return new Response(JSON.stringify(pmTickers), { status: 200 });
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
    assert.equal(normalizeSymbol("BTC-USD", "polymarket_perps"), "BTC");
    assert.equal(normalizeSymbol("HYPE-USD", "polymarket_perps"), "HYPE");
    assert.equal(normalizeSymbol("FARTCOIN-USD", "polymarket_perps"), "FARTCOIN");
    assert.equal(normalizeSymbol("KPEPE-USD", "polymarket_perps"), "PEPE");
    assert.equal(normalizeSymbol("BTCUSDT", "polymarket_perps"), null);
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

  it("enforces stateless 2-step Base USDC checkout ($9 pass & $25 pro), 0 KV writes on checkout, and strict 409 no-leak replay protection", async () => {
    const now = Math.floor(Date.now() / 1000);
    const buyerAddr = "0x1111111111111111111111111111111111111111";
    const otherAddr = "0x2222222222222222222222222222222222222222";
    const tx25 = "0x" + "a".repeat(64);
    const tx9 = "0x" + "b".repeat(64);
    const txLow = "0x" + "c".repeat(64);
    const paddedTo = "0x" + "0".repeat(24) + PAY_BASE.slice(2).toLowerCase();
    const padAddr = (addr) => "0x" + "0".repeat(24) + addr.slice(2).toLowerCase();

    const kv = createMockKv();
    const env = { SIGNING_SECRET: TEST_SECRET, FUNDING_KV: kv };

    // Step 0: Fail closed 503 if secret unset
    const noSecretRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", plan: "pass7" })
      }),
      {}
    );
    assert.equal(noSecretRes.status, 503);

    // Step 1: Create Base pass7 checkout (0 KV writes!)
    const c9Res = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", plan: "pass7", payerAddress: buyerAddr.toUpperCase().replace("0X", "0x") })
      }),
      env
    );
    assert.equal(c9Res.status, 201);
    const c9 = await c9Res.json();
    assert.equal(c9.ok, true);
    assert.equal(c9.chain, "base");
    assert.equal(c9.plan, "pass7");
    assert.equal(c9.receiver, PAY_BASE);
    assert.equal(c9.usdcContract, USDC_BASE);
    assert.equal(c9.payerAddress, buyerAddr);
    assert.ok(c9.intentId.startsWith("pi_"));
    assert.ok(c9.exactAmountMicros >= 9_000_001 && c9.exactAmountMicros <= 9_009_999);
    assert.match(c9.exactAmountUsdc, /^9\.00\d{4}$/);
    assert.equal(kv.store.size, 0, "POST /api/checkout must perform 0 KV writes");

    // Step 1b: Create Base pro30 checkout (0 KV writes!)
    const c25Res = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", plan: "pro30" })
      }),
      env
    );
    assert.equal(c25Res.status, 201);
    const c25 = await c25Res.json();
    assert.ok(c25.exactAmountMicros >= 25_000_001 && c25.exactAmountMicros <= 25_009_999);
    assert.equal(kv.store.size, 0, "POST /api/checkout must perform 0 KV writes");

    const txMap = {
      [tx9]: { amt: BigInt(c9.exactAmountMicros), from: buyerAddr, ts: now },
      [tx25]: { amt: BigInt(c25.exactAmountMicros), from: otherAddr, ts: now },
      [txLow]: { amt: 5_000_000n, from: buyerAddr, ts: now }
    };

    globalThis.fetch = async (_url, init) => {
      const rpc = JSON.parse(String(init.body || "{}"));
      if (rpc.method === "eth_getBlockByNumber") {
        const blockNum = rpc.params?.[0];
        const ts = blockNum === "0x200" ? now - 3600 : now;
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: { timestamp: `0x${ts.toString(16)}` } }),
          { status: 200 }
        );
      }
      const hash = rpc.params?.[0];
      const entry = txMap[hash] || { amt: 9_000_000n, from: otherAddr, ts: now };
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
                topics: [TRANSFER_TOPIC, padAddr(entry.from), paddedTo],
                data: "0x" + entry.amt.toString(16)
              }
            ]
          }
        }),
        { status: 200 }
      );
    };

    // Direct helper check for $5 (below $9 min when exactAmountMicros omitted)
    const lowRes = await verifyBasePayment(txLow, { now });
    assert.equal(lowRes.ok, false);
    assert.equal(lowRes.status, 402);
    assert.equal(lowRes.code, "insufficient_amount");

    // Activate $9 pass with valid checkoutToken
    const r9 = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: c9.checkoutToken, chain: "base", txHash: tx9 })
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
    assert.equal(kv.store.size, 1, "Activation writes exactly 1 replay key");
    assert.equal(kv.store.get(`tx:base:${tx9}`).value.includes(d9.apiKey), false, "KV replay record must NOT store apiKey");

    // Replay of same active tx MUST return 409 tx_already_used with ZERO key leakage
    const r9Again = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: c9.checkoutToken, chain: "base", txHash: tx9 })
      }),
      env
    );
    const d9Again = await r9Again.json();
    assert.equal(r9Again.status, 409);
    assert.equal(d9Again.error, "tx_already_used");
    assert.equal(d9Again.apiKey, undefined);
    assert.equal(JSON.stringify(d9Again).includes("funding_"), false);

    // Activate $25 Pro 30 with valid checkoutToken
    const r25 = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: c25.checkoutToken, chain: "base", txHash: tx25 })
      }),
      env
    );
    const d25 = await r25.json();
    assert.equal(r25.status, 200);
    assert.equal(d25.tier, "pro");
    assert.equal(d25.expiresInDays, 30);
  });

  it("enforces stateless 2-step Solana SPL USDC checkout and payer/timestamp/amount binding", async () => {
    const now = Math.floor(Date.now() / 1000);
    const solPayer = "7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV";
    const sig25 = "5".repeat(87);
    const sigLow = "4".repeat(87);

    const kv = createMockKv();
    const env = { PRO_HMAC_SECRET: TEST_SECRET, SIGNING_SECRET: TEST_SECRET, FUNDING_KV: kv };

    const checkoutRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "solana", plan: "pro30", payerAddress: solPayer })
      }),
      env
    );
    assert.equal(checkoutRes.status, 201);
    const checkout = await checkoutRes.json();
    assert.equal(checkout.chain, "solana");
    assert.equal(checkout.receiver, PAY_SOL);
    assert.equal(checkout.usdcContract, USDC_SOL);
    assert.equal(checkout.payerAddress, solPayer);
    assert.equal(kv.store.size, 0);

    globalThis.fetch = async (_url, init) => {
      const rpc = JSON.parse(String(init.body || "{}"));
      const sig = rpc.params?.[0];
      const delta = sig === sig25 ? BigInt(checkout.exactAmountMicros) : 5_000_000n;
      const postAmt = (10_000_000n + delta).toString();
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            slot: 123456,
            blockTime: now,
            transaction: {
              message: {
                accountKeys: [{ pubkey: solPayer, signer: true, writable: true }]
              }
            },
            meta: {
              err: null,
              preTokenBalances: [
                { mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: "10000000" } },
                { mint: USDC_SOL, owner: solPayer, uiTokenAmount: { amount: "50000000" } }
              ],
              postTokenBalances: [
                { mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: postAmt } },
                { mint: USDC_SOL, owner: solPayer, uiTokenAmount: { amount: (50_000_000n - delta).toString() } }
              ]
            }
          }
        }),
        { status: 200 }
      );
    };

    const actRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: checkout.checkoutToken, txHash: sig25 })
      }),
      env
    );
    assert.equal(actRes.status, 200);
    const actData = await actRes.json();
    assert.equal(actData.tier, "pro");
    assert.equal(actData.expiresInDays, 30);
    assert.ok(actData.apiKey.startsWith("funding_"));

    // Replay returns 409 without leaking key
    const replayRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: checkout.checkoutToken, txHash: sig25 })
      }),
      env
    );
    assert.equal(replayRes.status, 409);
    const replayData = await replayRes.json();
    assert.equal(replayData.error, "tx_already_used");
    assert.equal(replayData.apiKey, undefined);

    const low = await verifySolanaPayment(sigLow, { now });
    assert.equal(low.ok, false);
    assert.equal(low.status, 402);
  });

  it("blocks payment spoofing attacks: unbound activate, tampered/expired token, historical tx, round amount, wrong payer, missing timestamp", async () => {
    const now = Math.floor(Date.now() / 1000);
    const kv = createMockKv();
    const env = { PRO_HMAC_SECRET: TEST_SECRET, SIGNING_SECRET: TEST_SECRET, FUNDING_KV: kv };
    const buyerBase = "0x3333333333333333333333333333333333333333";
    const attackerBase = "0x4444444444444444444444444444444444444444";
    const buyerSol = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
    const attackerSol = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
    const padAddr = (addr) => "0x" + "0".repeat(24) + addr.slice(2).toLowerCase();
    const paddedTo = padAddr(PAY_BASE);
    const txBase = "0x" + "d".repeat(64);
    const sigSol = "6".repeat(87);

    // 1. Unbound activate (missing checkoutToken) -> 400 checkout_intent_required
    const unboundRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", txHash: txBase })
      }),
      env
    );
    assert.equal(unboundRes.status, 400);
    assert.equal((await unboundRes.json()).error, "checkout_intent_required");

    // 2. Tampered & wrong-secret checkoutToken -> 403 invalid_checkout_token
    const cRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chain: "base", plan: "pass7", payerAddress: buyerBase })
      }),
      env
    );
    const checkout = await cRes.json();
    const tamperedToken = `${checkout.checkoutToken.slice(0, -3)}AAA`;
    const tamperRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: tamperedToken, txHash: txBase })
      }),
      env
    );
    assert.equal(tamperRes.status, 403);
    assert.equal((await tamperRes.json()).error, "invalid_checkout_token");

    const wrongSecretToken = await signCheckoutToken(
      {
        v: 1,
        id: "pi_deadbeef12345678",
        chain: "base",
        plan: "pass7",
        exactAmountMicros: 9_001_234,
        payerAddress: null,
        iat: now,
        exp: now + 1800,
        n: "1234567890abcdef"
      },
      "wrong-secret"
    );
    const wrongSecretRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: wrongSecretToken, txHash: txBase })
      }),
      env
    );
    assert.equal(wrongSecretRes.status, 403);
    assert.equal((await wrongSecretRes.json()).error, "invalid_checkout_token");

    // 3. Expired checkoutToken -> 410 intent_expired
    const expiredToken = await signCheckoutToken(
      {
        v: 1,
        id: "pi_0011223344556677",
        chain: "base",
        plan: "pass7",
        exactAmountMicros: 9_004_321,
        payerAddress: null,
        iat: now - 3600,
        exp: now - 60,
        n: "abcdef0123456789"
      },
      TEST_SECRET
    );
    const expRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: expiredToken, txHash: txBase })
      }),
      env
    );
    assert.equal(expRes.status, 410);
    assert.equal((await expRes.json()).error, "intent_expired");
    assert.equal((await verifyCheckoutToken(expiredToken, TEST_SECRET, now)).reason, "expired");

    // Helper to mock Base RPC per scenario
    const makeBaseFetch = ({ amt, from, blockTs, failBlock = false }) => async (_url, init) => {
      const rpc = JSON.parse(String(init.body || "{}"));
      if (rpc.method === "eth_getBlockByNumber") {
        if (failBlock) return new Response("err", { status: 500 });
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: blockTs == null ? {} : { timestamp: "0x" + blockTs.toString(16) }
          }),
          { status: 200 }
        );
      }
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
                topics: [TRANSFER_TOPIC, padAddr(from), paddedTo],
                data: "0x" + BigInt(amt).toString(16)
              }
            ]
          }
        }),
        { status: 200 }
      );
    };

    // 4. Historical tx predating checkout -> 422 tx_predates_checkout
    globalThis.fetch = makeBaseFetch({
      amt: checkout.exactAmountMicros,
      from: buyerBase,
      blockTs: now - 600
    });
    const predateRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: checkout.checkoutToken, txHash: txBase })
      }),
      env
    );
    assert.equal(predateRes.status, 422);
    assert.equal((await predateRes.json()).error, "tx_predates_checkout");

    // 4b. After checkout expiry -> 422 tx_after_checkout_expiry
    const afterExpiry = await verifyBasePayment(txBase, {
      exactAmountMicros: checkout.exactAmountMicros,
      minTimestamp: now - 15,
      maxTimestamp: now + 100,
      payerAddress: buyerBase,
      now,
      fetchImpl: makeBaseFetch({
        amt: checkout.exactAmountMicros,
        from: buyerBase,
        blockTs: now + 500
      })
    });
    assert.equal(afterExpiry.ok, false);
    assert.equal(afterExpiry.status, 422);
    assert.equal(afterExpiry.code, "tx_after_checkout_expiry");

    // 4c. Fail closed when Base block timestamp unavailable
    const missingTs = await verifyBasePayment(txBase, {
      exactAmountMicros: checkout.exactAmountMicros,
      minTimestamp: now - 15,
      maxTimestamp: now + 2100,
      payerAddress: buyerBase,
      now,
      fetchImpl: makeBaseFetch({
        amt: checkout.exactAmountMicros,
        from: buyerBase,
        blockTs: null,
        failBlock: true
      })
    });
    assert.equal(missingTs.ok, false);
    assert.equal(missingTs.status, 502);

    // 5. Round/wrong amount (9.000000 instead of exact 9.00xxxx) -> 422 exact_amount_mismatch
    globalThis.fetch = makeBaseFetch({
      amt: 9_000_000,
      from: buyerBase,
      blockTs: now
    });
    const roundRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: checkout.checkoutToken, txHash: txBase })
      }),
      env
    );
    assert.equal(roundRes.status, 422);
    assert.equal((await roundRes.json()).error, "exact_amount_mismatch");

    // 6. Wrong payerAddress on Base -> 422 payer_mismatch
    globalThis.fetch = makeBaseFetch({
      amt: checkout.exactAmountMicros,
      from: attackerBase,
      blockTs: now
    });
    const wrongPayerBaseRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/activate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ checkoutToken: checkout.checkoutToken, txHash: txBase })
      }),
      env
    );
    assert.equal(wrongPayerBaseRes.status, 422);
    assert.equal((await wrongPayerBaseRes.json()).error, "payer_mismatch");

    // 7. Solana wrong amount, wrong payer, predating checkout, and missing blockTime fail-closed
    const makeSolFetch = ({ delta, sender, feePayer, blockTime }) => async () =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            slot: 999,
            blockTime,
            transaction: { message: { accountKeys: [{ pubkey: feePayer, signer: true }] } },
            meta: {
              err: null,
              preTokenBalances: [
                { mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: "1000000" } },
                { mint: USDC_SOL, owner: sender, uiTokenAmount: { amount: "50000000" } }
              ],
              postTokenBalances: [
                { mint: USDC_SOL, owner: PAY_SOL, uiTokenAmount: { amount: (1_000_000n + BigInt(delta)).toString() } },
                { mint: USDC_SOL, owner: sender, uiTokenAmount: { amount: (50_000_000n - BigInt(delta)).toString() } }
              ]
            }
          }
        }),
        { status: 200 }
      );

    const solMismatch = await verifySolanaPayment(sigSol, {
      exactAmountMicros: 9_001_234,
      minTimestamp: now - 15,
      maxTimestamp: now + 2100,
      payerAddress: buyerSol,
      now,
      fetchImpl: makeSolFetch({ delta: 9_000_000, sender: buyerSol, feePayer: buyerSol, blockTime: now })
    });
    assert.equal(solMismatch.ok, false);
    assert.equal(solMismatch.status, 422);
    assert.equal(solMismatch.code, "exact_amount_mismatch");

    const solWrongPayer = await verifySolanaPayment(sigSol, {
      exactAmountMicros: 9_001_234,
      minTimestamp: now - 15,
      maxTimestamp: now + 2100,
      payerAddress: buyerSol,
      now,
      fetchImpl: makeSolFetch({ delta: 9_001_234, sender: attackerSol, feePayer: attackerSol, blockTime: now })
    });
    assert.equal(solWrongPayer.ok, false);
    assert.equal(solWrongPayer.status, 422);
    assert.equal(solWrongPayer.code, "payer_mismatch");

    const solPredate = await verifySolanaPayment(sigSol, {
      exactAmountMicros: 9_001_234,
      minTimestamp: now - 15,
      maxTimestamp: now + 2100,
      payerAddress: buyerSol,
      now,
      fetchImpl: makeSolFetch({ delta: 9_001_234, sender: buyerSol, feePayer: buyerSol, blockTime: now - 600 })
    });
    assert.equal(solPredate.ok, false);
    assert.equal(solPredate.status, 422);
    assert.equal(solPredate.code, "tx_predates_checkout");

    const solMissingTime = await verifySolanaPayment(sigSol, {
      exactAmountMicros: 9_001_234,
      minTimestamp: now - 15,
      maxTimestamp: now + 2100,
      payerAddress: buyerSol,
      now,
      fetchImpl: makeSolFetch({ delta: 9_001_234, sender: buyerSol, feePayer: buyerSol, blockTime: null })
    });
    assert.equal(solMissingTime.ok, false);
    assert.equal(solMissingTime.status, 502);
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
    assert.ok(html.includes("https://swap.monis.dpdns.org"));
    assert.ok(html.includes("npx @moni73/swap-widget"));
    assert.ok(html.includes("npx @moni73/sharp-poly-cli"));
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
      [
        "get_top_funding_arbs",
        "get_symbol_funding_rates",
        "get_pro_funding_arbs",
        "get_polymarket_perps_funding"
      ]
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

  it("serves Polymarket Perps 8th venue integration: normalization, /api/polymarket-perps, SEO page, sitemap, CSP, and MCP tool", async () => {
    const { impl } = mockUpstreamFetch();
    globalThis.fetch = impl;
    const env = { SIGNING_SECRET: TEST_SECRET, FUNDING_KV: createMockKv() };

    // 1. Unit check parsePolymarketPerps & filterPolymarketPerps
    const parsed = parsePolymarketPerps(
      [
        { instrument_id: 1, category: "pre_ipo", symbol: "OPENAI-USD", base_asset: "OPENAI", funding_interval: "1h", max_leverage: 10 },
        { instrument_id: 2, category: "commodity", symbol: "H100-USD", base_asset: "H100", funding_interval: "1h", max_leverage: 10 },
        { instrument_id: 3, category: "crypto", symbol: "BTC-USD", base_asset: "BTC", funding_interval: "1h", max_leverage: 50 }
      ],
      [
        { instrument_id: 1, symbol: "OPENAI-USD", mark_price: "1500", open_interest: "400", long_count: 100, short_count: 80, funding_rate: "0.0002453" },
        { instrument_id: 2, symbol: "H100-USD", mark_price: "2.5", open_interest: "20000", long_count: 30, short_count: 25, funding_rate: "-0.0003627" },
        { instrument_id: 3, symbol: "BTC-USD", mark_price: "50000", open_interest: "160", long_count: 700, short_count: 250, funding_rate: "0.000065525" }
      ]
    );
    assert.equal(parsed.totalMarkets, 3);
    assert.equal(parsed.isDex, true);
    assert.equal(parsed.markets[0].symbol, "H100-USD");
    assert.ok(Math.abs(parsed.markets[0].fundingAprPct - -317.73) < 0.1);
    assert.equal(parsed.markets[1].symbol, "OPENAI-USD");
    assert.ok(Math.abs(parsed.markets[1].fundingAprPct - 214.88) < 0.1);
    assert.equal(parsed.markets[2].symbol, "BTC-USD");
    assert.equal(parsed.markets[2].oiUsd, 8_000_000);
    assert.equal(parsed.markets[2].normalizedSymbol, "BTC");
    assert.equal(parsed.markets[0].normalizedSymbol, null);

    const byOi = filterPolymarketPerps(parsed.markets, { sort: "oi" });
    assert.equal(byOi[0].symbol, "BTC-USD");
    const gpuOnly = filterPolymarketPerps(parsed.markets, { category: "gpu" });
    assert.equal(gpuOnly.length, 1);
    assert.equal(gpuOnly[0].symbol, "H100-USD");

    // 2. Cross-venue snapshot includes polymarket_perps as DEX venue on BTC & PEPE (and NOT OPENAI)
    const snap = await loadSnapshot(env);
    assert.ok(snap.activeVenues.includes("polymarket_perps"));
    assert.ok(snap.coins.BTC.ratesByVenue.polymarket_perps);
    assert.equal(snap.coins.BTC.ratesByVenue.polymarket_perps.type, "dex");
    assert.ok(snap.coins.PEPE.ratesByVenue.polymarket_perps);
    assert.equal(snap.coins.OPENAI, undefined, "non-crypto pre_ipo should not pollute crypto cross-venue arb map");
    const btcDexOpp = snap.dexOpportunities.find((o) => o.symbol === "BTC");
    assert.ok(btcDexOpp, "BTC DEX opportunity should exist");
    assert.equal(btcDexOpp.shortVenue, "polymarket_perps", "highest-APR BTC DEX short leg should be Polymarket Perps");

    // 3. GET /api/polymarket-perps
    const apiRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/polymarket-perps?sort=apr"),
      env
    );
    assert.equal(apiRes.status, 200);
    assert.equal(apiRes.headers.get("access-control-allow-origin"), "*");
    const apiData = await apiRes.json();
    assert.equal(apiData.ok, true);
    assert.equal(apiData.venue, "polymarket_perps");
    assert.equal(apiData.totalMarkets, 5);
    assert.equal(apiData.markets[0].symbol, "H100-USD");
    assert.ok(typeof apiData.markets[0].oiUsd === "number");
    assert.ok(typeof apiData.markets[0].longCount === "number");
    assert.ok(typeof apiData.markets[0].shortCount === "number");
    assert.ok(typeof apiData.markets[0].fundingRate1h === "number");
    assert.ok(typeof apiData.markets[0].fundingAprPct === "number");

    const oiApiData = await (
      await worker.fetch(
        new Request("https://funding.monis.dpdns.org/api/polymarket-perps?sort=oi&category=pre_ipo"),
        env
      )
    ).json();
    assert.equal(oiApiData.count, 1);
    assert.equal(oiApiData.markets[0].symbol, "OPENAI-USD");

    // 4. GET /polymarket-perps-funding SSR SEO page + CSP allows Cloudflare Web Analytics
    const seoRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/polymarket-perps-funding"),
      env
    );
    assert.equal(seoRes.status, 200);
    assert.match(seoRes.headers.get("content-type"), /text\/html/);
    const csp = seoRes.headers.get("content-security-policy") || "";
    assert.match(csp, /script-src[^;]*https:\/\/static\.cloudflareinsights\.com/);
    assert.match(csp, /connect-src[^;]*https:\/\/cloudflareinsights\.com/);
    const seoHtml = await seoRes.text();
    assert.match(seoHtml, /<link rel="canonical" href="https:\/\/funding\.monis\.dpdns\.org\/polymarket-perps-funding">/);
    assert.match(seoHtml, /"@type":"WebApplication"/);
    assert.match(seoHtml, /OPENAI-USD/);
    assert.match(seoHtml, /H100-USD/);
    assert.match(seoHtml, /Rebalance Collateral via AgentRoute/);
    assert.match(seoHtml, /Trade Polymarket CLOB V2 on Sharp/);
    assert.match(seoHtml, /npx @moni73\/swap-widget/);
    assert.match(seoHtml, /npx @moni73\/sharp-poly-cli/);

    // 5. GET /robots.txt, /sitemap.xml, /.well-known/mcp.json
    const robotsText = await (await worker.fetch(new Request("https://funding.monis.dpdns.org/robots.txt"), env)).text();
    assert.match(robotsText, /Sitemap: https:\/\/funding\.monis\.dpdns\.org\/sitemap\.xml/);
    const sitemapText = await (await worker.fetch(new Request("https://funding.monis.dpdns.org/sitemap.xml"), env)).text();
    assert.match(sitemapText, /https:\/\/funding\.monis\.dpdns\.org\/<\/loc>/);
    assert.match(sitemapText, /https:\/\/funding\.monis\.dpdns\.org\/polymarket-perps-funding<\/loc>/);
    assert.match(sitemapText, /https:\/\/funding\.monis\.dpdns\.org\/llms\.txt<\/loc>/);
    const mcpWellKnown = await (await worker.fetch(new Request("https://funding.monis.dpdns.org/.well-known/mcp.json"), env)).json();
    assert.ok(mcpWellKnown.tools.some((t) => t.name === "get_polymarket_perps_funding"));

    // 6. POST /mcp get_polymarket_perps_funding
    const mcpRes = await (
      await worker.fetch(
        new Request("https://funding.monis.dpdns.org/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 77,
            method: "tools/call",
            params: {
              name: "get_polymarket_perps_funding",
              arguments: { category: "pre_ipo", sort: "apr", limit: 10 }
            }
          })
        }),
        env
      )
    ).json();
    assert.equal(mcpRes.result.structuredContent.ok, true);
    assert.equal(mcpRes.result.structuredContent.venue, "polymarket_perps");
    assert.equal(mcpRes.result.structuredContent.count, 1);
    assert.equal(mcpRes.result.structuredContent.markets[0].symbol, "OPENAI-USD");
  });
});

describe("FundingRadar — x402 v2+v1 Pay-Per-Call Endpoint & Discovery", () => {
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    __resetMemoryStore();
    __resetSnapshotCache();
    resetX402FeePayerCache();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it("serves /.well-known/x402 discovery, 402 challenge, fail-closed verify/settle, Base & Solana Pro funding data, and replay protection", async () => {
    const liveFeePayer = "LivePayAIFeePayer11111111111111111111111111";
    const baseTx = "0x" + "cd".repeat(32);
    const solSig = "5SolanaX402FundingSig111111111111111111111111111111";
    const makeJsonRes = (obj, status = 200) =>
      new Response(JSON.stringify(obj), {
        status,
        headers: { "content-type": "application/json" }
      });

    const kv = createMockKv();
    let kvWrites = 0;
    const origPut = kv.put.bind(kv);
    kv.put = async (key, value, opts) => {
      kvWrites += 1;
      return origPut(key, value, opts);
    };
    const env = {
      SIGNING_SECRET: TEST_SECRET,
      FUNDING_KV: kv,
      PUBLIC_BASE_URL: "https://funding.monis.dpdns.org"
    };

    let supportedCalls = 0;
    const verifyCalls = [];
    const settleCalls = [];
    const facilitatorSeq = [];
    let verifyHandler = async () => makeJsonRes({ isValid: true });
    let settleHandler = async () => makeJsonRes({ success: true, transaction: baseTx });

    const { impl } = mockUpstreamFetch({
      handler: async (u, init = {}) => {
        if (u === "https://facilitator.payai.network/supported") {
          supportedCalls += 1;
          return makeJsonRes({
            kinds: [
              {
                x402Version: 2,
                scheme: "exact",
                network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
                extra: { feePayer: liveFeePayer }
              }
            ]
          });
        }
        if (u === "https://facilitator.payai.network/verify") {
          facilitatorSeq.push("verify");
          verifyCalls.push(JSON.parse(String(init.body || "{}")));
          return verifyHandler(init);
        }
        if (u === "https://facilitator.payai.network/settle") {
          facilitatorSeq.push("settle");
          settleCalls.push(JSON.parse(String(init.body || "{}")));
          return settleHandler(init);
        }
        return null;
      }
    });
    globalThis.fetch = impl;

    // 1) GET /.well-known/x402 discovery (0 KV writes, Cache-Control: public, max-age=300)
    const discRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/.well-known/x402"),
      env
    );
    assert.equal(discRes.status, 200);
    assert.equal(discRes.headers.get("cache-control"), "public, max-age=300");
    assert.equal(discRes.headers.get("access-control-allow-origin"), "*");
    assert.match(
      discRes.headers.get("access-control-expose-headers") || "",
      /PAYMENT-REQUIRED.*PAYMENT-RESPONSE.*X-PAYMENT-RESPONSE/
    );
    assert.equal(kvWrites, 0, "Discovery must perform 0 KV writes");
    assert.equal(supportedCalls, 1);
    const disc = await discRes.json();
    assert.equal(disc.x402Version, 2);
    assert.equal(disc.feePayer, liveFeePayer);
    assert.deepEqual(disc.resources, [
      "https://funding.monis.dpdns.org/api/x402/funding"
    ]);
    assert.equal(disc.endpoints.length, 1);
    assert.equal(disc.endpoints[0].method, "GET");
    assert.equal(disc.endpoints[0].price.amountAtomic, "10000");
    assert.equal(disc.endpoints[0].price.amountUsd, "0.01");
    assert.equal(disc.endpoints[0].accepts.length, 2);
    assert.equal(disc.endpoints[0].accepts[0].network, "eip155:8453");
    assert.equal(disc.endpoints[0].accepts[0].asset, USDC_BASE);
    assert.equal(disc.endpoints[0].accepts[0].payTo, PAY_BASE);
    assert.equal(disc.endpoints[0].accepts[0].extra.name, "USD Coin");
    assert.equal(disc.endpoints[0].accepts[0].extra.version, "2");
    assert.equal(
      disc.endpoints[0].accepts[1].network,
      "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"
    );
    assert.equal(disc.endpoints[0].accepts[1].asset, USDC_SOL);
    assert.equal(disc.endpoints[0].accepts[1].payTo, PAY_SOL);
    assert.equal(disc.endpoints[0].accepts[1].extra.feePayer, liveFeePayer);

    // 2) GET /api/x402/funding without payment header -> 402 + base64 PAYMENT-REQUIRED
    const chalRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding"),
      env
    );
    assert.equal(chalRes.status, 402);
    const chalHeader = chalRes.headers.get("payment-required");
    assert.ok(chalHeader, "402 response must include PAYMENT-REQUIRED header");
    const decodedHeader = JSON.parse(Buffer.from(chalHeader, "base64").toString("utf8"));
    const chalBody = await chalRes.json();
    assert.equal(chalBody.x402Version, 2);
    assert.equal(
      chalBody.resource.url,
      "https://funding.monis.dpdns.org/api/x402/funding"
    );
    assert.equal(chalBody.accepts.length, 2);
    assert.equal(chalBody.accepts[0].amount, "10000");
    assert.deepEqual(decodedHeader, chalBody);
    assert.equal(kvWrites, 0, "402 challenge must perform 0 KV writes");

    // 3) Malformed base64 & unsupported network -> 402
    const badB64Res = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding", {
        headers: { "PAYMENT-SIGNATURE": "%%%not-base64%%%" }
      }),
      env
    );
    assert.equal(badB64Res.status, 402);
    assert.equal((await badB64Res.json()).error, "invalid_payment_payload");

    const badNetHeader = Buffer.from(
      JSON.stringify({ x402Version: 2, network: "eip155:137", payload: {} })
    ).toString("base64");
    const badNetRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding", {
        headers: { "PAYMENT-SIGNATURE": badNetHeader }
      }),
      env
    );
    assert.equal(badNetRes.status, 402);
    assert.equal((await badNetRes.json()).error, "unsupported_network");

    // 4) Fail-closed PayAI /verify rejection & network failure -> 402, 0 KV writes
    const baseSigHeader = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        accepted: { network: "eip155:8453", scheme: "exact" },
        payload: {
          signature: "0xdeadbeef",
          payer: "0x2222222222222222222222222222222222222222"
        }
      })
    ).toString("base64");

    verifyHandler = async () =>
      makeJsonRes({ isValid: false, invalidReason: "invalid_signature" });
    const verifyFailRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(verifyFailRes.status, 402);
    assert.equal((await verifyFailRes.json()).error, "payment_verification_failed");
    assert.equal(kvWrites, 0, "Failed verify must perform 0 KV writes");

    verifyHandler = async () => {
      throw new Error("facilitator offline");
    };
    const verifyNetRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(verifyNetRes.status, 402);
    assert.equal((await verifyNetRes.json()).error, "payment_verification_failed");

    // 5) PayAI verify OK + settle failure / missing tx -> 402 fail-closed, 0 KV writes
    verifyHandler = async () => makeJsonRes({ isValid: true });
    settleHandler = async () =>
      makeJsonRes({ success: false, errorReason: "insufficient_funds" });
    const settleFailRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(settleFailRes.status, 402);
    assert.equal((await settleFailRes.json()).error, "payment_settlement_failed");

    settleHandler = async () => makeJsonRes({ success: true });
    const missingTxRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(missingTxRes.status, 402);
    assert.equal((await missingTxRes.json()).error, "payment_settlement_failed");
    assert.equal(kvWrites, 0, "Failed settle must perform 0 KV writes");

    // 6) Valid Base v2 settlement -> 200 + full Pro funding dataset + PAYMENT-RESPONSE
    settleHandler = async () =>
      makeJsonRes({
        success: true,
        transaction: baseTx.toUpperCase(),
        payer: "0x2222222222222222222222222222222222222222"
      });
    const baseOkRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding?minOiUsd=0", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(baseOkRes.status, 200);
    const baseReceiptHdr = baseOkRes.headers.get("payment-response");
    assert.ok(baseReceiptHdr, "200 response must include PAYMENT-RESPONSE header");
    const baseReceipt = JSON.parse(Buffer.from(baseReceiptHdr, "base64").toString("utf8"));
    assert.equal(baseReceipt.success, true);
    assert.equal(baseReceipt.x402Version, 2);
    assert.equal(baseReceipt.network, "eip155:8453");
    assert.equal(baseReceipt.transaction, baseTx);
    assert.equal(baseReceipt.amount, "10000");
    assert.equal(baseReceipt.asset, USDC_BASE);
    assert.equal(baseReceipt.payTo, PAY_BASE);

    const baseBody = await baseOkRes.json();
    assert.equal(baseBody.ok, true);
    assert.equal(baseBody.tier, "pro");
    assert.equal(baseBody.paymentMethod, "x402");
    assert.equal(baseBody.count, 4);
    assert.equal(baseBody.opportunities.length, 4);
    assert.ok(baseBody.opportunities[0].ratesByVenue, "Pro rows must include full venue matrix");
    assert.ok(baseBody.coins.BTC && baseBody.coins.XMR && baseBody.coins.TINY);
    assert.ok(Array.isArray(baseBody.dexOpportunities) && baseBody.dexOpportunities.length >= 1);
    assert.ok(baseBody.venueHealth.length >= 7);
    assert.ok(baseBody.feeModel && baseBody.stats);
    assert.equal(baseBody.payment.chain, "base");
    assert.equal(baseBody.payment.txHash, baseTx);
    assert.equal(baseBody.payment.amountAtomic, "10000");
    assert.equal(baseBody.payment.amountUsdc, 0.01);
    assert.ok(kvWrites >= 2, "Settlement must persist replay keys to KV");

    assert.deepEqual(facilitatorSeq.slice(-2), ["verify", "settle"]);
    const lastVerify = verifyCalls[verifyCalls.length - 1];
    assert.equal(lastVerify.x402Version, 2);
    assert.equal(lastVerify.paymentRequirements.amount, "10000");
    assert.equal(lastVerify.paymentRequirements.network, "eip155:8453");
    assert.equal(lastVerify.paymentRequirements.asset, USDC_BASE);
    assert.equal(lastVerify.paymentRequirements.payTo, PAY_BASE);
    assert.equal(
      lastVerify.paymentRequirements.extra.resource,
      "https://funding.monis.dpdns.org/api/x402/funding"
    );
    assert.equal(lastVerify.paymentRequirements.maxTimeoutSeconds, 120);
    const lastSettle = settleCalls[settleCalls.length - 1];
    assert.equal(lastSettle.paymentRequirements.amount, "10000");

    // 7) Replay of exact same Base payment header -> 409 tx_already_used (no new facilitator calls)
    const verifyCountBefore = verifyCalls.length;
    const settleCountBefore = settleCalls.length;
    const replaySameRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader }
      }),
      env
    );
    assert.equal(replaySameRes.status, 409);
    assert.equal((await replaySameRes.json()).error, "tx_already_used");
    assert.equal(verifyCalls.length, verifyCountBefore);
    assert.equal(settleCalls.length, settleCountBefore);

    // Replay of the same settled txHash with a different payment signature -> 409 tx_already_used
    const baseSigHeader2 = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        accepted: { network: "eip155:8453", scheme: "exact" },
        payload: {
          signature: "0xfeedface",
          payer: "0x2222222222222222222222222222222222222222"
        }
      })
    ).toString("base64");
    const replayTxRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding", {
        headers: { "PAYMENT-SIGNATURE": baseSigHeader2 }
      }),
      env
    );
    assert.equal(replayTxRes.status, 409);
    assert.equal((await replayTxRes.json()).error, "tx_already_used");

    // 8) Valid Solana v1 (X-PAYMENT) settlement -> 200 + Pro funding data + PAYMENT-RESPONSE + X-PAYMENT-RESPONSE
    const solV1Header = Buffer.from(
      JSON.stringify({
        x402Version: 1,
        network: "solana",
        payload: { transaction: "base64-signed-sol-tx" }
      })
    ).toString("base64");
    settleHandler = async () =>
      makeJsonRes({
        success: true,
        transaction: solSig,
        payer: "SolPayerWallet1111111111111111111111111111"
      });
    const solOkRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding?minOiUsd=0", {
        headers: { "X-PAYMENT": solV1Header }
      }),
      env
    );
    assert.equal(solOkRes.status, 200);
    assert.ok(solOkRes.headers.get("payment-response"));
    assert.ok(solOkRes.headers.get("x-payment-response"));
    const solReceipt = JSON.parse(
      Buffer.from(solOkRes.headers.get("payment-response"), "base64").toString("utf8")
    );
    assert.equal(solReceipt.x402Version, 1);
    assert.equal(solReceipt.network, "solana");
    assert.equal(solReceipt.transaction, solSig);
    assert.equal(solReceipt.asset, USDC_SOL);
    assert.equal(solReceipt.payTo, PAY_SOL);
    const solBody = await solOkRes.json();
    assert.equal(solBody.tier, "pro");
    assert.equal(solBody.paymentMethod, "x402");
    assert.equal(solBody.count, 4);
    assert.equal(solBody.payment.chain, "solana");
    assert.equal(solBody.payment.txHash, solSig);

    const solVerify = verifyCalls[verifyCalls.length - 1];
    assert.equal(solVerify.x402Version, 1);
    assert.equal(solVerify.paymentRequirements.maxAmountRequired, "10000");
    assert.equal(solVerify.paymentRequirements.network, "solana");
    assert.equal(solVerify.paymentRequirements.asset, USDC_SOL);
    assert.equal(solVerify.paymentRequirements.payTo, PAY_SOL);
    assert.equal(solVerify.paymentRequirements.extra.feePayer, liveFeePayer);
    const solSettle = settleCalls[settleCalls.length - 1];
    assert.equal(solSettle.x402Version, 1);
    assert.equal(solSettle.paymentRequirements.maxAmountRequired, "10000");

    // Replay of Solana payment header -> 409 tx_already_used
    const solReplayRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/api/x402/funding", {
        headers: { "X-PAYMENT": solV1Header }
      }),
      env
    );
    assert.equal(solReplayRes.status, 409);
    assert.equal((await solReplayRes.json()).error, "tx_already_used");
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
    assert.ok(
      snap.activeVenues.includes("polymarket_perps"),
      `expected polymarket_perps in live venues, got: ${snap.activeVenues.join(", ")}`
    );
    assert.ok(
      snap.polymarketPerps && snap.polymarketPerps.totalMarkets >= 50,
      `expected >= 50 live Polymarket Perps markets, got ${snap.polymarketPerps?.totalMarkets}`
    );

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

  it("GET and HEAD /a94e7c3f8b214d609e5f1a3c7d82b4e6.txt serve IndexNow key", async () => {
    const getRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/a94e7c3f8b214d609e5f1a3c7d82b4e6.txt"), {});
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(await getRes.text(), "a94e7c3f8b214d609e5f1a3c7d82b4e6");

    const headRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/a94e7c3f8b214d609e5f1a3c7d82b4e6.txt", { method: "HEAD" }), {});
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal((await headRes.text()).length, 0);
  });
});

describe("FundingRadar — Programmatic /funding/<symbol> SEO Pages & 35-URL Sitemap", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    __resetSnapshotCache();
    __resetMemoryStore();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("GET /funding/BTC serves 200 SSR HTML with canonical, WebPage+FAQPage JSON-LD, sorted cross-venue table, CTAs, and strict XSS escaping", async () => {
    const { impl } = mockUpstreamFetch();
    globalThis.fetch = impl;
    const env = { SIGNING_SECRET: TEST_SECRET, FUNDING_KV: createMockKv() };

    const res = await worker.fetch(new Request("https://funding.monis.dpdns.org/funding/btc"), env);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/html/);
    const csp = res.headers.get("content-security-policy") || "";
    assert.match(csp, /script-src[^;]*https:\/\/static\.cloudflareinsights\.com/);
    const html = await res.text();

    assert.match(html, /<title>BTC Live Perpetual Funding Rate &amp; Carry Arbitrage Across 8 Venues \| Moni Funding Radar<\/title>/);
    assert.match(html, /<link rel="canonical" href="https:\/\/funding\.monis\.dpdns\.org\/funding\/BTC">/);
    assert.match(html, /<meta property="og:url" content="https:\/\/funding\.monis\.dpdns\.org\/funding\/BTC">/);
    assert.match(html, /<meta property="og:image" content="https:\/\/funding\.monis\.dpdns\.org\/og\/funding\/BTC\.svg">/);
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
    assert.match(html, /<meta name="twitter:image" content="https:\/\/funding\.monis\.dpdns\.org\/og\/funding\/BTC\.svg">/);
    assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,/);

    // Structured JSON-LD contains both WebPage and FAQPage with all 3 questions
    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(ldMatch, "JSON-LD script tag must be present");
    const ld = JSON.parse(ldMatch[1]);
    const graph = ld["@graph"] || [];
    assert.ok(graph.some((n) => n["@type"] === "WebPage" && n.url === "https://funding.monis.dpdns.org/funding/BTC"));
    const faq = graph.find((n) => n["@type"] === "FAQPage");
    assert.ok(faq && Array.isArray(faq.mainEntity) && faq.mainEntity.length === 3);
    assert.match(faq.mainEntity[0].name, /highest or lowest BTC funding rate/i);
    assert.match(faq.mainEntity[1].name, /Polymarket Perps vs Hyperliquid\/Binance\/Bybit/i);
    assert.match(faq.mainEntity[2].name, /fetch live BTC funding via MCP/i);

    // Cross-venue table, spread, and CTAs
    assert.match(html, /Hyperliquid/);
    assert.match(html, /Polymarket Perps/);
    assert.match(html, /SHORT LEG/);
    assert.match(html, /LONG LEG/);
    assert.match(html, /https:\/\/sharp\.monis\.dpdns\.org\/perps\/BTC-USD/);
    assert.match(html, /https:\/\/sharp\.monis\.dpdns\.org\/copy-whales/);
    assert.match(html, /https:\/\/route\.monis\.dpdns\.org\/bridge\/base-to-polygon/);
    assert.match(html, /https:\/\/swap\.monis\.dpdns\.org\//);
    assert.match(html, /https:\/\/funding\.monis\.dpdns\.org\/mcp/);
    assert.match(html, /funding_get_rates/);

    // 10 related funding chips
    for (const sym of ["BTC", "ETH", "SOL", "AAVE", "HYPE", "DOGE", "SUI", "OPENAI", "H100", "NVDA"]) {
      assert.ok(html.includes(`href="/funding/${sym}"`), `missing related link for ${sym}`);
    }

    // Strict escHtml() XSS escaping check (both helper & rendered HTML with hostile venue label)
    assert.equal(escHtml(`<script>"'&</script>`), "&lt;script&gt;&quot;&#39;&amp;&lt;/script&gt;");
    const xssHtml = renderSymbolFundingSeoHtml("BTC", {
      coin: {
        symbol: "BTC",
        markPrice: 50000,
        ratesByVenue: {
          evil: { venue: "evil", label: `</script><img src=x onerror=alert(1)>`, type: "dex", apr: 12.3, rate: 0.0001, intervalHours: 1 }
        }
      }
    });
    assert.doesNotMatch(xssHtml, /<img src=x onerror=alert\(1\)>/);
    assert.match(xssHtml, /&lt;\/script&gt;&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.doesNotMatch(xssHtml, /<\/script><img/);
  });

  it("GET /funding/OPENAI matches Polymarket Perps OPENAI-USD and links to sharp.monis.dpdns.org/perps/OPENAI-USD", async () => {
    const { impl } = mockUpstreamFetch();
    globalThis.fetch = impl;
    const env = { SIGNING_SECRET: TEST_SECRET, FUNDING_KV: createMockKv() };

    const res = await worker.fetch(new Request("https://funding.monis.dpdns.org/funding/OPENAI"), env);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<link rel="canonical" href="https:\/\/funding\.monis\.dpdns\.org\/funding\/OPENAI">/);
    assert.match(html, /OPENAI-USD/);
    assert.match(html, /Polymarket Perps/);
    assert.match(html, /https:\/\/sharp\.monis\.dpdns\.org\/perps\/OPENAI-USD/);
    assert.match(html, /View OPENAI-USD on Sharp Polymarket Terminal/);

    // HEAD request succeeds with empty body
    const headRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/funding/OPENAI", { method: "HEAD" }), env);
    assert.equal(headRes.status, 200);
    assert.equal((await headRes.text()).length, 0);
  });

  it("GET /funding/NONEXISTENT999 and invalid XSS symbols return 404 clean HTML with noindex", async () => {
    const { impl } = mockUpstreamFetch();
    globalThis.fetch = impl;
    const env = { SIGNING_SECRET: TEST_SECRET, FUNDING_KV: createMockKv() };

    const missingRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/funding/NONEXISTENT999"),
      env
    );
    assert.equal(missingRes.status, 404);
    assert.match(missingRes.headers.get("content-type"), /text\/html/);
    const missingHtml = await missingRes.text();
    assert.match(missingHtml, /<meta name="robots" content="noindex, follow">/);
    assert.match(missingHtml, /href="\/"/);
    assert.match(missingHtml, /href="\/polymarket-perps-funding"/);

    const xssRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/funding/%3Cscript%3Ealert(1)%3C%2Fscript%3E"),
      env
    );
    assert.equal(xssRes.status, 404);
    const xssHtml = await xssRes.text();
    assert.match(xssHtml, /<meta name="robots" content="noindex, follow">/);
    assert.doesNotMatch(xssHtml, /<script>alert\(1\)<\/script>/);
    assert.match(xssHtml, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  });

  it("GET /sitemap.xml contains >= 35 URLs including /funding/BTC and /funding/OPENAI, plus /favicon.ico returns 200 and internal links exist", async () => {
    const { impl } = mockUpstreamFetch();
    globalThis.fetch = impl;
    const env = { SIGNING_SECRET: TEST_SECRET, FUNDING_KV: createMockKv() };

    assert.equal(CURATED_FUNDING_SYMBOLS.length, 30);
    const sitemapRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/sitemap.xml"), env);
    assert.equal(sitemapRes.status, 200);
    const xml = await sitemapRes.text();
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    assert.ok(locs.length >= 35, `expected >= 35 sitemap URLs, got ${locs.length}`);
    assert.ok(locs.includes("https://funding.monis.dpdns.org/funding/BTC"));
    assert.ok(locs.includes("https://funding.monis.dpdns.org/funding/OPENAI"));
    assert.ok(locs.includes("https://funding.monis.dpdns.org/funding/H100"));
    assert.ok(locs.includes("https://funding.monis.dpdns.org/funding/NVDA"));

    // /favicon.ico returns 200 on GET and HEAD
    const favGet = await worker.fetch(new Request("https://funding.monis.dpdns.org/favicon.ico"), env);
    assert.equal(favGet.status, 200);
    assert.match(favGet.headers.get("content-type"), /image\/svg\+xml/);
    const favHead = await worker.fetch(new Request("https://funding.monis.dpdns.org/favicon.ico", { method: "HEAD" }), env);
    assert.equal(favHead.status, 200);

    // Internal links from / and /polymarket-perps-funding to /funding/<SYM>
    const homeHtml = await (await worker.fetch(new Request("https://funding.monis.dpdns.org/"), env)).text();
    assert.match(homeHtml, /href="\/funding\/BTC"/);
    assert.match(homeHtml, /href="\/funding\/OPENAI"/);
    const pmHtml = await (await worker.fetch(new Request("https://funding.monis.dpdns.org/polymarket-perps-funding"), env)).text();
    assert.match(pmHtml, /href="\/funding\/BTC"/);
    assert.match(pmHtml, /href="\/funding\/OPENAI"/);

    // MCP alias support for funding_get_rates & funding_polymarket_perps
    const mcpAliasRes = await (
      await worker.fetch(
        new Request("https://funding.monis.dpdns.org/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 91,
            method: "tools/call",
            params: { name: "funding_get_rates", arguments: { symbol: "BTC" } }
          })
        }),
        env
      )
    ).json();
    assert.equal(mcpAliasRes.result.structuredContent.ok, true);
    assert.equal(mcpAliasRes.result.structuredContent.symbol, "BTC");
  });
});

describe("FundingRadar — Dynamic 1200x630 SVG OpenGraph Cards & Meta Tags", () => {
  it("serves GET and HEAD /og/default.svg and /og/funding/<symbol>.svg with strict CSP, cache headers, and XSS escaping", async () => {
    const env = { FUNDING_KV: createMockKv() };

    const defRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/og/default.svg"), env);
    assert.equal(defRes.status, 200);
    assert.equal(defRes.headers.get("content-type"), "image/svg+xml; charset=utf-8");
    assert.equal(defRes.headers.get("cache-control"), "public, max-age=300");
    assert.equal(defRes.headers.get("content-security-policy"), "default-src 'none'");
    const defSvg = await defRes.text();
    assert.ok(defSvg.includes('width="1200" height="630" viewBox="0 0 1200 630"'));
    assert.ok(defSvg.includes("FundingRadar"));

    const defHead = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/og/default.svg", { method: "HEAD" }),
      env
    );
    assert.equal(defHead.status, 200);
    assert.equal(defHead.headers.get("content-type"), "image/svg+xml; charset=utf-8");
    assert.equal(defHead.headers.get("content-security-policy"), "default-src 'none'");
    assert.equal((await defHead.text()).length, 0);

    const defPost = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/og/default.svg", { method: "POST" }),
      env
    );
    assert.equal(defPost.status, 405);

    for (const sym of ["OPENAI", "BTC", "H100", "NVDA"]) {
      const res = await worker.fetch(new Request(`https://funding.monis.dpdns.org/og/funding/${sym}.svg`), env);
      assert.equal(res.status, 200, `${sym} OG status`);
      assert.equal(res.headers.get("content-type"), "image/svg+xml; charset=utf-8");
      assert.equal(res.headers.get("cache-control"), "public, max-age=300");
      assert.equal(res.headers.get("content-security-policy"), "default-src 'none'");
      const svg = await res.text();
      assert.ok(svg.includes('width="1200" height="630" viewBox="0 0 1200 630"'));
      assert.ok(svg.includes(`${sym} Perpetual Funding`));
      assert.ok(svg.includes(`funding.monis.dpdns.org/funding/${sym}`));
    }

    const symHead = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/og/funding/OPENAI.svg", { method: "HEAD" }),
      env
    );
    assert.equal(symHead.status, 200);
    assert.equal(symHead.headers.get("content-type"), "image/svg+xml; charset=utf-8");
    assert.equal((await symHead.text()).length, 0);

    // XSS injection attempt is strictly escaped and produces clean SVG
    const xss = encodeURIComponent(`<script>alert("xss")</script>`);
    const xssRes = await worker.fetch(new Request(`https://funding.monis.dpdns.org/og/funding/${xss}.svg`), env);
    assert.equal(xssRes.status, 200);
    assert.equal(xssRes.headers.get("content-security-policy"), "default-src 'none'");
    const xssSvg = await xssRes.text();
    assert.ok(!xssSvg.includes("<script>"), "Raw <script> leaked into SVG");
    assert.ok(xssSvg.includes("&lt;SCRIPT&gt;") || xssSvg.includes("&lt;script&gt;"));
  });

  it("wires og:image, og:image:width/height, twitter:card=summary_large_image, and twitter:image across /, /polymarket-perps-funding, and /funding/<symbol>", async () => {
    const env = { FUNDING_KV: createMockKv() };
    const homeHtml = await (await worker.fetch(new Request("https://funding.monis.dpdns.org/"), env)).text();
    assert.ok(homeHtml.includes('<link rel="canonical" href="https://funding.monis.dpdns.org/">'));
    assert.ok(homeHtml.includes('<meta property="og:image" content="https://funding.monis.dpdns.org/og/default.svg">'));
    assert.ok(homeHtml.includes('<meta property="og:image:width" content="1200">'));
    assert.ok(homeHtml.includes('<meta property="og:image:height" content="630">'));
    assert.ok(homeHtml.includes('<meta name="twitter:card" content="summary_large_image">'));
    assert.ok(homeHtml.includes('<meta name="twitter:image" content="https://funding.monis.dpdns.org/og/default.svg">'));

    const pmHtml = await (
      await worker.fetch(new Request("https://funding.monis.dpdns.org/polymarket-perps-funding"), env)
    ).text();
    assert.ok(pmHtml.includes('<meta property="og:image" content="https://funding.monis.dpdns.org/og/default.svg">'));
    assert.ok(pmHtml.includes('<meta property="og:image:width" content="1200">'));
    assert.ok(pmHtml.includes('<meta property="og:image:height" content="630">'));
    assert.ok(pmHtml.includes('<meta name="twitter:card" content="summary_large_image">'));
    assert.ok(pmHtml.includes('<meta name="twitter:image" content="https://funding.monis.dpdns.org/og/default.svg">'));

    const openaiHtml = renderSymbolFundingSeoHtml("OPENAI", {
      polyMarket: {
        symbol: "OPENAI-USD",
        baseAsset: "OPENAI",
        category: "pre_ipo",
        fundingRate1h: 0.00012,
        fundingAprPct: 105.12,
        oiUsd: 1250000,
        markPrice: 412.5,
        longCount: 140,
        shortCount: 92
      }
    });
    assert.ok(
      openaiHtml.includes('<meta property="og:image" content="https://funding.monis.dpdns.org/og/funding/OPENAI.svg">')
    );
    assert.ok(openaiHtml.includes('<meta property="og:image:width" content="1200">'));
    assert.ok(openaiHtml.includes('<meta property="og:image:height" content="630">'));
    assert.ok(openaiHtml.includes('<meta name="twitter:card" content="summary_large_image">'));
    assert.ok(
      openaiHtml.includes('<meta name="twitter:image" content="https://funding.monis.dpdns.org/og/funding/OPENAI.svg">')
    );
  });
});

describe("Root JSON-RPC MCP capture and HEAD /mcp", () => {
  it("routes POST / JSON-RPC initialize + tools/list to MCP, returns 200 on GET/HEAD /mcp and GET /health, while non-JSON POST / and PUT /mcp stay 405", async () => {
    const env = { SIGNING_SECRET: TEST_SECRET };
    const initRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
      }),
      env
    );
    assert.equal(initRes.status, 200);
    const initBody = await initRes.json();
    assert.equal(initBody.jsonrpc, "2.0");
    assert.equal(initBody.id, 1);
    assert.ok(initBody.result?.protocolVersion);

    const listRes = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })
      }),
      env
    );
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.ok(Array.isArray(listBody.result?.tools) && listBody.result.tools.length > 0);

    const nonJsonPost = await worker.fetch(
      new Request("https://funding.monis.dpdns.org/", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "a=1"
      }),
      env
    );
    assert.equal(nonJsonPost.status, 405);

    const headMcp = await worker.fetch(new Request("https://funding.monis.dpdns.org/mcp", { method: "HEAD" }), env);
    assert.equal(headMcp.status, 200);
    assert.equal(headMcp.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(headMcp.headers.get("access-control-allow-origin"), "*");
    assert.equal(await headMcp.text(), "");

    const getMcp = await worker.fetch(new Request("https://funding.monis.dpdns.org/mcp", { method: "GET" }), env);
    assert.equal(getMcp.status, 200);
    const mcpInfo = await getMcp.json();
    assert.equal(mcpInfo.ok, true);
    assert.equal(mcpInfo.transport, "streamable-http");
    assert.equal(mcpInfo.protocolVersion, "2025-03-26");
    assert.equal(mcpInfo.endpoint, "https://funding.monis.dpdns.org/mcp");
    assert.ok(Array.isArray(mcpInfo.tools) && mcpInfo.tools.length > 0);

    const putMcp = await worker.fetch(new Request("https://funding.monis.dpdns.org/mcp", { method: "PUT" }), env);
    assert.equal(putMcp.status, 405);

    const healthAlias = await worker.fetch(new Request("https://funding.monis.dpdns.org/health", { method: "GET" }), env);
    assert.equal(healthAlias.status, 200);
    const healthBody = await healthAlias.json();
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.service, "funding-radar");
  });
});

describe("Live RSS 2.0 (/feed.xml) and JSON Feed 1.1 (/feed.json)", () => {
  it("serves GET/HEAD /feed.xml and /feed.json with strict XML escaping, CTAs, fallback, and HTML discovery links", async () => {
    const origFetch = globalThis.fetch;
    __resetSnapshotCache();
    const env = { SIGNING_SECRET: TEST_SECRET };

    try {
      // 1) Mock venues (Hyperliquid + Lighter + Polymarket Perps)
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (u.includes("api.hyperliquid.xyz/info")) {
          const body = JSON.parse(String(init?.body || "{}"));
          if (body.type === "metaAndAssetCtxs") {
            return new Response(
              JSON.stringify([
                { universe: [{ name: "BTC" }, { name: "ETH" }] },
                [
                  { funding: "0.00010", openInterest: "10000", markPx: "90000", dayNtlVlm: "500000000" },
                  { funding: "-0.00005", openInterest: "100000", markPx: "3000", dayNtlVlm: "300000000" }
                ]
              ]),
              { status: 200, headers: { "content-type": "application/json" } }
            );
          }
          return new Response(
            JSON.stringify([
              ["BTC", [["BinPerp", { fundingRate: "-0.0002", fundingIntervalHours: 8 }], ["BybitPerp", { fundingRate: "0.0003", fundingIntervalHours: 8 }]]],
              ["ETH", [["BinPerp", { fundingRate: "0.0004", fundingIntervalHours: 8 }]]]
            ]),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (u.includes("api.perpetuals.polymarket.com/v1/info/instruments")) {
          return new Response(
            JSON.stringify([
              { instrument_id: 10, symbol: "OPENAI-USD", display_symbol: "OPENAI-USD", base_asset: "OPENAI", category: "pre_ipo" }
            ]),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        if (u.includes("api.perpetuals.polymarket.com/v1/info/tickers")) {
          return new Response(
            JSON.stringify([
              { instrument_id: 10, symbol: "OPENAI-USD", mark_price: 420.5, open_interest: 3000, funding_rate: 0.00015, long_count: 140, short_count: 85 }
            ]),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return new Response(JSON.stringify({}), { status: 503 });
      };

      // GET /feed.xml
      const rssRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/feed.xml"), env);
      assert.equal(rssRes.status, 200);
      assert.equal(rssRes.headers.get("content-type"), "application/rss+xml; charset=utf-8");
      assert.equal(rssRes.headers.get("access-control-allow-origin"), "*");
      assert.equal(rssRes.headers.get("cache-control"), "public, max-age=120, s-maxage=120");
      const xml = await rssRes.text();
      assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.ok(xml.includes('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">'));
      assert.ok(xml.includes('<atom:link href="https://funding.monis.dpdns.org/feed.xml" rel="self" type="application/rss+xml"/>'));
      assert.ok(xml.includes("https://funding.monis.dpdns.org/funding/BTC"));
      assert.ok(xml.includes("https://funding.monis.dpdns.org/funding/OPENAI"));
      assert.ok(xml.includes("https://sharp.monis.dpdns.org/perps"));
      assert.ok(xml.includes("https://route.monis.dpdns.org"));
      assert.ok(xml.includes('<guid isPermaLink="false">'));
      assert.ok(xml.includes("<pubDate>"));

      // HEAD /feed.xml & POST /feed.xml
      const headRss = await worker.fetch(new Request("https://funding.monis.dpdns.org/feed.xml", { method: "HEAD" }), env);
      assert.equal(headRss.status, 200);
      assert.equal(headRss.headers.get("content-type"), "application/rss+xml; charset=utf-8");
      assert.equal(headRss.headers.get("access-control-allow-origin"), "*");
      assert.equal(headRss.headers.get("cache-control"), "public, max-age=120, s-maxage=120");
      assert.equal(await headRss.text(), "");

      const postRss = await worker.fetch(new Request("https://funding.monis.dpdns.org/feed.xml", { method: "POST" }), env);
      assert.equal(postRss.status, 405);

      // GET /feed.json
      const jsonRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/feed.json"), env);
      assert.equal(jsonRes.status, 200);
      assert.equal(jsonRes.headers.get("content-type"), "application/feed+json; charset=utf-8");
      assert.equal(jsonRes.headers.get("access-control-allow-origin"), "*");
      assert.equal(jsonRes.headers.get("cache-control"), "public, max-age=120, s-maxage=120");
      const feed = await jsonRes.json();
      assert.equal(feed.version, "https://jsonfeed.org/version/1.1");
      assert.equal(feed.home_page_url, "https://funding.monis.dpdns.org/");
      assert.equal(feed.feed_url, "https://funding.monis.dpdns.org/feed.json");
      assert.ok(Array.isArray(feed.items) && feed.items.length >= 2 && feed.items.length <= 25);
      for (const item of feed.items) {
        assert.ok(typeof item.id === "string" && item.id.length > 0);
        assert.ok(item.url.startsWith("https://funding.monis.dpdns.org/funding/"));
        assert.ok(item.content_text.includes("https://sharp.monis.dpdns.org/perps"));
        assert.ok(item.content_text.includes("https://route.monis.dpdns.org"));
        assert.ok(Number.isFinite(Date.parse(item.date_published)));
        assert.ok(Array.isArray(item.tags) && item.tags.length > 0);
      }

      // HEAD /feed.json & POST /feed.json
      const headJson = await worker.fetch(new Request("https://funding.monis.dpdns.org/feed.json", { method: "HEAD" }), env);
      assert.equal(headJson.status, 200);
      assert.equal(headJson.headers.get("content-type"), "application/feed+json; charset=utf-8");
      assert.equal(headJson.headers.get("access-control-allow-origin"), "*");
      assert.equal(await headJson.text(), "");

      const postJson = await worker.fetch(new Request("https://funding.monis.dpdns.org/feed.json", { method: "POST" }), env);
      assert.equal(postJson.status, 405);

      // 2) HTML <link rel="alternate"> auto-discovery across /, /polymarket-perps-funding, /funding/<symbol>
      for (const route of ["/", "/polymarket-perps-funding", "/funding/BTC"]) {
        const pageRes = await worker.fetch(new Request(`https://funding.monis.dpdns.org${route}`), env);
        assert.equal(pageRes.status, 200, route);
        assert.ok(pageRes.headers.get("content-security-policy")?.includes("default-src 'self'"), route);
        const html = await pageRes.text();
        assert.ok(
          html.includes('<link rel="alternate" type="application/rss+xml" title="FundingRadar Live Perp Funding Arbitrage Feed (RSS)" href="https://funding.monis.dpdns.org/feed.xml">'),
          `missing RSS alternate link on ${route}`
        );
        assert.ok(
          html.includes('<link rel="alternate" type="application/feed+json" title="FundingRadar Live Perp Funding Arbitrage Feed (JSON)" href="https://funding.monis.dpdns.org/feed.json">'),
          `missing JSON Feed alternate link on ${route}`
        );
      }

      // 3) Strict XML escaping & control-char sanitization
      const escapedXml = renderFundingRssXml([
        {
          id: "funding-radar:test:1",
          url: "https://funding.monis.dpdns.org/funding/BTC?a=1&b=2",
          title: `BTC & <script>alert("xss")</script> 'arb'\u0000`,
          content_text: `Short A & Long B <img src=x>`,
          date_published: new Date().toISOString(),
          tags: ["btc"]
        }
      ]);
      assert.ok(!escapedXml.includes("<script>") && !escapedXml.includes("<img") && !escapedXml.includes("\u0000"));
      assert.ok(escapedXml.includes("BTC &amp; &lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &#39;arb&#39;"));
      assert.equal(renderFundingJsonFeed([]).version, "https://jsonfeed.org/version/1.1");

      // 4) Graceful fallback when ALL upstreams fail (never 500!)
      __resetSnapshotCache();
      globalThis.fetch = async () => {
        throw new Error("simulated total upstream outage");
      };
      const fbRss = await worker.fetch(new Request("https://funding.monis.dpdns.org/feed.xml"), env);
      assert.equal(fbRss.status, 200);
      assert.ok((await fbRss.text()).includes("<item>"));
      const fbJson = await worker.fetch(new Request("https://funding.monis.dpdns.org/feed.json"), env);
      assert.equal(fbJson.status, 200);
      const fbBody = await fbJson.json();
      assert.equal(fbBody.version, "https://jsonfeed.org/version/1.1");
      assert.equal(fbBody.items.length, 1);
    } finally {
      globalThis.fetch = origFetch;
      __resetSnapshotCache();
    }
  });

  it("serves GET/HEAD /.well-known/glama.json with 200 JSON + CORS and rejects POST with 405", async () => {
    const env = { PUBLIC_BASE_URL: "https://funding.monis.dpdns.org" };
    const getRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/.well-known/glama.json"), env);
    assert.equal(getRes.status, 200);
    assert.match(getRes.headers.get("content-type") || "", /application\/json/);
    assert.equal(getRes.headers.get("access-control-allow-origin"), "*");
    const body = await getRes.json();
    assert.equal(body.$schema, "https://glama.ai/mcp/schemas/connector.json");
    assert.deepEqual(body.maintainers, ["adityawirawan002"]);

    const headRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/.well-known/glama.json", { method: "HEAD" }), env);
    assert.equal(headRes.status, 200);
    assert.match(headRes.headers.get("content-type") || "", /application\/json/);
    assert.equal(headRes.headers.get("access-control-allow-origin"), "*");
    assert.equal(await headRes.text(), "");

    const postRes = await worker.fetch(new Request("https://funding.monis.dpdns.org/.well-known/glama.json", { method: "POST" }), env);
    assert.equal(postRes.status, 405);
  });

  it("Wave 43B: adds actionable fundingUrl, perpsTradeUrl, terminalUrl, and bridgeUrl to all 3 MCP tools", async () => {
    const origFetch = globalThis.fetch;
    __resetSnapshotCache();
    const { impl } = mockUpstreamFetch();
    globalThis.fetch = impl;
    const env = { SIGNING_SECRET: TEST_SECRET, FUNDING_KV: createMockKv() };
    try {
      const callMcp = async (id, name, args) => {
        const res = await worker.fetch(
          new Request("https://funding.monis.dpdns.org/mcp", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
          }),
          env
        );
        assert.equal(res.status, 200);
        return (await res.json()).result.structuredContent;
      };

      const top = await callMcp(431, "get_top_funding_arbs", { limit: 5 });
      assert.equal(top.terminalUrl, "https://funding.monis.dpdns.org/");
      assert.equal(top.bridgeUrl, "https://route.monis.dpdns.org/bridge/base-to-polygon");
      assert.ok(top.opportunities.length > 0);
      assert.equal(
        top.opportunities[0].fundingUrl,
        `https://funding.monis.dpdns.org/funding/${encodeURIComponent(top.opportunities[0].symbol)}`
      );

      const sym = await callMcp(432, "get_symbol_funding_rates", { symbol: "BTC" });
      assert.equal(sym.ok, true);
      assert.equal(sym.fundingUrl, "https://funding.monis.dpdns.org/funding/BTC");
      assert.equal(sym.terminalUrl, "https://funding.monis.dpdns.org/");
      assert.equal(sym.bridgeUrl, "https://route.monis.dpdns.org/bridge/base-to-polygon");

      const perps = await callMcp(433, "get_polymarket_perps_funding", { limit: 5 });
      assert.equal(perps.ok, true);
      assert.equal(perps.terminalUrl, "https://funding.monis.dpdns.org/polymarket-perps-funding");
      assert.equal(perps.bridgeUrl, "https://route.monis.dpdns.org/bridge/base-to-polygon");
      assert.ok(perps.markets.length > 0);
      const first = perps.markets[0];
      const expectedBase = String(first.normalizedSymbol || first.baseAsset || first.symbol).toUpperCase();
      assert.equal(
        first.fundingUrl,
        `https://funding.monis.dpdns.org/funding/${encodeURIComponent(expectedBase)}`
      );
      assert.equal(
        first.perpsTradeUrl,
        `https://sharp.monis.dpdns.org/perps/${encodeURIComponent(first.symbol)}`
      );
    } finally {
      globalThis.fetch = origFetch;
      __resetSnapshotCache();
    }
  });
});
