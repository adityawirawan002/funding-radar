/**
 * FundingRadar — Cross-Venue Perp Funding Rate & Basis Arbitrage Radar
 * Zero-runtime-dependency Cloudflare Worker.
 *
 * Data: 100% public, read-only perp venue APIs (Hyperliquid, Binance & Bybit via
 * HL/Lighter oracles, Lighter, dYdX v4, Aster DEX, Bitget, Gate.io).
 * Billing: self-verifying on-chain USDC passes (Base + Solana) — $9/7d, $25/30d.
 * Auth: stateless HMAC-SHA256 bearer keys (`funding_...`).
 *
 * This file is inlined by scripts/build.mjs. The only build marker is the
 * PAGE_HTML assignment below.
 */

const VERSION = "1.0.0";
const SERVICE = "funding-radar";
const BASE_URL = "https://funding.monis.dpdns.org";
const USER_AGENT = `FundingRadar/1.0 (+${BASE_URL})`;
const KEY_PREFIX = "funding_";

const UPSTREAMS = {
  hyperliquid: "https://api.hyperliquid.xyz/info",
  lighter: "https://mainnet.zklighter.elliot.ai/api/v1/funding-rates",
  dydx: "https://indexer.dydx.trade/v4/perpetualMarkets",
  asterPremium: "https://fapi.asterdex.com/fapi/v1/premiumIndex",
  asterInfo: "https://fapi.asterdex.com/fapi/v1/fundingInfo",
  bitgetTickers: "https://api.bitget.com/api/v2/mix/market/tickers?productType=USDT-FUTURES",
  bitgetContracts: "https://api.bitget.com/api/v2/mix/market/contracts?productType=USDT-FUTURES",
  gateContracts: "https://api.gateio.ws/api/v4/futures/usdt/contracts"
};

export const VENUES = {
  hyperliquid: {
    id: "hyperliquid",
    label: "Hyperliquid",
    type: "dex",
    defaultIntervalHours: 1,
    takerFeeBps: 3.5,
    url: "https://app.hyperliquid.xyz/trade"
  },
  binance: {
    id: "binance",
    label: "Binance",
    type: "cex",
    defaultIntervalHours: 8,
    takerFeeBps: 5.0,
    url: "https://www.binance.com/en/futures"
  },
  bybit: {
    id: "bybit",
    label: "Bybit",
    type: "cex",
    defaultIntervalHours: 8,
    takerFeeBps: 5.5,
    url: "https://www.bybit.com/trade/usdt"
  },
  lighter: {
    id: "lighter",
    label: "Lighter",
    type: "dex",
    defaultIntervalHours: 8,
    takerFeeBps: 2.0,
    url: "https://app.lighter.xyz"
  },
  dydx: {
    id: "dydx",
    label: "dYdX v4",
    type: "dex",
    defaultIntervalHours: 1,
    takerFeeBps: 5.0,
    url: "https://trade.dydx.exchange"
  },
  aster: {
    id: "aster",
    label: "Aster DEX",
    type: "dex",
    defaultIntervalHours: 8,
    takerFeeBps: 3.5,
    url: "https://www.asterdex.com"
  },
  bitget: {
    id: "bitget",
    label: "Bitget",
    type: "cex",
    defaultIntervalHours: 8,
    takerFeeBps: 6.0,
    url: "https://www.bitget.com/futures/usdt"
  },
  gate: {
    id: "gate",
    label: "Gate.io",
    type: "cex",
    defaultIntervalHours: 8,
    takerFeeBps: 5.0,
    url: "https://www.gate.io/futures/USDT"
  }
};

const DEX_VENUES = new Set(
  Object.values(VENUES)
    .filter((v) => v.type === "dex")
    .map((v) => v.id)
);

const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_BASE = "0x9FEBfE0faE405d8A150E4734bf65B02565B28D3C";
const USDC_SOL = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const PAY_SOL = "AWLoj1kvKdq5BGWVa4BVhUyyp7RUpwYDBS6sfUdHa8DA";

const BASE_RPCS = [
  "https://base.publicnode.com",
  "https://mainnet.base.org",
  "https://base.llamarpc.com"
];
const SOL_RPCS = [
  "https://solana-rpc.publicnode.com",
  "https://solana.api.pocket.network"
];

const TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const USDC_DECIMALS = 6;
const MIN_PASS_RAW = 9_000_000n; // 9 USDC
const PRO_RAW = 25_000_000n; // 25 USDC
const PASS_DAYS = 7;
const PRO_DAYS = 30;
const TX_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const HOLDING_DAYS_FOR_NET_APR = 7;
const MAX_SANE_ABS_APR = 50_000;

const PLANS = [
  {
    id: "pass7",
    name: "7-Day Pass",
    priceUsd: 9,
    days: PASS_DAYS,
    raw: "9000000",
    blurb: "Full top-100 venue matrix, CSV export, Pro MCP, and Discord/Telegram push alerts for 7 days."
  },
  {
    id: "pro30",
    name: "Pro 30",
    priceUsd: 25,
    days: PRO_DAYS,
    raw: "25000000",
    blurb: "Full 30-day desk access with real-time 5-minute spread alerts. Best value."
  }
];

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,DELETE,OPTIONS",
  "access-control-allow-headers": "content-type,authorization,mcp-protocol-version",
  "access-control-max-age": "86400"
};

const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "public, max-age=60",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function toNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function formatUsd(n) {
  const v = Number(n || 0);
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
}

function formatApr(n) {
  const v = Number(n || 0);
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(1)}%`;
}

function formatUsdcRaw(raw) {
  return (Number(raw) / 10 ** USDC_DECIMALS).toFixed(2);
}

function b64urlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < arr.length; i += 1) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecode(text) {
  const pad = text.length % 4 ? "=".repeat(4 - (text.length % 4)) : "";
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function timingSafeEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function hmacSha256(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return new Uint8Array(signature);
}

async function sha256Hex(message) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(message));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/* ------------------------------------------------------------------ */
/* KV abstraction with local in-memory fallback                        */
/* ------------------------------------------------------------------ */

const memoryKv = new Map();

export function __resetMemoryStore() {
  memoryKv.clear();
}

function isKvBound(env) {
  return Boolean(env && env.FUNDING_KV && typeof env.FUNDING_KV.get === "function");
}

function storageMode(env) {
  return isKvBound(env) ? "kv" : "memory";
}

function memGet(key) {
  const entry = memoryKv.get(key);
  if (!entry) return null;
  if (entry.expiresAt && entry.expiresAt <= Date.now()) {
    memoryKv.delete(key);
    return null;
  }
  return entry.value;
}

function memPut(key, value, expirationTtl) {
  const expiresAt =
    Number.isFinite(expirationTtl) && expirationTtl > 0
      ? Date.now() + expirationTtl * 1000
      : null;
  memoryKv.set(key, { value: String(value), expiresAt });
}

async function kvGet(env, key) {
  if (isKvBound(env)) {
    return env.FUNDING_KV.get(key);
  }
  return memGet(key);
}

async function kvPut(env, key, value, options = {}) {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  if (isKvBound(env)) {
    const opts = {};
    if (Number.isFinite(options.expirationTtl) && options.expirationTtl > 0) {
      opts.expirationTtl = Math.max(60, Math.floor(options.expirationTtl));
    }
    await env.FUNDING_KV.put(key, serialized, opts);
    return;
  }
  memPut(key, serialized, options.expirationTtl);
}

async function kvDelete(env, key) {
  if (isKvBound(env)) {
    if (typeof env.FUNDING_KV.delete === "function") {
      await env.FUNDING_KV.delete(key);
    }
    return;
  }
  memoryKv.delete(key);
}

async function kvListKeys(env, prefix) {
  if (isKvBound(env) && typeof env.FUNDING_KV.list === "function") {
    const names = [];
    let cursor;
    let guard = 0;
    do {
      const page = await env.FUNDING_KV.list(cursor ? { prefix, cursor } : { prefix });
      for (const k of Array.isArray(page?.keys) ? page.keys : []) {
        if (k?.name) names.push(k.name);
      }
      cursor = page?.list_complete ? null : page?.cursor || null;
      guard += 1;
    } while (cursor && guard < 50);
    return names;
  }
  const names = [];
  const nowMs = Date.now();
  for (const [key, entry] of memoryKv.entries()) {
    if (entry.expiresAt && entry.expiresAt <= nowMs) {
      memoryKv.delete(key);
      continue;
    }
    if (key.startsWith(prefix)) names.push(key);
  }
  return names;
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
      ...CORS,
      ...extraHeaders
    }
  });
}

function textResponse(body, contentType, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      "content-type": `${contentType}; charset=utf-8`,
      "x-content-type-options": "nosniff",
      ...CORS,
      ...extraHeaders
    }
  });
}

function errorResponse(status, code, message, details) {
  const body = { ok: false, error: code, message };
  if (details !== undefined) body.details = details;
  return jsonResponse(body, status, { "cache-control": "no-store" });
}

async function readJson(request) {
  const text = await request.text();
  if (!text) return {};
  if (text.length > 64 * 1024) {
    throw Object.assign(new Error("Request body too large"), {
      status: 413,
      code: "payload_too_large"
    });
  }
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error("Body must be valid JSON"), {
      status: 400,
      code: "invalid_json"
    });
  }
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 6500;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await globalThis.fetch(url, {
      method: options.method || "GET",
      headers: {
        accept: "application/json",
        "user-agent": USER_AGENT,
        ...(options.headers || {})
      },
      body: options.body,
      signal: controller.signal
    });
    if (!res.ok) {
      const err = new Error(`Upstream ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function rpcRaw(url, method, params) {
  const payload = await fetchJson(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    timeoutMs: 9000
  });
  if (payload?.error) {
    throw new Error(payload.error.message || `RPC error ${payload.error.code}`);
  }
  return payload?.result ?? null;
}

async function rpcFirst(urls, method, params) {
  let lastError;
  for (const url of urls) {
    try {
      return await rpcRaw(url, method, params);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("All RPC endpoints failed");
}

/* ------------------------------------------------------------------ */
/* Stateless HMAC-SHA256 bearer keys (`funding_...`)                   */
/* ------------------------------------------------------------------ */

export async function signKey(payload, secret) {
  if (!secret) throw new Error("SIGNING_SECRET is not configured");
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = b64urlEncode(await hmacSha256(secret, body));
  return `${KEY_PREFIX}${body}.${sig}`;
}

export async function verifyKey(token, secret, now = nowSec()) {
  if (!secret || typeof token !== "string" || !token.startsWith(KEY_PREFIX)) {
    return { ok: false, reason: "malformed" };
  }
  const rest = token.slice(KEY_PREFIX.length);
  const dot = rest.indexOf(".");
  if (dot <= 0 || dot !== rest.lastIndexOf(".")) {
    return { ok: false, reason: "malformed" };
  }
  const body = rest.slice(0, dot);
  const sigText = rest.slice(dot + 1);
  let provided;
  try {
    provided = b64urlDecode(sigText);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const expected = await hmacSha256(secret, body);
  if (!timingSafeEqual(provided, expected)) {
    return { ok: false, reason: "bad_signature" };
  }
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!payload || typeof payload.exp !== "number" || !payload.t) {
    return { ok: false, reason: "malformed" };
  }
  if (payload.exp <= now) {
    return { ok: false, reason: "expired", payload };
  }
  return { ok: true, payload };
}

async function authenticate(request, env) {
  const header = request.headers.get("authorization") || "";
  const match = header.match(/^Bearer\s+(funding_[A-Za-z0-9_\-.]+)$/i);
  if (!match) {
    return {
      ok: false,
      status: 401,
      code: "unauthorized",
      message:
        "Pro key required. Send Authorization: Bearer funding_... or activate a pass at POST /api/activate."
    };
  }
  if (!env.SIGNING_SECRET) {
    return {
      ok: false,
      status: 503,
      code: "signing_not_configured",
      message: "Pro authentication is not configured on this deployment."
    };
  }
  const result = await verifyKey(match[1], env.SIGNING_SECRET);
  if (!result.ok) {
    return {
      ok: false,
      status: 401,
      code: result.reason === "expired" ? "key_expired" : "invalid_key",
      message:
        result.reason === "expired"
          ? "This FundingRadar pass has expired. Activate a new pass at POST /api/activate."
          : "This FundingRadar key is invalid or tampered."
    };
  }
  return { ok: true, payload: result.payload, key: match[1] };
}

/* ------------------------------------------------------------------ */
/* Funding Rate Normalization & Arbitrage Computation Engine           */
/* ------------------------------------------------------------------ */

/**
 * Canonicalize perp market tickers across venues:
 * - Hyperliquid: `BTC`, `kPEPE`, `kBONK`, `HYPE` -> `BTC`, `PEPE`, `BONK`, `HYPE`
 * - Lighter: `BTC`, `1000PEPE`, `1000SHIB` -> `BTC`, `PEPE`, `SHIB`
 * - dYdX v4: `BTC-USD`, `PEPE-USD` -> `BTC`, `PEPE`
 * - Aster / Bitget: `BTCUSDT`, `1000PEPEUSDT` -> `BTC`, `PEPE`
 * - Gate.io: `BTC_USDT`, `1000PEPE_USDT` -> `BTC`, `PEPE`
 */
export function normalizeSymbol(raw, venueHint = "") {
  if (typeof raw !== "string") return null;
  let s = raw.trim();
  if (!s) return null;

  // Reject dated delivery futures or synthetic shield wrappers
  if (/-\d{6}$/.test(s) || /^SHIELD/i.test(s)) return null;

  if (venueHint === "dydx") {
    if (!/-USD$/i.test(s)) return null;
    s = s.slice(0, -4);
  } else if (venueHint === "gate") {
    if (!/_USDT$/i.test(s)) return null;
    s = s.slice(0, -5);
  } else if (venueHint === "aster" || venueHint === "bitget") {
    if (!/USDT$/i.test(s)) return null;
    s = s.slice(0, -4);
  } else {
    s = s.replace(/_USDT$/i, "").replace(/-USD-PERP$/i, "").replace(/-USD$/i, "");
    if (s.length > 4 && /USDT$/i.test(s)) {
      s = s.slice(0, -4);
    }
  }

  // Hyperliquid 1000x prefix (`kPEPE`, `kSHIB`, `kBONK`, `kFLOKI`, ...)
  if (/^k[A-Z]{2,}$/.test(s)) {
    s = s.slice(1);
  }

  s = s.toUpperCase();

  // Standard 1000x / 10000x / 1000000x meme multipliers (`1000PEPE` -> `PEPE`)
  const multMatch = s.match(/^(?:1000000|10000|1000)([A-Z]{2,}[A-Z0-9]*)$/);
  if (multMatch) {
    s = multMatch[1];
  }

  if (!/^[A-Z0-9]{2,15}$/.test(s)) return null;
  return s;
}

/**
 * Convert a per-interval funding rate (decimal, e.g. 0.0001 = 0.01%)
 * to annualized APR percentage (e.g. 10.95 for 0.0001 per 8h).
 *   1h rate -> rate * 24 * 365 * 100
 *   4h rate -> rate * 6 * 365 * 100
 *   8h rate -> rate * 3 * 365 * 100
 */
export function rateToAprPct(rate, intervalHours = 8) {
  const r = Number(rate);
  const h = Number(intervalHours);
  if (!Number.isFinite(r) || !Number.isFinite(h) || h <= 0 || h > 24) {
    return null;
  }
  const apr = r * (24 / h) * 365 * 100;
  if (!Number.isFinite(apr) || Math.abs(apr) > MAX_SANE_ABS_APR) return null;
  return round2(apr);
}

/**
 * Compute gross spread, conservative round-trip taker fee drag amortized over
 * a 7-day holding period (entry + exit on both short & long legs), net APR,
 * and fee breakeven days.
 */
export function computeNetSpread({
  shortVenue,
  longVenue,
  shortApr,
  longApr,
  holdingDays = HOLDING_DAYS_FOR_NET_APR
}) {
  const grossSpreadApr = round2(Number(shortApr) - Number(longApr));
  const shortTakerBps = VENUES[shortVenue]?.takerFeeBps ?? 5.0;
  const longTakerBps = VENUES[longVenue]?.takerFeeBps ?? 5.0;
  // Open + close on both legs = 2 * (shortTakerBps + longTakerBps) bps = / 100 %
  const roundTripFeePct = round4((2 * (shortTakerBps + longTakerBps)) / 100);
  const feeDragApr7d = round2(roundTripFeePct * (365 / holdingDays));
  const netSpreadApr = round2(grossSpreadApr - feeDragApr7d);
  const breakevenDays =
    grossSpreadApr > 0 ? round2((roundTripFeePct / grossSpreadApr) * 365) : null;

  return {
    grossSpreadApr,
    netSpreadApr,
    feeDragApr7d,
    roundTripFeePct,
    shortTakerBps,
    longTakerBps,
    holdingDays,
    breakevenDays
  };
}

/**
 * Deterministic 0–100 arbitrage quality score blending:
 *  - Net spread APR (up to 55 pts, smooth logarithmic scale)
 *  - Liquidity / Open Interest (up to 30 pts, log10 OI scale)
 *  - Venue coverage breadth (up to 15 pts, 2..6+ venues)
 */
export function scoreArbitrage({
  netSpreadApr,
  grossSpreadApr,
  hlOpenInterestUsd = 0,
  totalOpenInterestUsd = 0,
  venuesCount = 2
}) {
  const positiveNet = Math.max(0, Number(netSpreadApr || 0));
  const spreadPts =
    positiveNet > 0
      ? clamp((55 * Math.log1p(positiveNet / 20)) / Math.log1p(120 / 20), 0, 55)
      : clamp(Math.max(0, Number(grossSpreadApr || 0)) * 0.25, 0, 4);

  const effOi = Math.max(Number(hlOpenInterestUsd || 0), Number(totalOpenInterestUsd || 0) * 0.5);
  const oiPts =
    effOi > 0 ? clamp((Math.log10(Math.max(10_000, effOi)) - 4) * 7.5, 0, 30) : 0;

  const venuePts = clamp((Math.max(2, Number(venuesCount || 2)) - 1) * 3, 0, 15);

  return Math.round(clamp(spreadPts + oiPts + venuePts, 0, 100));
}

function ensureCoin(coinsMap, symbol) {
  let coin = coinsMap.get(symbol);
  if (!coin) {
    coin = {
      symbol,
      markPrice: 0,
      hlOpenInterestUsd: 0,
      hlVolume24hUsd: 0,
      totalOpenInterestUsd: 0,
      oiByVenue: {},
      ratesByVenue: {}
    };
    coinsMap.set(symbol, coin);
  }
  return coin;
}

function recordVenueRate(coinsMap, symbol, venueId, { rate, intervalHours, nextFundingTime = null, overwrite = true, source = venueId }) {
  if (!symbol || !VENUES[venueId]) return false;
  const apr = rateToAprPct(rate, intervalHours);
  if (apr === null) return false;
  const coin = ensureCoin(coinsMap, symbol);
  if (!overwrite && coin.ratesByVenue[venueId]) return false;
  coin.ratesByVenue[venueId] = {
    venue: venueId,
    label: VENUES[venueId].label,
    type: VENUES[venueId].type,
    apr,
    rate: Number(rate),
    intervalHours: Number(intervalHours),
    nextFundingTime: nextFundingTime ? Number(nextFundingTime) : null,
    takerFeeBps: VENUES[venueId].takerFeeBps,
    source
  };
  return true;
}

function recordVenueOi(coinsMap, symbol, venueId, oiUsd) {
  const v = Number(oiUsd);
  if (!symbol || !Number.isFinite(v) || v <= 0) return;
  const coin = ensureCoin(coinsMap, symbol);
  coin.oiByVenue[venueId] = round2(v);
  if (venueId === "hyperliquid") {
    coin.hlOpenInterestUsd = round2(v);
  }
  coin.totalOpenInterestUsd = round2(
    Object.values(coin.oiByVenue).reduce((sum, x) => sum + Number(x || 0), 0)
  );
}

/**
 * Build ranked arbitrage opportunities across a coins map.
 * When `dexOnly` is true, restricts venue legs strictly to DEX venues
 * (Hyperliquid, Lighter, dYdX v4, Aster DEX) and recomputes the best DEX-to-DEX pair.
 */
export function buildOpportunities(coinsMap, { dexOnly = false } = {}) {
  const entries = coinsMap instanceof Map ? coinsMap.values() : Object.values(coinsMap || {});
  const opportunities = [];

  for (const coin of entries) {
    const allRates = Object.values(coin.ratesByVenue || {});
    const eligibleRates = dexOnly
      ? allRates.filter((entry) => entry.type === "dex" || DEX_VENUES.has(entry.venue))
      : allRates;

    if (eligibleRates.length < 2) continue;

    let bestShort = eligibleRates[0];
    let bestLong = eligibleRates[0];
    for (const r of eligibleRates) {
      if (r.apr > bestShort.apr) bestShort = r;
      if (r.apr < bestLong.apr) bestLong = r;
    }
    if (bestShort.venue === bestLong.venue) continue;

    const spread = computeNetSpread({
      shortVenue: bestShort.venue,
      longVenue: bestLong.venue,
      shortApr: bestShort.apr,
      longApr: bestLong.apr
    });

    const arbScore = scoreArbitrage({
      netSpreadApr: spread.netSpreadApr,
      grossSpreadApr: spread.grossSpreadApr,
      hlOpenInterestUsd: coin.hlOpenInterestUsd,
      totalOpenInterestUsd: coin.totalOpenInterestUsd,
      venuesCount: eligibleRates.length
    });

    const filteredRatesByVenue = {};
    for (const r of eligibleRates) {
      filteredRatesByVenue[r.venue] = r;
    }

    opportunities.push({
      id: `${dexOnly ? "dex" : "all"}:${coin.symbol}:${bestShort.venue}:${bestLong.venue}`,
      symbol: coin.symbol,
      dexOnly: Boolean(dexOnly),
      shortVenue: bestShort.venue,
      shortVenueLabel: VENUES[bestShort.venue]?.label || bestShort.venue,
      shortVenueType: VENUES[bestShort.venue]?.type || "cex",
      shortApr: bestShort.apr,
      shortIntervalHours: bestShort.intervalHours,
      longVenue: bestLong.venue,
      longVenueLabel: VENUES[bestLong.venue]?.label || bestLong.venue,
      longVenueType: VENUES[bestLong.venue]?.type || "cex",
      longApr: bestLong.apr,
      longIntervalHours: bestLong.intervalHours,
      grossSpreadApr: spread.grossSpreadApr,
      netSpreadApr: spread.netSpreadApr,
      feeDragApr7d: spread.feeDragApr7d,
      roundTripFeePct: spread.roundTripFeePct,
      breakevenDays: spread.breakevenDays,
      hlOpenInterestUsd: round2(coin.hlOpenInterestUsd || 0),
      totalOpenInterestUsd: round2(coin.totalOpenInterestUsd || 0),
      hlVolume24hUsd: round2(coin.hlVolume24hUsd || 0),
      markPrice: coin.markPrice ? Number(coin.markPrice) : null,
      venuesCount: eligibleRates.length,
      arbScore,
      ratesByVenue: filteredRatesByVenue
    });
  }

  opportunities.sort(
    (a, b) =>
      b.arbScore - a.arbScore ||
      b.netSpreadApr - a.netSpreadApr ||
      b.grossSpreadApr - a.grossSpreadApr ||
      b.hlOpenInterestUsd - a.hlOpenInterestUsd
  );

  return opportunities;
}

export function filterOpportunities(
  list,
  { minOiUsd = 500_000, minApr = 0, minNetApr = null, symbol = "" } = {}
) {
  const oiFloor = Number.isFinite(Number(minOiUsd)) ? Math.max(0, Number(minOiUsd)) : 500_000;
  const aprFloor = Number.isFinite(Number(minApr)) ? Number(minApr) : 0;
  const netAprFloor =
    minNetApr !== null && minNetApr !== undefined && minNetApr !== "" && Number.isFinite(Number(minNetApr))
      ? Number(minNetApr)
      : null;
  const symQuery = String(symbol || "").trim().toUpperCase();

  return list.filter((opp) => {
    if (oiFloor > 0 && Number(opp.hlOpenInterestUsd || 0) < oiFloor) return false;
    if (Number(opp.grossSpreadApr || 0) < aprFloor) return false;
    if (netAprFloor !== null && Number(opp.netSpreadApr || 0) < netAprFloor) return false;
    if (symQuery) {
      const s = String(opp.symbol || "").toUpperCase();
      if (s !== symQuery && !s.includes(symQuery)) return false;
    }
    return true;
  });
}

/* ------------------------------------------------------------------ */
/* Live Venue Feed Ingestion (Bounded Timeouts, Zero API Keys)         */
/* ------------------------------------------------------------------ */

async function timedFetch(label, fn) {
  const t0 = Date.now();
  try {
    const data = await fn();
    return { ok: true, label, ms: Date.now() - t0, data };
  } catch (error) {
    return {
      ok: false,
      label,
      ms: Date.now() - t0,
      error: String(error?.message || error).slice(0, 120)
    };
  }
}

let snapshotCache = { at: 0, promise: null, data: null };

export function __resetSnapshotCache() {
  snapshotCache = { at: 0, promise: null, data: null };
}

export async function loadSnapshot(env = {}) {
  const fetchedAt = new Date().toISOString();
  const timeoutMs = Number(env.UPSTREAM_TIMEOUT_MS || 7000);
  const gateTimeoutMs = Number(env.GATE_TIMEOUT_MS || 3500);

  let [
    hlMetaRes,
    hlPredRes,
    lighterRes,
    dydxRes,
    asterPremRes,
    asterInfoRes,
    bitgetTickRes,
    bitgetContRes,
    gateRes
  ] = await Promise.all([
    timedFetch("hl_meta", () =>
      fetchJson(UPSTREAMS.hyperliquid, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "metaAndAssetCtxs" }),
        timeoutMs
      })
    ),
    timedFetch("hl_predicted", () =>
      fetchJson(UPSTREAMS.hyperliquid, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "predictedFundings" }),
        timeoutMs
      })
    ),
    timedFetch("lighter", () => fetchJson(UPSTREAMS.lighter, { timeoutMs })),
    timedFetch("dydx", () => fetchJson(UPSTREAMS.dydx, { timeoutMs })),
    timedFetch("aster_premium", () => fetchJson(UPSTREAMS.asterPremium, { timeoutMs })),
    timedFetch("aster_info", () => fetchJson(UPSTREAMS.asterInfo, { timeoutMs })),
    timedFetch("bitget_tickers", () => fetchJson(UPSTREAMS.bitgetTickers, { timeoutMs })),
    timedFetch("bitget_contracts", () => fetchJson(UPSTREAMS.bitgetContracts, { timeoutMs })),
    timedFetch("gate", () => fetchJson(UPSTREAMS.gateContracts, { timeoutMs: gateTimeoutMs }))
  ]);

  // Hyperliquid metaAndAssetCtxs provides HL OI; do 1 fast retry on transient timeout/error.
  if (!hlMetaRes.ok) {
    hlMetaRes = await timedFetch("hl_meta_retry", () =>
      fetchJson(UPSTREAMS.hyperliquid, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "metaAndAssetCtxs" }),
        timeoutMs
      })
    );
  }

  const coinsMap = new Map();
  const countsByVenue = {
    hyperliquid: 0,
    binance: 0,
    bybit: 0,
    lighter: 0,
    dydx: 0,
    aster: 0,
    bitget: 0,
    gate: 0
  };

  // 1. Hyperliquid metaAndAssetCtxs: OI, markPx, 24h volume, and live 1h funding
  if (hlMetaRes.ok && Array.isArray(hlMetaRes.data) && hlMetaRes.data.length >= 2) {
    const universe = Array.isArray(hlMetaRes.data[0]?.universe) ? hlMetaRes.data[0].universe : [];
    const ctxs = Array.isArray(hlMetaRes.data[1]) ? hlMetaRes.data[1] : [];
    const len = Math.min(universe.length, ctxs.length);
    for (let i = 0; i < len; i += 1) {
      const meta = universe[i];
      const ctx = ctxs[i];
      if (!meta || !ctx || meta.isDelisted) continue;
      const sym = normalizeSymbol(meta.name, "hyperliquid");
      if (!sym) continue;
      const coin = ensureCoin(coinsMap, sym);
      const markPx = toNum(ctx.markPx || ctx.oraclePx);
      if (markPx > 0) coin.markPrice = markPx;
      const oiBase = toNum(ctx.openInterest);
      if (oiBase > 0 && markPx > 0) {
        recordVenueOi(coinsMap, sym, "hyperliquid", oiBase * markPx);
      }
      const vol = toNum(ctx.dayNtlVlm);
      if (vol > 0) coin.hlVolume24hUsd = round2(vol);
      if (ctx.funding !== undefined && ctx.funding !== null) {
        if (
          recordVenueRate(coinsMap, sym, "hyperliquid", {
            rate: ctx.funding,
            intervalHours: 1,
            overwrite: true,
            source: "hl_meta"
          })
        ) {
          countsByVenue.hyperliquid += 1;
        }
      }
    }
  }

  // 2. Hyperliquid predictedFundings: HlPerp (1h), BinPerp (4h/8h), BybitPerp (4h/8h)
  if (hlPredRes.ok && Array.isArray(hlPredRes.data)) {
    const venueMap = {
      HlPerp: { id: "hyperliquid", defaultInterval: 1 },
      BinPerp: { id: "binance", defaultInterval: 8 },
      BybitPerp: { id: "bybit", defaultInterval: 8 }
    };
    for (const row of hlPredRes.data) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const sym = normalizeSymbol(row[0], "hyperliquid");
      if (!sym || !Array.isArray(row[1])) continue;
      for (const pair of row[1]) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const target = venueMap[pair[0]];
        const info = pair[1];
        if (!target || !info || info.fundingRate === undefined || info.fundingRate === null) continue;
        const hadBefore = Boolean(coinsMap.get(sym)?.ratesByVenue?.[target.id]);
        const intervalHours = Number(info.fundingIntervalHours) || target.defaultInterval;
        const ok = recordVenueRate(coinsMap, sym, target.id, {
          rate: info.fundingRate,
          intervalHours,
          nextFundingTime: info.nextFundingTime || null,
          overwrite: true,
          source: "hl_predicted"
        });
        if (ok && !hadBefore) countsByVenue[target.id] += 1;
      }
    }
  }

  // 3. Lighter (zkLighter): normalized 8h rates for lighter (+ binance/bybit fallback)
  if (lighterRes.ok && Array.isArray(lighterRes.data?.funding_rates)) {
    for (const item of lighterRes.data.funding_rates) {
      if (!item || item.rate === undefined || item.rate === null) continue;
      const ex = String(item.exchange || "").toLowerCase();
      if (ex !== "lighter" && ex !== "binance" && ex !== "bybit") continue;
      const sym = normalizeSymbol(item.symbol, "lighter");
      if (!sym) continue;
      const hadBefore = Boolean(coinsMap.get(sym)?.ratesByVenue?.[ex]);
      const ok = recordVenueRate(coinsMap, sym, ex, {
        rate: item.rate,
        intervalHours: 8,
        overwrite: ex === "lighter",
        source: "lighter"
      });
      if (ok && !hadBefore) countsByVenue[ex] += 1;
    }
  }

  // 4. dYdX v4: active -USD perps, 1h nextFundingRate + OI
  if (dydxRes.ok && dydxRes.data?.markets && typeof dydxRes.data.markets === "object") {
    for (const m of Object.values(dydxRes.data.markets)) {
      if (!m || m.status !== "ACTIVE") continue;
      const sym = normalizeSymbol(m.ticker, "dydx");
      if (!sym) continue;
      const oraclePx = toNum(m.oraclePrice);
      const oiBase = toNum(m.openInterest);
      if (oiBase > 0 && oraclePx > 0) {
        recordVenueOi(coinsMap, sym, "dydx", oiBase * oraclePx);
      }
      const coin = ensureCoin(coinsMap, sym);
      if (!coin.markPrice && oraclePx > 0) coin.markPrice = oraclePx;
      if (m.nextFundingRate !== undefined && m.nextFundingRate !== null) {
        const hadBefore = Boolean(coin.ratesByVenue.dydx);
        const ok = recordVenueRate(coinsMap, sym, "dydx", {
          rate: m.nextFundingRate,
          intervalHours: 1,
          overwrite: true,
          source: "dydx"
        });
        if (ok && !hadBefore) countsByVenue.dydx += 1;
      }
    }
  }

  // 5. Aster DEX: USDT perps with exact fundingIntervalHours from fundingInfo
  if (asterPremRes.ok && Array.isArray(asterPremRes.data)) {
    const asterIntervalMap = new Map();
    if (asterInfoRes.ok && Array.isArray(asterInfoRes.data)) {
      for (const row of asterInfoRes.data) {
        if (row?.symbol && Number(row.fundingIntervalHours) > 0) {
          asterIntervalMap.set(String(row.symbol), Number(row.fundingIntervalHours));
        }
      }
    }
    for (const item of asterPremRes.data) {
      if (!item || item.lastFundingRate === undefined || item.lastFundingRate === null) continue;
      const sym = normalizeSymbol(item.symbol, "aster");
      if (!sym) continue;
      const intervalHours = asterIntervalMap.get(String(item.symbol)) || 8;
      const coin = ensureCoin(coinsMap, sym);
      const markPx = toNum(item.markPrice);
      if (!coin.markPrice && markPx > 0) coin.markPrice = markPx;
      const hadBefore = Boolean(coin.ratesByVenue.aster);
      const ok = recordVenueRate(coinsMap, sym, "aster", {
        rate: item.lastFundingRate,
        intervalHours,
        nextFundingTime: item.nextFundingTime || null,
        overwrite: true,
        source: "aster"
      });
      if (ok && !hadBefore) countsByVenue.aster += 1;
    }
  }

  // 6. Bitget Futures: USDT perps with exact fundInterval from contracts
  if (bitgetTickRes.ok && Array.isArray(bitgetTickRes.data?.data)) {
    const bitgetIntervalMap = new Map();
    if (bitgetContRes.ok && Array.isArray(bitgetContRes.data?.data)) {
      for (const row of bitgetContRes.data.data) {
        if (row?.symbol && Number(row.fundInterval) > 0) {
          bitgetIntervalMap.set(String(row.symbol), Number(row.fundInterval));
        }
      }
    }
    for (const item of bitgetTickRes.data.data) {
      if (!item || item.fundingRate === undefined || item.fundingRate === null) continue;
      const sym = normalizeSymbol(item.symbol, "bitget");
      if (!sym) continue;
      const intervalHours = bitgetIntervalMap.get(String(item.symbol)) || 8;
      const markPx = toNum(item.markPrice || item.lastPr);
      const holding = toNum(item.holdingAmount);
      if (holding > 0 && markPx > 0) {
        recordVenueOi(coinsMap, sym, "bitget", holding * markPx);
      }
      const coin = ensureCoin(coinsMap, sym);
      if (!coin.markPrice && markPx > 0) coin.markPrice = markPx;
      const hadBefore = Boolean(coin.ratesByVenue.bitget);
      const ok = recordVenueRate(coinsMap, sym, "bitget", {
        rate: item.fundingRate,
        intervalHours,
        overwrite: true,
        source: "bitget"
      });
      if (ok && !hadBefore) countsByVenue.bitget += 1;
    }
  }

  // 7. Gate.io Futures (bounded timeout; optional fallback if slow from a region)
  if (gateRes.ok && Array.isArray(gateRes.data)) {
    for (const c of gateRes.data) {
      if (!c || c.in_delisting) continue;
      if (c.funding_rate === undefined || c.funding_rate === null) continue;
      const sym = normalizeSymbol(c.name, "gate");
      if (!sym) continue;
      const intervalSec = Number(c.funding_interval);
      const intervalHours = intervalSec > 0 ? intervalSec / 3600 : 8;
      const markPx = toNum(c.mark_price);
      const pos = toNum(c.position_size);
      const mult = toNum(c.quanto_multiplier || 1) || 1;
      if (pos > 0 && markPx > 0) {
        recordVenueOi(coinsMap, sym, "gate", pos * mult * markPx);
      }
      const coin = ensureCoin(coinsMap, sym);
      if (!coin.markPrice && markPx > 0) coin.markPrice = markPx;
      const hadBefore = Boolean(coin.ratesByVenue.gate);
      const ok = recordVenueRate(coinsMap, sym, "gate", {
        rate: c.funding_rate,
        intervalHours,
        overwrite: true,
        source: "gate"
      });
      if (ok && !hadBefore) countsByVenue.gate += 1;
    }
  }

  const activeVenues = Object.entries(countsByVenue)
    .filter(([, count]) => count > 0)
    .map(([id]) => id);

  if (activeVenues.length < 2) {
    throw new Error("Insufficient live venue feeds available (fewer than 2 venues responded).");
  }

  const opportunities = buildOpportunities(coinsMap, { dexOnly: false });
  const dexOpportunities = buildOpportunities(coinsMap, { dexOnly: true });
  const liquidOpportunities = filterOpportunities(opportunities, { minOiUsd: 500_000 });
  const liquidDexOpportunities = filterOpportunities(dexOpportunities, { minOiUsd: 500_000 });

  const topLiquid = liquidOpportunities[0] || opportunities[0] || null;

  const venueHealth = Object.values(VENUES).map((v) => ({
    id: v.id,
    label: v.label,
    type: v.type,
    live: countsByVenue[v.id] > 0,
    markets: countsByVenue[v.id] || 0,
    takerFeeBps: v.takerFeeBps
  }));

  const coinsObj = {};
  for (const [sym, coin] of coinsMap.entries()) {
    coinsObj[sym] = coin;
  }

  return {
    fetchedAt,
    activeVenues,
    activeVenuesCount: activeVenues.length,
    venueHealth,
    upstreams: [
      hlMetaRes,
      hlPredRes,
      lighterRes,
      dydxRes,
      asterPremRes,
      bitgetTickRes,
      gateRes
    ].map((r) => ({
      feed: r.label,
      ok: r.ok,
      ms: r.ms,
      ...(r.error ? { error: r.error } : {})
    })),
    stats: {
      venuesLive: activeVenues.length,
      venuesConfigured: Object.keys(VENUES).length,
      symbolsTracked: coinsMap.size,
      pairsTotal: opportunities.length,
      liquidPairs: liquidOpportunities.length,
      liquidDexPairs: liquidDexOpportunities.length,
      topSpreadApr: topLiquid ? topLiquid.grossSpreadApr : 0,
      topNetApr: topLiquid ? topLiquid.netSpreadApr : 0,
      topSymbol: topLiquid ? topLiquid.symbol : null
    },
    feeModel: {
      holdingDays: HOLDING_DAYS_FOR_NET_APR,
      note:
        "Net APR amortizes conservative round-trip taker fees (open + close on both legs) across a 7-day holding period. Does not include slippage, borrow limits, or margin funding shifts."
    },
    coins: coinsObj,
    opportunities,
    dexOpportunities
  };
}

async function getSnapshot(env) {
  const ttlMs = Math.max(5, Number(env.SNAPSHOT_TTL_SECONDS || 25)) * 1000;
  const now = Date.now();
  if (snapshotCache.data && now - snapshotCache.at < ttlMs) {
    return snapshotCache.data;
  }
  if (!snapshotCache.promise) {
    snapshotCache.promise = loadSnapshot(env)
      .then((data) => {
        snapshotCache = { at: Date.now(), promise: null, data };
        return data;
      })
      .catch((error) => {
        snapshotCache.promise = null;
        throw error;
      });
  }
  return snapshotCache.promise;
}

/* ------------------------------------------------------------------ */
/* On-chain USDC Payment Verification (Base ERC-20 & Solana SPL)       */
/* ------------------------------------------------------------------ */

function paymentFail(status, code, message, details) {
  return { ok: false, status, code, message, details };
}

export async function verifyBasePayment(txHash, { now = nowSec() } = {}) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return paymentFail(
      400,
      "invalid_tx_hash",
      "Base transaction hash must be 0x followed by 64 hex characters."
    );
  }

  let receipt;
  try {
    receipt = await rpcFirst(BASE_RPCS, "eth_getTransactionReceipt", [txHash]);
  } catch {
    return paymentFail(
      502,
      "rpc_unavailable",
      "Base RPC is unavailable right now. Try again in a moment."
    );
  }
  if (!receipt) {
    return paymentFail(404, "tx_not_found", "Transaction not found on Base mainnet.");
  }
  if (String(receipt.status).toLowerCase() !== "0x1") {
    return paymentFail(422, "tx_failed", "This transaction reverted on-chain.");
  }

  let total = 0n;
  for (const log of Array.isArray(receipt.logs) ? receipt.logs : []) {
    if (String(log.address || "").toLowerCase() !== USDC_BASE.toLowerCase()) continue;
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (String(topics[0] || "").toLowerCase() !== TRANSFER_TOPIC) continue;
    if (topics.length < 3) continue;
    const to = `0x${String(topics[2]).slice(-40).toLowerCase()}`;
    if (to !== PAY_BASE.toLowerCase()) continue;
    try {
      total += BigInt(log.data || "0x0");
    } catch {
      /* ignore malformed log */
    }
  }

  if (total === 0n) {
    return paymentFail(
      422,
      "wrong_recipient",
      "No USDC Transfer to the FundingRadar Base payTo address was found in this transaction."
    );
  }
  if (total < MIN_PASS_RAW) {
    return paymentFail(
      402,
      "insufficient_amount",
      `Received ${formatUsdcRaw(total)} USDC; the minimum pass is 9 USDC ($9 / 7 days).`,
      { amountUsdc: Number(total) / 10 ** USDC_DECIMALS, requiredUsdc: 9 }
    );
  }

  let timestamp = 0;
  try {
    const block = await rpcFirst(BASE_RPCS, "eth_getBlockByNumber", [
      receipt.blockNumber,
      false
    ]);
    if (block?.timestamp) timestamp = Number(BigInt(block.timestamp));
  } catch {
    /* timestamp is optional */
  }
  if (timestamp) {
    const age = now - timestamp;
    if (age > TX_MAX_AGE_SECONDS) {
      return paymentFail(
        422,
        "tx_too_old",
        "This transaction is older than 30 days and cannot activate a new pass."
      );
    }
    if (age < -300) {
      return paymentFail(422, "tx_in_future", "Transaction timestamp is in the future.");
    }
  }

  return {
    ok: true,
    chain: "base",
    txHash: txHash.toLowerCase(),
    amountUsdc: Number(total) / 10 ** USDC_DECIMALS,
    amountRaw: total.toString(),
    blockNumber: receipt.blockNumber,
    timestamp: timestamp || null
  };
}

export async function verifySolanaPayment(signature, { now = nowSec() } = {}) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) {
    return paymentFail(
      400,
      "invalid_tx_hash",
      "Solana signature must be base58 and 64–88 characters long."
    );
  }

  let tx;
  try {
    tx = await rpcFirst(SOL_RPCS, "getTransaction", [
      signature,
      {
        encoding: "jsonParsed",
        maxSupportedTransactionVersion: 0,
        commitment: "confirmed"
      }
    ]);
  } catch {
    return paymentFail(
      502,
      "rpc_unavailable",
      "Solana RPC is unavailable right now. Try again in a moment."
    );
  }
  if (!tx) {
    return paymentFail(404, "tx_not_found", "Transaction not found on Solana mainnet.");
  }
  if (tx.meta?.err) {
    return paymentFail(422, "tx_failed", "This transaction failed on-chain.");
  }

  const pre = Array.isArray(tx.meta?.preTokenBalances) ? tx.meta.preTokenBalances : [];
  const post = Array.isArray(tx.meta?.postTokenBalances) ? tx.meta.postTokenBalances : [];
  const balanceForPayTo = (balances) =>
    balances.reduce((sum, balance) => {
      if (String(balance.mint || "") !== USDC_SOL) return sum;
      if (String(balance.owner || "") !== PAY_SOL) return sum;
      try {
        return sum + BigInt(balance.uiTokenAmount?.amount || "0");
      } catch {
        return sum;
      }
    }, 0n);

  const delta = balanceForPayTo(post) - balanceForPayTo(pre);
  if (delta <= 0n) {
    return paymentFail(
      422,
      "wrong_recipient",
      "No positive USDC balance delta to the FundingRadar Solana payTo address was found."
    );
  }
  if (delta < MIN_PASS_RAW) {
    return paymentFail(
      402,
      "insufficient_amount",
      `Received ${formatUsdcRaw(delta)} USDC; the minimum pass is 9 USDC ($9 / 7 days).`,
      { amountUsdc: Number(delta) / 10 ** USDC_DECIMALS, requiredUsdc: 9 }
    );
  }

  const timestamp = Number(tx.blockTime || 0);
  if (timestamp) {
    const age = now - timestamp;
    if (age > TX_MAX_AGE_SECONDS) {
      return paymentFail(
        422,
        "tx_too_old",
        "This transaction is older than 30 days and cannot activate a new pass."
      );
    }
    if (age < -300) {
      return paymentFail(422, "tx_in_future", "Transaction timestamp is in the future.");
    }
  }

  return {
    ok: true,
    chain: "solana",
    txHash: signature,
    amountUsdc: Number(delta) / 10 ** USDC_DECIMALS,
    amountRaw: delta.toString(),
    slot: tx.slot ?? null,
    timestamp: timestamp || null
  };
}

async function handleActivate(request, env) {
  if (!env.SIGNING_SECRET) {
    return errorResponse(
      503,
      "signing_not_configured",
      "Activation is not enabled on this deployment (missing SIGNING_SECRET)."
    );
  }
  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    return errorResponse(error.status || 400, error.code || "invalid_json", error.message);
  }

  const chain = String(body.chain || "").trim().toLowerCase();
  const txHash = String(body.txHash || body.signature || "").trim();
  if (chain !== "base" && chain !== "solana") {
    return errorResponse(400, "invalid_chain", "chain must be 'base' or 'solana'.");
  }
  if (!txHash) {
    return errorResponse(400, "missing_tx_hash", "Provide the USDC transfer txHash.");
  }

  let proof;
  try {
    proof =
      chain === "base"
        ? await verifyBasePayment(txHash)
        : await verifySolanaPayment(txHash);
  } catch {
    return errorResponse(
      502,
      "verification_error",
      "Could not verify this transaction right now. Try again."
    );
  }
  if (!proof.ok) {
    return errorResponse(proof.status, proof.code, proof.message, proof.details);
  }

  const hasKv = isKvBound(env);
  const replayKey = `tx:${chain}:${txHash.toLowerCase()}`;
  if (hasKv) {
    try {
      const seenRaw = await env.FUNDING_KV.get(replayKey);
      if (seenRaw) {
        let seen = null;
        try {
          seen = JSON.parse(seenRaw);
        } catch {
          seen = null;
        }
        if (seen && typeof seen.apiKey === "string" && Number.isFinite(seen.exp)) {
          if (seen.exp <= nowSec()) {
            return errorResponse(
              409,
              "tx_already_used",
              "This transaction's FundingRadar pass has already expired and cannot be reused."
            );
          }
          return jsonResponse(
            {
              ok: true,
              tier: seen.tier,
              plan: seen.plan,
              amountUsdc: seen.amountUsdc,
              chain: seen.chain || chain,
              txHash: seen.txHash || proof.txHash,
              apiKey: seen.apiKey,
              expiresAt: seen.expiresAt || new Date(seen.exp * 1000).toISOString(),
              expiresInDays: seen.expiresInDays,
              usage: {
                authorization: `Bearer ${seen.apiKey}`,
                endpoints: [
                  "GET /api/pro/opportunities",
                  "GET /api/pro/alerts",
                  "POST /api/pro/alerts",
                  "POST /mcp"
                ]
              },
              replayProtection: true,
              replayed: true,
              note: "Returned existing key for this transaction (idempotent replay protection)."
            },
            200,
            { "cache-control": "no-store" }
          );
        }
        return errorResponse(
          409,
          "tx_already_used",
          "This transaction has already been used to activate a FundingRadar key."
        );
      }
    } catch {
      /* KV read failed; fall through to stateless minting */
    }
  }

  const tier = proof.amountUsdc >= 25 ? "pro" : "pass";
  const days = tier === "pro" ? PRO_DAYS : PASS_DAYS;
  const plan = tier === "pro" ? "$25 / 30 days" : "$9 / 7 days";
  const issuedAt = nowSec();
  const expires = issuedAt + days * 86400;
  const expiresAt = new Date(expires * 1000).toISOString();
  const amountUsdc = Number(proof.amountUsdc.toFixed(6));
  const payload = {
    v: 1,
    t: tier,
    exp: expires,
    iat: issuedAt,
    chain,
    tx: txHash.toLowerCase(),
    amt: amountUsdc
  };
  const apiKey = await signKey(payload, env.SIGNING_SECRET);

  if (hasKv) {
    try {
      await env.FUNDING_KV.put(
        replayKey,
        JSON.stringify({
          at: issuedAt,
          exp: expires,
          expiresAt,
          expiresInDays: days,
          tier,
          plan,
          amountUsdc,
          chain,
          txHash: proof.txHash,
          apiKey
        }),
        { expirationTtl: TX_MAX_AGE_SECONDS }
      );
    } catch {
      /* KV optional */
    }
  }

  return jsonResponse(
    {
      ok: true,
      tier,
      plan,
      amountUsdc,
      chain,
      txHash: proof.txHash,
      apiKey,
      expiresAt,
      expiresInDays: days,
      usage: {
        authorization: `Bearer ${apiKey}`,
        endpoints: [
          "GET /api/pro/opportunities",
          "GET /api/pro/alerts",
          "POST /api/pro/alerts",
          "POST /mcp"
        ]
      },
      replayProtection: Boolean(hasKv),
      replayed: false,
      note: "Store this key securely. It is stateless and valid until expiry."
    },
    200,
    { "cache-control": "no-store" }
  );
}

/* ------------------------------------------------------------------ */
/* Real-Time Push Alerts (Discord Webhooks + Telegram + Cron Dedup)    */
/* ------------------------------------------------------------------ */

const DISCORD_WEBHOOK_RE =
  /^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/;
const TELEGRAM_CHAT_ID_RE = /^(?:-?\d{5,20}|@[A-Za-z0-9_]{5,32})$/;
const ALERT_SUB_PREFIX = "alert:sub:";
const ALERT_SEEN_PREFIX = "seen:";
const PUBLIC_SEEN_PREFIX = "seen:public:";
const PUBLIC_CHANNEL_LAST_TS_KEY = "public_channel_last_ts";
const SEEN_TTL_SECONDS = 6 * 3600;
const PUBLIC_CHANNEL_COOLDOWN_SECONDS = 3600;
const PUBLIC_CHANNEL_MIN_APR = 50;
const PUBLIC_CHANNEL_MIN_OI = 1_000_000;
const MAX_ALERTS_PER_SUB_PER_TICK = 5;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function deriveSubId(apiKey) {
  return (await sha256Hex(apiKey)).slice(0, 16);
}

export function validateAlertInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, code: "invalid_payload", message: "Body must be a JSON object." };
  }

  const discordWebhookUrl =
    body.discordWebhookUrl === undefined || body.discordWebhookUrl === null
      ? ""
      : String(body.discordWebhookUrl).trim();
  const telegramChatId =
    body.telegramChatId === undefined || body.telegramChatId === null
      ? ""
      : String(body.telegramChatId).trim();

  if (discordWebhookUrl && !DISCORD_WEBHOOK_RE.test(discordWebhookUrl)) {
    return {
      ok: false,
      status: 400,
      code: "invalid_webhook_url",
      message:
        "discordWebhookUrl must match https://discord.com/api/webhooks/<id>/<token> (or discordapp.com)."
    };
  }

  if (telegramChatId && !TELEGRAM_CHAT_ID_RE.test(telegramChatId)) {
    return {
      ok: false,
      status: 400,
      code: "invalid_telegram_chat_id",
      message: "telegramChatId must be a numeric Telegram chat ID or @channel username."
    };
  }

  const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
  if (!discordWebhookUrl && !telegramChatId) {
    return {
      ok: false,
      status: 400,
      code: "missing_destination",
      message: "Provide at least one alert destination: discordWebhookUrl or telegramChatId."
    };
  }

  const minAprRaw = body.minApr === undefined || body.minApr === "" ? 40 : Number(body.minApr);
  if (!Number.isFinite(minAprRaw) || minAprRaw < 0 || minAprRaw > 5000) {
    return {
      ok: false,
      status: 400,
      code: "invalid_min_apr",
      message: "minApr must be a number between 0 and 5000."
    };
  }

  const minOiRaw =
    body.minOiUsd === undefined || body.minOiUsd === "" ? 500_000 : Number(body.minOiUsd);
  if (!Number.isFinite(minOiRaw) || minOiRaw < 0) {
    return {
      ok: false,
      status: 400,
      code: "invalid_min_oi",
      message: "minOiUsd must be a non-negative number."
    };
  }

  const dexOnly = Boolean(body.dexOnly);
  const symbol =
    body.symbol === undefined || body.symbol === null
      ? ""
      : String(body.symbol).trim().toUpperCase().slice(0, 20);

  return {
    ok: true,
    config: {
      discordWebhookUrl: discordWebhookUrl || null,
      telegramChatId: telegramChatId || null,
      minApr: round2(minAprRaw),
      minOiUsd: Math.round(minOiRaw),
      dexOnly,
      symbol,
      enabled
    }
  };
}

export function matchesAlertSubscription(opp, sub) {
  if (!sub || sub.enabled === false) return false;
  const minApr = Number.isFinite(Number(sub.minApr)) ? Number(sub.minApr) : 40;
  const minOiUsd = Number.isFinite(Number(sub.minOiUsd)) ? Number(sub.minOiUsd) : 500_000;
  if (Number(opp.grossSpreadApr || 0) < minApr) return false;
  if (Number(opp.hlOpenInterestUsd || 0) < minOiUsd) return false;
  if (sub.symbol) {
    const target = String(sub.symbol).trim().toUpperCase();
    const sym = String(opp.symbol || "").toUpperCase();
    if (sym !== target && !sym.includes(target)) return false;
  }
  return true;
}

function embedColorForSpread(apr) {
  const v = Number(apr || 0);
  if (v >= 100) return 0x34d399; // emerald high spread
  if (v >= 50) return 0xf59e0b; // amber strong spread
  return 0x38bdf8; // sky standard
}

export function formatDiscordEmbed(opp, { isTest = false, baseUrl = BASE_URL } = {}) {
  const prefix = isTest ? "[TEST] " : "";
  const modeTag = opp.dexOnly ? "DEX-ONLY" : "ALL VENUES";
  const breakeven = opp.breakevenDays != null ? `${opp.breakevenDays}d` : "n/a";

  return {
    username: "FundingRadar Alerts",
    embeds: [
      {
        title: `${prefix}${opp.symbol} · ${opp.grossSpreadApr.toFixed(1)}% Gross APR (${modeTag})`,
        url: baseUrl,
        description: `**Short ${opp.shortVenueLabel}** (${formatApr(opp.shortApr)}) vs **Long ${opp.longVenueLabel}** (${formatApr(opp.longApr)})\n[Open FundingRadar Desk](${baseUrl})`,
        color: embedColorForSpread(opp.grossSpreadApr),
        fields: [
          {
            name: "Gross / Est. Net (7d)",
            value: `**${opp.grossSpreadApr.toFixed(1)}%** / **${opp.netSpreadApr.toFixed(1)}%** APR`,
            inline: true
          },
          {
            name: "HL Open Interest",
            value: `${formatUsd(opp.hlOpenInterestUsd)} (${opp.venuesCount} venues)`,
            inline: true
          },
          {
            name: "Fee Breakeven / Score",
            value: `${breakeven} · **${opp.arbScore}/100**`,
            inline: true
          }
        ],
        footer: {
          text: "FundingRadar · Read-only perp funding analytics · Not financial advice"
        },
        timestamp: new Date().toISOString()
      }
    ]
  };
}

export function formatTelegramHtml(opp, { isTest = false, publicChannel = false, baseUrl = BASE_URL } = {}) {
  const prefix = isTest ? "[TEST] " : "";
  const mode = opp.dexOnly ? "DEX-ONLY" : "ALL VENUES";
  const breakeven = opp.breakevenDays != null ? `${opp.breakevenDays}d` : "n/a";
  const cta = publicChannel
    ? `\n\n<a href="${escapeHtml(baseUrl)}">Unlock Pro 5-min alerts ($9/7d USDC) → FundingRadar</a>`
    : `\n<a href="${escapeHtml(baseUrl)}">Open FundingRadar Desk</a>`;

  return (
    `<b>${escapeHtml(prefix)}${escapeHtml(opp.symbol)} — ${opp.grossSpreadApr.toFixed(1)}% Gross APR</b> (${escapeHtml(mode)})\n` +
    `Short <b>${escapeHtml(opp.shortVenueLabel)}</b> (${escapeHtml(formatApr(opp.shortApr))}) · ` +
    `Long <b>${escapeHtml(opp.longVenueLabel)}</b> (${escapeHtml(formatApr(opp.longApr))})\n` +
    `Est. Net (7d): <b>${opp.netSpreadApr.toFixed(1)}% APR</b> · Fee Breakeven: ${escapeHtml(breakeven)}\n` +
    `HL OI: <b>${escapeHtml(formatUsd(opp.hlOpenInterestUsd))}</b> · Venues: ${opp.venuesCount} · Score: ${opp.arbScore}/100` +
    cta
  );
}

async function sendDiscordWebhook(webhookUrl, opp, { isTest = false, baseUrl = BASE_URL } = {}) {
  if (!DISCORD_WEBHOOK_RE.test(webhookUrl)) {
    return { channel: "discord", delivered: false, httpStatus: null, error: "blocked_webhook_url" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await globalThis.fetch(webhookUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": USER_AGENT
      },
      body: JSON.stringify(formatDiscordEmbed(opp, { isTest, baseUrl })),
      signal: controller.signal
    });
    return {
      channel: "discord",
      delivered: res.ok,
      httpStatus: res.status,
      ...(res.ok ? {} : { error: `Discord HTTP ${res.status}` })
    };
  } catch (error) {
    return {
      channel: "discord",
      delivered: false,
      httpStatus: null,
      error: String(error?.message || error).slice(0, 160)
    };
  } finally {
    clearTimeout(timer);
  }
}

async function sendTelegramMessage(botToken, chatId, html) {
  if (!botToken) {
    return {
      channel: "telegram",
      delivered: false,
      httpStatus: null,
      error: "telegram_bot_not_configured"
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await globalThis.fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": USER_AGENT
      },
      body: JSON.stringify({
        chat_id: chatId,
        text: html,
        parse_mode: "HTML",
        disable_web_page_preview: true
      }),
      signal: controller.signal
    });
    return {
      channel: "telegram",
      delivered: res.ok,
      httpStatus: res.status,
      ...(res.ok ? {} : { error: `Telegram HTTP ${res.status}` })
    };
  } catch (error) {
    return {
      channel: "telegram",
      delivered: false,
      httpStatus: null,
      error: String(error?.message || error).slice(0, 160)
    };
  } finally {
    clearTimeout(timer);
  }
}

async function dispatchAlertToSubscriber(sub, opp, env, { isTest = false } = {}) {
  const baseUrl = env.PUBLIC_BASE_URL || BASE_URL;
  const results = [];
  if (sub.discordWebhookUrl) {
    results.push(await sendDiscordWebhook(sub.discordWebhookUrl, opp, { isTest, baseUrl }));
  }
  if (sub.telegramChatId) {
    const html = formatTelegramHtml(opp, { isTest, publicChannel: false, baseUrl });
    results.push(await sendTelegramMessage(env.FUNDING_TG_BOT_TOKEN, sub.telegramChatId, html));
  }
  return results;
}

async function handleGetProAlerts(request, env) {
  const auth = await authenticate(request, env);
  if (!auth.ok) return errorResponse(auth.status, auth.code, auth.message);

  const subId = await deriveSubId(auth.key);
  const raw = await kvGet(env, `${ALERT_SUB_PREFIX}${subId}`);
  let alert = null;
  if (raw) {
    try {
      alert = JSON.parse(raw);
    } catch {
      alert = null;
    }
  }
  return jsonResponse({
    ok: true,
    subId,
    configured: Boolean(alert),
    storage: storageMode(env),
    telegramBotAvailable: Boolean(env.FUNDING_TG_BOT_TOKEN),
    expiresAt: new Date(auth.payload.exp * 1000).toISOString(),
    alert
  });
}

async function handleSaveProAlerts(request, env) {
  const auth = await authenticate(request, env);
  if (!auth.ok) return errorResponse(auth.status, auth.code, auth.message);

  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    return errorResponse(error.status || 400, error.code || "invalid_json", error.message);
  }

  const validated = validateAlertInput(body);
  if (!validated.ok) {
    return errorResponse(validated.status, validated.code, validated.message);
  }

  const subId = await deriveSubId(auth.key);
  const now = nowSec();
  const ttl = Math.max(60, auth.payload.exp - now);
  const record = {
    subId,
    ...validated.config,
    tier: auth.payload.t,
    exp: auth.payload.exp,
    updatedAt: now
  };
  await kvPut(env, `${ALERT_SUB_PREFIX}${subId}`, record, { expirationTtl: ttl });

  return jsonResponse({
    ok: true,
    subId,
    configured: true,
    storage: storageMode(env),
    telegramBotAvailable: Boolean(env.FUNDING_TG_BOT_TOKEN),
    expiresAt: new Date(auth.payload.exp * 1000).toISOString(),
    alert: record
  });
}

async function handleDeleteProAlerts(request, env) {
  const auth = await authenticate(request, env);
  if (!auth.ok) return errorResponse(auth.status, auth.code, auth.message);

  const subId = await deriveSubId(auth.key);
  await kvDelete(env, `${ALERT_SUB_PREFIX}${subId}`);
  return jsonResponse({
    ok: true,
    subId,
    deleted: true,
    storage: storageMode(env)
  });
}

async function handleTestProAlerts(request, env) {
  const auth = await authenticate(request, env);
  if (!auth.ok) return errorResponse(auth.status, auth.code, auth.message);

  const subId = await deriveSubId(auth.key);
  const raw = await kvGet(env, `${ALERT_SUB_PREFIX}${subId}`);
  if (!raw) {
    return errorResponse(
      404,
      "alert_not_configured",
      "Save a Discord webhook URL or Telegram chat ID via POST /api/pro/alerts before sending a test alert."
    );
  }

  let sub;
  try {
    sub = JSON.parse(raw);
  } catch {
    return errorResponse(500, "corrupt_alert_config", "Stored alert config could not be read.");
  }

  const testOpp = {
    id: `test:${subId}:${nowSec()}`,
    symbol: "XMR",
    dexOnly: Boolean(sub.dexOnly),
    shortVenue: "hyperliquid",
    shortVenueLabel: "Hyperliquid",
    shortVenueType: "dex",
    shortApr: 11.2,
    longVenue: sub.dexOnly ? "lighter" : "bybit",
    longVenueLabel: sub.dexOnly ? "Lighter" : "Bybit",
    longVenueType: sub.dexOnly ? "dex" : "cex",
    longApr: sub.dexOnly ? -64.0 : -89.1,
    grossSpreadApr: sub.dexOnly ? 75.2 : 100.3,
    netSpreadApr: sub.dexOnly ? 69.5 : 90.9,
    breakevenDays: sub.dexOnly ? 0.53 : 0.65,
    hlOpenInterestUsd: 39_900_000,
    venuesCount: 6,
    arbScore: 87
  };

  const results = await dispatchAlertToSubscriber(sub, testOpp, env, { isTest: true });
  const delivered = results.some((r) => r.delivered);
  const primary = results.find((r) => r.delivered) || results[0] || { httpStatus: null };

  return jsonResponse(
    {
      ok: delivered,
      subId,
      delivered,
      httpStatus: primary.httpStatus ?? null,
      results
    },
    delivered ? 200 : 502
  );
}

export async function scheduled(event = {}, env = {}, ctx = {}) {
  const now = nowSec();
  const baseUrl = env.PUBLIC_BASE_URL || BASE_URL;
  const summary = {
    ok: true,
    now,
    storage: storageMode(env),
    subscribersChecked: 0,
    alertsSent: 0,
    alertsDeduped: 0,
    publicChannelPosted: false
  };

  let snapshot;
  try {
    snapshot = await loadSnapshot(env);
  } catch (error) {
    return {
      ...summary,
      ok: false,
      error: String(error?.message || error)
    };
  }

  const subKeys = await kvListKeys(env, ALERT_SUB_PREFIX);
  for (const key of subKeys) {
    const raw = await kvGet(env, key);
    if (!raw) continue;
    let sub;
    try {
      sub = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!sub || sub.enabled === false) continue;
    if (Number.isFinite(sub.exp) && sub.exp <= now) continue;

    summary.subscribersChecked += 1;
    const pool = sub.dexOnly ? snapshot.dexOpportunities : snapshot.opportunities;
    let sentForSub = 0;

    for (const opp of pool) {
      if (sentForSub >= MAX_ALERTS_PER_SUB_PER_TICK) break;
      if (!matchesAlertSubscription(opp, sub)) continue;

      const dedupKey = `${ALERT_SEEN_PREFIX}${sub.subId}:${opp.symbol}:${opp.shortVenue}:${opp.longVenue}`;
      const seen = await kvGet(env, dedupKey);
      if (seen) {
        summary.alertsDeduped += 1;
        continue;
      }

      const results = await dispatchAlertToSubscriber(sub, opp, env, { isTest: false });
      if (results.some((r) => r.delivered)) {
        await kvPut(env, dedupKey, String(now), { expirationTtl: SEEN_TTL_SECONDS });
        summary.alertsSent += 1;
        sentForSub += 1;
      }
    }
  }

  // Optional public Telegram alpha funnel channel (<= 1 post per 60 min)
  if (env.FUNDING_TG_BOT_TOKEN && env.PUBLIC_TG_CHANNEL_ID) {
    const lastTs = Number((await kvGet(env, PUBLIC_CHANNEL_LAST_TS_KEY)) || 0);
    if (now - lastTs >= PUBLIC_CHANNEL_COOLDOWN_SECONDS) {
      const topCandidate = snapshot.opportunities.find(
        (o) => o.grossSpreadApr >= PUBLIC_CHANNEL_MIN_APR && o.hlOpenInterestUsd >= PUBLIC_CHANNEL_MIN_OI
      );
      if (topCandidate) {
        const pubSeenKey = `${PUBLIC_SEEN_PREFIX}${topCandidate.symbol}:${topCandidate.shortVenue}:${topCandidate.longVenue}`;
        if (!(await kvGet(env, pubSeenKey))) {
          const html = formatTelegramHtml(topCandidate, {
            isTest: false,
            publicChannel: true,
            baseUrl
          });
          const res = await sendTelegramMessage(
            env.FUNDING_TG_BOT_TOKEN,
            env.PUBLIC_TG_CHANNEL_ID,
            html
          );
          if (res.delivered) {
            await kvPut(env, PUBLIC_CHANNEL_LAST_TS_KEY, String(now), {
              expirationTtl: PUBLIC_CHANNEL_COOLDOWN_SECONDS
            });
            await kvPut(env, pubSeenKey, String(now), { expirationTtl: SEEN_TTL_SECONDS });
            summary.publicChannelPosted = true;
          }
        }
      }
    }
  }

  return summary;
}

/* ------------------------------------------------------------------ */
/* Opportunity Feed Endpoints (Free top-12 & Pro top-100 + CSV)        */
/* ------------------------------------------------------------------ */

function publicOpportunity(opp, { pro = false } = {}) {
  if (pro) return opp;
  const shortLeg = opp.ratesByVenue?.[opp.shortVenue];
  const longLeg = opp.ratesByVenue?.[opp.longVenue];
  return {
    id: opp.id,
    symbol: opp.symbol,
    dexOnly: opp.dexOnly,
    shortVenue: opp.shortVenue,
    shortVenueLabel: opp.shortVenueLabel,
    shortVenueType: opp.shortVenueType,
    shortApr: opp.shortApr,
    shortIntervalHours: opp.shortIntervalHours,
    longVenue: opp.longVenue,
    longVenueLabel: opp.longVenueLabel,
    longVenueType: opp.longVenueType,
    longApr: opp.longApr,
    longIntervalHours: opp.longIntervalHours,
    grossSpreadApr: opp.grossSpreadApr,
    netSpreadApr: opp.netSpreadApr,
    breakevenDays: opp.breakevenDays,
    hlOpenInterestUsd: opp.hlOpenInterestUsd,
    markPrice: opp.markPrice,
    venuesCount: opp.venuesCount,
    arbScore: opp.arbScore,
    ratesPreview: {
      [opp.shortVenue]: shortLeg ? shortLeg.apr : opp.shortApr,
      [opp.longVenue]: longLeg ? longLeg.apr : opp.longApr
    }
  };
}

function intParam(value, fallback, min, max) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function boolParam(value) {
  return value === true || value === "true" || value === "1";
}

function csvCell(value) {
  const str = String(value ?? "");
  return /[",\r\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function csvResponse(opportunities) {
  const headers = [
    "symbol",
    "short_venue",
    "short_apr_pct",
    "long_venue",
    "long_apr_pct",
    "gross_spread_apr_pct",
    "net_spread_apr_7d_pct",
    "fee_drag_apr_7d_pct",
    "breakeven_days",
    "hl_open_interest_usd",
    "total_open_interest_usd",
    "venues_count",
    "arb_score",
    "dex_only",
    "mark_price"
  ];
  const lines = [headers.join(",")];
  for (const o of opportunities) {
    lines.push(
      [
        o.symbol,
        o.shortVenue,
        o.shortApr,
        o.longVenue,
        o.longApr,
        o.grossSpreadApr,
        o.netSpreadApr,
        o.feeDragApr7d,
        o.breakevenDays ?? "",
        o.hlOpenInterestUsd,
        o.totalOpenInterestUsd,
        o.venuesCount,
        o.arbScore,
        o.dexOnly,
        o.markPrice ?? ""
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return new Response(`${lines.join("\n")}\n`, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="funding-radar-opportunities.csv"',
      "cache-control": "no-store",
      ...CORS
    }
  });
}

async function handleOpportunities(request, env, { pro = false } = {}) {
  let auth = null;
  if (pro) {
    auth = await authenticate(request, env);
    if (!auth.ok) return errorResponse(auth.status, auth.code, auth.message);
  }

  let snapshot;
  try {
    snapshot = await getSnapshot(env);
  } catch (error) {
    return errorResponse(
      502,
      "upstream_unavailable",
      "Public perp funding APIs are temporarily unavailable. Try again shortly.",
      { detail: String(error?.message || error) }
    );
  }

  const url = new URL(request.url);
  const sp = url.searchParams;
  const dexOnly = boolParam(sp.get("dexOnly"));
  const minOiParam = sp.get("minOiUsd");
  const minOiUsd =
    minOiParam !== null && minOiParam !== "" && Number.isFinite(Number(minOiParam))
      ? Math.max(0, Number(minOiParam))
      : 500_000;
  const minAprParam = sp.get("minApr");
  const minApr =
    minAprParam !== null && minAprParam !== "" && Number.isFinite(Number(minAprParam))
      ? Number(minAprParam)
      : 0;
  const minNetApr = pro ? sp.get("minNetApr") : null;
  const symbol = sp.get("symbol") || "";

  const pool = dexOnly ? snapshot.dexOpportunities : snapshot.opportunities;
  const filtered = filterOpportunities(pool, { minOiUsd, minApr, minNetApr, symbol });
  const limit = pro ? intParam(sp.get("limit"), 100, 1, 100) : intParam(sp.get("limit"), 12, 1, 12);
  const slice = filtered.slice(0, limit).map((o) => publicOpportunity(o, { pro }));

  if (pro && sp.get("format") === "csv") {
    return csvResponse(slice);
  }

  const response = {
    ok: true,
    tier: pro ? auth.payload.t : "free",
    fetchedAt: snapshot.fetchedAt,
    activeVenues: snapshot.activeVenues,
    venueHealth: snapshot.venueHealth,
    stats: snapshot.stats,
    feeModel: snapshot.feeModel,
    filters: {
      dexOnly,
      minOiUsd,
      minApr,
      ...(pro && minNetApr !== null && minNetApr !== "" ? { minNetApr: Number(minNetApr) } : {}),
      ...(symbol ? { symbol: symbol.toUpperCase() } : {})
    },
    totalMatched: filtered.length,
    count: slice.length,
    opportunities: slice
  };

  if (pro) {
    response.key = {
      tier: auth.payload.t,
      expiresAt: new Date(auth.payload.exp * 1000).toISOString()
    };
  } else {
    response.upgrade = {
      message: "Pro unlocks top 100 spreads, full per-venue APR matrix, CSV export, and 5-minute Discord/Telegram alerts.",
      plans: PLANS,
      activateEndpoint: "POST /api/activate"
    };
  }

  return jsonResponse(response, 200, {
    "cache-control": pro ? "no-store" : "public, max-age=15"
  });
}

/* ------------------------------------------------------------------ */
/* Streamable HTTP MCP 2025-03-26 Server (3 Tools)                     */
/* ------------------------------------------------------------------ */

const MCP_TOOLS = [
  {
    name: "get_top_funding_arbs",
    description:
      "FREE: Returns the top cross-venue perp funding rate arbitrage spreads (up to 12) across Hyperliquid, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io with annualized gross/net APR and Hyperliquid open interest.",
    inputSchema: {
      type: "object",
      properties: {
        minOiUsd: {
          type: "number",
          description: "Minimum Hyperliquid Open Interest in USD (default 500000 to filter illiquid traps)."
        },
        minApr: {
          type: "number",
          description: "Minimum gross annualized spread APR % (default 0)."
        },
        dexOnly: {
          type: "boolean",
          description: "If true, compute pure DEX-to-DEX spreads across Hyperliquid, Lighter, dYdX v4, and Aster DEX only."
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 12,
          description: "Maximum number of opportunities to return (1–12, default 12)."
        }
      }
    }
  },
  {
    name: "get_symbol_funding_rates",
    description:
      "FREE: Returns the full per-venue live funding rate breakdown (normalized to annualized APR % plus raw interval rate) for a specific coin symbol (e.g. BTC, ETH, SOL, XMR, HYPE), along with best all-venue and DEX-only arbitrage legs.",
    inputSchema: {
      type: "object",
      required: ["symbol"],
      properties: {
        symbol: {
          type: "string",
          description: "Perp base symbol such as BTC, ETH, SOL, XMR, HYPE, PEPE, DOGE, ARB."
        }
      }
    }
  },
  {
    name: "get_pro_funding_arbs",
    description:
      "PRO: Returns up to 100 cross-venue funding arbitrage spreads with full per-venue APR breakdowns, fee drag estimates, and custom filters. Requires a FundingRadar Pro key (Authorization: Bearer funding_... or arguments.apiKey).",
    inputSchema: {
      type: "object",
      properties: {
        apiKey: {
          type: "string",
          description: "FundingRadar Pro Bearer key (funding_...). Optional if sent via Authorization header."
        },
        minOiUsd: { type: "number", description: "Minimum HL OI in USD (default 500000)." },
        minApr: { type: "number", description: "Minimum gross spread APR %." },
        minNetApr: { type: "number", description: "Minimum estimated 7-day net spread APR %." },
        dexOnly: { type: "boolean", description: "Restrict legs strictly to DEX venues." },
        symbol: { type: "string", description: "Optional symbol filter." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Max rows (1–100, default 50)." }
      }
    }
  }
];

function mcpOk(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function mcpErr(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: "2.0", id, error };
}

function mcpToolResult(payload, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    isError
  };
}

async function mcpHandle(message, request, env) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return mcpErr(null, -32600, "Invalid Request");
  }
  const { id = null, method, params = {} } = message;

  if (method === "notifications/initialized") return null;
  if (method === "initialize") {
    return mcpOk(id, {
      protocolVersion: "2025-03-26",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVICE, version: VERSION },
      instructions:
        "FundingRadar exposes live cross-venue perp funding rate arbitrage spreads across Hyperliquid, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io. Use get_top_funding_arbs and get_symbol_funding_rates for free, or get_pro_funding_arbs with a FundingRadar Pro key."
    });
  }
  if (method === "ping") return mcpOk(id, {});
  if (method === "tools/list") return mcpOk(id, { tools: MCP_TOOLS });

  if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
    if (
      name !== "get_top_funding_arbs" &&
      name !== "get_symbol_funding_rates" &&
      name !== "get_pro_funding_arbs"
    ) {
      return mcpErr(id, -32602, `Unknown tool: ${String(name)}`);
    }

    let snapshot;
    try {
      snapshot = await getSnapshot(env);
    } catch {
      return mcpErr(id, -32603, "Perp funding data is temporarily unavailable.");
    }

    if (name === "get_top_funding_arbs") {
      const dexOnly = boolParam(args.dexOnly);
      const minOiUsd =
        args.minOiUsd !== undefined && args.minOiUsd !== null && Number.isFinite(Number(args.minOiUsd))
          ? Math.max(0, Number(args.minOiUsd))
          : 500_000;
      const minApr = Number.isFinite(Number(args.minApr)) ? Number(args.minApr) : 0;
      const limit = intParam(args.limit, 12, 1, 12);
      const pool = dexOnly ? snapshot.dexOpportunities : snapshot.opportunities;
      const opportunities = filterOpportunities(pool, { minOiUsd, minApr })
        .slice(0, limit)
        .map((o) => publicOpportunity(o, { pro: false }));
      return mcpOk(
        id,
        mcpToolResult({
          tier: "free",
          fetchedAt: snapshot.fetchedAt,
          activeVenues: snapshot.activeVenues,
          count: opportunities.length,
          stats: snapshot.stats,
          opportunities
        })
      );
    }

    if (name === "get_symbol_funding_rates") {
      const rawSym = String(args.symbol || "").trim();
      const normalized = normalizeSymbol(rawSym) || rawSym.toUpperCase();
      if (!normalized) {
        return mcpErr(id, -32602, "Provide a symbol such as BTC, ETH, SOL, or XMR.");
      }
      const coin = snapshot.coins?.[normalized];
      if (!coin) {
        return mcpOk(
          id,
          mcpToolResult(
            {
              ok: false,
              symbol: normalized,
              message: `Symbol ${normalized} not found in current live perp feeds.`,
              availableExamples: snapshot.opportunities.slice(0, 10).map((o) => o.symbol)
            },
            true
          )
        );
      }
      const allVenueOpp = snapshot.opportunities.find((o) => o.symbol === normalized) || null;
      const dexOnlyOpp = snapshot.dexOpportunities.find((o) => o.symbol === normalized) || null;
      return mcpOk(
        id,
        mcpToolResult({
          ok: true,
          tier: "free",
          fetchedAt: snapshot.fetchedAt,
          symbol: coin.symbol,
          markPrice: coin.markPrice || null,
          hlOpenInterestUsd: coin.hlOpenInterestUsd,
          totalOpenInterestUsd: coin.totalOpenInterestUsd,
          hlVolume24hUsd: coin.hlVolume24hUsd,
          venuesCount: Object.keys(coin.ratesByVenue || {}).length,
          ratesByVenue: coin.ratesByVenue,
          bestAllVenuesSpread: allVenueOpp
            ? {
                shortVenue: allVenueOpp.shortVenue,
                shortApr: allVenueOpp.shortApr,
                longVenue: allVenueOpp.longVenue,
                longApr: allVenueOpp.longApr,
                grossSpreadApr: allVenueOpp.grossSpreadApr,
                netSpreadApr: allVenueOpp.netSpreadApr,
                breakevenDays: allVenueOpp.breakevenDays,
                arbScore: allVenueOpp.arbScore
              }
            : null,
          bestDexOnlySpread: dexOnlyOpp
            ? {
                shortVenue: dexOnlyOpp.shortVenue,
                shortApr: dexOnlyOpp.shortApr,
                longVenue: dexOnlyOpp.longVenue,
                longApr: dexOnlyOpp.longApr,
                grossSpreadApr: dexOnlyOpp.grossSpreadApr,
                netSpreadApr: dexOnlyOpp.netSpreadApr,
                breakevenDays: dexOnlyOpp.breakevenDays,
                arbScore: dexOnlyOpp.arbScore
              }
            : null
        })
      );
    }

    // get_pro_funding_arbs
    const header = request.headers.get("authorization") || "";
    const headerKey = header.match(/^Bearer\s+(funding_[A-Za-z0-9_\-.]+)$/i)?.[1];
    const token = headerKey || String(args.apiKey || "");
    if (!token) {
      return mcpErr(
        id,
        -32001,
        "A FundingRadar Pro key is required. Send Authorization: Bearer funding_... or pass arguments.apiKey."
      );
    }
    if (!env.SIGNING_SECRET) {
      return mcpErr(id, -32603, "Pro auth is not configured on this deployment.");
    }
    const verified = await verifyKey(token, env.SIGNING_SECRET);
    if (!verified.ok) {
      return mcpErr(
        id,
        -32002,
        verified.reason === "expired"
          ? "This FundingRadar key has expired."
          : "This FundingRadar key is invalid or tampered."
      );
    }

    const dexOnly = boolParam(args.dexOnly);
    const minOiUsd =
      args.minOiUsd !== undefined && args.minOiUsd !== null && Number.isFinite(Number(args.minOiUsd))
        ? Math.max(0, Number(args.minOiUsd))
        : 500_000;
    const minApr = Number.isFinite(Number(args.minApr)) ? Number(args.minApr) : 0;
    const minNetApr =
      args.minNetApr !== undefined && args.minNetApr !== null ? Number(args.minNetApr) : null;
    const symbol = args.symbol ? String(args.symbol) : "";
    const limit = intParam(args.limit, 50, 1, 100);
    const pool = dexOnly ? snapshot.dexOpportunities : snapshot.opportunities;
    const opportunities = filterOpportunities(pool, { minOiUsd, minApr, minNetApr, symbol }).slice(
      0,
      limit
    );

    return mcpOk(
      id,
      mcpToolResult({
        tier: verified.payload.t,
        fetchedAt: snapshot.fetchedAt,
        activeVenues: snapshot.activeVenues,
        count: opportunities.length,
        feeModel: snapshot.feeModel,
        key: {
          tier: verified.payload.t,
          expiresAt: new Date(verified.payload.exp * 1000).toISOString()
        },
        opportunities
      })
    );
  }

  return mcpErr(id, -32601, `Method not found: ${String(method)}`);
}

async function handleMcp(request, env) {
  let body;
  try {
    body = await readJson(request);
  } catch {
    return jsonResponse(mcpErr(null, -32700, "Parse error"), 400);
  }
  if (Array.isArray(body)) {
    const results = await Promise.all(body.map((message) => mcpHandle(message, request, env)));
    const cleaned = results.filter((result) => result !== null);
    if (!cleaned.length) return new Response(null, { status: 202, headers: CORS });
    return jsonResponse(cleaned);
  }
  const result = await mcpHandle(body, request, env);
  if (result === null) return new Response(null, { status: 202, headers: CORS });
  return jsonResponse(result);
}

/* ------------------------------------------------------------------ */
/* Discovery Documents                                                 */
/* ------------------------------------------------------------------ */

const OPENAPI = {
  openapi: "3.1.0",
  info: {
    title: "FundingRadar API",
    version: VERSION,
    description:
      "Cross-venue perpetual futures funding rate & basis arbitrage radar across Hyperliquid, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io. Zero KYC, self-serve Base/Solana USDC Pro passes ($9/7d, $25/30d), real-time Discord/Telegram alerts, and free MCP server."
  },
  servers: [{ url: BASE_URL }],
  paths: {
    "/api/health": {
      get: { summary: "Service health, venues, storage mode, and pricing" }
    },
    "/api/opportunities": {
      get: {
        summary: "Free top-12 cross-venue funding arbitrage opportunities",
        parameters: [
          { name: "minOiUsd", in: "query", schema: { type: "number", default: 500000 } },
          { name: "minApr", in: "query", schema: { type: "number", default: 0 } },
          { name: "dexOnly", in: "query", schema: { type: "boolean", default: false } },
          { name: "symbol", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", maximum: 12 } }
        ]
      }
    },
    "/api/pro/opportunities": {
      get: {
        summary: "Pro top-100 cross-venue funding arbitrage opportunities with full venue breakdown and CSV export",
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "minOiUsd", in: "query", schema: { type: "number", default: 500000 } },
          { name: "minApr", in: "query", schema: { type: "number" } },
          { name: "minNetApr", in: "query", schema: { type: "number" } },
          { name: "dexOnly", in: "query", schema: { type: "boolean" } },
          { name: "symbol", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", maximum: 100 } },
          { name: "format", in: "query", schema: { type: "string", enum: ["json", "csv"] } }
        ]
      }
    },
    "/api/activate": {
      post: {
        summary: "Verify on-chain Base or Solana USDC payment ($9=7d, $25=30d) and mint stateless Pro key"
      }
    },
    "/api/pro/alerts": {
      get: { summary: "Read Pro Discord/Telegram push alert subscription", security: [{ bearerAuth: [] }] },
      post: { summary: "Save Pro Discord/Telegram push alert subscription", security: [{ bearerAuth: [] }] },
      delete: { summary: "Delete Pro push alert subscription", security: [{ bearerAuth: [] }] }
    },
    "/api/pro/alerts/test": {
      post: { summary: "Dispatch a live test alert to configured Discord/Telegram destination", security: [{ bearerAuth: [] }] }
    },
    "/mcp": {
      post: { summary: "Streamable HTTP MCP 2025-03-26 JSON-RPC endpoint (3 tools)" }
    }
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "funding_<payload>.<sig>" }
    }
  }
};

const LLMS_TXT = `# FundingRadar (${BASE_URL})

Cross-venue perpetual futures funding rate & basis arbitrage radar, real-time Discord/Telegram push alerts, and free MCP server.

## Live Venues (Zero API Key, Public Read-Only)
- DEX: Hyperliquid (1h), Lighter (8h normalized), dYdX v4 (1h), Aster DEX (exact interval)
- CEX: Binance (4h/8h via HL/Lighter oracles), Bybit (4h/8h via HL/Lighter oracles), Bitget (exact interval), Gate.io (exact interval)

## Endpoints
- GET ${BASE_URL}/ — Live dark quant dashboard
- GET ${BASE_URL}/api/health — Service health, venues, storage, alerts config
- GET ${BASE_URL}/api/opportunities — Free top-12 spreads (supports minOiUsd, minApr, dexOnly, symbol)
- GET ${BASE_URL}/api/pro/opportunities — Pro top-100 spreads + full ratesByVenue + ?format=csv (Bearer funding_...)
- POST ${BASE_URL}/api/activate — Self-serve Base/Solana USDC pass activation ($9/7d, $25/30d; zero KYC)
- GET/POST/DELETE ${BASE_URL}/api/pro/alerts — Pro Discord Webhook & Telegram push alerts (5-min cron, 6h dedup)
- POST ${BASE_URL}/api/pro/alerts/test — Send live test alert
- POST ${BASE_URL}/mcp — Free Streamable HTTP MCP 2025-03-26 server

## MCP Tools (${BASE_URL}/mcp)
1. get_top_funding_arbs (FREE) — Top 12 spreads with gross/net APR and Hyperliquid OI
2. get_symbol_funding_rates (FREE) — Per-venue live funding APR matrix for any symbol
3. get_pro_funding_arbs (PRO) — Top 100 spreads with full venue matrix & custom filters

## USDC Payment Addresses (Zero KYC)
- Base USDC (${USDC_BASE}): ${PAY_BASE}
- Solana USDC (${USDC_SOL}): ${PAY_SOL}
- Pricing: $9 USDC = 7-Day Pass | $25 USDC = 30-Day Pro Pass
`;

const ROBOTS_TXT = `User-agent: *
Allow: /
Sitemap: ${BASE_URL}/sitemap.xml
`;

const SITEMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${BASE_URL}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>
  <url><loc>${BASE_URL}/openapi.json</loc><changefreq>weekly</changefreq><priority>0.6</priority></url>
  <url><loc>${BASE_URL}/llms.txt</loc><changefreq>weekly</changefreq><priority>0.7</priority></url>
  <url><loc>${BASE_URL}/server.json</loc><changefreq>weekly</changefreq><priority>0.6</priority></url>
</urlset>
`;

const SERVER_JSON = {
  $schema: "https://static.modelcontextprotocol.io/schemas/2025-07-09/server.schema.json",
  name: "io.github.adityawirawan002/funding-radar",
  description: "Cross-venue perp funding rate arbitrage radar API, MCP, and Discord/Telegram alerts.",
  version: VERSION,
  websiteUrl: BASE_URL,
  remotes: [
    {
      type: "streamable-http",
      url: `${BASE_URL}/mcp`
    }
  ]
};

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#07090b"/><rect x="4" y="4" width="56" height="56" rx="11" fill="none" stroke="#34d399" stroke-width="2.5"/><path d="M18 44V20h26v6H25v5h15v6H25v7z" fill="#34d399"/><circle cx="46" cy="42" r="5" fill="#f59e0b"/></svg>`;

/* ------------------------------------------------------------------ */
/* Worker Fetch Router                                                 */
/* ------------------------------------------------------------------ */

const PAGE_HTML = "<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n  <title>FundingRadar — Cross-Venue Perp Funding & Basis Arbitrage Radar</title>\n  <meta name=\"description\" content=\"Real-time cross-venue perpetual futures funding rate arbitrage scanner across Hyperliquid, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io. Free live spreads & MCP server; $9/$25 Base/Solana USDC Pro desk & Discord/Telegram push alerts.\">\n  <meta name=\"theme-color\" content=\"#07090b\">\n  <meta property=\"og:title\" content=\"FundingRadar — Cross-Venue Perp Funding Arbitrage Radar\">\n  <meta property=\"og:description\" content=\"Live annualized funding rate spreads across 8 perp venues, DEX-only mode, fee-adjusted net APR, free MCP server, and 5-minute Discord/Telegram alerts.\">\n  <meta property=\"og:type\" content=\"website\">\n  <meta property=\"og:url\" content=\"https://funding.monis.dpdns.org/\">\n  <link rel=\"icon\" href=\"/favicon.svg\" type=\"image/svg+xml\">\n  <style>\n    :root{\n      --bg:#07090b;\n      --panel:#0d1014;\n      --panel-2:#12171e;\n      --panel-3:#161c24;\n      --line:#1f2732;\n      --line-soft:rgba(255,255,255,.07);\n      --text:#edeae0;\n      --muted:#8d97a6;\n      --muted-2:#626c7a;\n      --emerald:#34d399;\n      --emerald-dim:rgba(52,211,153,.12);\n      --amber:#f59e0b;\n      --amber-dim:rgba(245,158,11,.12);\n      --rose:#fb7185;\n      --rose-dim:rgba(251,113,133,.12);\n      --serif:\"Iowan Old Style\",\"Palatino Linotype\",\"Book Antiqua\",Palatino,Georgia,serif;\n      --mono:\"SFMono-Regular\",ui-monospace,Menlo,Consolas,monospace;\n      --sans:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;\n    }\n    *{box-sizing:border-box}\n    [hidden]{display:none!important}\n    html{scroll-behavior:smooth;overflow-x:hidden}\n    body{\n      margin:0;\n      min-height:100vh;\n      overflow-x:hidden;\n      color:var(--text);\n      background:\n        radial-gradient(1080px 540px at 6% -10%,rgba(52,211,153,.09),transparent 60%),\n        radial-gradient(880px 480px at 94% -4%,rgba(245,158,11,.065),transparent 58%),\n        var(--bg);\n      font-family:var(--sans);\n      -webkit-font-smoothing:antialiased;\n      text-rendering:optimizeLegibility;\n    }\n    a{color:inherit}\n    button,input,select{font:inherit}\n    button{cursor:pointer}\n    ::selection{background:var(--emerald);color:#06120e}\n    .wrap{max-width:1280px;margin:0 auto;padding:0 24px}\n\n    /* Topbar */\n    .topbar{\n      position:sticky;top:0;z-index:50;\n      display:flex;align-items:center;justify-content:space-between;gap:14px;\n      padding:14px 24px;\n      border-bottom:1px solid var(--line-soft);\n      background:rgba(7,9,11,.84);\n      backdrop-filter:blur(16px);\n    }\n    .brand{\n      display:flex;align-items:center;gap:10px;text-decoration:none;\n      font-family:var(--mono);font-size:12px;letter-spacing:.2em;font-weight:700;\n      white-space:nowrap;\n    }\n    .brand-mark{\n      width:30px;height:30px;border-radius:8px;\n      background:var(--emerald);color:#06120e;\n      display:grid;place-items:center;\n      font-family:var(--serif);font-size:18px;font-weight:800;letter-spacing:0;\n      box-shadow:0 0 24px rgba(52,211,153,.24);\n      flex-shrink:0;\n    }\n    .nav{\n      display:flex;align-items:center;gap:22px;\n      font-family:var(--mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);\n    }\n    .nav a{text-decoration:none;transition:color .16s}\n    .nav a:hover{color:var(--emerald)}\n    .top-right{display:flex;align-items:center;gap:10px}\n    .live-pill{\n      display:inline-flex;align-items:center;gap:7px;\n      padding:6px 11px;border-radius:999px;\n      border:1px solid rgba(52,211,153,.28);background:rgba(52,211,153,.07);\n      color:var(--emerald);font-family:var(--mono);font-size:10px;letter-spacing:.12em;\n      white-space:nowrap;\n    }\n    .dot{width:6px;height:6px;border-radius:50%;background:var(--emerald);animation:pulse 2.2s infinite}\n    @keyframes pulse{\n      0%{box-shadow:0 0 0 0 rgba(52,211,153,.5)}\n      70%{box-shadow:0 0 0 7px rgba(52,211,153,0)}\n      100%{box-shadow:0 0 0 0 rgba(52,211,153,0)}\n    }\n    .pro-chip{\n      display:none;padding:6px 10px;border-radius:999px;\n      background:var(--emerald);color:#06120e;\n      font-family:var(--mono);font-size:10px;font-weight:800;letter-spacing:.12em;\n    }\n    .pro-chip.on{display:inline-flex}\n\n    /* Hero */\n    .hero{padding:64px 0 32px}\n    .eyebrow{\n      font-family:var(--mono);font-size:10px;letter-spacing:.22em;text-transform:uppercase;\n      color:var(--muted);margin-bottom:18px;\n    }\n    h1{\n      font-family:var(--serif);font-weight:400;\n      font-size:clamp(40px,6.4vw,80px);\n      line-height:.98;letter-spacing:-.042em;margin:0;max-width:920px;\n    }\n    h1 em{font-style:italic;color:var(--emerald)}\n    .lede{max-width:660px;margin:20px 0 0;color:#b4b8be;font-size:15.5px;line-height:1.65}\n    .lede strong{color:var(--text);font-weight:600}\n    .hero-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}\n    .btn{\n      display:inline-flex;align-items:center;justify-content:center;gap:8px;\n      min-height:42px;padding:0 16px;border-radius:9px;\n      text-decoration:none;font-family:var(--mono);font-size:11px;letter-spacing:.08em;\n      transition:transform .16s,border-color .16s,background .16s,color .16s;\n      white-space:nowrap;\n    }\n    .btn:hover{transform:translateY(-1px)}\n    .btn.primary{background:var(--emerald);border:1px solid var(--emerald);color:#06120e;font-weight:800}\n    .btn.ghost{background:rgba(255,255,255,.025);border:1px solid var(--line);color:var(--text)}\n    .btn.ghost:hover{border-color:#364252}\n    .btn.sm{min-height:34px;padding:0 12px;font-size:10px}\n    .btn.danger{background:transparent;border:1px solid rgba(251,113,133,.35);color:var(--rose)}\n    .btn:disabled{opacity:.55;cursor:wait;transform:none}\n\n    /* KPI Ticker */\n    .ticker-inner{\n      display:grid;grid-template-columns:repeat(4,1fr);\n      border-top:1px solid var(--line);border-bottom:1px solid var(--line);\n      background:rgba(13,16,20,.65);\n    }\n    .tick{padding:16px 18px;border-right:1px solid var(--line);min-width:0}\n    .tick:last-child{border-right:0}\n    .tick b{\n      display:block;font-family:var(--serif);font-size:28px;font-weight:400;line-height:1.1;\n      font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;\n    }\n    .tick b.green{color:var(--emerald)}\n    .tick span{\n      display:block;margin-top:5px;\n      font-family:var(--mono);font-size:9px;letter-spacing:.15em;text-transform:uppercase;color:var(--muted);\n    }\n\n    /* Venue Strip */\n    .venue-strip{\n      display:flex;flex-wrap:wrap;align-items:center;gap:8px;\n      padding:16px 0 4px;\n    }\n    .venue-pill{\n      display:inline-flex;align-items:center;gap:6px;\n      padding:5px 10px;border-radius:999px;\n      border:1px solid var(--line);background:var(--panel);\n      font-family:var(--mono);font-size:10px;color:var(--muted);\n    }\n    .venue-pill.live{color:var(--text);border-color:rgba(52,211,153,.24)}\n    .v-dot{width:6px;height:6px;border-radius:50%;background:var(--muted-2)}\n    .venue-pill.live .v-dot{background:var(--emerald)}\n    .v-tag{\n      font-size:8.5px;padding:1px 5px;border-radius:4px;text-transform:uppercase;letter-spacing:.08em;\n      background:rgba(255,255,255,.06);color:var(--muted);\n    }\n    .venue-pill.dex .v-tag{background:var(--emerald-dim);color:var(--emerald)}\n\n    /* Main Layout */\n    .layout{\n      display:grid;grid-template-columns:minmax(0,1fr) 348px;gap:24px;\n      align-items:start;margin:24px auto 72px;\n    }\n    .panel{\n      background:var(--panel);border:1px solid var(--line);border-radius:14px;\n      overflow:hidden;\n    }\n\n    /* Controls Bar */\n    .controls{\n      display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;\n      padding:14px 16px;border-bottom:1px solid var(--line);background:var(--panel-2);\n    }\n    .ctrl-group{display:flex;flex-wrap:wrap;align-items:center;gap:6px}\n    .seg{\n      display:inline-flex;border:1px solid var(--line);border-radius:8px;\n      background:var(--bg);padding:2px;\n    }\n    .seg button{\n      border:0;background:transparent;color:var(--muted);\n      padding:6px 11px;border-radius:6px;\n      font-family:var(--mono);font-size:10px;letter-spacing:.08em;text-transform:uppercase;\n      transition:background .15s,color .15s;\n    }\n    .seg button.active{background:var(--emerald);color:#06120e;font-weight:800}\n    .chip-btn{\n      border:1px solid var(--line);background:var(--bg);color:var(--muted);\n      padding:6px 10px;border-radius:7px;\n      font-family:var(--mono);font-size:10px;letter-spacing:.06em;\n      transition:border-color .15s,color .15s,background .15s;\n    }\n    .chip-btn.active{border-color:var(--emerald);background:var(--emerald-dim);color:var(--emerald);font-weight:700}\n    .search-input{\n      width:146px;padding:7px 10px;border-radius:8px;\n      border:1px solid var(--line);background:var(--bg);color:var(--text);\n      font-family:var(--mono);font-size:11px;outline:none;\n    }\n    .search-input:focus{border-color:var(--emerald)}\n    .meta-bar{\n      display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;\n      padding:10px 16px;border-bottom:1px solid var(--line-soft);\n      font-family:var(--mono);font-size:10px;color:var(--muted);\n    }\n\n    /* Spread Matrix Table */\n    .table-wrap{width:100%;overflow-x:auto}\n    table.matrix{\n      width:100%;border-collapse:collapse;\n      font-variant-numeric:tabular-nums;\n    }\n    table.matrix th{\n      text-align:left;padding:11px 14px;\n      font-family:var(--mono);font-size:9.5px;letter-spacing:.12em;text-transform:uppercase;\n      color:var(--muted);border-bottom:1px solid var(--line);background:rgba(255,255,255,.015);\n      white-space:nowrap;\n    }\n    table.matrix th.num,table.matrix td.num{text-align:right}\n    table.matrix tbody tr.row-main{\n      border-bottom:1px solid var(--line-soft);\n      transition:background .12s;cursor:pointer;\n    }\n    table.matrix tbody tr.row-main:hover{background:rgba(52,211,153,.04)}\n    table.matrix td{padding:12px 14px;vertical-align:middle;font-size:13px}\n    .sym-cell{display:flex;flex-direction:column;gap:2px}\n    .sym-name{font-family:var(--mono);font-size:13.5px;font-weight:700;color:var(--text)}\n    .sym-sub{font-family:var(--mono);font-size:10px;color:var(--muted)}\n    .leg{display:flex;flex-direction:column;gap:2px}\n    .leg-venue{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600}\n    .leg-badge{\n      font-family:var(--mono);font-size:8.5px;padding:1px 5px;border-radius:4px;\n      text-transform:uppercase;letter-spacing:.06em;\n    }\n    .leg-badge.short{background:var(--emerald-dim);color:var(--emerald)}\n    .leg-badge.long{background:var(--amber-dim);color:var(--amber)}\n    .leg-apr{font-family:var(--mono);font-size:11px;color:var(--muted)}\n    .apr-pos{color:var(--emerald)}\n    .apr-neg{color:var(--rose)}\n    .spread-gross{font-family:var(--mono);font-size:14px;font-weight:700;color:var(--emerald)}\n    .spread-net{font-family:var(--mono);font-size:13px;font-weight:600}\n    .spread-net.neg{color:var(--rose)}\n    .spread-net.pos{color:var(--text)}\n    .sub-metric{display:block;font-family:var(--mono);font-size:9.5px;color:var(--muted);margin-top:2px}\n    .score-pill{\n      display:inline-flex;align-items:center;justify-content:center;min-width:34px;\n      padding:3px 7px;border-radius:6px;\n      font-family:var(--mono);font-size:11px;font-weight:700;\n      background:rgba(255,255,255,.06);color:var(--text);\n    }\n    .score-pill.hi{background:var(--emerald-dim);color:var(--emerald)}\n    .score-pill.mid{background:var(--amber-dim);color:var(--amber)}\n\n    /* Expandable Detail Row */\n    tr.row-detail td{\n      padding:0 14px 14px;border-bottom:1px solid var(--line);\n      background:rgba(22,28,36,.6);\n    }\n    .detail-box{padding-top:12px}\n    .detail-head{\n      display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;\n      font-family:var(--mono);font-size:10px;color:var(--muted);margin-bottom:10px;\n    }\n    .venue-grid{\n      display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:8px;\n    }\n    .v-card{\n      padding:9px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel);\n      font-family:var(--mono);\n    }\n    .v-card-top{display:flex;justify-content:space-between;align-items:center;font-size:10px;color:var(--muted)}\n    .v-card-apr{font-size:13px;font-weight:700;margin-top:4px}\n    .v-card-raw{font-size:9.5px;color:var(--muted-2);margin-top:2px}\n\n    /* Empty / Error State */\n    .state-box{\n      padding:42px 20px;text-align:center;color:var(--muted);\n      font-family:var(--mono);font-size:12px;\n    }\n    .state-box strong{display:block;color:var(--text);margin-bottom:6px;font-size:14px}\n\n    /* Sidebar */\n    .sidebar{display:flex;flex-direction:column;gap:16px}\n    .card{\n      background:var(--panel);border:1px solid var(--line);border-radius:14px;\n      padding:18px;\n    }\n    .card-kicker{\n      font-family:var(--mono);font-size:9.5px;letter-spacing:.18em;text-transform:uppercase;\n      color:var(--emerald);margin-bottom:8px;\n    }\n    .card h3{font-family:var(--serif);font-size:23px;font-weight:400;margin:0 0 8px}\n    .card p{margin:0 0 14px;color:var(--muted);font-size:13px;line-height:1.55}\n    .plan-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}\n    .plan-tile{\n      padding:12px;border-radius:10px;border:1px solid var(--line);background:var(--panel-2);\n      text-align:left;color:var(--text);transition:border-color .15s;\n    }\n    .plan-tile:hover,.plan-tile.featured{border-color:rgba(52,211,153,.45)}\n    .plan-price{font-family:var(--serif);font-size:24px;line-height:1.1}\n    .plan-term{font-family:var(--mono);font-size:9.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.1em;margin-top:3px}\n    .feature-list{\n      list-style:none;padding:0;margin:0 0 14px;\n      display:flex;flex-direction:column;gap:6px;font-size:12.5px;color:#c7cbd2;\n    }\n    .feature-list li::before{content:\"→ \";color:var(--emerald);font-family:var(--mono)}\n    .code-box{\n      padding:10px 12px;border-radius:8px;border:1px solid var(--line);background:var(--bg);\n      font-family:var(--mono);font-size:10.5px;color:#d6dce6;\n      overflow-x:auto;white-space:nowrap;margin-bottom:10px;\n    }\n\n    /* Forms */\n    .field{margin-bottom:11px}\n    .field label{\n      display:block;font-family:var(--mono);font-size:9.5px;letter-spacing:.12em;\n      text-transform:uppercase;color:var(--muted);margin-bottom:5px;\n    }\n    .field input[type=\"text\"],.field input[type=\"url\"],.field input[type=\"number\"]{\n      width:100%;padding:9px 11px;border-radius:8px;\n      border:1px solid var(--line);background:var(--bg);color:var(--text);\n      font-family:var(--mono);font-size:11.5px;outline:none;\n    }\n    .field input:focus{border-color:var(--emerald)}\n    .field-row{display:grid;grid-template-columns:1fr 1fr;gap:8px}\n    .check-row{\n      display:flex;align-items:center;gap:8px;margin:10px 0 12px;\n      font-family:var(--mono);font-size:11px;color:var(--text);\n    }\n    .msg{\n      margin-top:10px;padding:9px 11px;border-radius:8px;\n      font-family:var(--mono);font-size:10.5px;line-height:1.45;word-break:break-word;\n    }\n    .msg.ok{background:var(--emerald-dim);border:1px solid rgba(52,211,153,.3);color:var(--emerald)}\n    .msg.err{background:var(--rose-dim);border:1px solid rgba(251,113,133,.3);color:var(--rose)}\n\n    /* Modal */\n    .modal-backdrop{\n      position:fixed;inset:0;z-index:100;\n      background:rgba(3,5,7,.78);backdrop-filter:blur(8px);\n      display:grid;place-items:center;padding:18px;\n    }\n    .modal{\n      width:100%;max-width:520px;max-height:92vh;overflow-y:auto;\n      background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:22px;\n    }\n    .modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}\n    .modal-head h3{font-family:var(--serif);font-size:25px;font-weight:400;margin:0}\n    .close-btn{\n      width:32px;height:32px;border-radius:8px;border:1px solid var(--line);\n      background:var(--panel-2);color:var(--text);font-size:16px;\n    }\n    .addr-box{\n      display:flex;align-items:center;justify-content:space-between;gap:8px;\n      padding:10px 12px;border-radius:9px;border:1px solid var(--line);background:var(--bg);\n      font-family:var(--mono);font-size:11px;margin:8px 0 12px;\n    }\n    .addr-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n    .divider{height:1px;background:var(--line);margin:16px 0}\n\n    /* Footer */\n    footer{\n      border-top:1px solid var(--line);padding:26px 0 42px;\n      color:var(--muted);font-size:12px;\n    }\n    .foot-inner{\n      display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;\n    }\n    .foot-links{\n      display:flex;flex-wrap:wrap;gap:16px;\n      font-family:var(--mono);font-size:10.5px;letter-spacing:.08em;\n    }\n    .foot-links a{text-decoration:none;color:var(--muted);transition:color .15s}\n    .foot-links a:hover{color:var(--emerald)}\n    .foot-note{margin-top:12px;font-family:var(--mono);font-size:10px;color:var(--muted-2);line-height:1.6}\n\n    /* Responsive */\n    @media (max-width: 980px){\n      .layout{grid-template-columns:1fr}\n      .nav{display:none}\n      .ticker-inner{grid-template-columns:repeat(2,1fr)}\n      .tick:nth-child(2){border-right:0}\n      .tick:nth-child(1),.tick:nth-child(2){border-bottom:1px solid var(--line)}\n    }\n    @media (max-width: 640px){\n      .wrap{padding:0 14px}\n      .topbar{padding:12px 14px}\n      .hero{padding:38px 0 22px}\n      .tick{padding:13px 12px}\n      .tick b{font-size:22px}\n      .controls{padding:12px}\n      .search-input{width:100%}\n      table.matrix th:nth-child(6),table.matrix td:nth-child(6){display:none}\n      table.matrix th,table.matrix td{padding:10px 8px;font-size:11.5px}\n      .sym-name{font-size:12px}\n      .spread-gross{font-size:12.5px}\n      .plan-grid,.field-row{grid-template-columns:1fr}\n    }\n  </style>\n</head>\n<body>\n  <header class=\"topbar\">\n    <a class=\"brand\" href=\"/\">\n      <span class=\"brand-mark\">F</span>\n      <span>FUNDINGRADAR</span>\n    </a>\n    <nav class=\"nav\" aria-label=\"Primary\">\n      <a href=\"#spreads\">Live Spreads</a>\n      <a href=\"#venues\">Venues</a>\n      <a href=\"#pro-desk\">Pro Alerts</a>\n      <a href=\"#mcp\">Free MCP</a>\n    </nav>\n    <div class=\"top-right\">\n      <span class=\"pro-chip\" id=\"pro-chip\">PRO ACTIVE</span>\n      <span class=\"live-pill\" id=\"live-pill\"><span class=\"dot\"></span><span id=\"live-count\">SCANNING</span></span>\n    </div>\n  </header>\n\n  <main class=\"wrap\">\n    <section class=\"hero\">\n      <div class=\"eyebrow\">Cross-Venue Perpetual Funding &amp; Basis Arbitrage · Zero API Keys · Zero KYC</div>\n      <h1>Capture the <em>spread</em> before funding flips.</h1>\n      <p class=\"lede\">\n        Live annualized funding rate spreads across <strong>Hyperliquid, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io</strong> — normalized to exact venue intervals, filtered by Hyperliquid Open Interest, and adjusted for conservative 7-day round-trip taker fees.\n      </p>\n      <div class=\"hero-actions\">\n        <button class=\"btn primary\" type=\"button\" data-action=\"open-pro\">Unlock Pro Desk ($9 / 7d USDC)</button>\n        <a class=\"btn ghost\" href=\"#mcp\">Connect Free MCP</a>\n        <a class=\"btn ghost\" href=\"/api/opportunities\" target=\"_blank\" rel=\"noopener\">Live JSON Feed</a>\n      </div>\n    </section>\n\n    <section class=\"ticker\" aria-label=\"Live metrics\">\n      <div class=\"ticker-inner\">\n        <div class=\"tick\">\n          <b class=\"green\" id=\"kpi-top-apr\">—</b>\n          <span>Top Gross Spread (≥$500K OI)</span>\n        </div>\n        <div class=\"tick\">\n          <b id=\"kpi-top-sym\">—</b>\n          <span>Leading Liquid Pair</span>\n        </div>\n        <div class=\"tick\">\n          <b id=\"kpi-liquid-pairs\">—</b>\n          <span>Liquid Arb Pairs</span>\n        </div>\n        <div class=\"tick\">\n          <b id=\"kpi-venues\">—</b>\n          <span>Live Perp Venues</span>\n        </div>\n      </div>\n    </section>\n\n    <section class=\"venue-strip\" id=\"venues\" aria-label=\"Venue status\">\n      <span class=\"venue-pill\">Loading live venue feeds…</span>\n    </section>\n\n    <section class=\"layout\" id=\"spreads\">\n      <div class=\"panel\">\n        <div class=\"controls\">\n          <div class=\"ctrl-group\">\n            <div class=\"seg\" role=\"group\" aria-label=\"Venue universe\">\n              <button type=\"button\" class=\"active\" data-mode=\"all\">All Venues</button>\n              <button type=\"button\" data-mode=\"dex\">DEX-Only</button>\n            </div>\n            <button type=\"button\" class=\"chip-btn active\" data-oi=\"500000\">OI ≥ $500K</button>\n            <button type=\"button\" class=\"chip-btn\" data-oi=\"2000000\">≥ $2M</button>\n            <button type=\"button\" class=\"chip-btn\" data-oi=\"10000000\">≥ $10M</button>\n            <button type=\"button\" class=\"chip-btn\" data-oi=\"0\">All OI</button>\n          </div>\n          <div class=\"ctrl-group\">\n            <input class=\"search-input\" id=\"symbol-search\" type=\"text\" placeholder=\"Filter symbol (XMR)…\" aria-label=\"Filter symbol\">\n            <button class=\"btn ghost sm\" type=\"button\" data-action=\"refresh\">Refresh</button>\n            <button class=\"btn ghost sm\" type=\"button\" id=\"csv-btn\" data-action=\"download-csv\" hidden>CSV</button>\n          </div>\n        </div>\n\n        <div class=\"meta-bar\">\n          <span id=\"feed-status\">Fetching live venue rates…</span>\n          <span id=\"tier-status\">Free Tier · Top 12 Spreads</span>\n        </div>\n\n        <div class=\"table-wrap\">\n          <table class=\"matrix\" aria-label=\"Top Funding Arbitrage Spreads\">\n            <thead>\n              <tr>\n                <th>Symbol / HL OI</th>\n                <th>Short Leg</th>\n                <th>Long Leg</th>\n                <th class=\"num\">Gross APR</th>\n                <th class=\"num\">Est. Net (7d)</th>\n                <th class=\"num\">Score / Venues</th>\n              </tr>\n            </thead>\n            <tbody id=\"matrix-body\">\n              <tr><td colspan=\"6\" class=\"state-box\"><strong>Scanning 8 perp venues…</strong>Normalizing 1h, 4h, and 8h funding rates to annualized APR.</td></tr>\n            </tbody>\n          </table>\n        </div>\n      </div>\n\n      <aside class=\"sidebar\" id=\"pro-desk\">\n        <div class=\"card\" id=\"pro-card\">\n          <div class=\"card-kicker\">Zero-KYC Self-Serve USDC</div>\n          <h3>FundingRadar Pro Desk</h3>\n          <p>Instant stateless HMAC bearer key verified directly on Base or Solana mainnet. No Stripe, no email, no account table.</p>\n          <div class=\"plan-grid\">\n            <button type=\"button\" class=\"plan-tile\" data-action=\"open-pro\" data-plan-pick=\"pass7\">\n              <div class=\"plan-price\">$9</div>\n              <div class=\"plan-term\">7-Day Pass · USDC</div>\n            </button>\n            <button type=\"button\" class=\"plan-tile featured\" data-action=\"open-pro\" data-plan-pick=\"pro30\">\n              <div class=\"plan-price\">$25</div>\n              <div class=\"plan-term\">30-Day Pro · Best Value</div>\n            </button>\n          </div>\n          <ul class=\"feature-list\">\n            <li>Top 100 spreads + full per-venue APR matrix</li>\n            <li>Real-time 5-min Discord Webhook &amp; Telegram alerts</li>\n            <li>CSV export + custom net APR &amp; OI filters</li>\n            <li>Pro MCP tool (<code>get_pro_funding_arbs</code>)</li>\n          </ul>\n          <div style=\"display:flex;gap:8px;flex-wrap:wrap\">\n            <button class=\"btn primary\" style=\"flex:1\" type=\"button\" data-action=\"open-pro\">Activate / Enter Key</button>\n            <button class=\"btn ghost sm\" id=\"signout-btn\" type=\"button\" data-action=\"signout\" hidden>Sign Out</button>\n          </div>\n        </div>\n\n        <div class=\"card\" id=\"alerts-card\" hidden>\n          <div class=\"card-kicker\">5-Min Cron · 6h Dedup</div>\n          <h3>Discord &amp; Telegram Alerts</h3>\n          <p>Push instant alerts whenever a liquid spread crosses your APR threshold.</p>\n          <form id=\"alerts-form\">\n            <div class=\"field\">\n              <label for=\"alert-discord\">Discord Webhook URL</label>\n              <input id=\"alert-discord\" type=\"url\" placeholder=\"https://discord.com/api/webhooks/...\">\n            </div>\n            <div class=\"field\">\n              <label for=\"alert-tg\">Telegram Chat ID or @channel</label>\n              <input id=\"alert-tg\" type=\"text\" placeholder=\"-1001234567890 or @my_alerts\">\n            </div>\n            <div class=\"field-row\">\n              <div class=\"field\">\n                <label for=\"alert-apr\">Min Gross APR (%)</label>\n                <input id=\"alert-apr\" type=\"number\" min=\"0\" max=\"5000\" step=\"1\" value=\"40\">\n              </div>\n              <div class=\"field\">\n                <label for=\"alert-oi\">Min HL OI ($)</label>\n                <input id=\"alert-oi\" type=\"number\" min=\"0\" step=\"100000\" value=\"500000\">\n              </div>\n            </div>\n            <div class=\"field\">\n              <label for=\"alert-symbol\">Optional Symbol Filter</label>\n              <input id=\"alert-symbol\" type=\"text\" placeholder=\"Leave blank for all coins\">\n            </div>\n            <label class=\"check-row\">\n              <input id=\"alert-dex\" type=\"checkbox\">\n              <span>DEX-Only spreads (HL / Lighter / dYdX / Aster)</span>\n            </label>\n            <div style=\"display:flex;gap:8px;flex-wrap:wrap\">\n              <button class=\"btn primary sm\" style=\"flex:1\" type=\"submit\">Save Alerts</button>\n              <button class=\"btn ghost sm\" type=\"button\" data-action=\"test-alert\">Send Test</button>\n              <button class=\"btn danger sm\" type=\"button\" data-action=\"delete-alert\">Delete</button>\n            </div>\n            <div id=\"alert-msg\" class=\"msg\" hidden></div>\n          </form>\n        </div>\n\n        <div class=\"card\" id=\"mcp\">\n          <div class=\"card-kicker\">Streamable HTTP + Stdio</div>\n          <h3>Free Agent MCP Server</h3>\n          <p>Connect Claude, Cursor, Windsurf, or Codex to 3 live funding tools with zero API keys.</p>\n          <div class=\"code-box\" id=\"mcp-url-box\">https://funding.monis.dpdns.org/mcp</div>\n          <div style=\"display:flex;gap:8px;flex-wrap:wrap\">\n            <button class=\"btn ghost sm\" type=\"button\" data-action=\"copy\" data-copy=\"https://funding.monis.dpdns.org/mcp\">Copy MCP URL</button>\n            <a class=\"btn ghost sm\" href=\"/openapi.json\" target=\"_blank\" rel=\"noopener\">OpenAPI</a>\n            <a class=\"btn ghost sm\" href=\"/llms.txt\" target=\"_blank\" rel=\"noopener\">llms.txt</a>\n          </div>\n        </div>\n      </aside>\n    </section>\n  </main>\n\n  <footer>\n    <div class=\"wrap\">\n      <div class=\"foot-inner\">\n        <div class=\"foot-links\">\n          <a href=\"https://glama.ai/mcp/connectors/io.github.adityawirawan002/funding-radar\" rel=\"noopener\">Glama MCP</a>\n          <a href=\"https://sharp.monis.dpdns.org\" rel=\"noopener\">Sharp</a>\n          <a href=\"https://route.monis.dpdns.org\" rel=\"noopener\">AgentRoute</a>\n          <a href=\"https://tools.monis.dpdns.org\" rel=\"noopener\">MoniTools</a>\n        </div>\n        <div class=\"foot-links\">\n          <a href=\"/api/health\">Health</a>\n          <a href=\"/openapi.json\">OpenAPI</a>\n          <a href=\"/server.json\">server.json</a>\n          <a href=\"/llms.txt\">llms.txt</a>\n        </div>\n      </div>\n      <div class=\"foot-note\">\n        FundingRadar v1.0.0 — Read-only perpetual funding analytics across public exchange endpoints. Est. Net APR amortizes conservative 2× round-trip taker fees over a 7-day holding period. Not financial advice; no custody or order execution.\n      </div>\n    </div>\n  </footer>\n\n  <div class=\"modal-backdrop\" id=\"modal\" hidden role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"modal-title\">\n    <div class=\"modal\">\n      <div class=\"modal-head\">\n        <h3 id=\"modal-title\">Activate FundingRadar Pro</h3>\n        <button class=\"close-btn\" type=\"button\" data-action=\"close-modal\" aria-label=\"Close\">×</button>\n      </div>\n      <div class=\"plan-grid\">\n        <button type=\"button\" class=\"plan-tile modal-plan\" data-plan=\"pass7\">\n          <div class=\"plan-price\">$9 USDC</div>\n          <div class=\"plan-term\">7-Day Pass</div>\n        </button>\n        <button type=\"button\" class=\"plan-tile modal-plan featured selected\" data-plan=\"pro30\">\n          <div class=\"plan-price\">$25 USDC</div>\n          <div class=\"plan-term\">30-Day Pro</div>\n        </button>\n      </div>\n\n      <div class=\"seg\" style=\"margin-bottom:10px\" role=\"group\" aria-label=\"Payment network\">\n        <button type=\"button\" class=\"active\" data-chain=\"base\">Base USDC</button>\n        <button type=\"button\" data-chain=\"solana\">Solana USDC</button>\n      </div>\n\n      <div style=\"font-family:var(--mono);font-size:10px;color:var(--muted)\" id=\"chain-hint\">\n        Send 9 or 25 USDC on Base (ERC-20 0x8335…2913) to:\n      </div>\n      <div class=\"addr-box\">\n        <span class=\"addr-text\" id=\"pay-address\">0x9FEBfE0faE405d8A150E4734bf65B02565B28D3C</span>\n        <button class=\"btn ghost sm\" type=\"button\" data-action=\"copy-pay\">Copy</button>\n      </div>\n\n      <div class=\"field\">\n        <label for=\"tx-input\">Transaction Hash / Signature</label>\n        <input id=\"tx-input\" type=\"text\" placeholder=\"0x... (Base) or base58 signature (Solana)\">\n      </div>\n      <button class=\"btn primary\" style=\"width:100%\" type=\"button\" id=\"activate-btn\" data-action=\"activate\">Verify On-Chain &amp; Mint Key</button>\n      <div id=\"activate-msg\" class=\"msg\" hidden></div>\n\n      <div id=\"minted-box\" hidden style=\"margin-top:12px\">\n        <div style=\"font-family:var(--mono);font-size:10px;color:var(--emerald);margin-bottom:4px\">YOUR PRO KEY (SAVE THIS)</div>\n        <div class=\"code-box\" id=\"key-output\"></div>\n        <button class=\"btn ghost sm\" type=\"button\" data-action=\"copy-key\">Copy Key</button>\n      </div>\n\n      <div class=\"divider\"></div>\n      <div class=\"field\">\n        <label for=\"existing-key-input\">Already have a key?</label>\n        <input id=\"existing-key-input\" type=\"text\" placeholder=\"funding_...\">\n      </div>\n      <button class=\"btn ghost\" style=\"width:100%\" type=\"button\" data-action=\"use-key\">Unlock Dashboard with Key</button>\n    </div>\n  </div>\n\n  <script>\n    (() => {\n      const $ = (sel) => document.querySelector(sel);\n      const $$ = (sel) => Array.from(document.querySelectorAll(sel));\n      const STORAGE_KEY = \"funding_radar_pro_key\";\n      const PAY_CONFIG = {\n        base: {\n          address: \"0x9FEBfE0faE405d8A150E4734bf65B02565B28D3C\",\n          hint: \"Send 9 or 25 USDC on Base (ERC-20 0x833589fC…2913) to:\"\n        },\n        solana: {\n          address: \"AWLoj1kvKdq5BGWVa4BVhUyyp7RUpwYDBS6sfUdHa8DA\",\n          hint: \"Send 9 or 25 SPL USDC on Solana (EPjFWdd5…TDt1v) to:\"\n        }\n      };\n\n      const state = {\n        key: localStorage.getItem(STORAGE_KEY) || \"\",\n        dexOnly: false,\n        minOiUsd: 500000,\n        symbol: \"\",\n        chain: \"base\",\n        expanded: null,\n        detailCache: new Map(),\n        opportunities: [],\n        timer: null\n      };\n\n      function esc(v) {\n        return String(v ?? \"\")\n          .replace(/&/g, \"&amp;\")\n          .replace(/</g, \"&lt;\")\n          .replace(/>/g, \"&gt;\")\n          .replace(/\"/g, \"&quot;\");\n      }\n\n      function fmtUsd(n) {\n        const v = Number(n || 0);\n        if (v >= 1e9) return \"$\" + (v / 1e9).toFixed(2) + \"B\";\n        if (v >= 1e6) return \"$\" + (v / 1e6).toFixed(2) + \"M\";\n        if (v >= 1e3) return \"$\" + (v / 1e3).toFixed(1) + \"K\";\n        return \"$\" + v.toFixed(0);\n      }\n\n      function fmtApr(n) {\n        const v = Number(n || 0);\n        return (v > 0 ? \"+\" : \"\") + v.toFixed(1) + \"%\";\n      }\n\n      function fmtPrice(p) {\n        const v = Number(p || 0);\n        if (!v) return \"\";\n        if (v >= 1000) return \"$\" + v.toLocaleString(undefined, { maximumFractionDigits: 1 });\n        if (v >= 1) return \"$\" + v.toFixed(3);\n        return \"$\" + v.toFixed(5);\n      }\n\n      function buildQuery() {\n        const q = new URLSearchParams();\n        if (state.dexOnly) q.set(\"dexOnly\", \"true\");\n        q.set(\"minOiUsd\", String(state.minOiUsd));\n        if (state.symbol.trim()) q.set(\"symbol\", state.symbol.trim().toUpperCase());\n        return q.toString();\n      }\n\n      function syncProUi() {\n        const hasKey = Boolean(state.key);\n        $(\"#pro-chip\").classList.toggle(\"on\", hasKey);\n        $(\"#signout-btn\").hidden = !hasKey;\n        $(\"#csv-btn\").hidden = !hasKey;\n        $(\"#alerts-card\").hidden = !hasKey;\n        $(\"#tier-status\").textContent = hasKey\n          ? \"Pro Active · Top 100 + Full Matrix\"\n          : \"Free Tier · Top 12 Spreads\";\n      }\n\n      function renderVenues(venueHealth) {\n        const el = $(\"#venues\");\n        if (!Array.isArray(venueHealth) || !venueHealth.length) return;\n        el.innerHTML = venueHealth\n          .map(\n            (v) =>\n              `<span class=\"venue-pill ${v.live ? \"live\" : \"\"} ${v.type === \"dex\" ? \"dex\" : \"\"}\">` +\n              `<span class=\"v-dot\"></span>` +\n              `<span>${esc(v.label)}</span>` +\n              `<span class=\"v-tag\">${esc(v.type)}</span>` +\n              `<span>${v.live ? v.markets : \"offline\"}</span>` +\n              `</span>`\n          )\n          .join(\"\");\n      }\n\n      function renderDetailHtml(opp, coinDetail) {\n        const ratesMap = opp.ratesByVenue || coinDetail?.ratesByVenue || null;\n        if (!ratesMap) {\n          return `<div class=\"detail-box\"><div class=\"detail-head\"><span>Loading per-venue breakdown…</span></div></div>`;\n        }\n        const rates = Object.values(ratesMap).sort((a, b) => b.apr - a.apr);\n        const cards = rates\n          .map((r) => {\n            const cls = r.apr >= 0 ? \"apr-pos\" : \"apr-neg\";\n            return (\n              `<div class=\"v-card\">` +\n              `<div class=\"v-card-top\"><span>${esc(r.label || r.venue)}</span><span>${esc(r.intervalHours)}h · ${esc(String(r.type || \"\").toUpperCase())}</span></div>` +\n              `<div class=\"v-card-apr ${cls}\">${fmtApr(r.apr)} APR</div>` +\n              `<div class=\"v-card-raw\">Raw ${(Number(r.rate) * 100).toFixed(4)}% · ${esc(r.takerFeeBps)} bps</div>` +\n              `</div>`\n            );\n          })\n          .join(\"\");\n        const be = opp.breakevenDays != null ? `${opp.breakevenDays}d fee breakeven` : \"n/a\";\n        return (\n          `<div class=\"detail-box\">` +\n          `<div class=\"detail-head\">` +\n          `<span>${esc(opp.symbol)} Cross-Venue Funding Matrix (${rates.length} live venues)</span>` +\n          `<span>${esc(be)} · HL OI ${fmtUsd(opp.hlOpenInterestUsd)}</span>` +\n          `</div>` +\n          `<div class=\"venue-grid\">${cards}</div>` +\n          `</div>`\n        );\n      }\n\n      function renderTable() {\n        const body = $(\"#matrix-body\");\n        const list = state.opportunities;\n        if (!list.length) {\n          body.innerHTML =\n            `<tr><td colspan=\"6\" class=\"state-box\"><strong>No matching spreads</strong>Try lowering the OI floor or clearing the symbol filter.</td></tr>`;\n          return;\n        }\n        const rows = [];\n        for (const o of list) {\n          const scoreCls = o.arbScore >= 75 ? \"hi\" : o.arbScore >= 50 ? \"mid\" : \"\";\n          const netCls = o.netSpreadApr >= 0 ? \"pos\" : \"neg\";\n          const shortCls = o.shortApr >= 0 ? \"apr-pos\" : \"apr-neg\";\n          const longCls = o.longApr >= 0 ? \"apr-pos\" : \"apr-neg\";\n          rows.push(\n            `<tr class=\"row-main\" data-symbol=\"${esc(o.symbol)}\">` +\n              `<td><div class=\"sym-cell\"><span class=\"sym-name\">${esc(o.symbol)}</span>` +\n              `<span class=\"sym-sub\">${fmtUsd(o.hlOpenInterestUsd)} OI${o.markPrice ? \" · \" + fmtPrice(o.markPrice) : \"\"}</span></div></td>` +\n              `<td><div class=\"leg\"><span class=\"leg-venue\"><span class=\"leg-badge short\">Short</span>${esc(o.shortVenueLabel)}</span>` +\n              `<span class=\"leg-apr ${shortCls}\">${fmtApr(o.shortApr)} (${esc(o.shortIntervalHours)}h)</span></div></td>` +\n              `<td><div class=\"leg\"><span class=\"leg-venue\"><span class=\"leg-badge long\">Long</span>${esc(o.longVenueLabel)}</span>` +\n              `<span class=\"leg-apr ${longCls}\">${fmtApr(o.longApr)} (${esc(o.longIntervalHours)}h)</span></div></td>` +\n              `<td class=\"num\"><span class=\"spread-gross\">${o.grossSpreadApr.toFixed(1)}%</span>` +\n              `<span class=\"sub-metric\">gross/yr</span></td>` +\n              `<td class=\"num\"><span class=\"spread-net ${netCls}\">${o.netSpreadApr.toFixed(1)}%</span>` +\n              `<span class=\"sub-metric\">${o.breakevenDays != null ? o.breakevenDays + \"d b/e\" : \"7d net\"}</span></td>` +\n              `<td class=\"num\"><span class=\"score-pill ${scoreCls}\">${o.arbScore}</span>` +\n              `<span class=\"sub-metric\">${o.venuesCount} venues</span></td>` +\n            `</tr>`\n          );\n          if (state.expanded === o.symbol) {\n            const cached = state.detailCache.get(o.symbol);\n            rows.push(\n              `<tr class=\"row-detail\"><td colspan=\"6\">${renderDetailHtml(o, cached)}</td></tr>`\n            );\n          }\n        }\n        body.innerHTML = rows.join(\"\");\n      }\n\n      async function loadCoinDetail(symbol) {\n        if (state.detailCache.has(symbol)) return;\n        try {\n          const res = await fetch(\"/mcp\", {\n            method: \"POST\",\n            headers: { \"content-type\": \"application/json\" },\n            body: JSON.stringify({\n              jsonrpc: \"2.0\",\n              id: 1,\n              method: \"tools/call\",\n              params: { name: \"get_symbol_funding_rates\", arguments: { symbol } }\n            })\n          });\n          const data = await res.json();\n          const sc = data?.result?.structuredContent;\n          if (sc && sc.ratesByVenue) {\n            state.detailCache.set(symbol, sc);\n            if (state.expanded === symbol) renderTable();\n          }\n        } catch {\n          /* non-fatal */\n        }\n      }\n\n      async function load() {\n        const qs = buildQuery();\n        const endpoint = state.key ? `/api/pro/opportunities?${qs}` : `/api/opportunities?${qs}`;\n        const headers = state.key ? { authorization: `Bearer ${state.key}` } : {};\n        $(\"#feed-status\").textContent = \"Refreshing live venue feeds…\";\n        try {\n          let res = await fetch(endpoint, { headers });\n          if (res.status === 401 && state.key) {\n            state.key = \"\";\n            localStorage.removeItem(STORAGE_KEY);\n            syncProUi();\n            res = await fetch(`/api/opportunities?${qs}`);\n          }\n          const data = await res.json();\n          if (!res.ok || !data.ok) {\n            throw new Error(data.message || `HTTP ${res.status}`);\n          }\n          state.opportunities = data.opportunities || [];\n          const st = data.stats || {};\n          $(\"#kpi-top-apr\").textContent = st.topSpreadApr ? `${Number(st.topSpreadApr).toFixed(1)}%` : \"0.0%\";\n          $(\"#kpi-top-sym\").textContent = st.topSymbol || \"—\";\n          $(\"#kpi-liquid-pairs\").textContent = String(state.dexOnly ? st.liquidDexPairs ?? 0 : st.liquidPairs ?? 0);\n          $(\"#kpi-venues\").textContent = `${st.venuesLive || 0} / ${st.venuesConfigured || 8}`;\n          $(\"#live-count\").textContent = `${st.venuesLive || 0} VENUES LIVE`;\n          renderVenues(data.venueHealth);\n          const ts = data.fetchedAt ? new Date(data.fetchedAt).toLocaleTimeString() : \"now\";\n          $(\"#feed-status\").textContent = `Showing ${data.count} of ${data.totalMatched} matched · Updated ${ts}`;\n          renderTable();\n        } catch (err) {\n          $(\"#feed-status\").textContent = `Feed error: ${err.message}`;\n          $(\"#matrix-body\").innerHTML =\n            `<tr><td colspan=\"6\" class=\"state-box\"><strong>Could not load live spreads</strong>${esc(err.message)}</td></tr>`;\n        }\n      }\n\n      function openModal(planId) {\n        if (planId) {\n          $$(\".modal-plan\").forEach((el) => el.classList.toggle(\"selected\", el.dataset.plan === planId));\n        }\n        $(\"#modal\").hidden = false;\n      }\n      function closeModal() {\n        $(\"#modal\").hidden = true;\n      }\n      function setChain(chain) {\n        state.chain = chain === \"solana\" ? \"solana\" : \"base\";\n        $$(\"[data-chain]\").forEach((el) => el.classList.toggle(\"active\", el.dataset.chain === state.chain));\n        $(\"#pay-address\").textContent = PAY_CONFIG[state.chain].address;\n        $(\"#chain-hint\").textContent = PAY_CONFIG[state.chain].hint;\n      }\n\n      async function copyText(text) {\n        try {\n          await navigator.clipboard.writeText(text);\n        } catch {\n          /* ignore clipboard errors */\n        }\n      }\n\n      function showMsg(el, text, isOk) {\n        el.textContent = text;\n        el.className = `msg ${isOk ? \"ok\" : \"err\"}`;\n        el.hidden = false;\n      }\n\n      async function activate() {\n        const txHash = ($(\"#tx-input\").value || \"\").trim();\n        const msg = $(\"#activate-msg\");\n        const btn = $(\"#activate-btn\");\n        if (!txHash) {\n          showMsg(msg, \"Paste your Base tx hash (0x...) or Solana signature first.\", false);\n          return;\n        }\n        btn.disabled = true;\n        msg.hidden = true;\n        try {\n          const res = await fetch(\"/api/activate\", {\n            method: \"POST\",\n            headers: { \"content-type\": \"application/json\" },\n            body: JSON.stringify({ chain: state.chain, txHash })\n          });\n          const data = await res.json();\n          if (!res.ok || !data.ok) {\n            showMsg(msg, data.message || \"Verification failed.\", false);\n            return;\n          }\n          state.key = data.apiKey;\n          localStorage.setItem(STORAGE_KEY, data.apiKey);\n          $(\"#key-output\").textContent = data.apiKey;\n          $(\"#minted-box\").hidden = false;\n          showMsg(msg, `Unlocked ${data.plan} (${data.amountUsdc} USDC verified on ${data.chain}).`, true);\n          syncProUi();\n          load();\n          loadAlertsConfig();\n        } catch (err) {\n          showMsg(msg, `Activation request failed: ${err.message}`, false);\n        } finally {\n          btn.disabled = false;\n        }\n      }\n\n      function useExistingKey() {\n        const k = ($(\"#existing-key-input\").value || \"\").trim();\n        const msg = $(\"#activate-msg\");\n        if (!k.startsWith(\"funding_\")) {\n          showMsg(msg, \"Key must start with funding_...\", false);\n          return;\n        }\n        state.key = k;\n        localStorage.setItem(STORAGE_KEY, k);\n        syncProUi();\n        closeModal();\n        load();\n        loadAlertsConfig();\n      }\n\n      function signOut() {\n        state.key = \"\";\n        localStorage.removeItem(STORAGE_KEY);\n        syncProUi();\n        load();\n      }\n\n      async function downloadCsv() {\n        if (!state.key) return openModal();\n        try {\n          const res = await fetch(`/api/pro/opportunities?${buildQuery()}&format=csv`, {\n            headers: { authorization: `Bearer ${state.key}` }\n          });\n          if (!res.ok) return;\n          const blob = await res.blob();\n          const url = URL.createObjectURL(blob);\n          const a = document.createElement(\"a\");\n          a.href = url;\n          a.download = \"funding-radar-opportunities.csv\";\n          a.click();\n          URL.revokeObjectURL(url);\n        } catch {\n          /* ignore */\n        }\n      }\n\n      async function loadAlertsConfig() {\n        if (!state.key) return;\n        try {\n          const res = await fetch(\"/api/pro/alerts\", {\n            headers: { authorization: `Bearer ${state.key}` }\n          });\n          const data = await res.json();\n          if (res.ok && data.alert) {\n            $(\"#alert-discord\").value = data.alert.discordWebhookUrl || \"\";\n            $(\"#alert-tg\").value = data.alert.telegramChatId || \"\";\n            $(\"#alert-apr\").value = data.alert.minApr ?? 40;\n            $(\"#alert-oi\").value = data.alert.minOiUsd ?? 500000;\n            $(\"#alert-symbol\").value = data.alert.symbol || \"\";\n            $(\"#alert-dex\").checked = Boolean(data.alert.dexOnly);\n          }\n        } catch {\n          /* ignore */\n        }\n      }\n\n      async function saveAlerts(ev) {\n        ev.preventDefault();\n        const msg = $(\"#alert-msg\");\n        const payload = {\n          discordWebhookUrl: $(\"#alert-discord\").value.trim(),\n          telegramChatId: $(\"#alert-tg\").value.trim(),\n          minApr: Number($(\"#alert-apr\").value || 40),\n          minOiUsd: Number($(\"#alert-oi\").value || 500000),\n          symbol: $(\"#alert-symbol\").value.trim().toUpperCase(),\n          dexOnly: $(\"#alert-dex\").checked,\n          enabled: true\n        };\n        try {\n          const res = await fetch(\"/api/pro/alerts\", {\n            method: \"POST\",\n            headers: {\n              \"content-type\": \"application/json\",\n              authorization: `Bearer ${state.key}`\n            },\n            body: JSON.stringify(payload)\n          });\n          const data = await res.json();\n          showMsg(msg, data.ok ? \"Alert subscription saved (5-min cron active).\" : data.message || \"Save failed.\", Boolean(data.ok));\n        } catch (err) {\n          showMsg(msg, `Error: ${err.message}`, false);\n        }\n      }\n\n      async function sendTestAlert() {\n        const msg = $(\"#alert-msg\");\n        try {\n          const res = await fetch(\"/api/pro/alerts/test\", {\n            method: \"POST\",\n            headers: { authorization: `Bearer ${state.key}` }\n          });\n          const data = await res.json();\n          showMsg(\n            msg,\n            data.delivered ? \"Test alert delivered!\" : data.message || \"Delivery failed (check webhook/bot).\",\n            Boolean(data.delivered)\n          );\n        } catch (err) {\n          showMsg(msg, `Test failed: ${err.message}`, false);\n        }\n      }\n\n      async function deleteAlerts() {\n        const msg = $(\"#alert-msg\");\n        try {\n          const res = await fetch(\"/api/pro/alerts\", {\n            method: \"DELETE\",\n            headers: { authorization: `Bearer ${state.key}` }\n          });\n          const data = await res.json();\n          if (data.ok) {\n            $(\"#alert-discord\").value = \"\";\n            $(\"#alert-tg\").value = \"\";\n            $(\"#alert-symbol\").value = \"\";\n            showMsg(msg, \"Alert subscription deleted.\", true);\n          }\n        } catch (err) {\n          showMsg(msg, `Delete failed: ${err.message}`, false);\n        }\n      }\n\n      document.addEventListener(\"click\", (ev) => {\n        const modeBtn = ev.target.closest(\"[data-mode]\");\n        if (modeBtn) {\n          state.dexOnly = modeBtn.dataset.mode === \"dex\";\n          $$(\"[data-mode]\").forEach((b) => b.classList.toggle(\"active\", b === modeBtn));\n          load();\n          return;\n        }\n        const oiBtn = ev.target.closest(\"[data-oi]\");\n        if (oiBtn) {\n          state.minOiUsd = Number(oiBtn.dataset.oi || 0);\n          $$(\"[data-oi]\").forEach((b) => b.classList.toggle(\"active\", b === oiBtn));\n          load();\n          return;\n        }\n        const chainBtn = ev.target.closest(\"[data-chain]\");\n        if (chainBtn) {\n          setChain(chainBtn.dataset.chain);\n          return;\n        }\n        const planBtn = ev.target.closest(\"[data-plan]\");\n        if (planBtn) {\n          $$(\".modal-plan\").forEach((b) => b.classList.toggle(\"selected\", b === planBtn));\n          return;\n        }\n        const actionBtn = ev.target.closest(\"[data-action]\");\n        if (actionBtn) {\n          const act = actionBtn.dataset.action;\n          if (act === \"open-pro\") openModal(actionBtn.dataset.planPick);\n          else if (act === \"close-modal\") closeModal();\n          else if (act === \"refresh\") load();\n          else if (act === \"activate\") activate();\n          else if (act === \"use-key\") useExistingKey();\n          else if (act === \"signout\") signOut();\n          else if (act === \"download-csv\") downloadCsv();\n          else if (act === \"test-alert\") sendTestAlert();\n          else if (act === \"delete-alert\") deleteAlerts();\n          else if (act === \"copy\") copyText(actionBtn.dataset.copy || \"\");\n          else if (act === \"copy-pay\") copyText(PAY_CONFIG[state.chain].address);\n          else if (act === \"copy-key\") copyText($(\"#key-output\").textContent || \"\");\n          return;\n        }\n        const row = ev.target.closest(\"tr.row-main\");\n        if (row && row.dataset.symbol) {\n          const sym = row.dataset.symbol;\n          state.expanded = state.expanded === sym ? null : sym;\n          renderTable();\n          const opp = state.opportunities.find((x) => x.symbol === sym);\n          if (state.expanded === sym && opp && !opp.ratesByVenue) {\n            loadCoinDetail(sym);\n          }\n        }\n      });\n\n      let searchTimer;\n      $(\"#symbol-search\")?.addEventListener(\"input\", (ev) => {\n        clearTimeout(searchTimer);\n        searchTimer = setTimeout(() => {\n          state.symbol = ev.target.value || \"\";\n          load();\n        }, 280);\n      });\n      $(\"#alerts-form\")?.addEventListener(\"submit\", saveAlerts);\n      $(\"#modal\")?.addEventListener(\"click\", (ev) => {\n        if (ev.target === $(\"#modal\")) closeModal();\n      });\n      document.addEventListener(\"keydown\", (ev) => {\n        if (ev.key === \"Escape\" && !$(\"#modal\").hidden) closeModal();\n      });\n      document.addEventListener(\"visibilitychange\", () => {\n        if (document.visibilityState === \"visible\") load();\n      });\n\n      syncProUi();\n      load();\n      if (state.key) loadAlertsConfig();\n      state.timer = setInterval(() => {\n        if (document.visibilityState === \"visible\") load();\n      }, 30000);\n    })();\n  </script>\n</body>\n</html>\n";

export async function fetch(request, env = {}, ctx = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }

  try {
    if (path === "/" || path === "/index.html") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for the dashboard.");
      }
      return new Response(PAGE_HTML, { status: 200, headers: HTML_HEADERS });
    }

    if (path === "/api" || path === "/api/") {
      return jsonResponse({
        ok: true,
        service: SERVICE,
        version: VERSION,
        endpoints: {
          health: "/api/health",
          freeOpportunities: "/api/opportunities",
          proOpportunities: "/api/pro/opportunities",
          proAlerts: "/api/pro/alerts",
          proAlertsTest: "POST /api/pro/alerts/test",
          activate: "POST /api/activate",
          mcp: "POST /mcp",
          openapi: "/openapi.json",
          llms: "/llms.txt",
          serverJson: "/server.json"
        }
      });
    }

    if (path === "/api/health" || path === "/health") {
      const kvBound = isKvBound(env);
      return jsonResponse({
        ok: true,
        service: SERVICE,
        version: VERSION,
        now: new Date().toISOString(),
        storage: storageMode(env),
        venues: Object.values(VENUES).map((v) => ({
          id: v.id,
          label: v.label,
          type: v.type,
          defaultIntervalHours: v.defaultIntervalHours,
          takerFeeBps: v.takerFeeBps
        })),
        signingSecret: Boolean(env.SIGNING_SECRET),
        replayProtection: kvBound,
        alerts: {
          enabled: true,
          cron: "*/5 * * * *",
          dedupHours: SEEN_TTL_SECONDS / 3600,
          telegramConfigured: Boolean(env.FUNDING_TG_BOT_TOKEN),
          publicChannelConfigured: Boolean(env.FUNDING_TG_BOT_TOKEN && env.PUBLIC_TG_CHANNEL_ID)
        },
        snapshotTtlSeconds: Number(env.SNAPSHOT_TTL_SECONDS || 25),
        pricing: PLANS,
        payment: {
          base: { token: USDC_BASE, payTo: PAY_BASE },
          solana: { mint: USDC_SOL, payTo: PAY_SOL }
        },
        disclosure:
          "Public read-only perpetual futures funding rate analytics. Not financial advice. No custody or execution."
      });
    }

    if (path === "/api/opportunities") {
      if (request.method !== "GET") {
        return errorResponse(405, "method_not_allowed", "Use GET for opportunities.");
      }
      return handleOpportunities(request, env, { pro: false });
    }

    if (path === "/api/pro/opportunities") {
      if (request.method !== "GET") {
        return errorResponse(405, "method_not_allowed", "Use GET for pro opportunities.");
      }
      return handleOpportunities(request, env, { pro: true });
    }

    if (path === "/api/pro/alerts") {
      if (request.method === "GET") return handleGetProAlerts(request, env);
      if (request.method === "POST") return handleSaveProAlerts(request, env);
      if (request.method === "DELETE") return handleDeleteProAlerts(request, env);
      return errorResponse(405, "method_not_allowed", "Use GET, POST, or DELETE for alerts.");
    }

    if (path === "/api/pro/alerts/test") {
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Use POST to send a test alert.");
      }
      return handleTestProAlerts(request, env);
    }

    if (path === "/api/activate") {
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Use POST to activate a pass.");
      }
      return handleActivate(request, env);
    }

    if (path === "/mcp") {
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Use POST for MCP JSON-RPC.");
      }
      return handleMcp(request, env);
    }

    if (path === "/openapi.json") {
      return jsonResponse(OPENAPI, 200, { "cache-control": "public, max-age=300" });
    }
    if (path === "/llms.txt") {
      return textResponse(LLMS_TXT, "text/plain");
    }
    if (path === "/robots.txt") {
      return textResponse(ROBOTS_TXT, "text/plain");
    }
    if (path === "/e4c9a17b3f5248d0a6e18c4b9d20f73a.txt") {
      return textResponse("e4c9a17b3f5248d0a6e18c4b9d20f73a", "text/plain");
    }
    if (path === "/sitemap.xml") {
      return textResponse(SITEMAP_XML, "application/xml");
    }
    if (path === "/server.json") {
      return jsonResponse(SERVER_JSON, 200, { "cache-control": "public, max-age=300" });
    }
    if (path === "/favicon.svg") {
      return new Response(FAVICON_SVG, {
        status: 200,
        headers: {
          "content-type": "image/svg+xml",
          "cache-control": "public, max-age=86400"
        }
      });
    }

    return errorResponse(404, "not_found", `No route for ${path}.`);
  } catch (error) {
    if (error?.status && error?.code) {
      return errorResponse(error.status, error.code, error.message);
    }
    console.error("funding_radar_unhandled", error?.stack || error?.message || String(error));
    return errorResponse(500, "internal_error", "Unexpected error. Try again.");
  }
}

export const exportsFetch = true;
export const exportsScheduled = true;

export default { fetch, scheduled };
