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
  gateContracts: "https://api.gateio.ws/api/v4/futures/usdt/contracts",
  polymarketInstruments: "https://api.perpetuals.polymarket.com/v1/info/instruments",
  polymarketTickers: "https://api.perpetuals.polymarket.com/v1/info/tickers"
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
  },
  polymarket_perps: {
    id: "polymarket_perps",
    label: "Polymarket Perps",
    type: "dex",
    isDex: true,
    defaultIntervalHours: 1,
    takerFeeBps: 5.0,
    url: "https://perpetuals.polymarket.com"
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

const X402_FACILITATOR_URL = "https://facilitator.payai.network";
const X402_FALLBACK_FEE_PAYER = "CjNFTjvBhbJJd2B5ePPMHRLx1ELZpa8dwQgGL727eKww";
const X402_BASE_NETWORK_V2 = "eip155:8453";
const X402_BASE_NETWORK_V1 = "base";
const X402_SOL_NETWORK_V2 = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const X402_SOL_NETWORK_V1 = "solana";
const X402_BASE_ASSET_EXTRA = Object.freeze({ name: "USD Coin", version: "2" });
const X402_MAX_TIMEOUT_SECONDS = 120;
const X402_FEE_PAYER_TTL_MS = 5 * 60 * 1000;
const X402_PRICE_ATOMIC = "10000";
const X402_PRICE_USD = 0.01;
const X402_RESOURCE_PATH = "/api/x402/funding";
const X402_REPLAY_TTL_SECONDS = 7 * 24 * 60 * 60;
const X402_PRODUCT_DESCRIPTION =
  "FundingRadar Pro 7-venue perpetual funding & basis arbitrage dataset: all venues/symbols, full funding rate matrix, net APR spreads, fee model and open interest.";

const BASE_RPCS = [
  "https://base.publicnode.com",
  "https://mainnet.base.org",
  "https://base.llamarpc.com"
];
const SOL_RPCS = [
  "https://api.mainnet-beta.solana.com",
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
const CHECKOUT_TTL_SECONDS = 1800; // 30 minutes
const CHECKOUT_MIN_TS_SKEW_SECONDS = 15;
const CHECKOUT_MAX_TS_GRACE_SECONDS = 300;
const BASE_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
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
  "access-control-allow-headers": "content-type,authorization,mcp-protocol-version,PAYMENT-SIGNATURE,X-PAYMENT",
  "access-control-expose-headers": "PAYMENT-REQUIRED,PAYMENT-RESPONSE,X-PAYMENT-RESPONSE",
  "access-control-max-age": "86400"
};

const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "public, max-age=60",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com; img-src 'self' data:; connect-src 'self' https://cloudflareinsights.com; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
};

const OG_SVG_HEADERS = {
  "content-type": "image/svg+xml; charset=utf-8",
  "cache-control": "public, max-age=300",
  "content-security-policy": "default-src 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "cross-origin-opener-policy": "same-origin"
};

const FEED_RSS_HEADERS = {
  "content-type": "application/rss+xml; charset=utf-8",
  "cache-control": "public, max-age=120, s-maxage=120",
  "x-content-type-options": "nosniff",
  ...CORS
};

const FEED_JSON_HEADERS = {
  "content-type": "application/feed+json; charset=utf-8",
  "cache-control": "public, max-age=120, s-maxage=120",
  "x-content-type-options": "nosniff",
  ...CORS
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

function formatMicrosToUsdc(micros) {
  const n = typeof micros === "bigint" ? micros : BigInt(micros);
  const neg = n < 0n;
  const abs = neg ? -n : n;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, "0");
  return `${neg ? "-" : ""}${whole.toString()}.${frac}`;
}

function randomHex(byteLength = 8) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomMicroSuffix() {
  const buf = new Uint32Array(1);
  const range = 9999;
  const limit = 0x100000000 - (0x100000000 % range);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return (buf[0] % range) + 1; // 1..9999 ($0.000001..$0.009999)
  }
}

function resolvePlan(planInput) {
  const raw =
    planInput === undefined || planInput === null ? "" : String(planInput).trim().toLowerCase();
  if (!raw || raw === "pass7" || raw === "pass") return PLANS[0];
  if (raw === "pro30" || raw === "pro") return PLANS[1];
  return null;
}

function getCheckoutSecret(env) {
  const s = env?.PRO_HMAC_SECRET || env?.SIGNING_SECRET || "";
  return typeof s === "string" ? s.trim() : "";
}

function getApiKeySecret(env) {
  const s = env?.SIGNING_SECRET || env?.PRO_HMAC_SECRET || "";
  return typeof s === "string" ? s.trim() : "";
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

async function hmacSha256Verify(secret, message, signatureBytes) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    new TextEncoder().encode(message)
  );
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
const x402ReplayStore = new Map();
let x402FeePayerCache = { value: null, expiresAt: 0 };

export function __resetMemoryStore() {
  memoryKv.clear();
  x402ReplayStore.clear();
}

export function resetX402FeePayerCache() {
  x402FeePayerCache = { value: null, expiresAt: 0 };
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
  const doFetch = options.fetchImpl || globalThis.fetch;
  try {
    const res = await doFetch(url, {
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

async function rpcRaw(url, method, params, fetchImpl) {
  const payload = await fetchJson(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    timeoutMs: 9000,
    fetchImpl
  });
  if (payload?.error) {
    throw new Error(payload.error.message || `RPC error ${payload.error.code}`);
  }
  return payload?.result ?? null;
}

async function rpcFirst(urls, method, params, fetchImpl) {
  let lastError;
  for (const url of urls) {
    try {
      return await rpcRaw(url, method, params, fetchImpl);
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
  const secret = getApiKeySecret(env);
  if (!secret) {
    return {
      ok: false,
      status: 503,
      code: "signing_not_configured",
      message: "Pro authentication is not configured on this deployment."
    };
  }
  const result = await verifyKey(match[1], secret);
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
/* Stateless HMAC-SHA256 Signed Checkout Intents (0 KV writes)         */
/* ------------------------------------------------------------------ */

export async function signCheckoutToken(payload, secret) {
  if (!secret) throw new Error("Checkout signing secret is not configured");
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = b64urlEncode(await hmacSha256(secret, body));
  return `${body}.${sig}`;
}

export async function verifyCheckoutToken(token, secret, now = nowSec()) {
  if (!secret || typeof token !== "string") {
    return { ok: false, reason: "invalid" };
  }
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) {
    return { ok: false, reason: "malformed" };
  }
  const body = token.slice(0, dot);
  const sigText = token.slice(dot + 1);
  if (!body || !sigText) {
    return { ok: false, reason: "malformed" };
  }
  let sigBytes;
  try {
    sigBytes = b64urlDecode(sigText);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  let valid = false;
  try {
    valid = await hmacSha256Verify(secret, body, sigBytes);
  } catch {
    return { ok: false, reason: "invalid_signature" };
  }
  if (!valid) {
    return { ok: false, reason: "invalid_signature" };
  }
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(body)));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (
    !payload ||
    typeof payload !== "object" ||
    payload.v !== 1 ||
    typeof payload.id !== "string" ||
    !payload.id.startsWith("pi_") ||
    (payload.chain !== "base" && payload.chain !== "solana") ||
    typeof payload.plan !== "string" ||
    !Number.isSafeInteger(payload.exactAmountMicros) ||
    typeof payload.iat !== "number" ||
    !Number.isFinite(payload.iat) ||
    typeof payload.exp !== "number" ||
    !Number.isFinite(payload.exp) ||
    typeof payload.n !== "string" ||
    !payload.n
  ) {
    return { ok: false, reason: "malformed" };
  }
  const planObj = resolvePlan(payload.plan);
  if (!planObj || planObj.id !== payload.plan) {
    return { ok: false, reason: "malformed" };
  }
  const baseMicros = Number(planObj.raw);
  if (payload.exactAmountMicros <= baseMicros || payload.exactAmountMicros > baseMicros + 9999) {
    return { ok: false, reason: "malformed" };
  }
  if (payload.payerAddress !== null && payload.payerAddress !== undefined) {
    if (typeof payload.payerAddress !== "string") return { ok: false, reason: "malformed" };
    if (payload.chain === "base" && !BASE_ADDRESS_RE.test(payload.payerAddress)) {
      return { ok: false, reason: "malformed" };
    }
    if (payload.chain === "solana" && !SOLANA_ADDRESS_RE.test(payload.payerAddress)) {
      return { ok: false, reason: "malformed" };
    }
  }
  if (now > payload.exp) {
    return { ok: false, reason: "expired", payload };
  }
  return { ok: true, payload, plan: planObj };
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

  if (venueHint === "dydx" || venueHint === "polymarket_perps") {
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
  // Polymarket Perps uppercase 1000x meme prefix (`KPEPE-USD` -> `PEPE`)
  if (venueHint === "polymarket_perps" && /^K(PEPE|BONK|SHIB|FLOKI|LUNC|NEIRO)$/i.test(s)) {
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
let polymarketPerpsCache = { at: 0, promise: null, data: null };

export function __resetSnapshotCache() {
  snapshotCache = { at: 0, promise: null, data: null };
  polymarketPerpsCache = { at: 0, promise: null, data: null };
}

function parseFundingIntervalHours(interval, fallback = 1) {
  if (typeof interval === "number" && Number.isFinite(interval) && interval > 0) {
    return interval;
  }
  const m = String(interval || "").trim().match(/^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|s)?$/i);
  if (!m) return fallback;
  const n = Number(m[1]);
  const unit = (m[2] || "h").toLowerCase();
  if (!Number.isFinite(n) || n <= 0) return fallback;
  if (unit === "m" || unit === "min") return n / 60;
  if (unit === "s") return n / 3600;
  return n;
}

/**
 * Join Polymarket Perps /v1/info/instruments and /v1/info/tickers into normalized
 * market records with 1-hour funding rate, annualized APR %, OI USD, and L/S counts.
 */
export function parsePolymarketPerps(instruments, tickers, fetchedAt = new Date().toISOString()) {
  const instById = new Map();
  const instBySymbol = new Map();
  for (const inst of Array.isArray(instruments) ? instruments : []) {
    if (!inst || typeof inst !== "object") continue;
    if (inst.instrument_id !== undefined && inst.instrument_id !== null) {
      instById.set(String(inst.instrument_id), inst);
    }
    if (inst.symbol) {
      instBySymbol.set(String(inst.symbol).toUpperCase(), inst);
    }
  }

  const markets = [];
  const categories = {};
  let totalOiUsd = 0;
  let totalLongCount = 0;
  let totalShortCount = 0;

  for (const t of Array.isArray(tickers) ? tickers : []) {
    if (!t || typeof t !== "object" || !t.symbol) continue;
    const symbol = String(t.symbol).trim().toUpperCase();
    const inst =
      instById.get(String(t.instrument_id ?? "")) || instBySymbol.get(symbol) || null;
    const category = String(inst?.category || "other").trim().toLowerCase() || "other";
    const intervalHours = parseFundingIntervalHours(inst?.funding_interval, 1);
    const markPrice = toNum(t.mark_price || t.last_price || t.index_price);
    const indexPrice = toNum(t.index_price);
    const lastPrice = toNum(t.last_price);
    const openInterestBase = toNum(t.open_interest);
    const oiUsd = round2(openInterestBase > 0 && markPrice > 0 ? openInterestBase * markPrice : 0);
    const longCount = Math.max(0, Math.floor(toNum(t.long_count)));
    const shortCount = Math.max(0, Math.floor(toNum(t.short_count)));
    const fundingRate1h = toNum(t.funding_rate);
    const apr = rateToAprPct(fundingRate1h, intervalHours);
    const fundingAprPct = apr !== null ? apr : 0;
    const normalizedCrypto =
      category === "crypto" ? normalizeSymbol(symbol, "polymarket_perps") : null;

    categories[category] = (categories[category] || 0) + 1;
    totalOiUsd += oiUsd;
    totalLongCount += longCount;
    totalShortCount += shortCount;

    markets.push({
      instrumentId: t.instrument_id ?? inst?.instrument_id ?? null,
      symbol,
      displaySymbol: String(inst?.display_symbol || symbol),
      baseAsset: String(inst?.base_asset || symbol.replace(/-USD$/i, "")),
      normalizedSymbol: normalizedCrypto,
      category,
      markPrice,
      indexPrice: indexPrice || null,
      lastPrice: lastPrice || null,
      openInterestBase: round4(openInterestBase),
      oiUsd,
      longCount,
      shortCount,
      fundingRate1h,
      fundingAprPct,
      fundingInterval: String(inst?.funding_interval || "1h"),
      intervalHours,
      maxLeverage: toNum(inst?.max_leverage) || null,
      nextFunding: t.next_funding ? Number(t.next_funding) : null,
      timestamp: t.timestamp ? Number(t.timestamp) : null
    });
  }

  markets.sort((a, b) => Math.abs(b.fundingAprPct) - Math.abs(a.fundingAprPct) || b.oiUsd - a.oiUsd);

  const topAbs = markets[0] || null;
  const topPos = markets.reduce((best, m) => (!best || m.fundingAprPct > best.fundingAprPct ? m : best), null);
  const topNeg = markets.reduce((best, m) => (!best || m.fundingAprPct < best.fundingAprPct ? m : best), null);
  const topOi = markets.reduce((best, m) => (!best || m.oiUsd > best.oiUsd ? m : best), null);

  return {
    fetchedAt,
    venue: "polymarket_perps",
    venueLabel: VENUES.polymarket_perps.label,
    isDex: true,
    fundingInterval: "1h",
    totalMarkets: markets.length,
    stats: {
      totalMarkets: markets.length,
      totalOiUsd: round2(totalOiUsd),
      totalLongCount,
      totalShortCount,
      categories,
      topAbsAprSymbol: topAbs?.symbol || null,
      topAbsAprPct: topAbs?.fundingAprPct ?? 0,
      topPositiveAprSymbol: topPos?.symbol || null,
      topPositiveAprPct: topPos?.fundingAprPct ?? 0,
      topNegativeAprSymbol: topNeg?.symbol || null,
      topNegativeAprPct: topNeg?.fundingAprPct ?? 0,
      topOiSymbol: topOi?.symbol || null,
      topOiUsd: topOi?.oiUsd ?? 0
    },
    markets
  };
}

export function filterPolymarketPerps(markets, { category = "all", sort = "apr", symbol = "", limit = 100 } = {}) {
  const cat = String(category || "all").trim().toLowerCase();
  const symQ = String(symbol || "").trim().toUpperCase();
  const sortKey = String(sort || "apr").trim().toLowerCase();
  const maxRows = intParam(limit, 100, 1, 200);

  let out = (Array.isArray(markets) ? markets : []).filter((m) => {
    if (cat && cat !== "all") {
      if (cat === "gpu") {
        if (m.category !== "commodity" || !/^(H100|H200|B200|B300)/i.test(m.symbol)) return false;
      } else if (cat === "gpu_commodity") {
        if (m.category !== "commodity") return false;
      } else if (cat === "equities") {
        if (m.category !== "equity" && m.category !== "index") return false;
      } else if (m.category !== cat) {
        return false;
      }
    }
    if (symQ) {
      const hay = `${m.symbol} ${m.displaySymbol} ${m.baseAsset} ${m.category}`.toUpperCase();
      if (!hay.includes(symQ)) return false;
    }
    return true;
  });

  out = out.slice();
  if (sortKey === "oi" || sortKey === "oiusd") {
    out.sort((a, b) => b.oiUsd - a.oiUsd || Math.abs(b.fundingAprPct) - Math.abs(a.fundingAprPct));
  } else if (sortKey === "rate") {
    out.sort((a, b) => b.fundingAprPct - a.fundingAprPct || b.oiUsd - a.oiUsd);
  } else {
    out.sort((a, b) => Math.abs(b.fundingAprPct) - Math.abs(a.fundingAprPct) || b.oiUsd - a.oiUsd);
  }
  return out.slice(0, maxRows);
}

export async function loadPolymarketPerps(env = {}) {
  const fetchedAt = new Date().toISOString();
  const timeoutMs = Number(env.UPSTREAM_TIMEOUT_MS || 7000);
  const [instRes, tickRes] = await Promise.all([
    timedFetch("polymarket_instruments", () => fetchJson(UPSTREAMS.polymarketInstruments, { timeoutMs })),
    timedFetch("polymarket_tickers", () => fetchJson(UPSTREAMS.polymarketTickers, { timeoutMs }))
  ]);
  if (!tickRes.ok || !Array.isArray(tickRes.data)) {
    throw new Error(tickRes.error || "Polymarket Perps tickers unavailable");
  }
  return parsePolymarketPerps(instRes.ok ? instRes.data : [], tickRes.data, fetchedAt);
}

async function getPolymarketPerpsData(env = {}) {
  const ttlMs = Math.max(5, Number(env.SNAPSHOT_TTL_SECONDS || 25)) * 1000;
  const now = Date.now();
  if (polymarketPerpsCache.data && now - polymarketPerpsCache.at < ttlMs) {
    return polymarketPerpsCache.data;
  }
  if (snapshotCache.data?.polymarketPerps && now - snapshotCache.at < ttlMs) {
    polymarketPerpsCache = { at: snapshotCache.at, promise: null, data: snapshotCache.data.polymarketPerps };
    return snapshotCache.data.polymarketPerps;
  }
  if (!polymarketPerpsCache.promise) {
    polymarketPerpsCache.promise = loadPolymarketPerps(env)
      .then((data) => {
        polymarketPerpsCache = { at: Date.now(), promise: null, data };
        return data;
      })
      .catch((error) => {
        polymarketPerpsCache.promise = null;
        throw error;
      });
  }
  return polymarketPerpsCache.promise;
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
    gateRes,
    pmInstRes,
    pmTickRes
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
    timedFetch("gate", () => fetchJson(UPSTREAMS.gateContracts, { timeoutMs: gateTimeoutMs })),
    timedFetch("polymarket_instruments", () => fetchJson(UPSTREAMS.polymarketInstruments, { timeoutMs })),
    timedFetch("polymarket_tickers", () => fetchJson(UPSTREAMS.polymarketTickers, { timeoutMs }))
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
    gate: 0,
    polymarket_perps: 0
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

  // 8. Polymarket Perps (1h funding; all 89 markets stored, crypto tickers mapped into cross-venue arb)
  let polymarketPerps = null;
  if (pmTickRes.ok && Array.isArray(pmTickRes.data)) {
    polymarketPerps = parsePolymarketPerps(
      pmInstRes.ok && Array.isArray(pmInstRes.data) ? pmInstRes.data : [],
      pmTickRes.data,
      fetchedAt
    );
    polymarketPerpsCache = { at: Date.now(), promise: null, data: polymarketPerps };
    for (const m of polymarketPerps.markets) {
      if (m.category !== "crypto" || !m.normalizedSymbol) continue;
      const sym = m.normalizedSymbol;
      const coin = ensureCoin(coinsMap, sym);
      if (!coin.markPrice && m.markPrice > 0) coin.markPrice = m.markPrice;
      if (m.oiUsd > 0) recordVenueOi(coinsMap, sym, "polymarket_perps", m.oiUsd);
      const hadBefore = Boolean(coin.ratesByVenue.polymarket_perps);
      const ok = recordVenueRate(coinsMap, sym, "polymarket_perps", {
        rate: m.fundingRate1h,
        intervalHours: m.intervalHours,
        nextFundingTime: m.nextFunding,
        overwrite: true,
        source: "polymarket_perps"
      });
      if (ok && !hadBefore) countsByVenue.polymarket_perps += 1;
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
      gateRes,
      pmInstRes,
      pmTickRes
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
    dexOpportunities,
    polymarketPerps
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

export async function verifyBasePayment(
  txHash,
  {
    exactAmountMicros = null,
    minTimestamp = null,
    maxTimestamp = null,
    payerAddress = null,
    now = nowSec(),
    fetchImpl = null
  } = {}
) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return paymentFail(
      400,
      "invalid_tx_hash",
      "Base transaction hash must be 0x followed by 64 hex characters."
    );
  }

  let receipt;
  try {
    receipt = await rpcFirst(BASE_RPCS, "eth_getTransactionReceipt", [txHash], fetchImpl);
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

  const expectedPayer = payerAddress ? String(payerAddress).trim().toLowerCase() : null;
  let total = 0n;
  let matchedPayerTotal = 0n;
  const senders = new Set();
  for (const log of Array.isArray(receipt.logs) ? receipt.logs : []) {
    if (String(log.address || "").toLowerCase() !== USDC_BASE.toLowerCase()) continue;
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (String(topics[0] || "").toLowerCase() !== TRANSFER_TOPIC) continue;
    if (topics.length < 3) continue;
    const from = `0x${String(topics[1]).slice(-40).toLowerCase()}`;
    const to = `0x${String(topics[2]).slice(-40).toLowerCase()}`;
    if (to !== PAY_BASE.toLowerCase()) continue;
    try {
      const val = BigInt(log.data || "0x0");
      if (val > 0n) {
        total += val;
        senders.add(from);
        if (expectedPayer && from === expectedPayer) {
          matchedPayerTotal += val;
        }
      }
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
  if (exactAmountMicros !== null && exactAmountMicros !== undefined) {
    const expected = BigInt(exactAmountMicros);
    if (total !== expected) {
      return paymentFail(
        422,
        "exact_amount_mismatch",
        `Received ${formatMicrosToUsdc(total)} USDC; expected exact checkout amount ${formatMicrosToUsdc(expected)} USDC.`,
        {
          amountMicros: total.toString(),
          expectedAmountMicros: expected.toString(),
          amountUsdc: formatMicrosToUsdc(total),
          expectedAmountUsdc: formatMicrosToUsdc(expected)
        }
      );
    }
  } else if (total < MIN_PASS_RAW) {
    return paymentFail(
      402,
      "insufficient_amount",
      `Received ${formatUsdcRaw(total)} USDC; the minimum pass is 9 USDC ($9 / 7 days).`,
      { amountUsdc: Number(total) / 10 ** USDC_DECIMALS, requiredUsdc: 9 }
    );
  }

  if (expectedPayer && matchedPayerTotal !== total) {
    return paymentFail(
      422,
      "payer_mismatch",
      "Base USDC sender does not match the checkout payerAddress.",
      { expectedPayer, observedSenders: Array.from(senders) }
    );
  }

  const requireTimestamp =
    (minTimestamp !== null && minTimestamp !== undefined) ||
    (maxTimestamp !== null && maxTimestamp !== undefined);
  let timestamp = 0;
  try {
    const block = await rpcFirst(
      BASE_RPCS,
      "eth_getBlockByNumber",
      [receipt.blockNumber, false],
      fetchImpl
    );
    if (block?.timestamp) timestamp = Number(BigInt(block.timestamp));
  } catch {
    timestamp = 0;
  }
  if (requireTimestamp && !timestamp) {
    return paymentFail(
      502,
      "block_timestamp_unavailable",
      "Could not verify Base block timestamp for checkout window. Try again shortly."
    );
  }
  if (timestamp) {
    if (minTimestamp !== null && minTimestamp !== undefined && timestamp < minTimestamp) {
      return paymentFail(
        422,
        "tx_predates_checkout",
        "Transaction predates this checkout session. Generate a checkout first, then send USDC.",
        { timestamp, minTimestamp }
      );
    }
    if (maxTimestamp !== null && maxTimestamp !== undefined && timestamp > maxTimestamp) {
      return paymentFail(
        422,
        "tx_after_checkout_expiry",
        "Transaction occurred after this checkout session expired.",
        { timestamp, maxTimestamp }
      );
    }
    if (!requireTimestamp) {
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
  }

  return {
    ok: true,
    chain: "base",
    txHash: txHash.toLowerCase(),
    amountUsdc: Number(total) / 10 ** USDC_DECIMALS,
    amountRaw: total.toString(),
    amountMicros: Number(total),
    payerAddress: expectedPayer || Array.from(senders)[0] || null,
    blockNumber: receipt.blockNumber,
    timestamp: timestamp || null
  };
}

export async function verifySolanaPayment(
  signature,
  {
    exactAmountMicros = null,
    minTimestamp = null,
    maxTimestamp = null,
    payerAddress = null,
    now = nowSec(),
    fetchImpl = null
  } = {}
) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(signature)) {
    return paymentFail(
      400,
      "invalid_tx_hash",
      "Solana signature must be base58 and 64–88 characters long."
    );
  }

  let tx;
  try {
    tx = await rpcFirst(
      SOL_RPCS,
      "getTransaction",
      [
        signature,
        {
          encoding: "jsonParsed",
          maxSupportedTransactionVersion: 0,
          commitment: "confirmed"
        }
      ],
      fetchImpl
    );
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
  const balanceByOwner = (balances) => {
    const map = new Map();
    for (const balance of balances) {
      if (String(balance.mint || "") !== USDC_SOL) continue;
      const owner = String(balance.owner || "");
      if (!owner) continue;
      const rawStr = String(balance.uiTokenAmount?.amount ?? "0").trim();
      if (!/^\d+$/.test(rawStr)) continue;
      map.set(owner, (map.get(owner) || 0n) + BigInt(rawStr));
    }
    return map;
  };

  const preByOwner = balanceByOwner(pre);
  const postByOwner = balanceByOwner(post);
  const delta = (postByOwner.get(PAY_SOL) || 0n) - (preByOwner.get(PAY_SOL) || 0n);
  if (delta <= 0n) {
    return paymentFail(
      422,
      "wrong_recipient",
      "No positive USDC balance delta to the FundingRadar Solana payTo address was found."
    );
  }
  if (exactAmountMicros !== null && exactAmountMicros !== undefined) {
    const expected = BigInt(exactAmountMicros);
    if (delta !== expected) {
      return paymentFail(
        422,
        "exact_amount_mismatch",
        `Received ${formatMicrosToUsdc(delta)} USDC; expected exact checkout amount ${formatMicrosToUsdc(expected)} USDC.`,
        {
          amountMicros: delta.toString(),
          expectedAmountMicros: expected.toString(),
          amountUsdc: formatMicrosToUsdc(delta),
          expectedAmountUsdc: formatMicrosToUsdc(expected)
        }
      );
    }
  } else if (delta < MIN_PASS_RAW) {
    return paymentFail(
      402,
      "insufficient_amount",
      `Received ${formatUsdcRaw(delta)} USDC; the minimum pass is 9 USDC ($9 / 7 days).`,
      { amountUsdc: Number(delta) / 10 ** USDC_DECIMALS, requiredUsdc: 9 }
    );
  }

  const negativeDeltaOwners = new Set();
  for (const owner of new Set([...preByOwner.keys(), ...postByOwner.keys()])) {
    if (owner === PAY_SOL) continue;
    if ((postByOwner.get(owner) || 0n) - (preByOwner.get(owner) || 0n) < 0n) {
      negativeDeltaOwners.add(owner);
    }
  }
  const firstKey = tx.transaction?.message?.accountKeys?.[0];
  const feePayer =
    typeof firstKey === "string"
      ? firstKey
      : firstKey && typeof firstKey.pubkey === "string"
        ? firstKey.pubkey
        : null;

  const expectedPayer = payerAddress ? String(payerAddress).trim() : null;
  if (expectedPayer) {
    const payerMatched = negativeDeltaOwners.has(expectedPayer) || feePayer === expectedPayer;
    if (!payerMatched) {
      return paymentFail(
        422,
        "payer_mismatch",
        "Solana transaction payer does not match the checkout payerAddress.",
        {
          expectedPayer,
          feePayer,
          negativeDeltaOwners: Array.from(negativeDeltaOwners)
        }
      );
    }
  }

  const requireTimestamp =
    (minTimestamp !== null && minTimestamp !== undefined) ||
    (maxTimestamp !== null && maxTimestamp !== undefined);
  const hasBlockTime =
    typeof tx.blockTime === "number" && Number.isFinite(tx.blockTime) && tx.blockTime > 0;
  const timestamp = hasBlockTime ? Math.floor(tx.blockTime) : 0;
  if (requireTimestamp && !hasBlockTime) {
    return paymentFail(
      502,
      "block_timestamp_unavailable",
      "Solana transaction blockTime is unavailable; cannot verify checkout window."
    );
  }
  if (hasBlockTime) {
    if (minTimestamp !== null && minTimestamp !== undefined && timestamp < minTimestamp) {
      return paymentFail(
        422,
        "tx_predates_checkout",
        "Transaction predates this checkout session. Generate a checkout first, then send USDC.",
        { timestamp, minTimestamp }
      );
    }
    if (maxTimestamp !== null && maxTimestamp !== undefined && timestamp > maxTimestamp) {
      return paymentFail(
        422,
        "tx_after_checkout_expiry",
        "Transaction occurred after this checkout session expired.",
        { timestamp, maxTimestamp }
      );
    }
    if (!requireTimestamp) {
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
  }

  return {
    ok: true,
    chain: "solana",
    txHash: signature,
    amountUsdc: Number(delta) / 10 ** USDC_DECIMALS,
    amountRaw: delta.toString(),
    amountMicros: Number(delta),
    payerAddress: expectedPayer || Array.from(negativeDeltaOwners)[0] || feePayer || null,
    slot: tx.slot ?? null,
    timestamp: timestamp || null
  };
}

async function handleCheckout(request, env) {
  const secret = getCheckoutSecret(env);
  if (!secret) {
    return errorResponse(
      503,
      "signing_not_configured",
      "Checkout is not enabled on this deployment (missing PRO_HMAC_SECRET / SIGNING_SECRET)."
    );
  }
  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    return errorResponse(error.status || 400, error.code || "invalid_json", error.message);
  }

  const chain = String(body.chain || "").trim().toLowerCase();
  if (chain !== "base" && chain !== "solana") {
    return errorResponse(400, "invalid_chain", "chain must be 'base' or 'solana'.");
  }

  const planObj = resolvePlan(body.plan);
  if (!planObj) {
    return errorResponse(
      400,
      "invalid_plan",
      `plan must be one of: ${PLANS.map((p) => p.id).join(", ")}.`
    );
  }

  let cleanPayer = null;
  if (
    body.payerAddress !== undefined &&
    body.payerAddress !== null &&
    String(body.payerAddress).trim() !== ""
  ) {
    const rawPayer = String(body.payerAddress).trim();
    if (chain === "base") {
      if (!BASE_ADDRESS_RE.test(rawPayer)) {
        return errorResponse(
          400,
          "invalid_payer_address",
          "Base payerAddress must be 0x followed by 40 hex characters."
        );
      }
      cleanPayer = rawPayer.toLowerCase();
    } else {
      if (!SOLANA_ADDRESS_RE.test(rawPayer)) {
        return errorResponse(
          400,
          "invalid_payer_address",
          "Solana payerAddress must be a valid base58 address (32–44 characters)."
        );
      }
      cleanPayer = rawPayer;
    }
  }

  const now = nowSec();
  const exp = now + CHECKOUT_TTL_SECONDS;
  const exactAmountMicros = Number(planObj.raw) + randomMicroSuffix();
  const exactAmountUsdc = formatMicrosToUsdc(exactAmountMicros);
  const intentId = `pi_${randomHex(8)}`;
  const payload = {
    v: 1,
    id: intentId,
    chain,
    plan: planObj.id,
    exactAmountMicros,
    payerAddress: cleanPayer,
    iat: now,
    exp,
    n: randomHex(8)
  };
  const checkoutToken = await signCheckoutToken(payload, secret);

  return jsonResponse(
    {
      ok: true,
      checkoutToken,
      intentId,
      chain,
      plan: planObj.id,
      receiver: chain === "base" ? PAY_BASE : PAY_SOL,
      usdcContract: chain === "base" ? USDC_BASE : USDC_SOL,
      exactAmountMicros,
      exactAmountUsdc,
      payerAddress: cleanPayer,
      createdAt: new Date(now * 1000).toISOString(),
      expiresAt: new Date(exp * 1000).toISOString(),
      expiresAtUnix: exp
    },
    201,
    { "cache-control": "no-store" }
  );
}

async function handleActivate(request, env) {
  const checkoutSecret = getCheckoutSecret(env);
  const keySecret = getApiKeySecret(env);
  if (!checkoutSecret || !keySecret) {
    return errorResponse(
      503,
      "signing_not_configured",
      "Activation is not enabled on this deployment (missing PRO_HMAC_SECRET / SIGNING_SECRET)."
    );
  }
  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    return errorResponse(error.status || 400, error.code || "invalid_json", error.message);
  }

  const checkoutToken = typeof body.checkoutToken === "string" ? body.checkoutToken.trim() : "";
  if (!checkoutToken) {
    return errorResponse(
      400,
      "checkout_intent_required",
      "checkoutToken from POST /api/checkout is required. Generate a checkout amount first."
    );
  }

  const currentNow = nowSec();
  const verified = await verifyCheckoutToken(checkoutToken, checkoutSecret, currentNow);
  if (!verified.ok) {
    if (verified.reason === "expired") {
      return errorResponse(
        410,
        "intent_expired",
        "This checkout session has expired. Generate a new checkout via POST /api/checkout."
      );
    }
    return errorResponse(
      403,
      "invalid_checkout_token",
      "Invalid or tampered checkoutToken."
    );
  }

  const { payload: intent, plan: planObj } = verified;
  const chain = intent.chain;
  const requestedChain = String(body.chain || "").trim().toLowerCase();
  if (requestedChain && requestedChain !== chain) {
    return errorResponse(
      400,
      "chain_mismatch",
      `chain '${requestedChain}' does not match checkoutToken chain '${chain}'.`
    );
  }

  const txHash = String(body.txHash || body.signature || "").trim();
  if (!txHash) {
    return errorResponse(400, "missing_tx_hash", "Provide the USDC transfer txHash.");
  }
  if (chain === "base" && !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
    return errorResponse(
      400,
      "invalid_tx_hash",
      "Base transaction hash must be 0x followed by 64 hex characters."
    );
  }
  if (chain === "solana" && !/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(txHash)) {
    return errorResponse(
      400,
      "invalid_tx_hash",
      "Solana signature must be base58 and 64–88 characters long."
    );
  }

  const replayKey = `tx:${chain}:${txHash.toLowerCase()}`;
  try {
    const seenRaw = await kvGet(env, replayKey);
    if (seenRaw) {
      return errorResponse(
        409,
        "tx_already_used",
        "This transaction has already been used to activate a FundingRadar key."
      );
    }
  } catch {
    return errorResponse(
      503,
      "replay_store_unavailable",
      "Replay protection store is temporarily unavailable. Try again shortly."
    );
  }

  const verifyOpts = {
    exactAmountMicros: intent.exactAmountMicros,
    minTimestamp: intent.iat - CHECKOUT_MIN_TS_SKEW_SECONDS,
    maxTimestamp: intent.exp + CHECKOUT_MAX_TS_GRACE_SECONDS,
    payerAddress: intent.payerAddress,
    now: currentNow
  };
  let proof;
  try {
    proof =
      chain === "base"
        ? await verifyBasePayment(txHash, verifyOpts)
        : await verifySolanaPayment(txHash, verifyOpts);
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

  const tier = planObj.id === "pro30" ? "pro" : "pass";
  const days = planObj.days;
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
    amt: amountUsdc,
    pi: intent.id
  };
  const apiKey = await signKey(payload, keySecret);

  try {
    await kvPut(
      env,
      replayKey,
      {
        at: issuedAt,
        exp: expires,
        expiresAt,
        expiresInDays: days,
        intentId: intent.id,
        tier,
        plan,
        planId: planObj.id,
        exactAmountMicros: intent.exactAmountMicros,
        amountUsdc,
        chain,
        txHash: proof.txHash
      },
      { expirationTtl: TX_MAX_AGE_SECONDS }
    );
  } catch {
    return errorResponse(
      503,
      "replay_store_unavailable",
      "Could not persist replay protection record. Try again shortly."
    );
  }

  return jsonResponse(
    {
      ok: true,
      tier,
      plan,
      planId: planObj.id,
      intentId: intent.id,
      amountUsdc,
      exactAmountMicros: intent.exactAmountMicros,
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
      replayProtection: true,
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

export function escHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeHtml(value) {
  return escHtml(value);
}

function escXml(value) {
  const clean = String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return escHtml(clean);
}

function safeJsonLd(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function formatRatePct(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n)) return "—";
  const pct = n * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(4)}%`;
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
      checkoutEndpoint: "POST /api/checkout",
      activateEndpoint: "POST /api/activate"
    };
  }

  return jsonResponse(response, 200, {
    "cache-control": pro ? "no-store" : "public, max-age=15"
  });
}

async function handlePolymarketPerpsApi(request, env) {
  let pm;
  try {
    pm = await getPolymarketPerpsData(env);
  } catch (error) {
    return errorResponse(
      502,
      "polymarket_perps_unavailable",
      "Polymarket Perps API is temporarily unavailable. Try again shortly.",
      { detail: String(error?.message || error) }
    );
  }

  const sp = new URL(request.url).searchParams;
  const category = String(sp.get("category") || "all").trim().toLowerCase();
  const sort = String(sp.get("sort") || "apr").trim().toLowerCase();
  const symbol = sp.get("symbol") || "";
  const limit = intParam(sp.get("limit"), 100, 1, 200);
  const markets = filterPolymarketPerps(pm.markets, { category, sort, symbol, limit });

  return jsonResponse(
    {
      ok: true,
      venue: pm.venue,
      venueLabel: pm.venueLabel,
      isDex: true,
      fundingInterval: pm.fundingInterval,
      fetchedAt: pm.fetchedAt,
      totalMarkets: pm.totalMarkets,
      count: markets.length,
      category,
      sort,
      stats: pm.stats,
      markets
    },
    200,
    { "cache-control": "public, max-age=20" }
  );
}

function formatSeoPrice(p) {
  const v = Number(p || 0);
  if (!v) return "—";
  if (v >= 1000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (v >= 1) return `$${v.toFixed(2)}`;
  return `$${v.toFixed(5)}`;
}

function formatCategoryBadge(cat) {
  const c = String(cat || "other").toLowerCase();
  if (c === "pre_ipo") return { label: "PRE-IPO", cls: "cat-preipo" };
  if (c === "commodity") return { label: "GPU / COMM", cls: "cat-comm" };
  if (c === "equity") return { label: "EQUITY", cls: "cat-eq" };
  if (c === "index") return { label: "INDEX", cls: "cat-idx" };
  if (c === "crypto") return { label: "CRYPTO", cls: "cat-crypto" };
  return { label: c.toUpperCase(), cls: "cat-other" };
}

export const CURATED_FUNDING_SYMBOLS = Object.freeze([
  "BTC", "ETH", "SOL", "AAVE", "HYPE",
  "XRP", "DOGE", "SUI", "LINK", "AVAX",
  "ARB", "OP", "WIF", "BONK", "JUP",
  "PEPE", "ENA", "PENDLE", "UNI", "NEAR",
  "APT", "TIA", "INJ", "SEI", "TAO",
  "RENDER", "OPENAI", "DEEPSEEK", "H100", "NVDA"
]);

export const RELATED_FUNDING_SYMBOLS = Object.freeze([
  "BTC", "ETH", "SOL", "AAVE", "HYPE",
  "DOGE", "SUI", "OPENAI", "H100", "NVDA"
]);

const FUNDING_SYMBOL_RE = /^[A-Za-z0-9._-]{1,24}$/;
const FAVICON_SVG_SOURCE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#07090b"/><rect x="4" y="4" width="56" height="56" rx="11" fill="none" stroke="#34d399" stroke-width="2.5"/><path d="M18 44V20h26v6H25v5h15v6H25v7z" fill="#34d399"/><circle cx="46" cy="42" r="5" fill="#f59e0b"/></svg>`;
const FAVICON_DATA_URI = `data:image/svg+xml,${encodeURIComponent(FAVICON_SVG_SOURCE)}`;

export function renderPolymarketPerpsSeoHtml(pmData) {
  const markets = Array.isArray(pmData?.markets) ? pmData.markets : [];
  const stats = pmData?.stats || {};
  const fetchedAt = pmData?.fetchedAt || new Date().toISOString();
  const topByApr = filterPolymarketPerps(markets, { sort: "apr", limit: 25 });
  const topByOi = filterPolymarketPerps(markets, { sort: "oi", limit: 25 });

  const renderRows = (rows) => {
    if (!rows.length) {
      return `<tr><td colspan="7" class="empty">Live Polymarket Perps feed is refreshing — reload in a moment or query <a href="/api/polymarket-perps">/api/polymarket-perps</a>.</td></tr>`;
    }
    return rows
      .map((m) => {
        const badge = formatCategoryBadge(m.category);
        const aprCls = m.fundingAprPct > 0 ? "pos" : m.fundingAprPct < 0 ? "neg" : "flat";
        const rate1hPct = (Number(m.fundingRate1h || 0) * 100).toFixed(4);
        const linkSym = String(m.normalizedSymbol || m.baseAsset || "").toUpperCase();
        const symCell = FUNDING_SYMBOL_RE.test(linkSym)
          ? `<a href="/funding/${encodeURIComponent(linkSym)}" style="text-decoration:none;border-bottom:1px dotted rgba(52,211,153,.45)"><strong>${escHtml(m.symbol)}</strong></a>`
          : `<strong>${escHtml(m.symbol)}</strong>`;
        return (
          `<tr>` +
          `<td>${symCell}${m.maxLeverage ? ` <span class="lev">${escHtml(m.maxLeverage)}x</span>` : ""}</td>` +
          `<td><span class="cat ${badge.cls}">${escapeHtml(badge.label)}</span></td>` +
          `<td class="num">${escapeHtml(formatSeoPrice(m.markPrice))}</td>` +
          `<td class="num">${escapeHtml(formatUsd(m.oiUsd))}</td>` +
          `<td class="num"><span class="pos">${escapeHtml(m.longCount)}</span> / <span class="neg">${escapeHtml(m.shortCount)}</span></td>` +
          `<td class="num ${aprCls}">${escapeHtml(rate1hPct)}%</td>` +
          `<td class="num ${aprCls}"><strong>${escapeHtml(formatApr(m.fundingAprPct))}</strong></td>` +
          `</tr>`
        );
      })
      .join("");
  };

  const canonical = `${BASE_URL}/polymarket-perps-funding`;
  const totalCount = stats.totalMarkets || markets.length || 89;
  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: "FundingRadar — Live Polymarket Perps Funding Rates & Arbitrage Scanner",
    url: canonical,
    applicationCategory: "FinanceApplication",
    operatingSystem: "Any",
    isAccessibleForFree: true,
    description: `Live 1-hour funding rates, annualized APR spreads, open interest, and long/short trader positioning across all ${totalCount} Polymarket Perps contracts (Pre-IPO AI, H100/B200 GPU compute, Equities, Commodities, Indices, and Crypto).`,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }
  });

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Polymarket Perps Funding Rates Live (${totalCount} Markets: Pre-IPO, GPU, Equities, Crypto) — FundingRadar</title>
  <meta name="description" content="Real-time Polymarket Perps 1-hour funding rates, annualized APR %, open interest USD, and long/short positioning across ${totalCount} perpetual contracts including OPENAI-USD, H100-USD, NVDA-USD, BTC-USD, and cross-venue perp funding arbitrage.">
  <link rel="canonical" href="${canonical}">
  <meta name="theme-color" content="#07090b">
  <meta property="og:title" content="Live Polymarket Perps Funding Rates (${totalCount} Markets) — FundingRadar">
  <meta property="og:description" content="Track 1h funding APR, open interest, and L/S trader counts across Polymarket Perps Pre-IPO AI, GPU compute, equities, commodities, and crypto — plus cross-venue spreads vs Hyperliquid, Binance, Bybit, Lighter, and dYdX.">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${BASE_URL}/og/default.svg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Live Polymarket Perps Funding Rates (${totalCount} Markets) — FundingRadar">
  <meta name="twitter:description" content="Track 1h funding APR, open interest, and L/S trader counts across Polymarket Perps Pre-IPO AI, GPU compute, equities, commodities, and crypto — plus cross-venue spreads vs Hyperliquid, Binance, Bybit, Lighter, and dYdX.">
  <meta name="twitter:image" content="${BASE_URL}/og/default.svg">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="alternate" type="application/rss+xml" title="FundingRadar Live Perp Funding Arbitrage Feed (RSS)" href="${BASE_URL}/feed.xml">
  <link rel="alternate" type="application/feed+json" title="FundingRadar Live Perp Funding Arbitrage Feed (JSON)" href="${BASE_URL}/feed.json">
  <script type="application/ld+json">${jsonLd}</script>
  <style>
    :root{--bg:#07090b;--panel:#0d1014;--panel2:#12171e;--line:#1f2732;--text:#edeae0;--muted:#8d97a6;--emerald:#34d399;--amber:#f59e0b;--rose:#fb7185;--cyan:#38bdf8;--mono:"SFMono-Regular",ui-monospace,Menlo,Consolas,monospace;--sans:Inter,ui-sans-serif,system-ui,-apple-system,sans-serif}
    *{box-sizing:border-box}
    body{margin:0;background:radial-gradient(980px 460px at 8% -8%,rgba(52,211,153,.09),transparent 60%),radial-gradient(820px 440px at 94% -4%,rgba(245,158,11,.07),transparent 58%),var(--bg);color:var(--text);font-family:var(--sans);line-height:1.5}
    a{color:inherit}
    .wrap{max-width:1240px;margin:0 auto;padding:20px 20px 56px}
    .topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-bottom:16px;border-bottom:1px solid var(--line);margin-bottom:24px}
    .brand{display:flex;align-items:center;gap:10px;text-decoration:none;font-family:var(--mono);font-size:12px;letter-spacing:.18em;font-weight:700}
    .mark{width:28px;height:28px;border-radius:7px;background:var(--emerald);color:#06120e;display:grid;place-content:center;font-weight:800}
    .nav{display:flex;gap:16px;flex-wrap:wrap;font-family:var(--mono);font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:var(--muted)}
    .nav a{text-decoration:none}.nav a:hover{color:var(--emerald)}
    .eyebrow{display:inline-flex;align-items:center;gap:8px;padding:5px 11px;border-radius:999px;border:1px solid rgba(52,211,153,.3);background:rgba(52,211,153,.08);color:var(--emerald);font-family:var(--mono);font-size:11px;letter-spacing:.08em;text-transform:uppercase}
    h1{margin:14px 0 10px;font-size:clamp(26px,4vw,40px);line-height:1.12;letter-spacing:-.02em}
    .lede{max-width:860px;color:var(--muted);font-size:15px;margin:0 0 18px}
    .cta-row{display:flex;gap:10px;flex-wrap:wrap;margin:16px 0 22px}
    .btn{display:inline-flex;align-items:center;gap:8px;padding:10px 15px;border-radius:9px;border:1px solid var(--line);background:var(--panel2);color:var(--text);text-decoration:none;font-size:13px;font-weight:600}
    .btn:hover{border-color:var(--emerald);color:var(--emerald)}
    .btn.primary{background:var(--emerald);border-color:var(--emerald);color:#06120e}
    .btn.primary:hover{background:#5eead4;color:#06120e}
    .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:22px}
    .kpi{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
    .kpi-k{font-family:var(--mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
    .kpi-v{font-family:var(--mono);font-size:22px;font-weight:700;margin-top:4px}
    .kpi-s{font-size:12px;color:var(--muted);margin-top:2px}
    .panel{background:var(--panel);border:1px solid var(--line);border-radius:14px;overflow:hidden;margin-bottom:24px}
    .panel-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px 18px;border-bottom:1px solid var(--line);background:var(--panel2)}
    .panel-head h2{margin:0;font-size:16px}
    .meta{font-family:var(--mono);font-size:11px;color:var(--muted)}
    .table-wrap{overflow-x:auto}
    table{width:100%;border-collapse:collapse;font-size:13px}
    th,td{padding:10px 14px;border-bottom:1px solid rgba(255,255,255,.06);text-align:left;white-space:nowrap}
    th{font-family:var(--mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);background:rgba(255,255,255,.02)}
    td.num,th.num{text-align:right;font-family:var(--mono)}
    tr:hover td{background:rgba(255,255,255,.025)}
    .pos{color:var(--emerald)}.neg{color:var(--rose)}.flat{color:var(--muted)}
    .lev{display:inline-block;padding:1px 6px;border-radius:5px;background:rgba(255,255,255,.07);color:var(--muted);font-family:var(--mono);font-size:10px;margin-left:4px}
    .cat{display:inline-block;padding:2px 7px;border-radius:6px;font-family:var(--mono);font-size:10px;font-weight:700;letter-spacing:.06em}
    .cat-preipo{background:rgba(245,158,11,.15);color:#fbbf24;border:1px solid rgba(245,158,11,.35)}
    .cat-comm{background:rgba(56,189,248,.14);color:#38bdf8;border:1px solid rgba(56,189,248,.35)}
    .cat-eq{background:rgba(167,139,250,.15);color:#c4b5fd;border:1px solid rgba(167,139,250,.35)}
    .cat-idx{background:rgba(148,163,184,.16);color:#cbd5e1;border:1px solid rgba(148,163,184,.35)}
    .cat-crypto{background:rgba(52,211,153,.14);color:#34d399;border:1px solid rgba(52,211,153,.35)}
    .cat-other{background:rgba(255,255,255,.08);color:var(--muted)}
    .cli-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px;margin-top:20px}
    .cli-card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px}
    .cli-card h3{margin:0 0 8px;font-size:14px}
    pre{margin:0;padding:10px 12px;border-radius:8px;background:#07090b;border:1px solid var(--line);font-family:var(--mono);font-size:12px;color:var(--emerald);overflow-x:auto}
    .empty{text-align:center;color:var(--muted);padding:24px}
    footer{margin-top:28px;padding-top:16px;border-top:1px solid var(--line);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--muted)}
  </style>
</head>
<body>
  <div class="wrap">
    <header class="topbar">
      <a class="brand" href="/"><span class="mark">F</span><span>FUNDINGRADAR</span></a>
      <nav class="nav" aria-label="Primary">
        <a href="/">8-Venue Arb Dashboard</a>
        <a href="/api/polymarket-perps">JSON API</a>
        <a href="/mcp">Free MCP</a>
        <a href="/llms.txt">LLMs.txt</a>
      </nav>
    </header>

    <section>
      <div class="eyebrow">8th Live Venue · 1-Hour Funding Interval · Zero Auth</div>
      <h1>Polymarket Perps Funding Rates &amp; Open Interest</h1>
      <p class="lede">
        Live server-rendered funding rate monitor across all <strong>${escapeHtml(totalCount)} Polymarket Perps</strong> perpetual contracts — spanning <strong>Pre-IPO AI</strong> (OPENAI, DATABRICKS, STRIPE), <strong>GPU Compute &amp; Commodities</strong> (H100, H200, B200, B300, GOLD), <strong>Equities &amp; Indices</strong> (NVDA, AAPL, SP500, NAS100), and <strong>Crypto</strong> (BTC, ETH, SOL, HYPE, XRP, DOGE) integrated directly into FundingRadar's cross-venue arbitrage comparator.
      </p>
      <div class="cta-row">
        <a class="btn primary" href="https://route.monis.dpdns.org/?mode=bridge&amp;fromChain=base&amp;toChain=polygon&amp;tokenIn=USDC&amp;amount=500&amp;src=polymarket_perps_seo" target="_blank" rel="noopener">⚡ Rebalance Collateral via AgentRoute</a>
        <a class="btn" href="https://sharp.monis.dpdns.org/?src=polymarket_perps_seo" target="_blank" rel="noopener">⚡ Trade Polymarket CLOB V2 on Sharp</a>
        <a class="btn" href="/">Open 8-Venue Arb Matrix &rarr;</a>
        <a class="btn" href="/api/polymarket-perps" target="_blank" rel="noopener">Raw JSON (${escapeHtml(totalCount)} Markets)</a>
      </div>
    </section>

    <section class="kpis" aria-label="Polymarket Perps Summary">
      <div class="kpi">
        <div class="kpi-k">Live Contracts</div>
        <div class="kpi-v">${escapeHtml(totalCount)}</div>
        <div class="kpi-s">Pre-IPO ${escapeHtml(stats.categories?.pre_ipo || 0)} · GPU/Comm ${escapeHtml(stats.categories?.commodity || 0)} · Equity ${escapeHtml(stats.categories?.equity || 0)} · Crypto ${escapeHtml(stats.categories?.crypto || 0)}</div>
      </div>
      <div class="kpi">
        <div class="kpi-k">Total Open Interest</div>
        <div class="kpi-v">${escapeHtml(formatUsd(stats.totalOiUsd || 0))}</div>
        <div class="kpi-s">Leader: ${escapeHtml(stats.topOiSymbol || "BTC-USD")} (${escapeHtml(formatUsd(stats.topOiUsd || 0))})</div>
      </div>
      <div class="kpi">
        <div class="kpi-k">Peak Positive APR</div>
        <div class="kpi-v pos">${escapeHtml(formatApr(stats.topPositiveAprPct || 0))}</div>
        <div class="kpi-s">${escapeHtml(stats.topPositiveAprSymbol || "—")} (longs pay shorts)</div>
      </div>
      <div class="kpi">
        <div class="kpi-k">Peak Negative APR</div>
        <div class="kpi-v neg">${escapeHtml(formatApr(stats.topNegativeAprPct || 0))}</div>
        <div class="kpi-s">${escapeHtml(stats.topNegativeAprSymbol || "—")} (shorts pay longs)</div>
      </div>
    </section>

    <section class="panel" id="top-apr">
      <div class="panel-head">
        <h2>Top 25 Polymarket Perps by Absolute Funding APR (|APR|)</h2>
        <span class="meta">1h rate × 24 × 365 × 100 · Updated ${escapeHtml(fetchedAt)}</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Contract</th>
              <th>Category</th>
              <th class="num">Mark Price</th>
              <th class="num">Open Interest</th>
              <th class="num">Long / Short Traders</th>
              <th class="num">1h Funding</th>
              <th class="num">Annualized APR</th>
            </tr>
          </thead>
          <tbody>${renderRows(topByApr)}</tbody>
        </table>
      </div>
    </section>

    <section class="panel" id="top-oi">
      <div class="panel-head">
        <h2>Top 25 Polymarket Perps by Open Interest (USD)</h2>
        <span class="meta">Sorted by live OI USD · Cross-venue crypto pairs feed /api/opportunities</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Contract</th>
              <th>Category</th>
              <th class="num">Mark Price</th>
              <th class="num">Open Interest</th>
              <th class="num">Long / Short Traders</th>
              <th class="num">1h Funding</th>
              <th class="num">Annualized APR</th>
            </tr>
          </thead>
          <tbody>${renderRows(topByOi)}</tbody>
        </table>
      </div>
    </section>

    <section class="cli-grid" aria-label="Developer CLI & MCP Snippets">
      <div class="cli-card">
        <h3>59-Chain Collateral Rebalance CLI</h3>
        <pre>npx @moni73/swap-widget bridge --from base --to polygon --token USDC --amount 500</pre>
      </div>
      <div class="cli-card">
        <h3>Polymarket CLOB V2 &amp; Whale CLI</h3>
        <pre>npx @moni73/sharp-poly-cli markets --limit 10</pre>
      </div>
      <div class="cli-card">
        <h3>Free MCP Tool (Zero Auth)</h3>
        <pre>POST https://funding.monis.dpdns.org/mcp → get_polymarket_perps_funding</pre>
      </div>
    </section>

    <section class="panel" style="margin-top:20px;padding:16px 18px" aria-label="Cross-Venue Funding Pages">
      <div style="font-family:var(--mono);font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin-bottom:10px">Cross-Venue Funding Rate Pages (8 Venues)</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${["BTC", "ETH", "SOL", "AAVE", "HYPE", "DOGE", "SUI", "OPENAI", "DEEPSEEK", "H100", "NVDA", "XRP", "LINK", "AVAX", "ARB", "PEPE", "UNI", "NEAR"]
          .map(
            (s) =>
              `<a class="btn" style="padding:6px 11px;font-family:var(--mono);font-size:12px" href="/funding/${encodeURIComponent(s)}">${escHtml(s)} Funding &rarr;</a>`
          )
          .join("")}
      </div>
    </section>

    <footer>
      <span>Public read-only Polymarket Perps funding analytics via FundingRadar. Non-custodial, zero KYC, not financial advice.</span>
      <span><a href="/">Dashboard</a> · <a href="/api/polymarket-perps">/api/polymarket-perps</a> · <a href="/sitemap.xml">Sitemap</a></span>
    </footer>
  </div>
</body>
</html>`;
}

async function handlePolymarketPerpsSeo(request, env) {
  let pm = null;
  try {
    pm = await getPolymarketPerpsData(env);
  } catch {
    pm = { fetchedAt: new Date().toISOString(), stats: { totalMarkets: 0, categories: {} }, markets: [] };
  }
  return new Response(renderPolymarketPerpsSeoHtml(pm), {
    status: 200,
    headers: HTML_HEADERS
  });
}

function normalizeFundingRouteSymbol(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!FUNDING_SYMBOL_RE.test(trimmed)) return null;
  const upper = trimmed.toUpperCase();
  let base = upper
    .replace(/-USD-PERP$/, "")
    .replace(/-PERP$/, "")
    .replace(/-USD$/, "")
    .replace(/_USDT$/, "");
  if (base.length > 4 && base.endsWith("USDT")) {
    base = base.slice(0, -4);
  }
  if (/^K(PEPE|BONK|SHIB|FLOKI|LUNC|NEIRO)$/.test(base)) {
    base = base.slice(1);
  }
  const mult = base.match(/^(?:1000000|10000|1000)([A-Z]{2,}[A-Z0-9]*)$/);
  if (mult) {
    base = mult[1];
  }
  return base || upper;
}

function findPolymarketPerpForSymbol(markets, sym) {
  const list = Array.isArray(markets) ? markets : [];
  const target = String(sym || "").toUpperCase();
  if (!target) return null;
  return (
    list.find((m) => String(m.symbol || "").toUpperCase() === `${target}-USD`) ||
    list.find((m) => String(m.baseAsset || "").toUpperCase() === target) ||
    list.find((m) => String(m.normalizedSymbol || "").toUpperCase() === target) ||
    list.find((m) => String(m.symbol || "").toUpperCase() === target) ||
    null
  );
}

function buildSymbolVenueRows(coin, polyMarket) {
  const rows = [];
  const seen = new Set();

  if (coin && coin.ratesByVenue && typeof coin.ratesByVenue === "object") {
    for (const r of Object.values(coin.ratesByVenue)) {
      const venueId = String(r.venue || "");
      if (!venueId) continue;
      seen.add(venueId);
      const intervalHours = Math.max(1, Number(r.intervalHours || VENUES[venueId]?.defaultIntervalHours || 8));
      const rawRate = Number(r.rate);
      const rate1h = Number.isFinite(rawRate) ? rawRate / intervalHours : 0;
      const rate8h = rate1h * 8;
      const isPm = venueId === "polymarket_perps";
      const oiUsd =
        (isPm && polyMarket?.oiUsd ? Number(polyMarket.oiUsd) : 0) ||
        Number(coin.oiByVenue?.[venueId] || 0) ||
        (venueId === "hyperliquid" ? Number(coin.hlOpenInterestUsd || 0) : 0) ||
        0;
      const markPrice =
        (isPm && polyMarket?.markPrice ? Number(polyMarket.markPrice) : 0) ||
        Number(coin.markPrice || 0) ||
        0;
      rows.push({
        venueId,
        label: r.label || VENUES[venueId]?.label || venueId,
        type: r.type || VENUES[venueId]?.type || "cex",
        intervalHours,
        rate: rawRate,
        rate1h,
        rate8h,
        apr: Number(r.apr || 0),
        markPrice,
        oiUsd,
        takerFeeBps: Number(r.takerFeeBps ?? VENUES[venueId]?.takerFeeBps ?? 5.0),
        longCount: isPm && polyMarket ? Number(polyMarket.longCount || 0) : null,
        shortCount: isPm && polyMarket ? Number(polyMarket.shortCount || 0) : null
      });
    }
  }

  if (polyMarket && !seen.has("polymarket_perps")) {
    const intervalHours = Math.max(1, Number(polyMarket.intervalHours || 1));
    const rate1h = Number(polyMarket.fundingRate1h || 0);
    rows.push({
      venueId: "polymarket_perps",
      label: VENUES.polymarket_perps.label,
      type: "dex",
      intervalHours,
      rate: rate1h,
      rate1h,
      rate8h: rate1h * 8,
      apr: Number(polyMarket.fundingAprPct || 0),
      markPrice: Number(polyMarket.markPrice || 0),
      oiUsd: Number(polyMarket.oiUsd || 0),
      takerFeeBps: VENUES.polymarket_perps.takerFeeBps,
      longCount: Number(polyMarket.longCount || 0),
      shortCount: Number(polyMarket.shortCount || 0)
    });
  }

  rows.sort((a, b) => b.apr - a.apr || b.oiUsd - a.oiUsd || a.label.localeCompare(b.label));
  return rows;
}

export function renderSymbolFundingNotFoundHtml(rawSymbol = "") {
  const safeSym = escHtml(String(rawSymbol || "").slice(0, 48));
  const chips = RELATED_FUNDING_SYMBOLS.map(
    (s) => `<a class="chip" href="/funding/${encodeURIComponent(s)}">${escHtml(s)}</a>`
  ).join("");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${safeSym ? `${safeSym} — ` : ""}Funding Market Not Found | Moni Funding Radar</title>
  <meta name="robots" content="noindex, follow">
  <meta name="theme-color" content="#07090b">
  <link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}">
  <link rel="alternate" type="application/rss+xml" title="FundingRadar Live Perp Funding Arbitrage Feed (RSS)" href="${BASE_URL}/feed.xml">
  <link rel="alternate" type="application/feed+json" title="FundingRadar Live Perp Funding Arbitrage Feed (JSON)" href="${BASE_URL}/feed.json">
  <style>
    :root{--bg:#07090b;--panel:#0d1014;--panel2:#12171e;--line:#1f2732;--text:#edeae0;--muted:#8d97a6;--emerald:#34d399;--rose:#fb7185;--mono:"SFMono-Regular",ui-monospace,Menlo,Consolas,monospace;--sans:Inter,ui-sans-serif,system-ui,-apple-system,sans-serif}
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font-family:var(--sans);display:grid;place-items:center;padding:24px}
    .card{max-width:680px;width:100%;background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:28px}
    .tag{display:inline-block;padding:4px 10px;border-radius:999px;border:1px solid rgba(251,113,133,.35);background:rgba(251,113,133,.1);color:var(--rose);font-family:var(--mono);font-size:11px;letter-spacing:.1em;text-transform:uppercase}
    h1{margin:14px 0 8px;font-size:26px;line-height:1.2}
    p{color:var(--muted);margin:0 0 18px;font-size:14px;line-height:1.55}
    .actions{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:20px}
    .btn{display:inline-flex;align-items:center;gap:8px;padding:10px 15px;border-radius:9px;border:1px solid var(--line);background:var(--panel2);color:var(--text);text-decoration:none;font-size:13px;font-weight:600}
    .btn:hover{border-color:var(--emerald);color:var(--emerald)}
    .btn.primary{background:var(--emerald);border-color:var(--emerald);color:#06120e}
    .chips{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
    .chip{padding:6px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel2);color:var(--text);text-decoration:none;font-family:var(--mono);font-size:12px}
    .chip:hover{border-color:var(--emerald);color:var(--emerald)}
    .sub{font-family:var(--mono);font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:var(--muted)}
  </style>
</head>
<body>
  <main class="card">
    <span class="tag">404 · Market Not Found</span>
    <h1>No live funding feed found${safeSym ? ` for ${safeSym}` : ""}</h1>
    <p>We checked all 8 live perpetual venues (Hyperliquid, Polymarket Perps, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io) and found no active funding contract matching this symbol.</p>
    <div class="actions">
      <a class="btn primary" href="/">← Back to 8-Venue Funding Dashboard</a>
      <a class="btn" href="/polymarket-perps-funding">Explore Polymarket Perps (89 Markets)</a>
    </div>
    <div class="sub">Popular Live Funding Pages</div>
    <div class="chips">${chips}</div>
  </main>
</body>
</html>`;
}

export function renderSymbolFundingSeoHtml(
  symbol,
  { coin = null, polyMarket = null, fetchedAt = new Date().toISOString(), activeVenuesCount = 8 } = {}
) {
  const sym = String(symbol || "").toUpperCase();
  const venueRows = buildSymbolVenueRows(coin, polyMarket);
  const canonical = `${BASE_URL}/funding/${encodeURIComponent(sym)}`;
  const ogImageUrl = `${BASE_URL}/og/funding/${encodeURIComponent(sym)}.svg`;
  const highest = venueRows[0] || null;
  const lowest = venueRows.length > 1 ? venueRows[venueRows.length - 1] : highest;
  const spread =
    venueRows.length >= 2
      ? computeNetSpread(highest.apr, lowest.apr, highest.venueId, lowest.venueId)
      : null;

  const totalOiUsd =
    Number(coin?.totalOpenInterestUsd || 0) ||
    venueRows.reduce((sum, r) => sum + Number(r.oiUsd || 0), 0);
  const markPrice =
    Number(coin?.markPrice || 0) ||
    Number(polyMarket?.markPrice || 0) ||
    Number(venueRows.find((r) => r.markPrice > 0)?.markPrice || 0);

  const polySym = polyMarket?.symbol ? String(polyMarket.symbol) : null;
  const pageTitle = `${sym} Live Perpetual Funding Rate & Carry Arbitrage Across 8 Venues | Moni Funding Radar`;
  const metaDesc = spread
    ? `Live ${sym} perpetual funding rates across ${venueRows.length} venues: highest ${highest.label} (${formatApr(highest.apr)}) vs lowest ${lowest.label} (${formatApr(lowest.apr)}) for a ${formatApr(spread.grossSpreadApr)} gross / ${formatApr(spread.netSpreadApr)} 7d net carry arbitrage spread.`
    : `Live ${sym} perpetual funding rate on ${highest?.label || "Polymarket Perps"}: ${formatApr(highest?.apr || 0)} annualized APR (${formatRatePct(highest?.rate1h || 0)} / 1h), mark ${formatSeoPrice(markPrice)}, and ${formatUsd(totalOiUsd)} open interest.`;

  const faq1Answer = spread
    ? `Right now, ${highest.label} has the highest ${sym} perpetual funding rate at ${formatApr(highest.apr)} APR (best short leg where shorts earn funding), while ${lowest.label} has the lowest at ${formatApr(lowest.apr)} APR (best long leg), creating a ${formatApr(spread.grossSpreadApr)} gross annualized carry spread (${formatApr(spread.netSpreadApr)} estimated 7-day net APR after round-trip taker fees).`
    : `Right now, ${sym} trades on ${highest?.label || "Polymarket Perps"} at ${formatApr(highest?.apr || 0)} annualized funding APR (${formatRatePct(highest?.rate1h || 0)} per 1h).`;

  const faq2Answer = polyMarket
    ? `Yes. Polymarket Perps lists ${polySym} (${formatCategoryBadge(polyMarket.category).label}) at ${formatApr(polyMarket.fundingAprPct)} annualized APR (${formatRatePct(polyMarket.fundingRate1h)} / 1h) with ${formatUsd(polyMarket.oiUsd)} open interest and ${polyMarket.longCount} long vs ${polyMarket.shortCount} short traders — compared directly alongside Hyperliquid, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io.`
    : `FundingRadar compares ${sym} live across ${venueRows.length} active perpetual venues (including Hyperliquid, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io) and tracks 89 Polymarket Perps contracts at /polymarket-perps-funding.`;

  const faq3Answer = `Send a keyless JSON-RPC POST request to https://funding.monis.dpdns.org/mcp calling get_symbol_funding_rates (alias: funding_get_rates) with {"symbol":"${sym}"} for cross-venue rates, or get_polymarket_perps_funding (alias: funding_polymarket_perps) with {"symbol":"${sym}"} for Polymarket Perps 1h funding and trader positioning.`;

  const jsonLd = safeJsonLd({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        name: pageTitle,
        url: canonical,
        description: metaDesc,
        dateModified: fetchedAt,
        isPartOf: {
          "@type": "WebSite",
          name: "Moni Funding Radar",
          url: BASE_URL
        }
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: `Which exchange has the highest or lowest ${sym} funding rate right now?`,
            acceptedAnswer: { "@type": "Answer", text: faq1Answer }
          },
          {
            "@type": "Question",
            name: `Can I compare ${sym} on Polymarket Perps vs Hyperliquid/Binance/Bybit?`,
            acceptedAnswer: { "@type": "Answer", text: faq2Answer }
          },
          {
            "@type": "Question",
            name: `How do I fetch live ${sym} funding via MCP?`,
            acceptedAnswer: { "@type": "Answer", text: faq3Answer }
          }
        ]
      }
    ]
  });

  const mcpToolName = polyMarket && !coin ? "get_polymarket_perps_funding" : "get_symbol_funding_rates";
  const mcpAliasName = polyMarket && !coin ? "funding_polymarket_perps" : "funding_get_rates";
  const mcpCurlSnippet = `curl -sS -X POST https://funding.monis.dpdns.org/mcp \\\n  -H "content-type: application/json" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"${mcpToolName}","arguments":{"symbol":"${sym}"}}}'`;
  const mcpPmCurlSnippet = `curl -sS -X POST https://funding.monis.dpdns.org/mcp \\\n  -H "content-type: application/json" \\\n  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_polymarket_perps_funding","arguments":{"symbol":"${sym}","limit":10}}}'`;

  const tableRowsHtml = venueRows
    .map((r, idx) => {
      const aprCls = r.apr > 0 ? "pos" : r.apr < 0 ? "neg" : "flat";
      const isBestShort = venueRows.length >= 2 && idx === 0;
      const isBestLong = venueRows.length >= 2 && idx === venueRows.length - 1;
      const legBadge = isBestShort
        ? ` <span class="leg leg-short">SHORT LEG</span>`
        : isBestLong
          ? ` <span class="leg leg-long">LONG LEG</span>`
          : "";
      const typeBadge =
        r.type === "dex"
          ? `<span class="vtype vtype-dex">DEX</span>`
          : `<span class="vtype vtype-cex">CEX</span>`;
      const oiText = r.oiUsd > 0 ? formatUsd(r.oiUsd) : "—";
      const priceText = r.markPrice > 0 ? formatSeoPrice(r.markPrice) : "—";
      return (
        `<tr>` +
        `<td><strong>${escHtml(r.label)}</strong> ${typeBadge}${legBadge}</td>` +
        `<td class="num ${aprCls}">${escHtml(formatRatePct(r.rate1h))}</td>` +
        `<td class="num ${aprCls}">${escHtml(formatRatePct(r.rate8h))} <span class="intv">${escHtml(r.intervalHours)}h</span></td>` +
        `<td class="num ${aprCls}"><strong>${escHtml(formatApr(r.apr))}</strong></td>` +
        `<td class="num">${escHtml(priceText)}</td>` +
        `<td class="num">${escHtml(oiText)}</td>` +
        `</tr>`
      );
    })
    .join("");

  const relatedChipsHtml = RELATED_FUNDING_SYMBOLS.map((s) => {
    const activeCls = s === sym ? " chip-active" : "";
    return `<a class="chip${activeCls}" href="/funding/${encodeURIComponent(s)}">${escHtml(s)} Funding</a>`;
  }).join("");

  const polyCtaHtml = polySym
    ? `<a class="btn primary" href="https://sharp.monis.dpdns.org/perps/${encodeURIComponent(polySym)}" target="_blank" rel="noopener">🔥 View ${escHtml(polySym)} on Sharp Polymarket Terminal</a>`
    : "";

  const polyHighlightHtml = polyMarket
    ? `<div class="pm-strip">
        <div>
          <span class="cat ${formatCategoryBadge(polyMarket.category).cls}">${escHtml(formatCategoryBadge(polyMarket.category).label)}</span>
          <strong style="margin-left:8px">${escHtml(polySym)}</strong> on Polymarket Perps:
          <span class="${polyMarket.fundingAprPct > 0 ? "pos" : polyMarket.fundingAprPct < 0 ? "neg" : "flat"}"><strong>${escHtml(formatApr(polyMarket.fundingAprPct))} APR</strong></span>
          · OI <strong>${escHtml(formatUsd(polyMarket.oiUsd))}</strong>
          · Traders <span class="pos">${escHtml(polyMarket.longCount)}L</span> / <span class="neg">${escHtml(polyMarket.shortCount)}S</span>${polyMarket.maxLeverage ? ` · ${escHtml(polyMarket.maxLeverage)}x max` : ""}
        </div>
        <a class="pm-link" href="https://sharp.monis.dpdns.org/perps/${encodeURIComponent(polySym)}" target="_blank" rel="noopener">Open ${escHtml(polySym)} Terminal &rarr;</a>
      </div>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escHtml(pageTitle)}</title>
  <meta name="description" content="${escHtml(metaDesc)}">
  <link rel="canonical" href="${escHtml(canonical)}">
  <meta name="theme-color" content="#07090b">
  <meta property="og:title" content="${escHtml(pageTitle)}">
  <meta property="og:description" content="${escHtml(metaDesc)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${escHtml(canonical)}">
  <meta property="og:site_name" content="Moni Funding Radar">
  <meta property="og:image" content="${escHtml(ogImageUrl)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escHtml(pageTitle)}">
  <meta name="twitter:description" content="${escHtml(metaDesc)}">
  <meta name="twitter:image" content="${escHtml(ogImageUrl)}">
  <link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}">
  <link rel="alternate" type="application/rss+xml" title="FundingRadar Live Perp Funding Arbitrage Feed (RSS)" href="${BASE_URL}/feed.xml">
  <link rel="alternate" type="application/feed+json" title="FundingRadar Live Perp Funding Arbitrage Feed (JSON)" href="${BASE_URL}/feed.json">
  <script type="application/ld+json">${jsonLd}</script>
  <style>
    :root{--bg:#07090b;--panel:#0d1014;--panel2:#12171e;--line:#1f2732;--text:#edeae0;--muted:#8d97a6;--emerald:#34d399;--amber:#f59e0b;--rose:#fb7185;--cyan:#38bdf8;--mono:"SFMono-Regular",ui-monospace,Menlo,Consolas,monospace;--sans:Inter,ui-sans-serif,system-ui,-apple-system,sans-serif}
    *{box-sizing:border-box}
    body{margin:0;background:radial-gradient(960px 440px at 8% -8%,rgba(52,211,153,.09),transparent 60%),radial-gradient(820px 420px at 94% -4%,rgba(245,158,11,.07),transparent 58%),var(--bg);color:var(--text);font-family:var(--sans);line-height:1.5}
    a{color:inherit}
    .wrap{max-width:1200px;margin:0 auto;padding:20px 20px 56px}
    .topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-bottom:16px;border-bottom:1px solid var(--line);margin-bottom:22px}
    .brand{display:flex;align-items:center;gap:10px;text-decoration:none;font-family:var(--mono);font-size:12px;letter-spacing:.18em;font-weight:700}
    .mark{width:28px;height:28px;border-radius:7px;background:var(--emerald);color:#06120e;display:grid;place-content:center;font-weight:800}
    .nav{display:flex;gap:16px;flex-wrap:wrap;font-family:var(--mono);font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:var(--muted)}
    .nav a{text-decoration:none}.nav a:hover{color:var(--emerald)}
    .eyebrow{display:inline-flex;align-items:center;gap:8px;padding:5px 11px;border-radius:999px;border:1px solid rgba(52,211,153,.3);background:rgba(52,211,153,.08);color:var(--emerald);font-family:var(--mono);font-size:11px;letter-spacing:.08em;text-transform:uppercase}
    h1{margin:12px 0 10px;font-size:clamp(26px,4vw,38px);line-height:1.12;letter-spacing:-.02em}
    .lede{max-width:860px;color:var(--muted);font-size:15px;margin:0 0 18px}
    .cta-row{display:flex;gap:10px;flex-wrap:wrap;margin:16px 0 22px}
    .btn{display:inline-flex;align-items:center;gap:8px;padding:10px 14px;border-radius:9px;border:1px solid var(--line);background:var(--panel2);color:var(--text);text-decoration:none;font-size:13px;font-weight:600;cursor:pointer}
    .btn:hover{border-color:var(--emerald);color:var(--emerald)}
    .btn.primary{background:var(--emerald);border-color:var(--emerald);color:#06120e}
    .btn.primary:hover{background:#5eead4;color:#06120e}
    .kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px;margin-bottom:20px}
    .kpi{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
    .kpi-k{font-family:var(--mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
    .kpi-v{font-family:var(--mono);font-size:22px;font-weight:700;margin-top:4px}
    .kpi-s{font-size:12px;color:var(--muted);margin-top:3px}
    .pm-strip{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:rgba(52,211,153,.07);border:1px solid rgba(52,211,153,.28);border-radius:12px;padding:12px 16px;margin-bottom:20px;font-size:13px}
    .pm-link{font-family:var(--mono);font-size:12px;color:var(--emerald);text-decoration:none;font-weight:700}
    .pm-link:hover{text-decoration:underline}
    .panel{background:var(--panel);border:1px solid var(--line);border-radius:14px;overflow:hidden;margin-bottom:22px}
    .panel-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:14px 18px;border-bottom:1px solid var(--line);background:var(--panel2)}
    .panel-head h2{margin:0;font-size:16px}
    .meta{font-family:var(--mono);font-size:11px;color:var(--muted)}
    .table-wrap{overflow-x:auto}
    table{width:100%;border-collapse:collapse;font-size:13px}
    th,td{padding:11px 14px;border-bottom:1px solid rgba(255,255,255,.06);text-align:left;white-space:nowrap}
    th{font-family:var(--mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);background:rgba(255,255,255,.02)}
    td.num,th.num{text-align:right;font-family:var(--mono)}
    tr:hover td{background:rgba(255,255,255,.025)}
    .pos{color:var(--emerald)}.neg{color:var(--rose)}.flat{color:var(--muted)}
    .vtype{display:inline-block;padding:1px 6px;border-radius:5px;font-family:var(--mono);font-size:10px;font-weight:700;margin-left:6px}
    .vtype-dex{background:rgba(52,211,153,.14);color:#34d399;border:1px solid rgba(52,211,153,.32)}
    .vtype-cex{background:rgba(56,189,248,.13);color:#38bdf8;border:1px solid rgba(56,189,248,.3)}
    .leg{display:inline-block;padding:1px 6px;border-radius:5px;font-family:var(--mono);font-size:10px;font-weight:700;margin-left:5px}
    .leg-short{background:rgba(245,158,11,.16);color:#fbbf24;border:1px solid rgba(245,158,11,.36)}
    .leg-long{background:rgba(52,211,153,.16);color:#34d399;border:1px solid rgba(52,211,153,.36)}
    .intv{display:inline-block;padding:1px 5px;border-radius:4px;background:rgba(255,255,255,.06);color:var(--muted);font-size:10px;margin-left:4px}
    .cat{display:inline-block;padding:2px 7px;border-radius:6px;font-family:var(--mono);font-size:10px;font-weight:700;letter-spacing:.06em}
    .cat-preipo{background:rgba(245,158,11,.15);color:#fbbf24;border:1px solid rgba(245,158,11,.35)}
    .cat-comm{background:rgba(56,189,248,.14);color:#38bdf8;border:1px solid rgba(56,189,248,.35)}
    .cat-eq{background:rgba(167,139,250,.15);color:#c4b5fd;border:1px solid rgba(167,139,250,.35)}
    .cat-idx{background:rgba(148,163,184,.16);color:#cbd5e1;border:1px solid rgba(148,163,184,.35)}
    .cat-crypto{background:rgba(52,211,153,.14);color:#34d399;border:1px solid rgba(52,211,153,.35)}
    .cat-other{background:rgba(255,255,255,.08);color:var(--muted)}
    .grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px;margin-bottom:22px}
    .card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px}
    .card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}
    .card h3{margin:0;font-size:14px}
    .copy-btn{padding:4px 10px;border-radius:6px;border:1px solid var(--line);background:var(--panel2);color:var(--muted);font-family:var(--mono);font-size:11px;cursor:pointer}
    .copy-btn:hover{border-color:var(--emerald);color:var(--emerald)}
    pre{margin:0;padding:11px 12px;border-radius:8px;background:#07090b;border:1px solid var(--line);font-family:var(--mono);font-size:12px;color:var(--emerald);overflow-x:auto;white-space:pre-wrap;word-break:break-word}
    .faq-list{display:grid;gap:12px;margin-bottom:22px}
    .faq-item{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:15px 18px}
    .faq-item h3{margin:0 0 6px;font-size:15px}
    .faq-item p{margin:0;font-size:13.5px;color:var(--muted)}
    .chips{display:flex;gap:8px;flex-wrap:wrap;padding:16px 18px}
    .chip{padding:7px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel2);color:var(--text);text-decoration:none;font-family:var(--mono);font-size:12px}
    .chip:hover,.chip-active{border-color:var(--emerald);color:var(--emerald);background:rgba(52,211,153,.1)}
    footer{margin-top:26px;padding-top:16px;border-top:1px solid var(--line);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:12px;color:var(--muted)}
  </style>
</head>
<body>
  <div class="wrap">
    <header class="topbar">
      <a class="brand" href="/"><span class="mark">F</span><span>FUNDINGRADAR</span></a>
      <nav class="nav" aria-label="Primary">
        <a href="/">8-Venue Arb Dashboard</a>
        <a href="/polymarket-perps-funding">Polymarket Perps (89)</a>
        <a href="/mcp">Free MCP</a>
        <a href="/llms.txt">LLMs.txt</a>
      </nav>
    </header>

    <section>
      <div class="eyebrow">Live Cross-Venue Funding · ${escHtml(venueRows.length)} Active Venue${venueRows.length === 1 ? "" : "s"} · Zero Auth</div>
      <h1>${escHtml(sym)} Live Perpetual Funding Rate &amp; Carry Arbitrage</h1>
      <p class="lede">${escHtml(metaDesc)}</p>
      <div class="cta-row">
        ${polyCtaHtml}
        <a class="btn${polySym ? "" : " primary"}" href="https://sharp.monis.dpdns.org/copy-whales" target="_blank" rel="noopener">🐋 Trade Polymarket Whales (CLOB V2)</a>
        <a class="btn" href="https://route.monis.dpdns.org/bridge/base-to-polygon" target="_blank" rel="noopener">🌉 Bridge Collateral via AgentRoute (59 Chains)</a>
        <a class="btn" href="https://swap.monis.dpdns.org/" target="_blank" rel="noopener">🛡️ Swap on Solana via MoniSwap</a>
      </div>
    </section>

    ${polyHighlightHtml}

    <section class="kpis" aria-label="${escHtml(sym)} Funding Summary">
      <div class="kpi">
        <div class="kpi-k">${spread ? "Best Carry Spread (Gross)" : "Live Funding APR"}</div>
        <div class="kpi-v ${spread ? "pos" : highest?.apr > 0 ? "pos" : highest?.apr < 0 ? "neg" : "flat"}">${escHtml(spread ? formatApr(spread.grossSpreadApr) : formatApr(highest?.apr || 0))}</div>
        <div class="kpi-s">${spread ? `7d Net ${escHtml(formatApr(spread.netSpreadApr))} · Short ${escHtml(highest.label)} / Long ${escHtml(lowest.label)}` : `${escHtml(highest?.label || "Polymarket Perps")} (${escHtml(formatRatePct(highest?.rate1h || 0))} / 1h)`}</div>
      </div>
      <div class="kpi">
        <div class="kpi-k">Venues Compared</div>
        <div class="kpi-v">${escHtml(venueRows.length)} / ${escHtml(Math.max(8, activeVenuesCount))}</div>
        <div class="kpi-s">Highest: ${escHtml(highest?.label || "—")} (${escHtml(formatApr(highest?.apr || 0))})</div>
      </div>
      <div class="kpi">
        <div class="kpi-k">Mark Price</div>
        <div class="kpi-v">${escHtml(formatSeoPrice(markPrice))}</div>
        <div class="kpi-s">Updated ${escHtml(fetchedAt)}</div>
      </div>
      <div class="kpi">
        <div class="kpi-k">Tracked Open Interest</div>
        <div class="kpi-v">${escHtml(totalOiUsd > 0 ? formatUsd(totalOiUsd) : "—")}</div>
        <div class="kpi-s">${polyMarket ? `Polymarket OI ${escHtml(formatUsd(polyMarket.oiUsd))}` : "Aggregated across live perp feeds"}</div>
      </div>
    </section>

    <section class="panel" id="venues-table">
      <div class="panel-head">
        <h2>${escHtml(sym)} Cross-Venue Funding Rates (Sorted by Annualized APR)</h2>
        <span class="meta">1h &amp; 8h normalized rates · Short highest APR / Long lowest APR</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Venue</th>
              <th class="num">1h Rate</th>
              <th class="num">8h Rate</th>
              <th class="num">Annualized APR</th>
              <th class="num">Mark Price</th>
              <th class="num">Open Interest (USD)</th>
            </tr>
          </thead>
          <tbody>${tableRowsHtml}</tbody>
        </table>
      </div>
    </section>

    <section class="grid2" aria-label="Copyable Free MCP Snippets">
      <div class="card">
        <div class="card-head">
          <h3>MCP: ${escHtml(mcpToolName)} (${escHtml(mcpAliasName)})</h3>
          <button type="button" class="copy-btn" data-copy-target="mcp-code-1">Copy</button>
        </div>
        <pre id="mcp-code-1">${escHtml(mcpCurlSnippet)}</pre>
      </div>
      <div class="card">
        <div class="card-head">
          <h3>MCP: get_polymarket_perps_funding (funding_polymarket_perps)</h3>
          <button type="button" class="copy-btn" data-copy-target="mcp-code-2">Copy</button>
        </div>
        <pre id="mcp-code-2">${escHtml(mcpPmCurlSnippet)}</pre>
      </div>
    </section>

    <section class="faq-list" aria-label="Frequently Asked Questions">
      <div class="faq-item">
        <h3>Which exchange has the highest or lowest ${escHtml(sym)} funding rate right now?</h3>
        <p>${escHtml(faq1Answer)}</p>
      </div>
      <div class="faq-item">
        <h3>Can I compare ${escHtml(sym)} on Polymarket Perps vs Hyperliquid/Binance/Bybit?</h3>
        <p>${escHtml(faq2Answer)}</p>
      </div>
      <div class="faq-item">
        <h3>How do I fetch live ${escHtml(sym)} funding via MCP?</h3>
        <p>${escHtml(faq3Answer)}</p>
      </div>
    </section>

    <section class="panel" aria-label="Related Funding Pages">
      <div class="panel-head">
        <h2>Related Cross-Venue Funding Pages</h2>
        <span class="meta">Live SSR funding &amp; carry arbitrage pages</span>
      </div>
      <div class="chips">${relatedChipsHtml}</div>
    </section>

    <footer>
      <span>Live read-only perpetual funding analytics by Moni Funding Radar. Zero KYC, non-custodial, not financial advice.</span>
      <span><a href="/">Dashboard</a> · <a href="/polymarket-perps-funding">Polymarket Perps</a> · <a href="/sitemap.xml">Sitemap</a></span>
    </footer>
  </div>
  <script>
    (function () {
      document.addEventListener("click", function (ev) {
        var btn = ev.target && ev.target.closest ? ev.target.closest("button[data-copy-target]") : null;
        if (!btn) return;
        var el = document.getElementById(btn.getAttribute("data-copy-target") || "");
        if (!el || !navigator.clipboard || !navigator.clipboard.writeText) return;
        navigator.clipboard.writeText(el.textContent || "").then(function () {
          var orig = btn.textContent;
          btn.textContent = "Copied";
          setTimeout(function () { btn.textContent = orig; }, 1400);
        }, function () {});
      });
    })();
  </script>
</body>
</html>`;
}

async function handleSymbolFundingSeo(request, env, rawSegment) {
  let decoded = rawSegment;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    return new Response(
      request.method === "HEAD" ? null : renderSymbolFundingNotFoundHtml(rawSegment),
      { status: 404, headers: { ...HTML_HEADERS, "cache-control": "public, max-age=60" } }
    );
  }

  const sym = normalizeFundingRouteSymbol(decoded);
  if (!sym) {
    return new Response(
      request.method === "HEAD" ? null : renderSymbolFundingNotFoundHtml(decoded),
      { status: 404, headers: { ...HTML_HEADERS, "cache-control": "public, max-age=60" } }
    );
  }

  let snapshot = null;
  let pmData = null;
  try {
    snapshot = await getSnapshot(env);
    pmData = snapshot?.polymarketPerps || null;
  } catch {
    try {
      pmData = await getPolymarketPerpsData(env);
    } catch {
      pmData = null;
    }
  }

  const coin = snapshot?.coins?.[sym] || null;
  const polyMarket = findPolymarketPerpForSymbol(pmData?.markets, sym);
  const venueRows = buildSymbolVenueRows(coin, polyMarket);

  if (!venueRows.length) {
    return new Response(
      request.method === "HEAD" ? null : renderSymbolFundingNotFoundHtml(sym),
      { status: 404, headers: { ...HTML_HEADERS, "cache-control": "public, max-age=60" } }
    );
  }

  const html = renderSymbolFundingSeoHtml(sym, {
    coin,
    polyMarket,
    fetchedAt: snapshot?.fetchedAt || pmData?.fetchedAt || new Date().toISOString(),
    activeVenuesCount: snapshot?.activeVenuesCount || 8
  });

  return new Response(request.method === "HEAD" ? null : html, {
    status: 200,
    headers: { ...HTML_HEADERS, "cache-control": "public, max-age=30" }
  });
}

/* ------------------------------------------------------------------ */
/* Dynamic 1200x630 Pure-SSR OpenGraph SVG Cards                       */
/* ------------------------------------------------------------------ */

const OG_PREIPO_SET = new Set(["OPENAI", "ANTHROPIC", "SPACEX", "STRIPE", "XAI", "DATABRICKS", "PERPLEXITY", "ANDURIL"]);
const OG_GPU_SET = new Set(["H100", "B200", "A100", "H200", "GB200"]);
const OG_EQUITY_SET = new Set(["NVDA", "TSLA", "AAPL", "MSFT", "AMZN", "META", "GOOGL", "PLTR", "COIN", "MSTR", "AMD", "HOOD"]);
const OG_MACRO_SET = new Set(["GOLD", "XAU", "SILVER", "XAG", "OIL", "SPX", "NDX", "SPY", "QQQ"]);

function sanitizeOgLabel(raw, maxLen = 28) {
  return String(raw || "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function renderOgDefaultSvg() {
  const title1 = escHtml("Cross-Venue Perp Funding");
  const title2Prefix = escHtml("& Carry ");
  const title2Accent = escHtml("Arbitrage Radar");
  const subhead = escHtml("Hyperliquid · Polymarket Perps (89) · Binance · Bybit · Lighter · dYdX v4 · Aster · Gate");
  const badge = escHtml("8 LIVE PERP VENUES");
  const domain = escHtml("funding.monis.dpdns.org");
  const footRight = escHtml("FEE-ADJUSTED 7D NET APR · FREE MCP SERVER");
  const m1Title = escHtml("VENUE COVERAGE");
  const m1Val = escHtml("8+ CEX & DEX");
  const m1Sub = escHtml("Hyperliquid, Binance, Bybit, Lighter, dYdX");
  const m2Title = escHtml("POLYMARKET PERPS");
  const m2Val = escHtml("89 Markets");
  const m2Sub = escHtml("Pre-IPO AI, H100 GPU, Equities & Crypto");
  const m3Title = escHtml("CARRY MATH & ALERTS");
  const m3Val = escHtml("5-Min Cron");
  const m3Sub = escHtml("7d net APR after fees · Discord & Telegram");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="FundingRadar Cross-Venue Perp Funding Arbitrage Radar">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#07090b"/>
      <stop offset="58%" stop-color="#0b1015"/>
      <stop offset="100%" stop-color="#0d1614"/>
    </linearGradient>
    <radialGradient id="glow" cx="85%" cy="16%" r="54%">
      <stop offset="0%" stop-color="#34d399" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="#34d399" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="glow2" cx="12%" cy="88%" r="45%">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse">
      <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#1f2732" stroke-width="1" opacity="0.55"/>
    </pattern>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#grid)"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <rect width="1200" height="630" fill="url(#glow2)"/>
  <rect x="36" y="36" width="1128" height="558" rx="22" fill="#0d1014" fill-opacity="0.92" stroke="#1f2732" stroke-width="1.5"/>

  <!-- Header -->
  <g transform="translate(76, 72)">
    <rect width="54" height="54" rx="14" fill="#34d399"/>
    <path d="M16 37V17h20v6H23v4h11v6H23v4h-7z" fill="#06120e"/>
    <text x="72" y="25" fill="#edeae0" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="26" font-weight="800" letter-spacing="-0.02em">FundingRadar</text>
    <text x="72" y="47" fill="#8d97a6" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="13" letter-spacing="0.12em">PERP FUNDING &amp; BASIS ARBITRAGE</text>
  </g>
  <g transform="translate(862, 80)">
    <rect width="262" height="38" rx="19" fill="#0e1b17" stroke="#34d399" stroke-opacity="0.55" stroke-width="1.5"/>
    <circle cx="22" cy="19" r="5" fill="#34d399"/>
    <text x="38" y="24" fill="#34d399" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="13" font-weight="700" letter-spacing="0.08em">${badge}</text>
  </g>

  <!-- Hero -->
  <text x="76" y="226" fill="#edeae0" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="58" font-weight="800" letter-spacing="-0.03em">${title1}</text>
  <text x="76" y="296" fill="#edeae0" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="58" font-weight="800" letter-spacing="-0.03em">${title2Prefix}<tspan fill="#34d399">${title2Accent}</tspan></text>
  <text x="76" y="348" fill="#8d97a6" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="22" font-weight="500">${subhead}</text>

  <!-- Metric Cards -->
  <g transform="translate(76, 390)">
    <rect width="336" height="118" rx="14" fill="#12171e" stroke="#1f2732" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d97a6" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">${m1Title}</text>
    <text x="22" y="70" fill="#34d399" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="30" font-weight="800">${m1Val}</text>
    <text x="22" y="98" fill="#8d97a6" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${m1Sub}</text>
  </g>
  <g transform="translate(432, 390)">
    <rect width="336" height="118" rx="14" fill="#12171e" stroke="#1f2732" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d97a6" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">${m2Title}</text>
    <text x="22" y="70" fill="#f59e0b" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="30" font-weight="800">${m2Val}</text>
    <text x="22" y="98" fill="#8d97a6" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${m2Sub}</text>
  </g>
  <g transform="translate(788, 390)">
    <rect width="336" height="118" rx="14" fill="#12171e" stroke="#1f2732" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d97a6" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">${m3Title}</text>
    <text x="22" y="70" fill="#38bdf8" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="30" font-weight="800">${m3Val}</text>
    <text x="22" y="98" fill="#8d97a6" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${m3Sub}</text>
  </g>

  <!-- Footer -->
  <line x1="76" y1="538" x2="1124" y2="538" stroke="#1f2732" stroke-width="1"/>
  <text x="76" y="568" fill="#34d399" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="16" font-weight="700">${domain}</text>
  <text x="1124" y="568" text-anchor="end" fill="#8d97a6" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="14" letter-spacing="0.06em">${footRight}</text>
</svg>`;
}

export function renderOgFundingSymbolSvg(rawSymbol) {
  const cleaned = sanitizeOgLabel(rawSymbol, 24);
  const normalized = normalizeFundingRouteSymbol(cleaned);
  const displaySym = normalized || cleaned.toUpperCase() || "PERP";
  const safeSym = escHtml(displaySym);

  let categoryLabel = "8-VENUE PERP CARRY";
  let accent = "#34d399";
  let venueNote = "Hyperliquid · Binance · Bybit · Lighter · dYdX v4 · Gate";
  let card2Val = "8 Venues";
  let card2Sub = "Short highest APR / Long lowest APR";

  if (OG_PREIPO_SET.has(displaySym)) {
    categoryLabel = "PRE-IPO AI · POLYMARKET PERPS";
    accent = "#f59e0b";
    venueNote = `Polymarket Perps ${displaySym}-USD 1h funding APR, open interest & L/S positioning`;
    card2Val = "Polymarket Perps";
    card2Sub = "1h funding rate & trader L/S balance";
  } else if (OG_GPU_SET.has(displaySym)) {
    categoryLabel = "GPU COMPUTE · POLYMARKET PERPS";
    accent = "#38bdf8";
    venueNote = `Polymarket Perps ${displaySym}-USD compute index 1h funding APR & carry radar`;
    card2Val = "Polymarket Perps";
    card2Sub = "GPU compute perpetual funding & OI";
  } else if (OG_EQUITY_SET.has(displaySym)) {
    categoryLabel = "EQUITY PERP · POLYMARKET PERPS";
    accent = "#38bdf8";
    venueNote = `Polymarket Perps ${displaySym}-USD equity perpetual funding APR & cross-venue carry`;
    card2Val = "Polymarket Perps";
    card2Sub = "24/7 equity perp 1h funding & OI";
  } else if (OG_MACRO_SET.has(displaySym)) {
    categoryLabel = "MACRO / COMMODITY PERP";
    accent = "#f59e0b";
    venueNote = `Live ${displaySym} perpetual funding rates, annualized APR & cross-venue carry`;
    card2Val = "Cross-Venue";
    card2Sub = "Polymarket Perps & DEX/CEX perps";
  }

  const heroTitle1 = escHtml(`${displaySym} Perpetual Funding`);
  const heroTitle2Prefix = escHtml("Live ");
  const heroTitle2Accent = escHtml("Cross-Venue Carry");
  const subhead = escHtml(venueNote.slice(0, 84));
  const badge = escHtml(categoryLabel);
  const routePath = escHtml(`funding.monis.dpdns.org/funding/${displaySym}`);
  const footRight = escHtml("LIVE 1H / 8H / 7D NET APR · FREE MCP");
  const card1Val = escHtml(`${displaySym}-PERP`);
  const card1Sub = escHtml("Annualized funding & basis radar");
  const card2ValEsc = escHtml(card2Val);
  const card2SubEsc = escHtml(card2Sub);
  const card3ValEsc = escHtml("7d Net APR");
  const card3SubEsc = escHtml("Fee-adjusted carry + breakeven days");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${safeSym} Perpetual Funding Rate Arbitrage — FundingRadar">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#07090b"/>
      <stop offset="58%" stop-color="#0b1015"/>
      <stop offset="100%" stop-color="#0e1615"/>
    </linearGradient>
    <radialGradient id="glow" cx="84%" cy="18%" r="52%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse">
      <path d="M 48 0 L 0 0 0 48" fill="none" stroke="#1f2732" stroke-width="1" opacity="0.55"/>
    </pattern>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#grid)"/>
  <rect width="1200" height="630" fill="url(#glow)"/>
  <rect x="36" y="36" width="1128" height="558" rx="22" fill="#0d1014" fill-opacity="0.92" stroke="#1f2732" stroke-width="1.5"/>

  <!-- Header -->
  <g transform="translate(76, 72)">
    <rect width="54" height="54" rx="14" fill="#34d399"/>
    <path d="M16 37V17h20v6H23v4h11v6H23v4h-7z" fill="#06120e"/>
    <text x="72" y="25" fill="#edeae0" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="26" font-weight="800" letter-spacing="-0.02em">FundingRadar</text>
    <text x="72" y="47" fill="#8d97a6" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="13" letter-spacing="0.12em">LIVE SYMBOL FUNDING SHEET</text>
  </g>
  <g transform="translate(764, 80)">
    <rect width="360" height="38" rx="19" fill="#12171e" stroke="${accent}" stroke-opacity="0.6" stroke-width="1.5"/>
    <circle cx="22" cy="19" r="5" fill="${accent}"/>
    <text x="38" y="24" fill="${accent}" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="13" font-weight="700" letter-spacing="0.06em">${badge}</text>
  </g>

  <!-- Hero -->
  <text x="76" y="226" fill="#edeae0" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="56" font-weight="800" letter-spacing="-0.03em">${heroTitle1}</text>
  <text x="76" y="296" fill="#edeae0" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="56" font-weight="800" letter-spacing="-0.03em">${heroTitle2Prefix}<tspan fill="${accent}">${heroTitle2Accent}</tspan></text>
  <text x="76" y="348" fill="#8d97a6" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="22" font-weight="500">${subhead}</text>

  <!-- Metric Cards -->
  <g transform="translate(76, 390)">
    <rect width="336" height="118" rx="14" fill="#12171e" stroke="#1f2732" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d97a6" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">CONTRACT</text>
    <text x="22" y="70" fill="${accent}" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="28" font-weight="800">${card1Val}</text>
    <text x="22" y="98" fill="#8d97a6" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${card1Sub}</text>
  </g>
  <g transform="translate(432, 390)">
    <rect width="336" height="118" rx="14" fill="#12171e" stroke="#1f2732" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d97a6" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">VENUE COVERAGE</text>
    <text x="22" y="70" fill="#edeae0" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="28" font-weight="800">${card2ValEsc}</text>
    <text x="22" y="98" fill="#8d97a6" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${card2SubEsc}</text>
  </g>
  <g transform="translate(788, 390)">
    <rect width="336" height="118" rx="14" fill="#12171e" stroke="#1f2732" stroke-width="1.5"/>
    <text x="22" y="32" fill="#8d97a6" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="12" letter-spacing="0.1em">SPREAD METRICS</text>
    <text x="22" y="70" fill="#34d399" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="28" font-weight="800">${card3ValEsc}</text>
    <text x="22" y="98" fill="#8d97a6" font-family="ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif" font-size="14">${card3SubEsc}</text>
  </g>

  <!-- Footer -->
  <line x1="76" y1="538" x2="1124" y2="538" stroke="#1f2732" stroke-width="1"/>
  <text x="76" y="568" fill="#34d399" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="16" font-weight="700">${routePath}</text>
  <text x="1124" y="568" text-anchor="end" fill="#8d97a6" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" font-size="14" letter-spacing="0.06em">${footRight}</text>
</svg>`;
}

/* ------------------------------------------------------------------ */
/* x402 v2+v1 Pay-Per-Call Micro-Payment Endpoint & Discovery         */
/* ------------------------------------------------------------------ */

function makeSafeFetch(fetchImpl) {
  if (typeof fetchImpl === "function") {
    return (...args) => fetchImpl(...args);
  }
  return (...args) => globalThis.fetch(...args);
}

function x402Base64EncodeUtf8(text) {
  const bytes = new TextEncoder().encode(String(text));
  let binary = "";
  const chunk = 0x2000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function x402Base64DecodeUtf8(value) {
  const binary = atob(String(value || "").trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function x402Base64Json(obj) {
  return x402Base64EncodeUtf8(JSON.stringify(obj));
}

function x402DecodeJsonBase64(raw) {
  return JSON.parse(x402Base64DecodeUtf8(raw));
}

async function x402FetchJson(fetchImpl, url, init = {}, timeoutMs = 10000) {
  const doFetch = makeSafeFetch(fetchImpl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), timeoutMs);
  try {
    const res = await doFetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json, text };
  } finally {
    clearTimeout(timer);
  }
}

function extractX402SolanaFeePayer(supported) {
  const kinds = Array.isArray(supported?.kinds) ? supported.kinds : [];
  const v2 = kinds.find(
    (k) =>
      k &&
      k.x402Version === 2 &&
      k.scheme === "exact" &&
      k.network === X402_SOL_NETWORK_V2 &&
      typeof k.extra?.feePayer === "string" &&
      k.extra.feePayer.trim()
  );
  if (v2) return v2.extra.feePayer.trim();
  const v1 = kinds.find(
    (k) =>
      k &&
      k.x402Version === 1 &&
      k.scheme === "exact" &&
      k.network === X402_SOL_NETWORK_V1 &&
      typeof k.extra?.feePayer === "string" &&
      k.extra.feePayer.trim()
  );
  if (v1) return v1.extra.feePayer.trim();
  return null;
}

export async function getX402FeePayer(fetchImpl, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  if (!options.force && x402FeePayerCache.value && x402FeePayerCache.expiresAt > nowMs) {
    return { feePayer: x402FeePayerCache.value, source: "cache" };
  }
  const facilitator = String(options.facilitatorUrl || X402_FACILITATOR_URL).replace(/\/+$/, "");
  try {
    const res = await x402FetchJson(
      fetchImpl,
      `${facilitator}/supported`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": USER_AGENT
        }
      },
      5000
    );
    const feePayer = res.ok ? extractX402SolanaFeePayer(res.json) : null;
    if (feePayer) {
      x402FeePayerCache = { value: feePayer, expiresAt: nowMs + X402_FEE_PAYER_TTL_MS };
      return { feePayer, source: "live" };
    }
  } catch {
    // Fall through to cached or static fallback feePayer.
  }
  return {
    feePayer: x402FeePayerCache.value || X402_FALLBACK_FEE_PAYER,
    source: x402FeePayerCache.value ? "stale-cache" : "fallback"
  };
}

function buildX402Accept(resourceUrl, feePayer, chain, version = 2) {
  const description = X402_PRODUCT_DESCRIPTION;
  const atomic = X402_PRICE_ATOMIC;
  if (chain === "base") {
    if (version === 1) {
      return {
        scheme: "exact",
        network: X402_BASE_NETWORK_V1,
        maxAmountRequired: atomic,
        resource: resourceUrl,
        description,
        mimeType: "application/json",
        payTo: PAY_BASE,
        maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
        asset: USDC_BASE,
        extra: { ...X402_BASE_ASSET_EXTRA }
      };
    }
    return {
      scheme: "exact",
      network: X402_BASE_NETWORK_V2,
      amount: atomic,
      asset: USDC_BASE,
      payTo: PAY_BASE,
      maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
      extra: {
        ...X402_BASE_ASSET_EXTRA,
        mimeType: "application/json",
        resource: resourceUrl,
        description
      }
    };
  }
  if (version === 1) {
    return {
      scheme: "exact",
      network: X402_SOL_NETWORK_V1,
      maxAmountRequired: atomic,
      resource: resourceUrl,
      description,
      mimeType: "application/json",
      payTo: PAY_SOL,
      maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
      asset: USDC_SOL,
      extra: { feePayer }
    };
  }
  return {
    scheme: "exact",
    network: X402_SOL_NETWORK_V2,
    amount: atomic,
    asset: USDC_SOL,
    payTo: PAY_SOL,
    maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
    extra: {
      feePayer,
      mimeType: "application/json",
      resource: resourceUrl,
      description
    }
  };
}

function buildX402ChallengePayload(resourceUrl, feePayer) {
  const description = X402_PRODUCT_DESCRIPTION;
  const baseAccept = buildX402Accept(resourceUrl, feePayer, "base", 2);
  const solanaAccept = buildX402Accept(resourceUrl, feePayer, "solana", 2);
  return {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: resourceUrl,
      description,
      mimeType: "application/json"
    },
    accepts: [baseAccept, solanaAccept],
    extensions: {
      bazaar: {
        info: {
          input: { type: "http", method: "GET", queryParams: { limit: "25" } },
          output: { type: "json", example: { tier: "pro", count: 25, opportunities: [{ symbol: "SOL", longVenue: "Hyperliquid", shortVenue: "Binance", netCarryAprPct: 28.4 }] } }
        },
        schema: {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {
            input: { type: "object", properties: { type: { const: "http" }, method: { enum: ["GET"] } }, required: ["type", "method"] },
            output: { type: "object", properties: { type: { const: "json" } }, required: ["type"] }
          },
          required: ["input"]
        }
      }
    }
  };
}

function normalizeX402PayloadNetwork(paymentPayload) {
  const raw = paymentPayload?.network ?? paymentPayload?.accepted?.network ?? null;
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  const lower = s.toLowerCase();
  if (lower === X402_BASE_NETWORK_V1 || lower === X402_BASE_NETWORK_V2) {
    return "base";
  }
  if (lower === X402_SOL_NETWORK_V1 || s === X402_SOL_NETWORK_V2) {
    return "solana";
  }
  return null;
}

function detectX402Version(headerName, paymentPayload) {
  if (paymentPayload?.x402Version === 1) return 1;
  if (paymentPayload?.x402Version === 2) return 2;
  return headerName === "X-PAYMENT" ? 1 : 2;
}

function x402ReplayMemSeen(key) {
  const entry = x402ReplayStore.get(key);
  if (!entry) return false;
  if (entry.exp <= Date.now()) {
    x402ReplayStore.delete(key);
    return false;
  }
  return true;
}

function x402ReplayMemPut(key) {
  const nowMs = Date.now();
  if (x402ReplayStore.size > 512) {
    for (const [k, v] of x402ReplayStore.entries()) {
      if (v.exp <= nowMs) x402ReplayStore.delete(k);
    }
  }
  x402ReplayStore.set(key, { exp: nowMs + X402_REPLAY_TTL_SECONDS * 1000 });
}

async function x402ReplaySeen(env, key) {
  if (x402ReplayMemSeen(key)) return true;
  const stored = await kvGet(env, key);
  return Boolean(stored);
}

async function x402ReplayRecord(env, key) {
  x402ReplayMemPut(key);
  try {
    await kvPut(
      env,
      key,
      JSON.stringify({ at: nowSec(), exp: nowSec() + X402_REPLAY_TTL_SECONDS }),
      { expirationTtl: X402_REPLAY_TTL_SECONDS }
    );
  } catch {
    // In-memory replay protection still holds if KV is unavailable.
  }
}

async function handleX402Discovery(request, env, options = {}) {
  const reqUrl = new URL(request.url);
  const publicBase = (env?.PUBLIC_BASE_URL || reqUrl.origin || BASE_URL).replace(/\/+$/, "");
  const resourceUrl = `${publicBase}${X402_RESOURCE_PATH}`;
  const fee = await getX402FeePayer(options.fetchImpl, options);
  const baseAccept = buildX402Accept(resourceUrl, fee.feePayer, "base", 2);
  const solanaAccept = buildX402Accept(resourceUrl, fee.feePayer, "solana", 2);

  return jsonResponse(
    {
      version: 1,
      x402Version: 2,
      kind: "resource-server",
      service: SERVICE,
      name: "FundingRadar",
      serviceVersion: VERSION,
      description:
        "Pay-per-call x402 USDC micro-payment access to the full FundingRadar Pro 7-venue perp funding & basis arbitrage dataset ($0.01 per call) on Base Mainnet and Solana Mainnet.",
      facilitator: X402_FACILITATOR_URL,
      feePayer: fee.feePayer,
      scheme: "exact",
      maxTimeoutSeconds: X402_MAX_TIMEOUT_SECONDS,
      networks: [
        X402_BASE_NETWORK_V2,
        X402_SOL_NETWORK_V2,
        X402_BASE_NETWORK_V1,
        X402_SOL_NETWORK_V1
      ],
      payToByChain: {
        base: PAY_BASE,
        solana: PAY_SOL
      },
      assetsByChain: {
        base: USDC_BASE,
        solana: USDC_SOL
      },
      headers: {
        paymentSignature: "PAYMENT-SIGNATURE",
        legacyPayment: "X-PAYMENT",
        paymentRequired: "PAYMENT-REQUIRED",
        paymentResponse: "PAYMENT-RESPONSE",
        legacyPaymentResponse: "X-PAYMENT-RESPONSE"
      },
      resources: [resourceUrl],
      endpoints: [
        {
          id: "x402-funding",
          name: "FundingRadar Pro Perp Funding & Basis Arbitrage Dataset",
          method: "GET",
          url: resourceUrl,
          description: X402_PRODUCT_DESCRIPTION,
          price: {
            amountAtomic: X402_PRICE_ATOMIC,
            amountUsd: X402_PRICE_USD.toFixed(2),
            asset: "USDC",
            decimals: USDC_DECIMALS
          },
          accepts: [baseAccept, solanaAccept]
        }
      ],
      instructions:
        "GET /api/x402/funding without a PAYMENT-SIGNATURE header to receive HTTP 402 + base64 PAYMENT-REQUIRED challenge. Sign the Base (eip155:8453) or Solana (solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp) USDC payment ($0.01) and retry with PAYMENT-SIGNATURE to receive the full Pro funding dataset and PAYMENT-RESPONSE receipt."
    },
    200,
    {
      "cache-control": "public, max-age=300"
    }
  );
}

async function handleX402Funding(request, env) {
  const reqUrl = new URL(request.url);
  const publicBase = (env?.PUBLIC_BASE_URL || reqUrl.origin || BASE_URL).replace(/\/+$/, "");
  const resourceUrl = `${publicBase}${X402_RESOURCE_PATH}`;
  const facilitator = X402_FACILITATOR_URL;
  const fee = await getX402FeePayer(globalThis.fetch, { facilitatorUrl: facilitator });

  const sigHeader = request.headers.get("PAYMENT-SIGNATURE");
  const legacyHeader = request.headers.get("X-PAYMENT");
  const rawPayment = sigHeader || legacyHeader;

  if (!rawPayment || request.method === "HEAD") {
    const challenge = buildX402ChallengePayload(resourceUrl, fee.feePayer);
    const res = jsonResponse(challenge, 402, {
      "PAYMENT-REQUIRED": x402Base64Json(challenge),
      "cache-control": "no-store"
    });
    return request.method === "HEAD" ? new Response(null, { status: 402, headers: res.headers }) : res;
  }

  let paymentPayload;
  try {
    paymentPayload = x402DecodeJsonBase64(rawPayment);
  } catch {
    return errorResponse(
      402,
      "invalid_payment_payload",
      "Malformed payment header: expected base64-encoded JSON."
    );
  }
  if (!paymentPayload || typeof paymentPayload !== "object" || Array.isArray(paymentPayload)) {
    return errorResponse(
      402,
      "invalid_payment_payload",
      "Malformed payment payload: expected a JSON object."
    );
  }

  const chain = normalizeX402PayloadNetwork(paymentPayload);
  if (!chain) {
    return errorResponse(
      402,
      "unsupported_network",
      `Unsupported payment network. Expected Base (${X402_BASE_NETWORK_V2}) or Solana (${X402_SOL_NETWORK_V2}).`
    );
  }

  const version = detectX402Version(sigHeader ? "PAYMENT-SIGNATURE" : "X-PAYMENT", paymentPayload);
  const paymentRequirements = buildX402Accept(resourceUrl, fee.feePayer, chain, version);

  const sigKey = `x402:sig:${await sha256Hex(rawPayment)}`;
  try {
    if (await x402ReplaySeen(env, sigKey)) {
      return errorResponse(
        409,
        "tx_already_used",
        "This settled payment has already been redeemed."
      );
    }
  } catch {
    return errorResponse(
      503,
      "replay_check_unavailable",
      "Could not verify payment replay state. Try again in a moment."
    );
  }

  let verify;
  try {
    verify = await x402FetchJson(
      globalThis.fetch,
      `${facilitator}/verify`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": USER_AGENT
        },
        body: JSON.stringify({
          x402Version: version,
          paymentPayload,
          paymentRequirements
        })
      },
      10000
    );
  } catch (err) {
    return errorResponse(
      402,
      "payment_verification_failed",
      `Facilitator verify failed: ${err?.message || "network error"}`
    );
  }

  if (!verify.ok || !verify.json || verify.json.isValid !== true) {
    const reason =
      verify.json?.invalidReason ||
      verify.json?.error ||
      `Facilitator verify returned HTTP ${verify.status}`;
    return errorResponse(
      402,
      "payment_verification_failed",
      `Payment verification failed: ${reason}`,
      { invalidReason: reason }
    );
  }

  let settle;
  try {
    settle = await x402FetchJson(
      globalThis.fetch,
      `${facilitator}/settle`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": USER_AGENT
        },
        body: JSON.stringify({
          x402Version: version,
          paymentPayload,
          paymentRequirements
        })
      },
      12000
    );
  } catch (err) {
    return errorResponse(
      402,
      "payment_settlement_failed",
      `Facilitator settle failed: ${err?.message || "network error"}`
    );
  }

  const rawTxHash = String(settle.json?.transaction || settle.json?.txHash || "").trim();
  if (!settle.ok || !settle.json || settle.json.success !== true || !rawTxHash) {
    const reason =
      settle.json?.errorReason ||
      settle.json?.error ||
      (!rawTxHash
        ? "missing_settlement_tx_hash"
        : `Facilitator settle returned HTTP ${settle.status}`);
    return errorResponse(
      402,
      "payment_settlement_failed",
      `Payment settlement failed: ${reason}`,
      { settlementFailure: reason }
    );
  }

  const normalizedTxHash = chain === "base" ? rawTxHash.toLowerCase() : rawTxHash;
  const txKey = `x402:tx:${chain}:${normalizedTxHash}`;
  try {
    if (await x402ReplaySeen(env, txKey)) {
      return errorResponse(
        409,
        "tx_already_used",
        "This settled transaction has already been redeemed."
      );
    }
  } catch {
    return errorResponse(
      503,
      "replay_check_unavailable",
      "Could not verify payment replay state. Try again in a moment."
    );
  }

  await x402ReplayRecord(env, sigKey);
  await x402ReplayRecord(env, txKey);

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

  const sp = reqUrl.searchParams;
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
  const minNetApr = sp.get("minNetApr");
  const symbol = sp.get("symbol") || "";
  const pool = dexOnly ? snapshot.dexOpportunities : snapshot.opportunities;
  const filtered = filterOpportunities(pool, { minOiUsd, minApr, minNetApr, symbol });
  const limit = intParam(sp.get("limit"), 100, 1, 100);
  const slice = filtered.slice(0, limit).map((o) => publicOpportunity(o, { pro: true }));

  const receiptNetwork =
    chain === "base"
      ? (version === 1 ? X402_BASE_NETWORK_V1 : X402_BASE_NETWORK_V2)
      : (version === 1 ? X402_SOL_NETWORK_V1 : X402_SOL_NETWORK_V2);
  const settledAt = new Date().toISOString();
  const receipt = {
    success: true,
    x402Version: version,
    network: receiptNetwork,
    transaction: normalizedTxHash,
    payer: settle.json.payer || paymentPayload?.payload?.payer || null,
    amount: X402_PRICE_ATOMIC,
    asset: chain === "base" ? USDC_BASE : USDC_SOL,
    payTo: chain === "base" ? PAY_BASE : PAY_SOL,
    settledAt
  };
  const receiptHeader = x402Base64Json(receipt);
  const responseHeaders = {
    "PAYMENT-RESPONSE": receiptHeader,
    "cache-control": "no-store"
  };
  if (version === 1 || legacyHeader) {
    responseHeaders["X-PAYMENT-RESPONSE"] = receiptHeader;
  }

  return jsonResponse(
    {
      ok: true,
      service: SERVICE,
      version: VERSION,
      tier: "pro",
      paymentMethod: "x402",
      fetchedAt: snapshot.fetchedAt,
      activeVenues: snapshot.activeVenues,
      venueHealth: snapshot.venueHealth,
      stats: snapshot.stats,
      feeModel: snapshot.feeModel,
      filters: {
        dexOnly,
        minOiUsd,
        minApr,
        ...(minNetApr !== null && minNetApr !== "" ? { minNetApr: Number(minNetApr) } : {}),
        ...(symbol ? { symbol: symbol.toUpperCase() } : {})
      },
      totalMatched: filtered.length,
      count: slice.length,
      opportunities: slice,
      dexOpportunities: snapshot.dexOpportunities.map((o) => publicOpportunity(o, { pro: true })),
      coins: snapshot.coins,
      payment: {
        method: "x402",
        x402Version: version,
        chain,
        network: receiptNetwork,
        txHash: normalizedTxHash,
        payer: receipt.payer,
        amountAtomic: X402_PRICE_ATOMIC,
        amountUsdc: X402_PRICE_USD,
        asset: receipt.asset,
        payTo: receipt.payTo,
        settledAt
      }
    },
    200,
    responseHeaders
  );
}

/* ------------------------------------------------------------------ */
/* Streamable HTTP MCP 2025-03-26 Server (3 Tools)                     */
/* ------------------------------------------------------------------ */

const MCP_TOOLS = [
  {
    name: "get_top_funding_arbs",
    description:
      "FREE: Returns the top cross-venue perp funding rate arbitrage spreads (up to 12) across Hyperliquid, Polymarket Perps, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io with annualized gross/net APR and Hyperliquid open interest.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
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
          description: "If true, compute pure DEX-to-DEX spreads across Hyperliquid, Polymarket Perps, Lighter, dYdX v4, and Aster DEX only."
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
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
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
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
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
  },
  {
    name: "get_polymarket_perps_funding",
    description:
      "FREE: Returns live 1-hour funding rates, annualized APR %, open interest USD, and long/short trader counts across all 89 Polymarket Perps markets (Pre-IPO AI like OPENAI/DATABRICKS, H100/B200 GPU compute, Equities, Commodities, Indices, and Crypto).",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true
    },
    inputSchema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          enum: ["all", "pre_ipo", "commodity", "equity", "index", "crypto", "gpu"],
          description: "Optional market category filter (default all)."
        },
        sort: {
          type: "string",
          enum: ["apr", "oi", "rate"],
          description: "Sort order: apr (by |fundingAprPct|, default), oi (by oiUsd), or rate (signed fundingAprPct)."
        },
        symbol: {
          type: "string",
          description: "Optional symbol substring filter (e.g. OPENAI, H100, BTC, NVDA)."
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Maximum markets to return (1–100, default 25)."
        }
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

async function mcpHandleInBandX402(id, params, args, request, env, path, handler, queryKeys) {
  const metaPayment = params?._meta && typeof params._meta === "object" ? params._meta["x402/payment"] : undefined;
  const hdrSig = request.headers.get("PAYMENT-SIGNATURE");
  const hdrLegacy = request.headers.get("X-PAYMENT");
  if (metaPayment === undefined && !hdrSig && !hdrLegacy && args?.payWithX402 !== true) return null;
  const u = new URL(request.url);
  u.pathname = path;
  u.search = "";
  for (const k of queryKeys) {
    if (args[k] !== undefined && args[k] !== null && args[k] !== "") u.searchParams.set(k, String(args[k]));
  }
  const synthHeaders = new Headers({ Accept: "application/json" });
  if (metaPayment !== undefined && metaPayment !== null) {
    if (typeof metaPayment === "string" && metaPayment.trim()) synthHeaders.set("PAYMENT-SIGNATURE", metaPayment.trim());
    else if (typeof metaPayment === "object" && !Array.isArray(metaPayment)) synthHeaders.set("PAYMENT-SIGNATURE", x402Base64Json(metaPayment));
    else synthHeaders.set("PAYMENT-SIGNATURE", "invalid");
  } else if (hdrSig) {
    synthHeaders.set("PAYMENT-SIGNATURE", hdrSig);
  } else if (hdrLegacy) {
    synthHeaders.set("X-PAYMENT", hdrLegacy);
  }
  const res = await handler(new Request(u.toString(), { method: "GET", headers: synthHeaders }), env);
  let data = {};
  try { data = await res.json(); } catch { data = { ok: false, error: "invalid_x402_response" }; }
  if (res.status >= 200 && res.status < 300) {
    const out = mcpToolResult(data, false);
    const pr = res.headers.get("PAYMENT-RESPONSE") || res.headers.get("X-PAYMENT-RESPONSE");
    if (pr) {
      try { out._meta = { "x402/payment-response": x402DecodeJsonBase64(pr) }; } catch { out._meta = { "x402/payment-response": { raw: pr } }; }
    }
    return mcpOk(id, out);
  }
  const errOut = mcpToolResult(data, true);
  if (res.status === 402) errOut._meta = { "x402/error": data };
  return mcpOk(id, errOut);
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
        "FundingRadar exposes live cross-venue perp funding rate arbitrage spreads across Hyperliquid, Polymarket Perps, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io. Use get_top_funding_arbs, get_symbol_funding_rates, and get_polymarket_perps_funding for free, or get_pro_funding_arbs with a FundingRadar Pro key."
    });
  }
  if (method === "ping") return mcpOk(id, {});
  if (method === "tools/list") return mcpOk(id, { tools: MCP_TOOLS });

  if (method === "tools/call") {
    const rawName = params?.name;
    const name =
      rawName === "funding_get_rates"
        ? "get_symbol_funding_rates"
        : rawName === "funding_polymarket_perps"
          ? "get_polymarket_perps_funding"
          : rawName;
    const args = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
    if (
      name !== "get_top_funding_arbs" &&
      name !== "get_symbol_funding_rates" &&
      name !== "get_pro_funding_arbs" &&
      name !== "get_polymarket_perps_funding"
    ) {
      return mcpErr(id, -32602, `Unknown tool: ${String(rawName)}`);
    }

    if (name === "get_polymarket_perps_funding") {
      let pm;
      try {
        pm = await getPolymarketPerpsData(env);
      } catch {
        return mcpErr(id, -32603, "Polymarket Perps funding data is temporarily unavailable.");
      }
      const category = String(args.category || "all").trim().toLowerCase();
      const sort = String(args.sort || "apr").trim().toLowerCase();
      const symbol = args.symbol ? String(args.symbol) : "";
      const limit = intParam(args.limit, 25, 1, 100);
      const markets = filterPolymarketPerps(pm.markets, { category, sort, symbol, limit });
      return mcpOk(
        id,
        mcpToolResult({
          ok: true,
          tier: "free",
          venue: pm.venue,
          venueLabel: pm.venueLabel,
          isDex: true,
          fundingInterval: pm.fundingInterval,
          fetchedAt: pm.fetchedAt,
          totalMarkets: pm.totalMarkets,
          count: markets.length,
          category,
          sort,
          stats: pm.stats,
          markets
        })
      );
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
      const x402Out = await mcpHandleInBandX402(
        id, params, args, request, env, X402_RESOURCE_PATH, handleX402Funding,
        ["dexOnly", "minOiUsd", "minApr", "limit"]
      );
      if (x402Out) return x402Out;
      return mcpErr(
        id,
        -32001,
        "A FundingRadar Pro key is required (Authorization: Bearer funding_... or arguments.apiKey), OR pay $0.01 USDC per call natively in-band via params._meta['x402/payment'] (call with payWithX402: true for the x402 v2 challenge)."
      );
    }
    const keySecret = getApiKeySecret(env);
    if (!keySecret) {
      return mcpErr(id, -32603, "Pro auth is not configured on this deployment.");
    }
    const verified = await verifyKey(token, keySecret);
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

async function isRootJsonRpcPost(request) {
  const ct = (request.headers.get("content-type") || "").toLowerCase();
  if (ct.includes("application/json")) return true;
  try {
    const raw = (await request.clone().text()).trim();
    return (raw.startsWith("{") || raw.startsWith("[")) && raw.includes('"jsonrpc"');
  } catch {
    return false;
  }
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
      "Cross-venue perpetual futures funding rate & basis arbitrage radar across Hyperliquid, Polymarket Perps, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io. Zero KYC, self-serve Base/Solana USDC Pro passes ($9/7d, $25/30d), real-time Discord/Telegram alerts, and free MCP server.",
    contact: { name: "FundingRadar", email: "tonicaeleana20071994@outlook.com", url: BASE_URL }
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
    "/api/polymarket-perps": {
      get: {
        summary: "All 89 Polymarket Perps instruments joined with live 1h funding rates, APR %, OI USD, and L/S trader counts",
        parameters: [
          { name: "category", in: "query", schema: { type: "string", enum: ["all", "pre_ipo", "commodity", "equity", "index", "crypto", "gpu"], default: "all" } },
          { name: "sort", in: "query", schema: { type: "string", enum: ["apr", "oi", "rate"], default: "apr" } },
          { name: "symbol", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", maximum: 200, default: 100 } }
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
    "/api/checkout": {
      post: {
        summary: "Create a stateless HMAC-signed checkout token with an exact 6-decimal USDC amount ($9/7d pass7 or $25/30d pro30; 30-min TTL; 0 KV writes)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["chain"],
                properties: {
                  chain: { type: "string", enum: ["base", "solana"] },
                  plan: { type: "string", enum: ["pass7", "pro30"], default: "pass7" },
                  payerAddress: { type: "string", description: "Optional Base 0x address or Solana base58 address to bind this checkout" }
                }
              }
            }
          }
        }
      }
    },
    "/api/activate": {
      post: {
        summary: "Verify exact on-chain Base or Solana USDC payment matching a signed checkoutToken and mint a single-use stateless Pro key",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["checkoutToken", "txHash"],
                properties: {
                  checkoutToken: { type: "string" },
                  txHash: { type: "string" },
                  chain: { type: "string", enum: ["base", "solana"] }
                }
              }
            }
          }
        }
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
    "/api/x402/funding": {
      get: {
        summary: "x402 pay-per-call full Pro-tier 7-venue perpetual funding rate & basis arbitrage dataset ($0.01 USDC)",
        description:
          "Returns HTTP 402 + base64 PAYMENT-REQUIRED when called without PAYMENT-SIGNATURE (or legacy X-PAYMENT). Retry with a PayAI-verified and settled Base (eip155:8453) or Solana USDC payment to receive full cross-venue net APR spreads and per-venue funding matrices plus a PAYMENT-RESPONSE receipt header.",
        parameters: [
          { name: "minOiUsd", in: "query", schema: { type: "number", default: 500000 } },
          { name: "minApr", in: "query", schema: { type: "number", default: 0 } },
          { name: "dexOnly", in: "query", schema: { type: "boolean", default: false } },
          { name: "symbol", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", maximum: 100 } }
        ],
        responses: {
          "200": { description: "Full Pro funding arbitrage dataset + PAYMENT-RESPONSE header" },
          "402": { description: "x402 v2/v1 Payment Required challenge ($0.01 USDC on Base or Solana)" }
        }
      }
    },
    "/mcp": {
      post: { summary: "Streamable HTTP MCP 2025-03-26 JSON-RPC endpoint (4 tools including get_polymarket_perps_funding)" }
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
- DEX: Hyperliquid (1h), Polymarket Perps (1h, 89 markets incl. Pre-IPO AI / GPU / Equities / Crypto), Lighter (8h normalized), dYdX v4 (1h), Aster DEX (exact interval)
- CEX: Binance (4h/8h via HL/Lighter oracles), Bybit (4h/8h via HL/Lighter oracles), Bitget (exact interval), Gate.io (exact interval)

## Endpoints
- GET ${BASE_URL}/ — Live dark quant dashboard
- GET ${BASE_URL}/polymarket-perps-funding — Live server-rendered Polymarket Perps funding rates & OI page (89 markets)
- GET ${BASE_URL}/funding/{symbol} — Live server-rendered cross-venue funding & carry arbitrage page for any symbol (e.g. /funding/BTC, /funding/ETH, /funding/SOL, /funding/OPENAI, /funding/H100, /funding/NVDA)
- GET ${BASE_URL}/api/health — Service health, venues, storage, alerts config
- GET ${BASE_URL}/api/opportunities — Free top-12 spreads (supports minOiUsd, minApr, dexOnly, symbol)
- GET ${BASE_URL}/api/polymarket-perps — All 89 Polymarket Perps markets with 1h funding rate, APR %, OI USD, L/S counts (supports category, sort, symbol, limit)
- GET ${BASE_URL}/api/pro/opportunities — Pro top-100 spreads + full ratesByVenue + ?format=csv (Bearer funding_...)
- POST ${BASE_URL}/api/checkout — Step 1: Create stateless HMAC-signed checkout intent with exact 6-decimal USDC amount ($9/7d pass7, $25/30d pro30; optional payerAddress; 30-min TTL; 0 KV writes)
- POST ${BASE_URL}/api/activate — Step 2: Verify exact on-chain Base/Solana USDC transfer matching { checkoutToken, txHash } and mint stateless Pro key (strict single-use replay protection; zero KYC)
- GET/POST/DELETE ${BASE_URL}/api/pro/alerts — Pro Discord Webhook & Telegram push alerts (5-min cron, 6h dedup)
- POST ${BASE_URL}/api/pro/alerts/test — Send live test alert
- POST ${BASE_URL}/mcp — Free Streamable HTTP MCP 2025-03-26 server

## MCP Tools (${BASE_URL}/mcp)
1. get_top_funding_arbs (FREE) — Top 12 spreads with gross/net APR and Hyperliquid OI
2. get_symbol_funding_rates (FREE) — Per-venue live funding APR matrix for any symbol
3. get_pro_funding_arbs (PRO) — Top 100 spreads with full venue matrix & custom filters
4. get_polymarket_perps_funding (FREE) — All 89 Polymarket Perps markets (Pre-IPO AI, GPU compute, Equities, Crypto) with 1h rate, APR %, OI USD, L/S counts

## USDC Payment Addresses (Zero KYC)
- Base USDC (${USDC_BASE}): ${PAY_BASE}
- Solana USDC (${USDC_SOL}): ${PAY_SOL}
- Pricing: $9 USDC (+ micro-USDC checkout suffix) = 7-Day Pass (pass7) | $25 USDC (+ micro-USDC checkout suffix) = 30-Day Pro Pass (pro30)
`;

const ROBOTS_TXT = `User-agent: *
Allow: /
Sitemap: ${BASE_URL}/sitemap.xml
`;

const SITEMAP_XML = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${BASE_URL}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>
  <url><loc>${BASE_URL}/polymarket-perps-funding</loc><changefreq>hourly</changefreq><priority>0.9</priority></url>
  ${CURATED_FUNDING_SYMBOLS.map((sym) => `<url><loc>${BASE_URL}/funding/${sym}</loc><changefreq>hourly</changefreq><priority>0.8</priority></url>`).join("\n  ")}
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

const FAVICON_SVG = FAVICON_SVG_SOURCE;

/* ------------------------------------------------------------------ */
/* Live RSS 2.0 (/feed.xml) & JSON Feed 1.1 (/feed.json)              */
/* ------------------------------------------------------------------ */

function toSafeFeedDate(value, fallbackMs = Date.now()) {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    if (Number.isFinite(d.getTime())) return d;
  }
  if (typeof value === "string" && value.trim()) {
    const n = Number(value);
    if (Number.isFinite(n) && n > 0) {
      const ms = n < 1e12 ? n * 1000 : n;
      const d = new Date(ms);
      if (Number.isFinite(d.getTime())) return d;
    }
    const d = new Date(value);
    if (Number.isFinite(d.getTime())) return d;
  }
  return new Date(fallbackMs);
}

function formatFeedUsdPrice(price) {
  const n = Number(price);
  if (!Number.isFinite(n) || n <= 0) return "$0";
  if (n >= 1000) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(4)}`;
}

export async function buildFundingFeedItems(env = {}, baseUrl = BASE_URL, { maxItems = 25 } = {}) {
  const base = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  const nowMs = Date.now();
  let snapshot = null;
  let pmData = null;

  try {
    snapshot = await getSnapshot(env);
    pmData = snapshot?.polymarketPerps || null;
  } catch {
    try {
      pmData = await loadPolymarketPerps(env);
    } catch {
      pmData = null;
    }
  }

  const cap = Math.max(1, Math.min(25, Number(maxItems) || 25));
  const oppItems = [];
  const rawOpps = Array.isArray(snapshot?.opportunities) ? snapshot.opportunities : [];
  const liquidOpps = filterOpportunities(rawOpps, { minOiUsd: 500_000 });
  const orderedOpps = [];
  const seenOppIds = new Set();
  for (const opp of [...liquidOpps, ...rawOpps]) {
    if (!opp || !opp.symbol) continue;
    const key = String(opp.id || `${opp.symbol}:${opp.shortVenue}:${opp.longVenue}`);
    if (seenOppIds.has(key)) continue;
    seenOppIds.add(key);
    orderedOpps.push(opp);
  }

  const snapDate = toSafeFeedDate(snapshot?.fetchedAt, nowMs);
  for (const opp of orderedOpps) {
    const sym = String(opp.symbol).toUpperCase();
    const url = `${base}/funding/${encodeURIComponent(sym)}`;
    const gross = Number(opp.grossSpreadApr || 0).toFixed(1);
    const net = Number(opp.netSpreadApr || 0).toFixed(1);
    const shortLabel = String(opp.shortVenueLabel || opp.shortVenue || "Short");
    const longLabel = String(opp.longVenueLabel || opp.longVenue || "Long");
    const shortApr = `${Number(opp.shortApr || 0) >= 0 ? "+" : ""}${Number(opp.shortApr || 0).toFixed(1)}%`;
    const longApr = `${Number(opp.longApr || 0) >= 0 ? "+" : ""}${Number(opp.longApr || 0).toFixed(1)}%`;
    const oi = formatUsd(Number(opp.hlOpenInterestUsd || opp.totalOpenInterestUsd || 0));
    const score = Number(opp.arbScore || 0);
    const venuesCount = Number(opp.venuesCount || 2);
    const isPmLeg = opp.shortVenue === "polymarket_perps" || opp.longVenue === "polymarket_perps";
    const sharpCta = isPmLeg
      ? `https://sharp.monis.dpdns.org/perps/${encodeURIComponent(`${sym}-USD`)}`
      : "https://sharp.monis.dpdns.org/perps";
    oppItems.push({
      id: `funding-radar:opp:${String(opp.id || `${sym}:${opp.shortVenue}:${opp.longVenue}`)}`,
      url,
      symbol: sym,
      title: `[${sym}] ${gross}% Gross / ${net}% Net 7d APR — Short ${shortLabel} vs Long ${longLabel} (Score ${score})`,
      content_text: `Live Cross-Venue Perp Funding Arbitrage on ${sym}: Short ${shortLabel} (${shortApr} APR) vs Long ${longLabel} (${longApr} APR). Gross ${gross}% APR, 7d fee-adjusted net ${net}% APR, OI ${oi} across ${venuesCount} venues. Compare Polymarket Perps on Sharp (${sharpCta}) or bridge USDC cross-chain via AgentRoute (https://route.monis.dpdns.org).`,
      date_published: snapDate.toISOString(),
      pubDate: snapDate.toUTCString(),
      category: "Funding Arbitrage",
      tags: [
        "perps",
        "funding-arbitrage",
        sym.toLowerCase(),
        String(opp.shortVenue || "").toLowerCase(),
        String(opp.longVenue || "").toLowerCase()
      ].filter(Boolean)
    });
  }

  const pmItems = [];
  const pmMarkets = Array.isArray(pmData?.markets) ? pmData.markets : [];
  const sortedPm = [...pmMarkets].sort(
    (a, b) =>
      Math.abs(Number(b?.fundingAprPct || 0)) - Math.abs(Number(a?.fundingAprPct || 0)) ||
      Number(b?.oiUsd || 0) - Number(a?.oiUsd || 0)
  );
  for (const m of sortedPm) {
    if (!m || !m.symbol) continue;
    const polySym = String(m.symbol).toUpperCase();
    const routeSym = String(m.baseAsset || polySym.replace(/-USD$/, "") || polySym).toUpperCase();
    const url = `${base}/funding/${encodeURIComponent(routeSym)}`;
    const sharpUrl = `https://sharp.monis.dpdns.org/perps/${encodeURIComponent(polySym)}`;
    const apr = Number(m.fundingAprPct || 0);
    const aprStr = `${apr >= 0 ? "+" : ""}${apr.toFixed(1)}%`;
    const rate1h = `${Number(m.fundingRate1h || 0) >= 0 ? "+" : ""}${(Number(m.fundingRate1h || 0) * 100).toFixed(4)}%`;
    const cat = String(m.category || "other").toLowerCase();
    const date = toSafeFeedDate(m.timestamp || pmData?.fetchedAt || snapshot?.fetchedAt, nowMs);
    pmItems.push({
      id: `funding-radar:pm:${polySym}`,
      url,
      symbol: routeSym,
      title: `[POLYMARKET PERPS ${polySym}] ${aprStr} APR Funding | Mark ${formatFeedUsdPrice(m.markPrice)} | OI ${formatUsd(m.oiUsd)}`,
      content_text: `Polymarket Perps (${cat}) live 1h funding ${rate1h} (${aprStr} APR), Open Interest ${formatUsd(m.oiUsd)}, Longs ${Number(m.longCount || 0)} / Shorts ${Number(m.shortCount || 0)}. Trade on Sharp Perps (${sharpUrl}) or bridge USDC cross-chain via AgentRoute (https://route.monis.dpdns.org).`,
      date_published: date.toISOString(),
      pubDate: date.toUTCString(),
      category: "Polymarket Perps",
      tags: ["polymarket-perps", "funding-arbitrage", cat, routeSym.toLowerCase()]
    });
  }

  const selected = [];
  const seenIds = new Set();
  const seenPmSyms = new Set();
  const pushBatch = (list, limit, skipExistingSym = false) => {
    let added = 0;
    for (const item of list) {
      if (selected.length >= cap || added >= limit) break;
      if (seenIds.has(item.id)) continue;
      if (skipExistingSym && item.symbol && seenPmSyms.has(item.symbol)) continue;
      seenIds.add(item.id);
      if (item.symbol) seenPmSyms.add(item.symbol);
      selected.push(item);
      added += 1;
    }
  };

  // Top 20 cross-venue arbitrage spreads + up to 5 featured Polymarket Perps contracts, topped up to 25
  pushBatch(oppItems, 20, false);
  pushBatch(pmItems, 5, true);
  pushBatch(oppItems, cap, false);
  pushBatch(pmItems, cap, false);

  if (selected.length === 0) {
    const fallbackDate = new Date(nowMs);
    selected.push({
      id: "funding-radar:status:live-feed",
      url: `${base}/polymarket-perps-funding`,
      title: "FundingRadar — Live 8-Venue Perps Funding Arbitrage Spreads",
      content_text: `Real-time cross-venue perpetual funding arbitrage across Polymarket Perps, Hyperliquid, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io. Trade on Sharp Perps (https://sharp.monis.dpdns.org/perps) or bridge USDC via AgentRoute (https://route.monis.dpdns.org).`,
      date_published: fallbackDate.toISOString(),
      pubDate: fallbackDate.toUTCString(),
      category: "FundingRadar Status",
      tags: ["perps", "funding-arbitrage", "polymarket-perps"]
    });
  }

  return {
    items: selected,
    buildDate: new Date(nowMs)
  };
}

export function renderFundingRssXml(items, baseUrl = BASE_URL, buildDate = new Date()) {
  const base = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  const list = Array.isArray(items) ? items : [];
  const safeBuildDate = toSafeFeedDate(buildDate, Date.now()).toUTCString();
  const itemXml = list
    .map((item) => {
      const cat = item.category ? `\n      <category>${escXml(item.category)}</category>` : "";
      return `    <item>
      <title>${escXml(item.title)}</title>
      <link>${escXml(item.url)}</link>
      <guid isPermaLink="false">${escXml(item.id)}</guid>
      <pubDate>${escXml(item.pubDate || toSafeFeedDate(item.date_published, Date.now()).toUTCString())}</pubDate>${cat}
      <description>${escXml(item.content_text)}</description>
    </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escXml("FundingRadar — Live Cross-Venue Perp Funding Arbitrage Feed")}</title>
    <link>${escXml(`${base}/`)}</link>
    <description>${escXml("Top live cross-venue perpetual funding rate arbitrage spreads across Polymarket Perps, Hyperliquid, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io, with Sharp Perps & AgentRoute bridge links.")}</description>
    <language>en-us</language>
    <lastBuildDate>${escXml(safeBuildDate)}</lastBuildDate>
    <atom:link href="${escXml(`${base}/feed.xml`)}" rel="self" type="application/rss+xml"/>
${itemXml}
  </channel>
</rss>
`;
}

export function renderFundingJsonFeed(items, baseUrl = BASE_URL) {
  const base = String(baseUrl || BASE_URL).replace(/\/+$/, "");
  const list = Array.isArray(items) ? items : [];
  return {
    version: "https://jsonfeed.org/version/1.1",
    title: "FundingRadar — Live Cross-Venue Perp Funding Arbitrage Feed",
    home_page_url: `${base}/`,
    feed_url: `${base}/feed.json`,
    description:
      "Top live cross-venue perpetual funding rate arbitrage spreads across Polymarket Perps, Hyperliquid, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io, with Sharp Perps & AgentRoute bridge links.",
    language: "en-US",
    items: list.map((item) => ({
      id: String(item.id || ""),
      url: String(item.url || `${base}/`),
      title: String(item.title || ""),
      content_text: String(item.content_text || ""),
      date_published: String(item.date_published || new Date().toISOString()),
      tags: Array.isArray(item.tags) ? item.tags.map((t) => String(t)) : []
    }))
  };
}

/* ------------------------------------------------------------------ */
/* Worker Fetch Router                                                 */
/* ------------------------------------------------------------------ */

const PAGE_HTML = "<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n  <title>FundingRadar — Cross-Venue Perp Funding & Basis Arbitrage Radar</title>\n  <meta name=\"description\" content=\"Real-time cross-venue perpetual futures funding rate arbitrage scanner across Hyperliquid, Polymarket Perps (89 markets), Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io. Free live spreads & MCP server; $9/$25 Base/Solana USDC Pro desk & Discord/Telegram push alerts.\">\n  <meta name=\"theme-color\" content=\"#07090b\">\n  <link rel=\"canonical\" href=\"https://funding.monis.dpdns.org/\">\n  <meta property=\"og:title\" content=\"FundingRadar — Cross-Venue Perp Funding Arbitrage Radar\">\n  <meta property=\"og:description\" content=\"Live annualized funding rate spreads across 8+ live perp venues including Polymarket Perps (Pre-IPO AI, H100 GPU, Equities, Crypto), DEX-only mode, fee-adjusted net APR, free MCP server, and 5-minute Discord/Telegram alerts.\">\n  <meta property=\"og:type\" content=\"website\">\n  <meta property=\"og:url\" content=\"https://funding.monis.dpdns.org/\">\n  <meta property=\"og:image\" content=\"https://funding.monis.dpdns.org/og/default.svg\">\n  <meta property=\"og:image:width\" content=\"1200\">\n  <meta property=\"og:image:height\" content=\"630\">\n  <meta name=\"twitter:card\" content=\"summary_large_image\">\n  <meta name=\"twitter:title\" content=\"FundingRadar — Cross-Venue Perp Funding Arbitrage Radar\">\n  <meta name=\"twitter:description\" content=\"Live annualized funding rate spreads across 8+ live perp venues including Polymarket Perps (Pre-IPO AI, H100 GPU, Equities, Crypto), DEX-only mode, fee-adjusted net APR, free MCP server, and 5-minute Discord/Telegram alerts.\">\n  <meta name=\"twitter:image\" content=\"https://funding.monis.dpdns.org/og/default.svg\">\n  <link rel=\"icon\" href=\"/favicon.svg\" type=\"image/svg+xml\">\n  <link rel=\"alternate\" type=\"application/rss+xml\" title=\"FundingRadar Live Perp Funding Arbitrage Feed (RSS)\" href=\"https://funding.monis.dpdns.org/feed.xml\">\n  <link rel=\"alternate\" type=\"application/feed+json\" title=\"FundingRadar Live Perp Funding Arbitrage Feed (JSON)\" href=\"https://funding.monis.dpdns.org/feed.json\">\n  <style>\n    :root{\n      --bg:#07090b;\n      --panel:#0d1014;\n      --panel-2:#12171e;\n      --panel-3:#161c24;\n      --line:#1f2732;\n      --line-soft:rgba(255,255,255,.07);\n      --text:#edeae0;\n      --muted:#8d97a6;\n      --muted-2:#626c7a;\n      --emerald:#34d399;\n      --emerald-dim:rgba(52,211,153,.12);\n      --amber:#f59e0b;\n      --amber-dim:rgba(245,158,11,.12);\n      --rose:#fb7185;\n      --rose-dim:rgba(251,113,133,.12);\n      --serif:\"Iowan Old Style\",\"Palatino Linotype\",\"Book Antiqua\",Palatino,Georgia,serif;\n      --mono:\"SFMono-Regular\",ui-monospace,Menlo,Consolas,monospace;\n      --sans:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;\n    }\n    *{box-sizing:border-box}\n    [hidden]{display:none!important}\n    html{scroll-behavior:smooth;overflow-x:hidden}\n    body{\n      margin:0;\n      min-height:100vh;\n      overflow-x:hidden;\n      color:var(--text);\n      background:\n        radial-gradient(1080px 540px at 6% -10%,rgba(52,211,153,.09),transparent 60%),\n        radial-gradient(880px 480px at 94% -4%,rgba(245,158,11,.065),transparent 58%),\n        var(--bg);\n      font-family:var(--sans);\n      -webkit-font-smoothing:antialiased;\n      text-rendering:optimizeLegibility;\n    }\n    a{color:inherit}\n    button,input,select{font:inherit}\n    button{cursor:pointer}\n    ::selection{background:var(--emerald);color:#06120e}\n    .wrap{max-width:1280px;margin:0 auto;padding:0 24px}\n\n    /* Topbar */\n    .topbar{\n      position:sticky;top:0;z-index:50;\n      display:flex;align-items:center;justify-content:space-between;gap:14px;\n      padding:14px 24px;\n      border-bottom:1px solid var(--line-soft);\n      background:rgba(7,9,11,.84);\n      backdrop-filter:blur(16px);\n    }\n    .brand{\n      display:flex;align-items:center;gap:10px;text-decoration:none;\n      font-family:var(--mono);font-size:12px;letter-spacing:.2em;font-weight:700;\n      white-space:nowrap;\n    }\n    .brand-mark{\n      width:30px;height:30px;border-radius:8px;\n      background:var(--emerald);color:#06120e;\n      display:grid;place-items:center;\n      font-family:var(--serif);font-size:18px;font-weight:800;letter-spacing:0;\n      box-shadow:0 0 24px rgba(52,211,153,.24);\n      flex-shrink:0;\n    }\n    .nav{\n      display:flex;align-items:center;gap:22px;\n      font-family:var(--mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);\n    }\n    .nav a{text-decoration:none;transition:color .16s}\n    .nav a:hover{color:var(--emerald)}\n    .top-right{display:flex;align-items:center;gap:10px}\n    .live-pill{\n      display:inline-flex;align-items:center;gap:7px;\n      padding:6px 11px;border-radius:999px;\n      border:1px solid rgba(52,211,153,.28);background:rgba(52,211,153,.07);\n      color:var(--emerald);font-family:var(--mono);font-size:10px;letter-spacing:.12em;\n      white-space:nowrap;\n    }\n    .dot{width:6px;height:6px;border-radius:50%;background:var(--emerald);animation:pulse 2.2s infinite}\n    @keyframes pulse{\n      0%{box-shadow:0 0 0 0 rgba(52,211,153,.5)}\n      70%{box-shadow:0 0 0 7px rgba(52,211,153,0)}\n      100%{box-shadow:0 0 0 0 rgba(52,211,153,0)}\n    }\n    .pro-chip{\n      display:none;padding:6px 10px;border-radius:999px;\n      background:var(--emerald);color:#06120e;\n      font-family:var(--mono);font-size:10px;font-weight:800;letter-spacing:.12em;\n    }\n    .pro-chip.on{display:inline-flex}\n\n    /* Hero */\n    .hero{padding:64px 0 32px}\n    .eyebrow{\n      font-family:var(--mono);font-size:10px;letter-spacing:.22em;text-transform:uppercase;\n      color:var(--muted);margin-bottom:18px;\n    }\n    h1{\n      font-family:var(--serif);font-weight:400;\n      font-size:clamp(40px,6.4vw,80px);\n      line-height:.98;letter-spacing:-.042em;margin:0;max-width:920px;\n    }\n    h1 em{font-style:italic;color:var(--emerald)}\n    .lede{max-width:660px;margin:20px 0 0;color:#b4b8be;font-size:15.5px;line-height:1.65}\n    .lede strong{color:var(--text);font-weight:600}\n    .hero-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:26px}\n    .btn{\n      display:inline-flex;align-items:center;justify-content:center;gap:8px;\n      min-height:42px;padding:0 16px;border-radius:9px;\n      text-decoration:none;font-family:var(--mono);font-size:11px;letter-spacing:.08em;\n      transition:transform .16s,border-color .16s,background .16s,color .16s;\n      white-space:nowrap;\n    }\n    .btn:hover{transform:translateY(-1px)}\n    .btn.primary{background:var(--emerald);border:1px solid var(--emerald);color:#06120e;font-weight:800}\n    .btn.ghost{background:rgba(255,255,255,.025);border:1px solid var(--line);color:var(--text)}\n    .btn.ghost:hover{border-color:#364252}\n    .btn.sm{min-height:34px;padding:0 12px;font-size:10px}\n    .btn.danger{background:transparent;border:1px solid rgba(251,113,133,.35);color:var(--rose)}\n    .btn:disabled{opacity:.55;cursor:wait;transform:none}\n\n    /* KPI Ticker */\n    .ticker-inner{\n      display:grid;grid-template-columns:repeat(4,1fr);\n      border-top:1px solid var(--line);border-bottom:1px solid var(--line);\n      background:rgba(13,16,20,.65);\n    }\n    .tick{padding:16px 18px;border-right:1px solid var(--line);min-width:0}\n    .tick:last-child{border-right:0}\n    .tick b{\n      display:block;font-family:var(--serif);font-size:28px;font-weight:400;line-height:1.1;\n      font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;\n    }\n    .tick b.green{color:var(--emerald)}\n    .tick span{\n      display:block;margin-top:5px;\n      font-family:var(--mono);font-size:9px;letter-spacing:.15em;text-transform:uppercase;color:var(--muted);\n    }\n\n    /* Venue Strip */\n    .venue-strip{\n      display:flex;flex-wrap:wrap;align-items:center;gap:8px;\n      padding:16px 0 4px;\n    }\n    .venue-pill{\n      display:inline-flex;align-items:center;gap:6px;\n      padding:5px 10px;border-radius:999px;\n      border:1px solid var(--line);background:var(--panel);\n      font-family:var(--mono);font-size:10px;color:var(--muted);\n    }\n    .venue-pill.live{color:var(--text);border-color:rgba(52,211,153,.24)}\n    .v-dot{width:6px;height:6px;border-radius:50%;background:var(--muted-2)}\n    .venue-pill.live .v-dot{background:var(--emerald)}\n    .v-tag{\n      font-size:8.5px;padding:1px 5px;border-radius:4px;text-transform:uppercase;letter-spacing:.08em;\n      background:rgba(255,255,255,.06);color:var(--muted);\n    }\n    .venue-pill.dex .v-tag{background:var(--emerald-dim);color:var(--emerald)}\n\n    /* Main Layout */\n    .layout{\n      display:grid;grid-template-columns:minmax(0,1fr) 348px;gap:24px;\n      align-items:start;margin:24px auto 72px;\n    }\n    .panel{\n      background:var(--panel);border:1px solid var(--line);border-radius:14px;\n      overflow:hidden;\n    }\n\n    /* Controls Bar */\n    .controls{\n      display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;\n      padding:14px 16px;border-bottom:1px solid var(--line);background:var(--panel-2);\n    }\n    .ctrl-group{display:flex;flex-wrap:wrap;align-items:center;gap:6px}\n    .seg{\n      display:inline-flex;border:1px solid var(--line);border-radius:8px;\n      background:var(--bg);padding:2px;\n    }\n    .seg button{\n      border:0;background:transparent;color:var(--muted);\n      padding:6px 11px;border-radius:6px;\n      font-family:var(--mono);font-size:10px;letter-spacing:.08em;text-transform:uppercase;\n      transition:background .15s,color .15s;\n    }\n    .seg button.active{background:var(--emerald);color:#06120e;font-weight:800}\n    .chip-btn{\n      border:1px solid var(--line);background:var(--bg);color:var(--muted);\n      padding:6px 10px;border-radius:7px;\n      font-family:var(--mono);font-size:10px;letter-spacing:.06em;\n      transition:border-color .15s,color .15s,background .15s;\n    }\n    .chip-btn.active{border-color:var(--emerald);background:var(--emerald-dim);color:var(--emerald);font-weight:700}\n    .search-input{\n      width:146px;padding:7px 10px;border-radius:8px;\n      border:1px solid var(--line);background:var(--bg);color:var(--text);\n      font-family:var(--mono);font-size:11px;outline:none;\n    }\n    .search-input:focus{border-color:var(--emerald)}\n    .meta-bar{\n      display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;\n      padding:10px 16px;border-bottom:1px solid var(--line-soft);\n      font-family:var(--mono);font-size:10px;color:var(--muted);\n    }\n\n    /* Spread Matrix Table */\n    .table-wrap{width:100%;overflow-x:auto}\n    table.matrix{\n      width:100%;border-collapse:collapse;\n      font-variant-numeric:tabular-nums;\n    }\n    table.matrix th{\n      text-align:left;padding:11px 14px;\n      font-family:var(--mono);font-size:9.5px;letter-spacing:.12em;text-transform:uppercase;\n      color:var(--muted);border-bottom:1px solid var(--line);background:rgba(255,255,255,.015);\n      white-space:nowrap;\n    }\n    table.matrix th.num,table.matrix td.num{text-align:right}\n    table.matrix tbody tr.row-main{\n      border-bottom:1px solid var(--line-soft);\n      transition:background .12s;cursor:pointer;\n    }\n    table.matrix tbody tr.row-main:hover{background:rgba(52,211,153,.04)}\n    table.matrix td{padding:12px 14px;vertical-align:middle;font-size:13px}\n    .sym-cell{display:flex;flex-direction:column;gap:2px}\n    .sym-name{font-family:var(--mono);font-size:13.5px;font-weight:700;color:var(--text)}\n    .sym-sub{font-family:var(--mono);font-size:10px;color:var(--muted)}\n    .leg{display:flex;flex-direction:column;gap:2px}\n    .leg-venue{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600}\n    .leg-badge{\n      font-family:var(--mono);font-size:8.5px;padding:1px 5px;border-radius:4px;\n      text-transform:uppercase;letter-spacing:.06em;\n    }\n    .leg-badge.short{background:var(--emerald-dim);color:var(--emerald)}\n    .leg-badge.long{background:var(--amber-dim);color:var(--amber)}\n    .leg-apr{font-family:var(--mono);font-size:11px;color:var(--muted)}\n    .apr-pos{color:var(--emerald)}\n    .apr-neg{color:var(--rose)}\n    .spread-gross{font-family:var(--mono);font-size:14px;font-weight:700;color:var(--emerald)}\n    .spread-net{font-family:var(--mono);font-size:13px;font-weight:600}\n    .spread-net.neg{color:var(--rose)}\n    .spread-net.pos{color:var(--text)}\n    .sub-metric{display:block;font-family:var(--mono);font-size:9.5px;color:var(--muted);margin-top:2px}\n    .score-pill{\n      display:inline-flex;align-items:center;justify-content:center;min-width:34px;\n      padding:3px 7px;border-radius:6px;\n      font-family:var(--mono);font-size:11px;font-weight:700;\n      background:rgba(255,255,255,.06);color:var(--text);\n    }\n    .score-pill.hi{background:var(--emerald-dim);color:var(--emerald)}\n    .score-pill.mid{background:var(--amber-dim);color:var(--amber)}\n\n    /* Expandable Detail Row */\n    tr.row-detail td{\n      padding:0 14px 14px;border-bottom:1px solid var(--line);\n      background:rgba(22,28,36,.6);\n    }\n    .detail-box{padding-top:12px}\n    .detail-head{\n      display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;\n      font-family:var(--mono);font-size:10px;color:var(--muted);margin-bottom:10px;\n    }\n    .venue-grid{\n      display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:8px;\n    }\n    .v-card{\n      padding:9px 10px;border-radius:8px;border:1px solid var(--line);background:var(--panel);\n      font-family:var(--mono);\n    }\n    .v-card-top{display:flex;justify-content:space-between;align-items:center;font-size:10px;color:var(--muted)}\n    .v-card-apr{font-size:13px;font-weight:700;margin-top:4px}\n    .v-card-raw{font-size:9.5px;color:var(--muted-2);margin-top:2px}\n    .exec-strip{\n      display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;\n      padding:12px 14px;margin:0 0 18px;border-radius:12px;\n      border:1px solid var(--line);background:rgba(22,28,36,.78);\n    }\n    .exec-strip-label{\n      font-family:var(--mono);font-size:10px;letter-spacing:.14em;text-transform:uppercase;\n      color:var(--emerald);display:flex;align-items:center;gap:8px;\n    }\n    .exec-strip-links{display:flex;flex-wrap:wrap;gap:8px;align-items:center}\n    .exec-cli{\n      font-family:var(--mono);font-size:11px;color:var(--muted);\n      background:var(--bg);border:1px solid var(--line);border-radius:7px;\n      padding:5px 8px;cursor:pointer;\n    }\n    .exec-cli:hover{border-color:var(--emerald);color:var(--text)}\n    .row-exec-link{\n      display:inline-block;margin-top:4px;font-family:var(--mono);font-size:10px;\n      color:var(--emerald);text-decoration:none;border-bottom:1px dotted rgba(52,211,153,.45);\n    }\n    .row-exec-link:hover{color:var(--text);border-bottom-color:var(--emerald)}\n    .detail-exec{\n      display:flex;flex-wrap:wrap;align-items:center;gap:8px;\n      margin-top:12px;padding-top:10px;border-top:1px solid var(--line-soft);\n    }\n    .detail-exec-k{\n      font-family:var(--mono);font-size:10px;letter-spacing:.12em;text-transform:uppercase;\n      color:var(--muted);margin-right:4px;\n    }\n\n    /* Empty / Error State */\n    .state-box{\n      padding:42px 20px;text-align:center;color:var(--muted);\n      font-family:var(--mono);font-size:12px;\n    }\n    .state-box strong{display:block;color:var(--text);margin-bottom:6px;font-size:14px}\n\n    /* Main Panel View Tabs & Polymarket Perps */\n    .view-tabs{\n      display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;\n      padding:10px 14px;border-bottom:1px solid var(--line);background:rgba(13,16,20,.92);\n    }\n    .view-tab-group{display:flex;gap:6px;flex-wrap:wrap}\n    .view-tab{\n      padding:7px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel-2);\n      color:var(--muted);font-family:var(--mono);font-size:11px;font-weight:600;\n      transition:all .15s;\n    }\n    .view-tab:hover{color:var(--text);border-color:rgba(52,211,153,.4)}\n    .view-tab.active{\n      background:var(--emerald-dim);border-color:rgba(52,211,153,.45);color:var(--emerald);\n    }\n    .pm-cat-badge{\n      display:inline-block;padding:2px 6px;border-radius:5px;\n      font-family:var(--mono);font-size:9.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;\n    }\n    .pm-cat-pre_ipo{background:rgba(245,158,11,.15);color:#fbbf24;border:1px solid rgba(245,158,11,.32)}\n    .pm-cat-commodity{background:rgba(56,189,248,.14);color:#38bdf8;border:1px solid rgba(56,189,248,.32)}\n    .pm-cat-equity{background:rgba(167,139,250,.15);color:#c4b5fd;border:1px solid rgba(167,139,250,.32)}\n    .pm-cat-index{background:rgba(148,163,184,.15);color:#cbd5e1;border:1px solid rgba(148,163,184,.32)}\n    .pm-cat-crypto{background:var(--emerald-dim);color:var(--emerald);border:1px solid rgba(52,211,153,.32)}\n    .pm-cat-other{background:rgba(255,255,255,.07);color:var(--muted)}\n    .pm-lev{\n      display:inline-block;margin-left:5px;padding:1px 5px;border-radius:4px;\n      background:rgba(255,255,255,.07);color:var(--muted);font-family:var(--mono);font-size:9.5px;\n    }\n\n    /* Sidebar */\n    .sidebar{display:flex;flex-direction:column;gap:16px}\n    .card{\n      background:var(--panel);border:1px solid var(--line);border-radius:14px;\n      padding:18px;\n    }\n    .card-kicker{\n      font-family:var(--mono);font-size:9.5px;letter-spacing:.18em;text-transform:uppercase;\n      color:var(--emerald);margin-bottom:8px;\n    }\n    .card h3{font-family:var(--serif);font-size:23px;font-weight:400;margin:0 0 8px}\n    .card p{margin:0 0 14px;color:var(--muted);font-size:13px;line-height:1.55}\n    .plan-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}\n    .plan-tile{\n      padding:12px;border-radius:10px;border:1px solid var(--line);background:var(--panel-2);\n      text-align:left;color:var(--text);transition:border-color .15s;\n    }\n    .plan-tile:hover,.plan-tile.featured{border-color:rgba(52,211,153,.45)}\n    .plan-price{font-family:var(--serif);font-size:24px;line-height:1.1}\n    .plan-term{font-family:var(--mono);font-size:9.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.1em;margin-top:3px}\n    .feature-list{\n      list-style:none;padding:0;margin:0 0 14px;\n      display:flex;flex-direction:column;gap:6px;font-size:12.5px;color:#c7cbd2;\n    }\n    .feature-list li::before{content:\"→ \";color:var(--emerald);font-family:var(--mono)}\n    .code-box{\n      padding:10px 12px;border-radius:8px;border:1px solid var(--line);background:var(--bg);\n      font-family:var(--mono);font-size:10.5px;color:#d6dce6;\n      overflow-x:auto;white-space:nowrap;margin-bottom:10px;\n    }\n\n    /* Forms */\n    .field{margin-bottom:11px}\n    .field label{\n      display:block;font-family:var(--mono);font-size:9.5px;letter-spacing:.12em;\n      text-transform:uppercase;color:var(--muted);margin-bottom:5px;\n    }\n    .field input[type=\"text\"],.field input[type=\"url\"],.field input[type=\"number\"]{\n      width:100%;padding:9px 11px;border-radius:8px;\n      border:1px solid var(--line);background:var(--bg);color:var(--text);\n      font-family:var(--mono);font-size:11.5px;outline:none;\n    }\n    .field input:focus{border-color:var(--emerald)}\n    .field-row{display:grid;grid-template-columns:1fr 1fr;gap:8px}\n    .check-row{\n      display:flex;align-items:center;gap:8px;margin:10px 0 12px;\n      font-family:var(--mono);font-size:11px;color:var(--text);\n    }\n    .msg{\n      margin-top:10px;padding:9px 11px;border-radius:8px;\n      font-family:var(--mono);font-size:10.5px;line-height:1.45;word-break:break-word;\n    }\n    .msg.ok{background:var(--emerald-dim);border:1px solid rgba(52,211,153,.3);color:var(--emerald)}\n    .msg.err{background:var(--rose-dim);border:1px solid rgba(251,113,133,.3);color:var(--rose)}\n\n    /* Modal */\n    .modal-backdrop{\n      position:fixed;inset:0;z-index:100;\n      background:rgba(3,5,7,.78);backdrop-filter:blur(8px);\n      display:grid;place-items:center;padding:18px;\n    }\n    .modal{\n      width:100%;max-width:520px;max-height:92vh;overflow-y:auto;\n      background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:22px;\n    }\n    .modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}\n    .modal-head h3{font-family:var(--serif);font-size:25px;font-weight:400;margin:0}\n    .close-btn{\n      width:32px;height:32px;border-radius:8px;border:1px solid var(--line);\n      background:var(--panel-2);color:var(--text);font-size:16px;\n    }\n    .addr-box{\n      display:flex;align-items:center;justify-content:space-between;gap:8px;\n      padding:10px 12px;border-radius:9px;border:1px solid var(--line);background:var(--bg);\n      font-family:var(--mono);font-size:11px;margin:8px 0 12px;\n    }\n    .addr-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n    .divider{height:1px;background:var(--line);margin:16px 0}\n\n    /* Footer */\n    footer{\n      border-top:1px solid var(--line);padding:26px 0 42px;\n      color:var(--muted);font-size:12px;\n    }\n    .foot-inner{\n      display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;\n    }\n    .foot-links{\n      display:flex;flex-wrap:wrap;gap:16px;\n      font-family:var(--mono);font-size:10.5px;letter-spacing:.08em;\n    }\n    .foot-links a{text-decoration:none;color:var(--muted);transition:color .15s}\n    .foot-links a:hover{color:var(--emerald)}\n    .foot-note{margin-top:12px;font-family:var(--mono);font-size:10px;color:var(--muted-2);line-height:1.6}\n\n    /* Responsive */\n    @media (max-width: 980px){\n      .layout{grid-template-columns:1fr}\n      .nav{display:none}\n      .ticker-inner{grid-template-columns:repeat(2,1fr)}\n      .tick:nth-child(2){border-right:0}\n      .tick:nth-child(1),.tick:nth-child(2){border-bottom:1px solid var(--line)}\n    }\n    @media (max-width: 640px){\n      .wrap{padding:0 14px}\n      .topbar{padding:12px 14px}\n      .hero{padding:38px 0 22px}\n      .tick{padding:13px 12px}\n      .tick b{font-size:22px}\n      .controls{padding:12px}\n      .search-input{width:100%}\n      table.matrix th:nth-child(6),table.matrix td:nth-child(6){display:none}\n      table.matrix th,table.matrix td{padding:10px 8px;font-size:11.5px}\n      .sym-name{font-size:12px}\n      .spread-gross{font-size:12.5px}\n      .plan-grid,.field-row{grid-template-columns:1fr}\n    }\n  </style>\n</head>\n<body>\n  <header class=\"topbar\">\n    <a class=\"brand\" href=\"/\">\n      <span class=\"brand-mark\">F</span>\n      <span>FUNDINGRADAR</span>\n    </a>\n    <nav class=\"nav\" aria-label=\"Primary\">\n      <a href=\"#spreads\">Live Spreads</a>\n      <a href=\"/polymarket-perps-funding\">Polymarket Perps</a>\n      <a href=\"#venues\">Venues</a>\n      <a href=\"#pro-desk\">Pro Alerts</a>\n      <a href=\"#mcp\">Free MCP</a>\n    </nav>\n    <div class=\"top-right\">\n      <span class=\"pro-chip\" id=\"pro-chip\">PRO ACTIVE</span>\n      <span class=\"live-pill\" id=\"live-pill\"><span class=\"dot\"></span><span id=\"live-count\">SCANNING</span></span>\n    </div>\n  </header>\n\n  <main class=\"wrap\">\n    <section class=\"hero\">\n      <div class=\"eyebrow\">Cross-Venue Perpetual Funding &amp; Basis Arbitrage · Zero API Keys · Zero KYC</div>\n      <h1>Capture the <em>spread</em> before funding flips.</h1>\n      <p class=\"lede\">\n        Live annualized funding rate spreads across <strong>Hyperliquid, Polymarket Perps (89 markets), Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io</strong> — normalized to exact venue intervals, filtered by Hyperliquid Open Interest, and adjusted for conservative 7-day round-trip taker fees.\n      </p>\n      <div class=\"hero-actions\">\n        <button class=\"btn primary\" type=\"button\" data-action=\"open-pro\">Unlock Pro Desk ($9 / 7d USDC)</button>\n        <a class=\"btn ghost\" href=\"/polymarket-perps-funding\">Polymarket Perps (89 Markets)</a>\n        <a class=\"btn ghost\" href=\"#mcp\">Connect Free MCP</a>\n        <a class=\"btn ghost\" href=\"/api/opportunities\" target=\"_blank\" rel=\"noopener\">Live JSON Feed</a>\n      </div>\n    </section>\n\n    <section class=\"exec-strip\" aria-label=\"Non-custodial execution rails\">\n      <div class=\"exec-strip-label\">Non-Custodial Execution Rails · Zero KYC</div>\n      <div class=\"exec-strip-links\">\n        <a class=\"btn ghost sm\" href=\"https://route.monis.dpdns.org/?mode=bridge&amp;fromChain=base&amp;toChain=arbitrum&amp;tokenIn=USDC&amp;amount=500&amp;src=funding_top\" target=\"_blank\" rel=\"noopener\">Bridge / Rebalance (59 Chains · 20–40 bps) &rarr;</a>\n        <a class=\"btn ghost sm\" href=\"https://swap.monis.dpdns.org/?src=funding_top\" target=\"_blank\" rel=\"noopener\">Solana Rug-Shield Swap (40 bps) &rarr;</a>\n        <a class=\"btn ghost sm\" href=\"https://sharp.monis.dpdns.org/?src=funding_top\" target=\"_blank\" rel=\"noopener\">Polymarket CLOB V2 Radar &rarr;</a>\n        <button class=\"exec-cli\" type=\"button\" data-action=\"copy\" data-copy=\"npx @moni73/swap-widget\" title=\"Copy AgentRoute Swap Widget CLI\">npx @moni73/swap-widget</button>\n        <button class=\"exec-cli\" type=\"button\" data-action=\"copy\" data-copy=\"npx @moni73/sharp-poly-cli\" title=\"Copy Sharp Polymarket CLI\">npx @moni73/sharp-poly-cli</button>\n      </div>\n    </section>\n\n    <section class=\"ticker\" aria-label=\"Live metrics\">\n      <div class=\"ticker-inner\">\n        <div class=\"tick\">\n          <b class=\"green\" id=\"kpi-top-apr\">—</b>\n          <span>Top Gross Spread (≥$500K OI)</span>\n        </div>\n        <div class=\"tick\">\n          <b id=\"kpi-top-sym\">—</b>\n          <span>Leading Liquid Pair</span>\n        </div>\n        <div class=\"tick\">\n          <b id=\"kpi-liquid-pairs\">—</b>\n          <span>Liquid Arb Pairs</span>\n        </div>\n        <div class=\"tick\">\n          <b id=\"kpi-venues\">—</b>\n          <span>Live Perp Venues</span>\n        </div>\n      </div>\n    </section>\n\n    <section class=\"venue-strip\" id=\"venues\" aria-label=\"Venue status\">\n      <span class=\"venue-pill\">Loading live venue feeds…</span>\n    </section>\n\n    <section class=\"layout\" id=\"spreads\">\n      <div class=\"panel\">\n        <div class=\"view-tabs\" role=\"tablist\" aria-label=\"FundingRadar Views\">\n          <div class=\"view-tab-group\">\n            <button type=\"button\" class=\"view-tab active\" role=\"tab\" aria-selected=\"true\" data-view=\"arb\">Cross-Venue Arb Matrix</button>\n            <button type=\"button\" class=\"view-tab\" role=\"tab\" aria-selected=\"false\" data-view=\"pm\" id=\"pm-tab-btn\">Polymarket Perps (89 Markets: Pre-IPO · GPU · Crypto · Equities)</button>\n          </div>\n          <a class=\"row-exec-link\" href=\"/polymarket-perps-funding\">Full SEO Report &rarr;</a>\n        </div>\n\n        <div id=\"arb-view\">\n          <div class=\"controls\">\n            <div class=\"ctrl-group\">\n              <div class=\"seg\" role=\"group\" aria-label=\"Venue universe\">\n                <button type=\"button\" class=\"active\" data-mode=\"all\">All Venues</button>\n                <button type=\"button\" data-mode=\"dex\">DEX-Only</button>\n              </div>\n              <button type=\"button\" class=\"chip-btn active\" data-oi=\"500000\">OI ≥ $500K</button>\n              <button type=\"button\" class=\"chip-btn\" data-oi=\"2000000\">≥ $2M</button>\n              <button type=\"button\" class=\"chip-btn\" data-oi=\"10000000\">≥ $10M</button>\n              <button type=\"button\" class=\"chip-btn\" data-oi=\"0\">All OI</button>\n            </div>\n            <div class=\"ctrl-group\">\n              <input class=\"search-input\" id=\"symbol-search\" type=\"text\" placeholder=\"Filter symbol (XMR)…\" aria-label=\"Filter symbol\">\n              <button class=\"btn ghost sm\" type=\"button\" data-action=\"refresh\">Refresh</button>\n              <button class=\"btn ghost sm\" type=\"button\" id=\"csv-btn\" data-action=\"download-csv\" hidden>CSV</button>\n            </div>\n          </div>\n\n          <div class=\"meta-bar\">\n            <span id=\"feed-status\">Fetching live venue rates…</span>\n            <span id=\"tier-status\">Free Tier · Top 12 Spreads</span>\n          </div>\n\n          <div class=\"table-wrap\">\n            <table class=\"matrix\" aria-label=\"Top Funding Arbitrage Spreads\">\n              <thead>\n                <tr>\n                  <th>Symbol / HL OI</th>\n                  <th>Short Leg</th>\n                  <th>Long Leg</th>\n                  <th class=\"num\">Gross APR</th>\n                  <th class=\"num\">Est. Net (7d)</th>\n                  <th class=\"num\">Score / Venues</th>\n                </tr>\n              </thead>\n              <tbody id=\"matrix-body\">\n                <tr><td colspan=\"6\" class=\"state-box\"><strong>Scanning 8+ live perp venues…</strong>Normalizing 1h, 4h, and 8h funding rates to annualized APR.</td></tr>\n              </tbody>\n            </table>\n          </div>\n        </div>\n\n        <div id=\"pm-view\" hidden>\n          <div class=\"controls\">\n            <div class=\"ctrl-group\">\n              <button type=\"button\" class=\"chip-btn active\" data-pm-cat=\"all\">All</button>\n              <button type=\"button\" class=\"chip-btn\" data-pm-cat=\"pre_ipo\">Pre-IPO</button>\n              <button type=\"button\" class=\"chip-btn\" data-pm-cat=\"gpu_commodity\">GPU &amp; Commodity</button>\n              <button type=\"button\" class=\"chip-btn\" data-pm-cat=\"equities\">Equities</button>\n              <button type=\"button\" class=\"chip-btn\" data-pm-cat=\"crypto\">Crypto</button>\n            </div>\n            <div class=\"ctrl-group\">\n              <div class=\"seg\" role=\"group\" aria-label=\"Polymarket Perps sort\">\n                <button type=\"button\" class=\"active\" data-pm-sort=\"apr\">Sort |APR|</button>\n                <button type=\"button\" data-pm-sort=\"oi\">Sort OI</button>\n              </div>\n              <input class=\"search-input\" id=\"pm-search\" type=\"text\" placeholder=\"Filter OPENAI, H100, BTC…\" aria-label=\"Filter Polymarket Perps\">\n            </div>\n          </div>\n\n          <div class=\"meta-bar\">\n            <span id=\"pm-status\">Loading live Polymarket Perps (89 markets)…</span>\n            <span>1h funding · <a href=\"/api/polymarket-perps\" target=\"_blank\" rel=\"noopener\">JSON API</a></span>\n          </div>\n\n          <div class=\"table-wrap\">\n            <table class=\"matrix\" aria-label=\"Polymarket Perps Live Funding Rates\">\n              <thead>\n                <tr>\n                  <th>Contract</th>\n                  <th>Category</th>\n                  <th class=\"num\">Mark Price</th>\n                  <th class=\"num\">OI (USD)</th>\n                  <th class=\"num\">Long / Short</th>\n                  <th class=\"num\">1h / Ann. APR</th>\n                </tr>\n              </thead>\n              <tbody id=\"pm-body\">\n                <tr><td colspan=\"6\" class=\"state-box\"><strong>Loading Polymarket Perps…</strong>Fetching 89 live Pre-IPO, GPU, Equity, Commodity &amp; Crypto contracts.</td></tr>\n              </tbody>\n            </table>\n          </div>\n        </div>\n      </div>\n\n      <aside class=\"sidebar\" id=\"pro-desk\">\n        <div class=\"card\" id=\"pro-card\">\n          <div class=\"card-kicker\">Instant Self-Serve USDC</div>\n          <h3>FundingRadar Pro Desk</h3>\n          <p>Instant Pro API key verified directly on Base or Solana mainnet — no account or recurring subscription required.</p>\n          <div class=\"plan-grid\">\n            <button type=\"button\" class=\"plan-tile\" data-action=\"open-pro\" data-plan-pick=\"pass7\">\n              <div class=\"plan-price\">$9</div>\n              <div class=\"plan-term\">7-Day Pass · USDC</div>\n            </button>\n            <button type=\"button\" class=\"plan-tile featured\" data-action=\"open-pro\" data-plan-pick=\"pro30\">\n              <div class=\"plan-price\">$25</div>\n              <div class=\"plan-term\">30-Day Pro · Best Value</div>\n            </button>\n          </div>\n          <ul class=\"feature-list\">\n            <li>Top 100 spreads + full per-venue APR matrix</li>\n            <li>Real-time 5-min Discord Webhook &amp; Telegram alerts</li>\n            <li>CSV export + custom net APR &amp; OI filters</li>\n            <li>Pro MCP tool (<code>get_pro_funding_arbs</code>)</li>\n          </ul>\n          <div style=\"display:flex;gap:8px;flex-wrap:wrap\">\n            <button class=\"btn primary\" style=\"flex:1\" type=\"button\" data-action=\"open-pro\">Activate / Enter Key</button>\n            <button class=\"btn ghost sm\" id=\"signout-btn\" type=\"button\" data-action=\"signout\" hidden>Sign Out</button>\n          </div>\n        </div>\n\n        <div class=\"card\" id=\"alerts-card\" hidden>\n          <div class=\"card-kicker\">5-Min Cron · 6h Dedup</div>\n          <h3>Discord &amp; Telegram Alerts</h3>\n          <p>Push instant alerts whenever a liquid spread crosses your APR threshold.</p>\n          <form id=\"alerts-form\">\n            <div class=\"field\">\n              <label for=\"alert-discord\">Discord Webhook URL</label>\n              <input id=\"alert-discord\" type=\"url\" placeholder=\"https://discord.com/api/webhooks/...\">\n            </div>\n            <div class=\"field\">\n              <label for=\"alert-tg\">Telegram Chat ID or @channel</label>\n              <input id=\"alert-tg\" type=\"text\" placeholder=\"-1001234567890 or @my_alerts\">\n            </div>\n            <div class=\"field-row\">\n              <div class=\"field\">\n                <label for=\"alert-apr\">Min Gross APR (%)</label>\n                <input id=\"alert-apr\" type=\"number\" min=\"0\" max=\"5000\" step=\"1\" value=\"40\">\n              </div>\n              <div class=\"field\">\n                <label for=\"alert-oi\">Min HL OI ($)</label>\n                <input id=\"alert-oi\" type=\"number\" min=\"0\" step=\"100000\" value=\"500000\">\n              </div>\n            </div>\n            <div class=\"field\">\n              <label for=\"alert-symbol\">Optional Symbol Filter</label>\n              <input id=\"alert-symbol\" type=\"text\" placeholder=\"Leave blank for all coins\">\n            </div>\n            <label class=\"check-row\">\n              <input id=\"alert-dex\" type=\"checkbox\">\n              <span>DEX-Only spreads (HL / Polymarket Perps / Lighter / dYdX / Aster)</span>\n            </label>\n            <div style=\"display:flex;gap:8px;flex-wrap:wrap\">\n              <button class=\"btn primary sm\" style=\"flex:1\" type=\"submit\">Save Alerts</button>\n              <button class=\"btn ghost sm\" type=\"button\" data-action=\"test-alert\">Send Test</button>\n              <button class=\"btn danger sm\" type=\"button\" data-action=\"delete-alert\">Delete</button>\n            </div>\n            <div id=\"alert-msg\" class=\"msg\" hidden></div>\n          </form>\n        </div>\n\n        <div class=\"card\" id=\"mcp\">\n          <div class=\"card-kicker\">Streamable HTTP + Stdio</div>\n          <h3>Free Agent MCP Server</h3>\n          <p>Connect Claude, Cursor, Windsurf, or Codex to 4 live funding tools (including <code>get_polymarket_perps_funding</code>) with zero API keys.</p>\n          <div class=\"code-box\" id=\"mcp-url-box\">https://funding.monis.dpdns.org/mcp</div>\n          <div style=\"display:flex;gap:8px;flex-wrap:wrap\">\n            <button class=\"btn ghost sm\" type=\"button\" data-action=\"copy\" data-copy=\"https://funding.monis.dpdns.org/mcp\">Copy MCP URL</button>\n            <a class=\"btn ghost sm\" href=\"/openapi.json\" target=\"_blank\" rel=\"noopener\">OpenAPI</a>\n            <a class=\"btn ghost sm\" href=\"/llms.txt\" target=\"_blank\" rel=\"noopener\">llms.txt</a>\n          </div>\n        </div>\n\n        <div class=\"card\" id=\"x402\">\n          <div class=\"card-kicker\">Pay-Per-Call API</div>\n          <h3>Automated Agent Billing (x402)</h3>\n          <p>AI agents and scripts can discover per-call access at <a href=\"/.well-known/x402\"><code>GET /.well-known/x402</code></a> and fetch the full Pro funding dataset for <code>$0.01 USDC</code> per call via <a href=\"/api/x402/funding\"><code>GET /api/x402/funding</code></a> on Base or Solana — no account required.</p>\n        </div>\n\n        <div class=\"card\" id=\"agentroute-exec\">\n          <div class=\"card-kicker\">1-Click Collateral Routing</div>\n          <h3>Execute Carry &amp; Cross-Market Rails</h3>\n          <p>Rebalance collateral across 59 chains (20–40 bps), run rug-shielded Solana spot hedges (40 bps), or route to Polymarket CLOB V2 — zero KYC, unsigned wallet tx.</p>\n          <div style=\"display:flex;flex-wrap:wrap;gap:8px;margin-top:10px\">\n            <a class=\"btn ghost sm\" href=\"https://route.monis.dpdns.org/?mode=bridge&amp;fromChain=base&amp;toChain=arbitrum&amp;tokenIn=USDC&amp;amount=500&amp;src=funding\" target=\"_blank\" rel=\"noopener\">Bridge Base &rarr; Arb USDC &rarr;</a>\n            <a class=\"btn ghost sm\" href=\"https://route.monis.dpdns.org/?chain=arbitrum&amp;tokenIn=USDC&amp;tokenOut=WETH&amp;amount=500&amp;src=funding\" target=\"_blank\" rel=\"noopener\">Swap Arb USDC &rarr; WETH &rarr;</a>\n            <a class=\"btn ghost sm\" href=\"https://swap.monis.dpdns.org/?src=funding\" target=\"_blank\" rel=\"noopener\">Solana Rug-Shield Swap &rarr;</a>\n            <a class=\"btn ghost sm\" href=\"https://sharp.monis.dpdns.org/?src=funding\" target=\"_blank\" rel=\"noopener\">Polymarket CLOB V2 Radar &rarr;</a>\n          </div>\n          <div style=\"display:flex;flex-wrap:wrap;gap:8px;margin-top:10px\">\n            <button class=\"exec-cli\" type=\"button\" data-action=\"copy\" data-copy=\"npx @moni73/swap-widget\">npx @moni73/swap-widget</button>\n            <button class=\"exec-cli\" type=\"button\" data-action=\"copy\" data-copy=\"npx @moni73/sharp-poly-cli\">npx @moni73/sharp-poly-cli</button>\n          </div>\n        </div>\n      </aside>\n    </section>\n  </main>\n\n  <footer>\n    <div class=\"wrap\">\n      <div class=\"foot-inner\">\n        <div class=\"foot-links\">\n          <a href=\"https://glama.ai/mcp/connectors/io.github.adityawirawan002/funding-radar\" rel=\"noopener\">Glama MCP</a>\n          <a href=\"https://route.monis.dpdns.org\" target=\"_blank\" rel=\"noopener\">AgentRoute (59 Chains)</a>\n          <a href=\"https://swap.monis.dpdns.org\" target=\"_blank\" rel=\"noopener\">Solana Rug-Shield Swap</a>\n          <a href=\"https://sharp.monis.dpdns.org\" target=\"_blank\" rel=\"noopener\">Sharp Polymarket CLOB V2</a>\n          <a href=\"https://yield.monis.dpdns.org\" target=\"_blank\" rel=\"noopener\">LoopGuard</a>\n          <a href=\"https://tools.monis.dpdns.org\" rel=\"noopener\">MoniTools</a>\n        </div>\n        <div class=\"foot-links\">\n          <a href=\"/funding/BTC\">BTC Funding</a>\n          <a href=\"/funding/ETH\">ETH Funding</a>\n          <a href=\"/funding/SOL\">SOL Funding</a>\n          <a href=\"/funding/AAVE\">AAVE Funding</a>\n          <a href=\"/funding/HYPE\">HYPE Funding</a>\n          <a href=\"/funding/DOGE\">DOGE Funding</a>\n          <a href=\"/funding/SUI\">SUI Funding</a>\n          <a href=\"/funding/OPENAI\">OPENAI Funding</a>\n          <a href=\"/funding/H100\">H100 Funding</a>\n          <a href=\"/funding/NVDA\">NVDA Funding</a>\n        </div>\n        <div class=\"foot-links\">\n          <a href=\"/api/health\">Health</a>\n          <a href=\"/openapi.json\">OpenAPI</a>\n          <a href=\"/server.json\">server.json</a>\n          <a href=\"/.well-known/mcp.json\">MCP</a>\n          <a href=\"/llms.txt\">llms.txt</a>\n          <a href=\"/sitemap.xml\">Sitemap</a>\n        </div>\n      </div>\n      <div class=\"foot-note\">\n        FundingRadar v1.0.0 — Read-only perpetual funding analytics across public exchange endpoints. Est. Net APR amortizes conservative 2× round-trip taker fees over a 7-day holding period. Not financial advice; no custody or order execution.\n      </div>\n    </div>\n  </footer>\n\n  <div class=\"modal-backdrop\" id=\"modal\" hidden role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"modal-title\">\n    <div class=\"modal\">\n      <div class=\"modal-head\">\n        <h3 id=\"modal-title\">Activate FundingRadar Pro</h3>\n        <button class=\"close-btn\" type=\"button\" data-action=\"close-modal\" aria-label=\"Close\">×</button>\n      </div>\n      <div class=\"plan-grid\">\n        <button type=\"button\" class=\"plan-tile modal-plan\" data-plan=\"pass7\">\n          <div class=\"plan-price\">$9 USDC</div>\n          <div class=\"plan-term\">7-Day Pass</div>\n        </button>\n        <button type=\"button\" class=\"plan-tile modal-plan featured selected\" data-plan=\"pro30\">\n          <div class=\"plan-price\">$25 USDC</div>\n          <div class=\"plan-term\">30-Day Pro</div>\n        </button>\n      </div>\n\n      <div class=\"seg\" style=\"margin-bottom:10px\" role=\"group\" aria-label=\"Payment network\">\n        <button type=\"button\" class=\"active\" data-chain=\"base\">Base USDC</button>\n        <button type=\"button\" data-chain=\"solana\">Solana USDC</button>\n      </div>\n\n      <div class=\"field\">\n        <label for=\"payer-input\">Your Sender Wallet (Optional — locks checkout)</label>\n        <input id=\"payer-input\" type=\"text\" placeholder=\"Optional: 0x... (Base) or base58 pubkey (Solana)\">\n      </div>\n      <button class=\"btn primary\" style=\"width:100%;margin-bottom:10px\" type=\"button\" id=\"checkout-btn\" data-action=\"create-checkout\">1. Generate Exact Checkout Amount</button>\n\n      <div id=\"checkout-step2\" hidden style=\"border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px;background:rgba(52,211,153,.04)\">\n        <div style=\"font-family:var(--mono);font-size:10px;color:var(--emerald);margin-bottom:6px;letter-spacing:.08em\">STEP 2 — SEND EXACT 6-DECIMAL USDC</div>\n        <div class=\"addr-box\" style=\"margin-bottom:8px\">\n          <span class=\"addr-text\" id=\"checkout-amount\" style=\"color:var(--emerald);font-weight:700\">—</span>\n          <button class=\"btn ghost sm\" type=\"button\" data-action=\"copy-amount\">Copy Amount</button>\n        </div>\n        <div style=\"font-family:var(--mono);font-size:10px;color:var(--muted)\" id=\"chain-hint\">\n          Send the exact 6-decimal USDC amount on Base (ERC-20 0x8335…2913) to:\n        </div>\n        <div class=\"addr-box\">\n          <span class=\"addr-text\" id=\"pay-address\">0x9FEBfE0faE405d8A150E4734bf65B02565B28D3C</span>\n          <button class=\"btn ghost sm\" type=\"button\" data-action=\"copy-pay\">Copy</button>\n        </div>\n        <div style=\"font-family:var(--mono);font-size:10px;color:var(--muted);margin-top:4px\" id=\"checkout-meta\"></div>\n        <div style=\"display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center\">\n          <button id=\"wallet-pay-btn\" class=\"btn primary sm\" type=\"button\" data-action=\"wallet-pay\" style=\"flex:1 1 auto\">Pay Exact USDC with Wallet (1-Click)</button>\n          <a id=\"wallet-deeplink\" class=\"btn ghost sm\" href=\"#\" rel=\"noopener\" style=\"text-decoration:none\">Mobile Wallet</a>\n        </div>\n      </div>\n\n      <div class=\"field\">\n        <label for=\"tx-input\">2. Paste Transaction Hash / Signature</label>\n        <input id=\"tx-input\" type=\"text\" placeholder=\"0x... (Base) or base58 signature (Solana)\">\n      </div>\n      <button class=\"btn primary\" style=\"width:100%\" type=\"button\" id=\"activate-btn\" data-action=\"activate\">2. Verify Exact Payment &amp; Mint Key</button>\n      <div id=\"activate-msg\" class=\"msg\" hidden></div>\n\n      <div id=\"minted-box\" hidden style=\"margin-top:12px\">\n        <div style=\"font-family:var(--mono);font-size:10px;color:var(--emerald);margin-bottom:4px\">YOUR PRO KEY (SAVE THIS)</div>\n        <div class=\"code-box\" id=\"key-output\"></div>\n        <button class=\"btn ghost sm\" type=\"button\" data-action=\"copy-key\">Copy Key</button>\n      </div>\n\n      <div class=\"divider\"></div>\n      <div class=\"field\">\n        <label for=\"existing-key-input\">Already have a key?</label>\n        <input id=\"existing-key-input\" type=\"text\" placeholder=\"funding_...\">\n      </div>\n      <button class=\"btn ghost\" style=\"width:100%\" type=\"button\" data-action=\"use-key\">Unlock Dashboard with Key</button>\n    </div>\n  </div>\n\n  <script>\n    (() => {\n      const $ = (sel) => document.querySelector(sel);\n      const $$ = (sel) => Array.from(document.querySelectorAll(sel));\n      const STORAGE_KEY = \"funding_radar_pro_key\";\n      const CHECKOUT_STORAGE_KEY = \"funding_radar_checkout_v1\";\n      const PAY_CONFIG = {\n        base: {\n          address: \"0x9FEBfE0faE405d8A150E4734bf65B02565B28D3C\",\n          hint: \"Send the exact 6-decimal USDC amount on Base (ERC-20 0x833589fC…2913) to:\"\n        },\n        solana: {\n          address: \"AWLoj1kvKdq5BGWVa4BVhUyyp7RUpwYDBS6sfUdHa8DA\",\n          hint: \"Send the exact 6-decimal SPL USDC amount on Solana (EPjFWdd5…TDt1v) to:\"\n        }\n      };\n\n      function loadStoredCheckout() {\n        try {\n          const raw = localStorage.getItem(CHECKOUT_STORAGE_KEY);\n          if (!raw) return null;\n          const parsed = JSON.parse(raw);\n          if (\n            parsed &&\n            typeof parsed.checkoutToken === \"string\" &&\n            Number(parsed.expiresAtUnix || 0) > Math.floor(Date.now() / 1000)\n          ) {\n            return parsed;\n          }\n          localStorage.removeItem(CHECKOUT_STORAGE_KEY);\n        } catch {\n          /* ignore */\n        }\n        return null;\n      }\n\n      const state = {\n        key: localStorage.getItem(STORAGE_KEY) || \"\",\n        checkout: loadStoredCheckout(),\n        plan: \"pro30\",\n        view: \"arb\",\n        dexOnly: false,\n        minOiUsd: 500000,\n        symbol: \"\",\n        chain: \"base\",\n        expanded: null,\n        detailCache: new Map(),\n        opportunities: [],\n        pmMarkets: [],\n        pmCategory: \"all\",\n        pmSort: \"apr\",\n        pmSearch: \"\",\n        timer: null\n      };\n\n      function esc(v) {\n        return String(v ?? \"\")\n          .replace(/&/g, \"&amp;\")\n          .replace(/</g, \"&lt;\")\n          .replace(/>/g, \"&gt;\")\n          .replace(/\"/g, \"&quot;\");\n      }\n\n      function fmtUsd(n) {\n        const v = Number(n || 0);\n        if (v >= 1e9) return \"$\" + (v / 1e9).toFixed(2) + \"B\";\n        if (v >= 1e6) return \"$\" + (v / 1e6).toFixed(2) + \"M\";\n        if (v >= 1e3) return \"$\" + (v / 1e3).toFixed(1) + \"K\";\n        return \"$\" + v.toFixed(0);\n      }\n\n      function fmtApr(n) {\n        const v = Number(n || 0);\n        return (v > 0 ? \"+\" : \"\") + v.toFixed(1) + \"%\";\n      }\n\n      function fmtPrice(p) {\n        const v = Number(p || 0);\n        if (!v) return \"\";\n        if (v >= 1000) return \"$\" + v.toLocaleString(undefined, { maximumFractionDigits: 1 });\n        if (v >= 1) return \"$\" + v.toFixed(3);\n        return \"$\" + v.toFixed(5);\n      }\n\n      function buildQuery() {\n        const q = new URLSearchParams();\n        if (state.dexOnly) q.set(\"dexOnly\", \"true\");\n        q.set(\"minOiUsd\", String(state.minOiUsd));\n        if (state.symbol.trim()) q.set(\"symbol\", state.symbol.trim().toUpperCase());\n        return q.toString();\n      }\n\n      function syncProUi() {\n        const hasKey = Boolean(state.key);\n        $(\"#pro-chip\").classList.toggle(\"on\", hasKey);\n        $(\"#signout-btn\").hidden = !hasKey;\n        $(\"#csv-btn\").hidden = !hasKey;\n        $(\"#alerts-card\").hidden = !hasKey;\n        $(\"#tier-status\").textContent = hasKey\n          ? \"Pro Active · Top 100 + Full Matrix\"\n          : \"Free Tier · Top 12 Spreads\";\n      }\n\n      function renderVenues(venueHealth) {\n        const el = $(\"#venues\");\n        if (!Array.isArray(venueHealth) || !venueHealth.length) return;\n        el.innerHTML = venueHealth\n          .map(\n            (v) =>\n              `<span class=\"venue-pill ${v.live ? \"live\" : \"\"} ${v.type === \"dex\" ? \"dex\" : \"\"}\">` +\n              `<span class=\"v-dot\"></span>` +\n              `<span>${esc(v.label)}</span>` +\n              `<span class=\"v-tag\">${esc(v.type)}</span>` +\n              `<span>${v.live ? v.markets : \"offline\"}</span>` +\n              `</span>`\n          )\n          .join(\"\");\n      }\n\n      function renderDetailHtml(opp, coinDetail) {\n        const ratesMap = opp.ratesByVenue || coinDetail?.ratesByVenue || null;\n        if (!ratesMap) {\n          return `<div class=\"detail-box\"><div class=\"detail-head\"><span>Loading per-venue breakdown…</span></div></div>`;\n        }\n        const rates = Object.values(ratesMap).sort((a, b) => b.apr - a.apr);\n        const cards = rates\n          .map((r) => {\n            const cls = r.apr >= 0 ? \"apr-pos\" : \"apr-neg\";\n            return (\n              `<div class=\"v-card\">` +\n              `<div class=\"v-card-top\"><span>${esc(r.label || r.venue)}</span><span>${esc(r.intervalHours)}h · ${esc(String(r.type || \"\").toUpperCase())}</span></div>` +\n              `<div class=\"v-card-apr ${cls}\">${fmtApr(r.apr)} APR</div>` +\n              `<div class=\"v-card-raw\">Raw ${(Number(r.rate) * 100).toFixed(4)}% · ${esc(r.takerFeeBps)} bps</div>` +\n              `</div>`\n            );\n          })\n          .join(\"\");\n        const be = opp.breakevenDays != null ? `${opp.breakevenDays}d fee breakeven` : \"n/a\";\n        const symQ = encodeURIComponent(String(opp.symbol || \"USDC\"));\n        return (\n          `<div class=\"detail-box\">` +\n          `<div class=\"detail-head\">` +\n          `<span>${esc(opp.symbol)} Cross-Venue Funding Matrix (${rates.length} live venues)</span>` +\n          `<span>${esc(be)} · HL OI ${fmtUsd(opp.hlOpenInterestUsd)}</span>` +\n          `</div>` +\n          `<div class=\"venue-grid\">${cards}</div>` +\n          `<div class=\"detail-exec\">` +\n          `<span class=\"detail-exec-k\">Non-Custodial Execution:</span>` +\n          `<a class=\"btn ghost sm\" href=\"https://route.monis.dpdns.org/?mode=bridge&amp;fromChain=base&amp;toChain=arbitrum&amp;tokenIn=USDC&amp;amount=500&amp;asset=${symQ}&amp;src=funding_detail\" target=\"_blank\" rel=\"noopener\">Rebalance / Bridge Collateral (59 Chains) &rarr;</a>` +\n          `<a class=\"btn ghost sm\" href=\"https://swap.monis.dpdns.org/?src=funding_detail\" target=\"_blank\" rel=\"noopener\">Solana Rug-Shield Swap &rarr;</a>` +\n          `<a class=\"btn ghost sm\" href=\"https://sharp.monis.dpdns.org/?src=funding_detail\" target=\"_blank\" rel=\"noopener\">Polymarket CLOB V2 Radar &rarr;</a>` +\n          `</div>` +\n          `</div>`\n        );\n      }\n\n      function renderTable() {\n        const body = $(\"#matrix-body\");\n        const list = state.opportunities;\n        if (!list.length) {\n          body.innerHTML =\n            `<tr><td colspan=\"6\" class=\"state-box\"><strong>No matching spreads</strong>Try lowering the OI floor or clearing the symbol filter.</td></tr>`;\n          return;\n        }\n        const rows = [];\n        for (const o of list) {\n          const scoreCls = o.arbScore >= 75 ? \"hi\" : o.arbScore >= 50 ? \"mid\" : \"\";\n          const netCls = o.netSpreadApr >= 0 ? \"pos\" : \"neg\";\n          const shortCls = o.shortApr >= 0 ? \"apr-pos\" : \"apr-neg\";\n          const longCls = o.longApr >= 0 ? \"apr-pos\" : \"apr-neg\";\n          rows.push(\n            `<tr class=\"row-main\" data-symbol=\"${esc(o.symbol)}\">` +\n              `<td><div class=\"sym-cell\"><span class=\"sym-name\">${esc(o.symbol)}</span>` +\n              `<span class=\"sym-sub\">${fmtUsd(o.hlOpenInterestUsd)} OI${o.markPrice ? \" · \" + fmtPrice(o.markPrice) : \"\"}</span></div></td>` +\n              `<td><div class=\"leg\"><span class=\"leg-venue\"><span class=\"leg-badge short\">Short</span>${esc(o.shortVenueLabel)}</span>` +\n              `<span class=\"leg-apr ${shortCls}\">${fmtApr(o.shortApr)} (${esc(o.shortIntervalHours)}h)</span></div></td>` +\n              `<td><div class=\"leg\"><span class=\"leg-venue\"><span class=\"leg-badge long\">Long</span>${esc(o.longVenueLabel)}</span>` +\n              `<span class=\"leg-apr ${longCls}\">${fmtApr(o.longApr)} (${esc(o.longIntervalHours)}h)</span></div></td>` +\n              `<td class=\"num\"><span class=\"spread-gross\">${o.grossSpreadApr.toFixed(1)}%</span>` +\n              `<span class=\"sub-metric\">gross/yr</span></td>` +\n              `<td class=\"num\"><span class=\"spread-net ${netCls}\">${o.netSpreadApr.toFixed(1)}%</span>` +\n              `<span class=\"sub-metric\">${o.breakevenDays != null ? o.breakevenDays + \"d b/e\" : \"7d net\"}</span></td>` +\n              `<td class=\"num\"><span class=\"score-pill ${scoreCls}\">${o.arbScore}</span>` +\n              `<span class=\"sub-metric\">${o.venuesCount} venues</span>` +\n              `<a class=\"row-exec-link\" href=\"https://route.monis.dpdns.org/?mode=bridge&amp;fromChain=base&amp;toChain=arbitrum&amp;tokenIn=USDC&amp;amount=500&amp;asset=${encodeURIComponent(o.symbol)}&amp;src=funding_row\" target=\"_blank\" rel=\"noopener\">Rebalance &nearr;</a></td>` +\n            `</tr>`\n          );\n          if (state.expanded === o.symbol) {\n            const cached = state.detailCache.get(o.symbol);\n            rows.push(\n              `<tr class=\"row-detail\"><td colspan=\"6\">${renderDetailHtml(o, cached)}</td></tr>`\n            );\n          }\n        }\n        body.innerHTML = rows.join(\"\");\n      }\n\n      function pmCatLabel(cat) {\n        if (cat === \"pre_ipo\") return \"Pre-IPO\";\n        if (cat === \"commodity\") return \"GPU / Comm\";\n        if (cat === \"equity\") return \"Equity\";\n        if (cat === \"index\") return \"Index\";\n        if (cat === \"crypto\") return \"Crypto\";\n        return String(cat || \"Other\");\n      }\n\n      function renderPolymarketPerps() {\n        const body = $(\"#pm-body\");\n        if (!body) return;\n        const q = state.pmSearch.trim().toLowerCase();\n        let list = state.pmMarkets.filter((m) => {\n          if (state.pmCategory === \"gpu_commodity\") {\n            if (m.category !== \"commodity\") return false;\n          } else if (state.pmCategory === \"equities\") {\n            if (m.category !== \"equity\" && m.category !== \"index\") return false;\n          } else if (state.pmCategory !== \"all\" && m.category !== state.pmCategory) {\n            return false;\n          }\n          if (q) {\n            const hay = `${m.symbol} ${m.displaySymbol || \"\"} ${m.category || \"\"}`.toLowerCase();\n            if (!hay.includes(q)) return false;\n          }\n          return true;\n        });\n        list = list.slice().sort((a, b) =>\n          state.pmSort === \"oi\"\n            ? Number(b.oiUsd || 0) - Number(a.oiUsd || 0) || Math.abs(Number(b.fundingAprPct || 0)) - Math.abs(Number(a.fundingAprPct || 0))\n            : Math.abs(Number(b.fundingAprPct || 0)) - Math.abs(Number(a.fundingAprPct || 0)) || Number(b.oiUsd || 0) - Number(a.oiUsd || 0)\n        );\n        if (!list.length) {\n          body.innerHTML =\n            `<tr><td colspan=\"6\" class=\"state-box\"><strong>No matching Polymarket Perps</strong>Try switching category or clearing the filter.</td></tr>`;\n          return;\n        }\n        body.innerHTML = list\n          .map((m) => {\n            const apr = Number(m.fundingAprPct || 0);\n            const cls = apr > 0 ? \"apr-pos\" : apr < 0 ? \"apr-neg\" : \"\";\n            const r1h = (Number(m.fundingRate1h || 0) * 100).toFixed(4);\n            const catKey = [\"pre_ipo\", \"commodity\", \"equity\", \"index\", \"crypto\"].includes(m.category)\n              ? m.category\n              : \"other\";\n            return (\n              `<tr>` +\n              `<td><div class=\"sym-cell\"><span class=\"sym-name\">${esc(m.symbol)}${m.maxLeverage ? `<span class=\"pm-lev\">${esc(m.maxLeverage)}x</span>` : \"\"}</span>` +\n              `<span class=\"sym-sub\">${esc(m.displaySymbol && m.displaySymbol !== m.symbol ? m.displaySymbol : m.fundingInterval || \"1h\")}</span></div></td>` +\n              `<td><span class=\"pm-cat-badge pm-cat-${catKey}\">${esc(pmCatLabel(m.category))}</span></td>` +\n              `<td class=\"num\">${esc(fmtPrice(m.markPrice) || \"—\")}</td>` +\n              `<td class=\"num\">${fmtUsd(m.oiUsd)}</td>` +\n              `<td class=\"num\"><span class=\"apr-pos\">${esc(m.longCount ?? 0)}</span> / <span class=\"apr-neg\">${esc(m.shortCount ?? 0)}</span></td>` +\n              `<td class=\"num\"><span class=\"spread-net ${apr >= 0 ? \"pos\" : \"neg\"} ${cls}\">${fmtApr(apr)}</span>` +\n              `<span class=\"sub-metric\">${esc(r1h)}% / 1h</span></td>` +\n              `</tr>`\n            );\n          })\n          .join(\"\");\n      }\n\n      async function loadPolymarketPerps() {\n        try {\n          const res = await fetch(\"/api/polymarket-perps\");\n          const data = await res.json();\n          if (!res.ok || !data.ok) throw new Error(data.message || `HTTP ${res.status}`);\n          state.pmMarkets = Array.isArray(data.markets) ? data.markets : [];\n          const total = data.totalMarkets || state.pmMarkets.length;\n          const tabBtn = $(\"#pm-tab-btn\");\n          if (tabBtn) {\n            tabBtn.textContent = `Polymarket Perps (${total} Markets: Pre-IPO · GPU · Crypto · Equities)`;\n          }\n          const st = data.stats || {};\n          const statusEl = $(\"#pm-status\");\n          if (statusEl) {\n            statusEl.textContent = `${total} live contracts · Total OI ${fmtUsd(st.totalOiUsd || 0)} · Peak ${esc(st.topAbsAprSymbol || \"—\")} (${fmtApr(st.topAbsAprPct || 0)})`;\n          }\n          renderPolymarketPerps();\n        } catch (err) {\n          const statusEl = $(\"#pm-status\");\n          if (statusEl) statusEl.textContent = `Polymarket Perps error: ${err.message}`;\n        }\n      }\n\n      async function loadCoinDetail(symbol) {\n        if (state.detailCache.has(symbol)) return;\n        try {\n          const res = await fetch(\"/mcp\", {\n            method: \"POST\",\n            headers: { \"content-type\": \"application/json\" },\n            body: JSON.stringify({\n              jsonrpc: \"2.0\",\n              id: 1,\n              method: \"tools/call\",\n              params: { name: \"get_symbol_funding_rates\", arguments: { symbol } }\n            })\n          });\n          const data = await res.json();\n          const sc = data?.result?.structuredContent;\n          if (sc && sc.ratesByVenue) {\n            state.detailCache.set(symbol, sc);\n            if (state.expanded === symbol) renderTable();\n          }\n        } catch {\n          /* non-fatal */\n        }\n      }\n\n      async function load() {\n        const qs = buildQuery();\n        const endpoint = state.key ? `/api/pro/opportunities?${qs}` : `/api/opportunities?${qs}`;\n        const headers = state.key ? { authorization: `Bearer ${state.key}` } : {};\n        $(\"#feed-status\").textContent = \"Refreshing live venue feeds…\";\n        try {\n          let res = await fetch(endpoint, { headers });\n          if (res.status === 401 && state.key) {\n            state.key = \"\";\n            localStorage.removeItem(STORAGE_KEY);\n            syncProUi();\n            res = await fetch(`/api/opportunities?${qs}`);\n          }\n          const data = await res.json();\n          if (!res.ok || !data.ok) {\n            throw new Error(data.message || `HTTP ${res.status}`);\n          }\n          state.opportunities = data.opportunities || [];\n          const st = data.stats || {};\n          $(\"#kpi-top-apr\").textContent = st.topSpreadApr ? `${Number(st.topSpreadApr).toFixed(1)}%` : \"0.0%\";\n          $(\"#kpi-top-sym\").textContent = st.topSymbol || \"—\";\n          $(\"#kpi-liquid-pairs\").textContent = String(state.dexOnly ? st.liquidDexPairs ?? 0 : st.liquidPairs ?? 0);\n          $(\"#kpi-venues\").textContent = `${st.venuesLive || 0} / ${st.venuesConfigured || 8}`;\n          $(\"#live-count\").textContent = `${st.venuesLive || 0} VENUES LIVE`;\n          renderVenues(data.venueHealth);\n          const ts = data.fetchedAt ? new Date(data.fetchedAt).toLocaleTimeString() : \"now\";\n          $(\"#feed-status\").textContent = `Showing ${data.count} of ${data.totalMatched} matched · Updated ${ts}`;\n          renderTable();\n        } catch (err) {\n          $(\"#feed-status\").textContent = `Feed error: ${err.message}`;\n          $(\"#matrix-body\").innerHTML =\n            `<tr><td colspan=\"6\" class=\"state-box\"><strong>Could not load live spreads</strong>${esc(err.message)}</td></tr>`;\n        }\n        loadPolymarketPerps();\n      }\n\n      function saveCheckout(intent) {\n        state.checkout = intent;\n        if (intent) {\n          localStorage.setItem(CHECKOUT_STORAGE_KEY, JSON.stringify(intent));\n        } else {\n          localStorage.removeItem(CHECKOUT_STORAGE_KEY);\n        }\n        renderCheckout();\n      }\n\n      const BASE_USDC_CONTRACT = \"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913\";\n      const SOLANA_USDC_MINT = \"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v\";\n      const EVM_USDC_CONFIG = {\n        base: {\n          chainId: \"0x2105\",\n          eip681ChainId: 8453,\n          chainName: \"Base\",\n          usdcContract: BASE_USDC_CONTRACT,\n          rpcUrls: [\"https://mainnet.base.org\"],\n          blockExplorerUrls: [\"https://basescan.org\"],\n          hint: PAY_CONFIG.base.hint\n        },\n        arbitrum: {\n          chainId: \"0xa4b1\",\n          eip681ChainId: 42161,\n          chainName: \"Arbitrum One\",\n          usdcContract: \"0xaf88d065e77c8cC2239327C5EDb3A432268e5831\",\n          rpcUrls: [\"https://arb1.arbitrum.io/rpc\"],\n          blockExplorerUrls: [\"https://arbiscan.io\"],\n          hint: \"Send the exact 6-decimal USDC amount on Arbitrum One (ERC-20 0xaf88d065…5831) to:\"\n        }\n      };\n      const CONFIGURED_RECEIVERS = {\n        base: PAY_CONFIG.base.address,\n        arbitrum: PAY_CONFIG.base.address,\n        solana: PAY_CONFIG.solana.address\n      };\n      function encodeErc20Transfer(toAddr, amountMicros) {\n        const cleanTo = String(toAddr || \"\").replace(/^0x/i, \"\").toLowerCase().padStart(64, \"0\");\n        const amtHex = BigInt(amountMicros).toString(16).padStart(64, \"0\");\n        return \"0xa9059cbb\" + cleanTo + amtHex;\n      }\n      function buildWalletDeepLink(c) {\n        const receiver = c?.receiver || c?.receiverAddress || CONFIGURED_RECEIVERS[c?.chain] || \"\";\n        if (!c || !receiver) return \"#\";\n        const evm = EVM_USDC_CONFIG[c.chain];\n        if (evm && c.exactAmountMicros) {\n          return `ethereum:${c.usdcContract || evm.usdcContract}@${evm.eip681ChainId}/transfer?address=${encodeURIComponent(receiver)}&uint256=${encodeURIComponent(String(c.exactAmountMicros))}`;\n        }\n        if (c.chain === \"solana\" && c.exactAmountUsdc) {\n          return `solana:${encodeURIComponent(receiver)}?amount=${encodeURIComponent(String(c.exactAmountUsdc))}&spl-token=${SOLANA_USDC_MINT}&label=FundingRadar%20Pro`;\n        }\n        return \"#\";\n      }\n\n      const SOLANA_TOKEN_PROGRAM = \"TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA\";\n      const SOLANA_PREP_ENDPOINT = \"https://monitor.monis.dpdns.org/api/solana/pay-prep\";\n      const B58_ALPHA = \"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz\";\n      const B58_IDX = {};\n      for (let i = 0; i < B58_ALPHA.length; i++) B58_IDX[B58_ALPHA[i]] = i;\n      function b58Decode(str, expectedLen) {\n        const bytes = [0];\n        for (let idx = 0; idx < str.length; idx++) {\n          const val = B58_IDX[str[idx]];\n          if (val === undefined) throw new Error(\"Invalid base58 address.\");\n          let carry = val;\n          for (let j = 0; j < bytes.length; j++) {\n            carry += bytes[j] * 58;\n            bytes[j] = carry & 255;\n            carry >>= 8;\n          }\n          while (carry > 0) { bytes.push(carry & 255); carry >>= 8; }\n        }\n        for (let idx = 0; idx < str.length && str[idx] === \"1\"; idx++) bytes.push(0);\n        bytes.reverse();\n        const out = new Uint8Array(bytes);\n        if (expectedLen && out.length !== expectedLen) {\n          if (out.length < expectedLen) {\n            const padded = new Uint8Array(expectedLen);\n            padded.set(out, expectedLen - out.length);\n            return padded;\n          }\n          throw new Error(\"Invalid Solana key length.\");\n        }\n        return out;\n      }\n      function b58Encode(bytes) {\n        const digits = [0];\n        for (let i = 0; i < bytes.length; i++) {\n          let carry = bytes[i];\n          for (let j = 0; j < digits.length; j++) {\n            carry += digits[j] << 8;\n            digits[j] = carry % 58;\n            carry = Math.floor(carry / 58);\n          }\n          while (carry > 0) { digits.push(carry % 58); carry = Math.floor(carry / 58); }\n        }\n        let out = \"\";\n        for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out += \"1\";\n        for (let j = digits.length - 1; j >= 0; j--) out += B58_ALPHA[digits[j]];\n        return out;\n      }\n      function buildSolanaUsdcTx(payer, payerAta, receiverAta, blockhash, amountMicros) {\n        const amt = BigInt(amountMicros);\n        const data = new Uint8Array(10);\n        data[0] = 12;\n        for (let i = 0; i < 8; i++) data[1 + i] = Number((amt >> BigInt(i * 8)) & 255n);\n        data[9] = 6;\n        const keyList = [\n          { key: payer, writable: true, signer: true },\n          { key: payerAta, writable: true, signer: false },\n          { key: receiverAta, writable: true, signer: false },\n          { key: SOLANA_USDC_MINT, writable: false, signer: false },\n          { key: SOLANA_TOKEN_PROGRAM, writable: false, signer: false }\n        ];\n        const uniq = [];\n        const idxMap = {};\n        for (let i = 0; i < keyList.length; i++) {\n          const k = keyList[i];\n          if (idxMap[k.key] === undefined) { idxMap[k.key] = uniq.length; uniq.push(k); }\n        }\n        let numRoUnsigned = 0;\n        for (let i = 0; i < uniq.length; i++) if (!uniq[i].signer && !uniq[i].writable) numRoUnsigned++;\n        const parts = [\n          new Uint8Array([1]),\n          new Uint8Array(64),\n          new Uint8Array([1, 0, numRoUnsigned]),\n          new Uint8Array([uniq.length])\n        ];\n        for (let i = 0; i < uniq.length; i++) parts.push(b58Decode(uniq[i].key, 32));\n        parts.push(b58Decode(blockhash, 32));\n        parts.push(new Uint8Array([1]));\n        parts.push(new Uint8Array([idxMap[SOLANA_TOKEN_PROGRAM]]));\n        parts.push(new Uint8Array([4, idxMap[payerAta], idxMap[SOLANA_USDC_MINT], idxMap[receiverAta], idxMap[payer]]));\n        parts.push(new Uint8Array([10]));\n        parts.push(data);\n        let total = 0;\n        for (let i = 0; i < parts.length; i++) total += parts[i].length;\n        const tx = new Uint8Array(total);\n        let off = 0;\n        for (let i = 0; i < parts.length; i++) { tx.set(parts[i], off); off += parts[i].length; }\n        return tx;\n      }\n      function getSolanaProvider() {\n        if (window.phantom && window.phantom.solana && window.phantom.solana.isPhantom) return window.phantom.solana;\n        if (window.solflare && window.solflare.isSolflare) return window.solflare;\n        if (window.backpack && window.backpack.solana) return window.backpack.solana;\n        if (window.solana && (window.solana.isPhantom || typeof window.solana.connect === \"function\")) return window.solana;\n        return null;\n      }\n      async function sendSolanaUsdcCheckout(c, setStatus) {\n        const provider = getSolanaProvider();\n        if (!provider) {\n          setStatus(\"No injected Solana wallet detected (Phantom / Solflare / Backpack). Use Open in Mobile Wallet or send manually and paste the signature below.\", true);\n          return;\n        }\n        const btn = $(\"#wallet-pay-btn\");\n        btn.disabled = true;\n        setStatus(\"Connecting Solana wallet…\", false);\n        try {\n          const conn = await provider.connect();\n          const pk = (conn && conn.publicKey) || provider.publicKey;\n          const payer = pk && typeof pk.toString === \"function\" ? pk.toString() : String(pk || \"\");\n          if (!payer) throw new Error(\"No Solana wallet account selected.\");\n          setStatus(\"Preparing exact \" + c.exactAmountUsdc + \" SPL USDC transfer…\", false);\n          const prepRes = await fetch(SOLANA_PREP_ENDPOINT + \"?payer=\" + encodeURIComponent(payer));\n          const prep = await prepRes.json();\n          if (!prepRes.ok || !prep.ok) throw new Error(prep.message || \"Failed to prepare Solana transaction.\");\n          if (!prep.payerAta || BigInt(prep.payerBalanceMicros || \"0\") < BigInt(c.exactAmountMicros)) {\n            const haveUsdc = (Number(prep.payerBalanceMicros || \"0\") / 1e6).toFixed(6);\n            throw new Error(\"Insufficient Solana USDC balance (\" + haveUsdc + \" USDC found; need \" + c.exactAmountUsdc + \" USDC).\");\n          }\n          const txBytes = buildSolanaUsdcTx(payer, prep.payerAta, prep.receiverAta, prep.blockhash, c.exactAmountMicros);\n          const b58Tx = b58Encode(txBytes);\n          setStatus(\"Confirm the exact \" + c.exactAmountUsdc + \" USDC transfer in Phantom / Solflare…\", false);\n          let sendRes;\n          if (typeof provider.request === \"function\") {\n            sendRes = await provider.request({ method: \"signAndSendTransaction\", params: { message: b58Tx } });\n          } else if (typeof provider.signAndSendTransaction === \"function\") {\n            sendRes = await provider.signAndSendTransaction({ serialize: () => txBytes });\n          } else {\n            throw new Error(\"Connected Solana wallet does not support signAndSendTransaction.\");\n          }\n          const sig = typeof sendRes === \"string\" ? sendRes : String((sendRes && sendRes.signature) || \"\");\n          if (!sig) throw new Error(\"Solana transaction signature was not returned.\");\n          $(\"#tx-input\").value = sig;\n          if (c.externalHandoff || !c.checkoutToken) {\n            setStatus(\"Solana USDC transfer sent (\" + sig + \")! Copy this signature and paste it back into your IDE extension to activate Pro.\", false);\n            try { await navigator.clipboard.writeText(sig); } catch {}\n          } else {\n            setStatus(\"Solana transfer broadcast (\" + sig.slice(0, 14) + \"…). Waiting ~5s for confirmation to auto-activate…\", false);\n            await new Promise((r) => setTimeout(r, 5000));\n            await activate();\n          }\n        } catch (err) {\n          setStatus(err && err.message ? err.message : String(err), true);\n        } finally {\n          btn.disabled = false;\n        }\n      }\n\n      async function payWithWallet() {\n        const c = state.checkout;\n        const msg = $(\"#activate-msg\");\n        if (c && c.chain === \"solana\") {\n          return sendSolanaUsdcCheckout(c, (text, isErr) => { msg.hidden = false; msg.className = isErr ? \"msg err\" : \"msg ok\"; msg.textContent = text; });\n        }\n        const evm = c ? EVM_USDC_CONFIG[c.chain] : null;\n        if (!c || !evm) return;\n        const eth = window.ethereum;\n        if (!eth || typeof eth.request !== \"function\") {\n          msg.hidden = false;\n          msg.className = \"msg err\";\n          msg.textContent = \"No injected EVM wallet found (MetaMask / Rabby / Coinbase Wallet). Use Mobile Wallet or send manually and paste the txHash below.\";\n          return;\n        }\n        const btn = $(\"#wallet-pay-btn\");\n        btn.disabled = true;\n        msg.hidden = false;\n        msg.className = \"msg\";\n        msg.textContent = `Connecting wallet and switching to ${evm.chainName}…`;\n        try {\n          const accounts = await eth.request({ method: \"eth_requestAccounts\" });\n          const from = accounts && accounts[0];\n          if (!from) throw new Error(\"No wallet account selected.\");\n          try {\n            await eth.request({ method: \"wallet_switchEthereumChain\", params: [{ chainId: evm.chainId }] });\n          } catch (swErr) {\n            if (swErr && (swErr.code === 4902 || String(swErr.message || \"\").includes(\"Unrecognized chain\"))) {\n              await eth.request({\n                method: \"wallet_addEthereumChain\",\n                params: [{ chainId: evm.chainId, chainName: evm.chainName, rpcUrls: evm.rpcUrls, blockExplorerUrls: evm.blockExplorerUrls, nativeCurrency: { name: \"Ether\", symbol: \"ETH\", decimals: 18 } }]\n              });\n            } else throw swErr;\n          }\n          const receiver = c.receiver || c.receiverAddress || CONFIGURED_RECEIVERS[c.chain];\n          const dataHex = encodeErc20Transfer(receiver, c.exactAmountMicros);\n          msg.textContent = `Confirm the exact ${c.exactAmountUsdc} USDC transfer in your wallet…`;\n          const txHash = await eth.request({\n            method: \"eth_sendTransaction\",\n            params: [{ from, to: c.usdcContract || evm.usdcContract, data: dataHex, value: \"0x0\" }]\n          });\n          if (!txHash) throw new Error(\"Transaction hash was not returned.\");\n          $(\"#tx-input\").value = txHash;\n          msg.textContent = c.externalHandoff\n            ? `Transfer broadcast (${txHash.slice(0, 12)}…). Waiting for confirmation…`\n            : `Transfer broadcast (${txHash.slice(0, 12)}…). Waiting for confirmation to auto-activate…`;\n          const deadline = Date.now() + 45000;\n          while (Date.now() < deadline) {\n            const receipt = await eth.request({ method: \"eth_getTransactionReceipt\", params: [txHash] });\n            if (receipt && receipt.blockNumber) {\n              if (receipt.status === \"0x0\") throw new Error(`USDC transfer reverted on ${evm.chainName}.`);\n              break;\n            }\n            await new Promise((r) => setTimeout(r, 2000));\n          }\n          if (c.externalHandoff || !c.checkoutToken) {\n            msg.hidden = false;\n            msg.className = \"msg ok\";\n            msg.textContent = `Transfer sent (${txHash})! Copy this txHash and paste it back into your IDE extension to activate Pro.`;\n          } else {\n            await activate();\n          }\n        } catch (err) {\n          msg.hidden = false;\n          msg.className = \"msg err\";\n          msg.textContent = err?.message || String(err);\n        } finally {\n          btn.disabled = false;\n        }\n      }\n      function renderCheckout() {\n        const box = $(\"#checkout-step2\");\n        const active =\n          state.checkout &&\n          Number(state.checkout.expiresAtUnix || 0) > Math.floor(Date.now() / 1000)\n            ? state.checkout\n            : null;\n        if (!active) {\n          box.hidden = true;\n          return;\n        }\n        box.hidden = false;\n        $(\"#checkout-amount\").textContent = `${active.exactAmountUsdc} USDC`;\n        $(\"#pay-address\").textContent = active.receiver || active.receiverAddress || CONFIGURED_RECEIVERS[active.chain] || \"\";\n        $(\"#chain-hint\").textContent = EVM_USDC_CONFIG[active.chain]?.hint || PAY_CONFIG[active.chain]?.hint || \"\";\n        const expText = active.externalHandoff\n          ? \"Active IDE quote\"\n          : (active.expiresAt ? new Date(active.expiresAt).toLocaleTimeString() : \"\");\n        const payerInfo = active.payerAddress ? ` · Sender ${active.payerAddress.slice(0, 8)}…` : \"\";\n        $(\"#checkout-meta\").textContent = active.externalHandoff\n          ? `Intent ${active.intentId} · ${active.chain} · Plan ${active.plan} · ${expText}`\n          : `Intent ${active.intentId} · Plan ${active.plan}${payerInfo} · Expires ${expText}`;\n        const wBtn = $(\"#wallet-pay-btn\");\n        if (wBtn) {\n          const evm = EVM_USDC_CONFIG[active.chain];\n          const isSol = active.chain === \"solana\";\n          wBtn.hidden = !evm && !isSol;\n          if (evm) wBtn.textContent = `Pay ${active.exactAmountUsdc} USDC via Wallet (${evm.chainName})`;\n          else if (isSol) wBtn.textContent = `Pay ${active.exactAmountUsdc} USDC via Phantom / Solflare (Solana)`;\n        }\n        const dl = $(\"#wallet-deeplink\");\n        if (dl) {\n          const href = buildWalletDeepLink(active);\n          dl.href = href;\n          dl.hidden = href === \"#\";\n        }\n      }\n\n      function openModal(planId) {\n        if (planId) {\n          state.plan = planId === \"pass7\" ? \"pass7\" : \"pro30\";\n          $$(\".modal-plan\").forEach((el) => el.classList.toggle(\"selected\", el.dataset.plan === state.plan));\n        } else if (state.checkout?.plan) {\n          state.plan = state.checkout.plan === \"pass7\" || state.checkout.plan === \"7d\" ? \"pass7\" : \"pro30\";\n          $$(\".modal-plan\").forEach((el) => el.classList.toggle(\"selected\", el.dataset.plan === state.plan));\n        }\n        if (state.checkout?.chain === \"base\" || state.checkout?.chain === \"solana\") {\n          setChain(state.checkout.chain, { keepCheckout: true });\n        }\n        renderCheckout();\n        $(\"#modal\").hidden = false;\n      }\n\n      function applyIdeCheckoutHandoff() {\n        try {\n          const qp = new URLSearchParams(window.location.search);\n          const qChain = (qp.get(\"payChain\") || \"\").trim().toLowerCase();\n          const rawMicros = (qp.get(\"payMicros\") || \"\").trim();\n          if (!qChain || !rawMicros) return;\n          if (qChain !== \"base\" && qChain !== \"arbitrum\" && qChain !== \"solana\") return;\n          if (!/^\\d+$/.test(rawMicros)) return;\n          const qMicros = Number(rawMicros);\n          if (!Number.isSafeInteger(qMicros) || qMicros <= 0 || qMicros > 1000000000000) return;\n          const expectedReceiver = CONFIGURED_RECEIVERS[qChain];\n          const qTo = (qp.get(\"payTo\") || \"\").trim();\n          if (qTo) {\n            const match = qChain === \"solana\"\n              ? qTo === expectedReceiver\n              : qTo.toLowerCase() === expectedReceiver.toLowerCase();\n            if (!match) return;\n          }\n          const rawAmount = (qp.get(\"payAmount\") || \"\").trim();\n          const derivedAmount = (qMicros / 1e6).toFixed(6);\n          const exactAmountUsdc = /^\\d+(?:\\.\\d{1,6})?$/.test(rawAmount) && Math.abs(Number(rawAmount) - qMicros / 1e6) < 1e-7\n            ? rawAmount\n            : derivedAmount;\n          const qPlan = (qp.get(\"payPlan\") || \"7d\").trim().slice(0, 32) || \"7d\";\n          const qIntent = (qp.get(\"payIntent\") || \"ide_handoff\").trim().slice(0, 64) || \"ide_handoff\";\n          const uiPlan = qPlan === \"pass7\" || qPlan === \"7d\" ? \"pass7\" : \"pro30\";\n          state.plan = uiPlan;\n          $$(\".modal-plan\").forEach((el) => el.classList.toggle(\"selected\", el.dataset.plan === state.plan));\n          state.checkout = {\n            intentId: qIntent,\n            checkoutToken: \"\",\n            chain: qChain,\n            plan: qPlan,\n            receiver: expectedReceiver,\n            receiverAddress: expectedReceiver,\n            usdcContract: EVM_USDC_CONFIG[qChain]?.usdcContract || \"\",\n            exactAmountMicros: qMicros,\n            exactAmountUsdc,\n            expiresAt: \"Active IDE quote\",\n            expiresAtUnix: Math.floor(Date.now() / 1000) + 1800,\n            externalHandoff: true\n          };\n          if (qChain === \"base\" || qChain === \"solana\") setChain(qChain, { keepCheckout: true });\n          renderCheckout();\n          $(\"#modal\").hidden = false;\n          const msg = $(\"#activate-msg\");\n          if (msg) {\n            msg.hidden = false;\n            msg.className = \"msg ok\";\n            msg.textContent = \"IDE quote loaded! Click 'Pay Exact USDC via Wallet' above, then paste the resulting txHash back into your IDE extension to activate.\";\n          }\n          setTimeout(() => $(\"#checkout-step2\")?.scrollIntoView({ behavior: \"smooth\", block: \"center\" }), 60);\n        } catch {\n          /* ignore malformed handoff params */\n        }\n      }\n      function closeModal() {\n        $(\"#modal\").hidden = true;\n      }\n      function setChain(chain, opts = {}) {\n        state.chain = chain === \"solana\" ? \"solana\" : \"base\";\n        $$(\"[data-chain]\").forEach((el) => el.classList.toggle(\"active\", el.dataset.chain === state.chain));\n        $(\"#pay-address\").textContent = PAY_CONFIG[state.chain].address;\n        $(\"#chain-hint\").textContent = PAY_CONFIG[state.chain].hint;\n        if (!opts.keepCheckout && state.checkout && state.checkout.chain !== state.chain) {\n          saveCheckout(null);\n        }\n      }\n\n      async function createCheckout() {\n        const msg = $(\"#activate-msg\");\n        const btn = $(\"#checkout-btn\");\n        const payerAddress = ($(\"#payer-input\").value || \"\").trim();\n        btn.disabled = true;\n        msg.hidden = true;\n        try {\n          const body = { chain: state.chain, plan: state.plan };\n          if (payerAddress) body.payerAddress = payerAddress;\n          const res = await fetch(\"/api/checkout\", {\n            method: \"POST\",\n            headers: { \"content-type\": \"application/json\" },\n            body: JSON.stringify(body)\n          });\n          const data = await res.json();\n          if (!res.ok || !data.ok) {\n            showMsg(msg, data.message || \"Could not create checkout session.\", false);\n            return;\n          }\n          saveCheckout(data);\n          showMsg(msg, `Checkout created: send exactly ${data.exactAmountUsdc} USDC on ${data.chain}, then paste the txHash below.`, true);\n        } catch (err) {\n          showMsg(msg, `Checkout request failed: ${err.message}`, false);\n        } finally {\n          btn.disabled = false;\n        }\n      }\n\n      async function copyText(text) {\n        try {\n          await navigator.clipboard.writeText(text);\n        } catch {\n          /* ignore clipboard errors */\n        }\n      }\n\n      function showMsg(el, text, isOk) {\n        el.textContent = text;\n        el.className = `msg ${isOk ? \"ok\" : \"err\"}`;\n        el.hidden = false;\n      }\n\n      async function activate() {\n        const txHash = ($(\"#tx-input\").value || \"\").trim();\n        const msg = $(\"#activate-msg\");\n        const btn = $(\"#activate-btn\");\n        if (!state.checkout?.checkoutToken) {\n          showMsg(msg, \"Step 1 required: click 'Generate Exact Checkout Amount' first.\", false);\n          return;\n        }\n        if (!txHash) {\n          showMsg(msg, \"Paste your Base tx hash (0x...) or Solana signature first.\", false);\n          return;\n        }\n        btn.disabled = true;\n        msg.hidden = true;\n        try {\n          const res = await fetch(\"/api/activate\", {\n            method: \"POST\",\n            headers: { \"content-type\": \"application/json\" },\n            body: JSON.stringify({\n              checkoutToken: state.checkout.checkoutToken,\n              chain: state.checkout.chain || state.chain,\n              txHash\n            })\n          });\n          const data = await res.json();\n          if (!res.ok || !data.ok) {\n            showMsg(msg, data.message || \"Verification failed.\", false);\n            return;\n          }\n          saveCheckout(null);\n          state.key = data.apiKey;\n          localStorage.setItem(STORAGE_KEY, data.apiKey);\n          $(\"#key-output\").textContent = data.apiKey;\n          $(\"#minted-box\").hidden = false;\n          showMsg(msg, `Unlocked ${data.plan} (${data.amountUsdc} USDC verified on ${data.chain}).`, true);\n          syncProUi();\n          load();\n          loadAlertsConfig();\n        } catch (err) {\n          showMsg(msg, `Activation request failed: ${err.message}`, false);\n        } finally {\n          btn.disabled = false;\n        }\n      }\n\n      function useExistingKey() {\n        const k = ($(\"#existing-key-input\").value || \"\").trim();\n        const msg = $(\"#activate-msg\");\n        if (!k.startsWith(\"funding_\")) {\n          showMsg(msg, \"Key must start with funding_...\", false);\n          return;\n        }\n        state.key = k;\n        localStorage.setItem(STORAGE_KEY, k);\n        syncProUi();\n        closeModal();\n        load();\n        loadAlertsConfig();\n      }\n\n      function signOut() {\n        state.key = \"\";\n        localStorage.removeItem(STORAGE_KEY);\n        syncProUi();\n        load();\n      }\n\n      async function downloadCsv() {\n        if (!state.key) return openModal();\n        try {\n          const res = await fetch(`/api/pro/opportunities?${buildQuery()}&format=csv`, {\n            headers: { authorization: `Bearer ${state.key}` }\n          });\n          if (!res.ok) return;\n          const blob = await res.blob();\n          const url = URL.createObjectURL(blob);\n          const a = document.createElement(\"a\");\n          a.href = url;\n          a.download = \"funding-radar-opportunities.csv\";\n          a.click();\n          URL.revokeObjectURL(url);\n        } catch {\n          /* ignore */\n        }\n      }\n\n      async function loadAlertsConfig() {\n        if (!state.key) return;\n        try {\n          const res = await fetch(\"/api/pro/alerts\", {\n            headers: { authorization: `Bearer ${state.key}` }\n          });\n          const data = await res.json();\n          if (res.ok && data.alert) {\n            $(\"#alert-discord\").value = data.alert.discordWebhookUrl || \"\";\n            $(\"#alert-tg\").value = data.alert.telegramChatId || \"\";\n            $(\"#alert-apr\").value = data.alert.minApr ?? 40;\n            $(\"#alert-oi\").value = data.alert.minOiUsd ?? 500000;\n            $(\"#alert-symbol\").value = data.alert.symbol || \"\";\n            $(\"#alert-dex\").checked = Boolean(data.alert.dexOnly);\n          }\n        } catch {\n          /* ignore */\n        }\n      }\n\n      async function saveAlerts(ev) {\n        ev.preventDefault();\n        const msg = $(\"#alert-msg\");\n        const payload = {\n          discordWebhookUrl: $(\"#alert-discord\").value.trim(),\n          telegramChatId: $(\"#alert-tg\").value.trim(),\n          minApr: Number($(\"#alert-apr\").value || 40),\n          minOiUsd: Number($(\"#alert-oi\").value || 500000),\n          symbol: $(\"#alert-symbol\").value.trim().toUpperCase(),\n          dexOnly: $(\"#alert-dex\").checked,\n          enabled: true\n        };\n        try {\n          const res = await fetch(\"/api/pro/alerts\", {\n            method: \"POST\",\n            headers: {\n              \"content-type\": \"application/json\",\n              authorization: `Bearer ${state.key}`\n            },\n            body: JSON.stringify(payload)\n          });\n          const data = await res.json();\n          showMsg(msg, data.ok ? \"Alert subscription saved (5-min cron active).\" : data.message || \"Save failed.\", Boolean(data.ok));\n        } catch (err) {\n          showMsg(msg, `Error: ${err.message}`, false);\n        }\n      }\n\n      async function sendTestAlert() {\n        const msg = $(\"#alert-msg\");\n        try {\n          const res = await fetch(\"/api/pro/alerts/test\", {\n            method: \"POST\",\n            headers: { authorization: `Bearer ${state.key}` }\n          });\n          const data = await res.json();\n          showMsg(\n            msg,\n            data.delivered ? \"Test alert delivered!\" : data.message || \"Delivery failed (check webhook/bot).\",\n            Boolean(data.delivered)\n          );\n        } catch (err) {\n          showMsg(msg, `Test failed: ${err.message}`, false);\n        }\n      }\n\n      async function deleteAlerts() {\n        const msg = $(\"#alert-msg\");\n        try {\n          const res = await fetch(\"/api/pro/alerts\", {\n            method: \"DELETE\",\n            headers: { authorization: `Bearer ${state.key}` }\n          });\n          const data = await res.json();\n          if (data.ok) {\n            $(\"#alert-discord\").value = \"\";\n            $(\"#alert-tg\").value = \"\";\n            $(\"#alert-symbol\").value = \"\";\n            showMsg(msg, \"Alert subscription deleted.\", true);\n          }\n        } catch (err) {\n          showMsg(msg, `Delete failed: ${err.message}`, false);\n        }\n      }\n\n      document.addEventListener(\"click\", (ev) => {\n        const viewBtn = ev.target.closest(\"[data-view]\");\n        if (viewBtn) {\n          state.view = viewBtn.dataset.view === \"pm\" ? \"pm\" : \"arb\";\n          $$(\"[data-view]\").forEach((b) => {\n            const on = b === viewBtn;\n            b.classList.toggle(\"active\", on);\n            b.setAttribute(\"aria-selected\", on ? \"true\" : \"false\");\n          });\n          $(\"#arb-view\").hidden = state.view !== \"arb\";\n          $(\"#pm-view\").hidden = state.view !== \"pm\";\n          if (state.view === \"pm\") renderPolymarketPerps();\n          return;\n        }\n        const pmCatBtn = ev.target.closest(\"[data-pm-cat]\");\n        if (pmCatBtn) {\n          state.pmCategory = pmCatBtn.dataset.pmCat || \"all\";\n          $$(\"[data-pm-cat]\").forEach((b) => b.classList.toggle(\"active\", b === pmCatBtn));\n          renderPolymarketPerps();\n          return;\n        }\n        const pmSortBtn = ev.target.closest(\"[data-pm-sort]\");\n        if (pmSortBtn) {\n          state.pmSort = pmSortBtn.dataset.pmSort === \"oi\" ? \"oi\" : \"apr\";\n          $$(\"[data-pm-sort]\").forEach((b) => b.classList.toggle(\"active\", b === pmSortBtn));\n          renderPolymarketPerps();\n          return;\n        }\n        const modeBtn = ev.target.closest(\"[data-mode]\");\n        if (modeBtn) {\n          state.dexOnly = modeBtn.dataset.mode === \"dex\";\n          $$(\"[data-mode]\").forEach((b) => b.classList.toggle(\"active\", b === modeBtn));\n          load();\n          return;\n        }\n        const oiBtn = ev.target.closest(\"[data-oi]\");\n        if (oiBtn) {\n          state.minOiUsd = Number(oiBtn.dataset.oi || 0);\n          $$(\"[data-oi]\").forEach((b) => b.classList.toggle(\"active\", b === oiBtn));\n          load();\n          return;\n        }\n        const chainBtn = ev.target.closest(\"[data-chain]\");\n        if (chainBtn) {\n          setChain(chainBtn.dataset.chain);\n          return;\n        }\n        const planBtn = ev.target.closest(\"[data-plan]\");\n        if (planBtn) {\n          state.plan = planBtn.dataset.plan === \"pass7\" ? \"pass7\" : \"pro30\";\n          $$(\".modal-plan\").forEach((b) => b.classList.toggle(\"selected\", b === planBtn));\n          if (state.checkout && state.checkout.plan !== state.plan) {\n            saveCheckout(null);\n          }\n          return;\n        }\n        const actionBtn = ev.target.closest(\"[data-action]\");\n        if (actionBtn) {\n          const act = actionBtn.dataset.action;\n          if (act === \"open-pro\") openModal(actionBtn.dataset.planPick);\n          else if (act === \"close-modal\") closeModal();\n          else if (act === \"refresh\") load();\n          else if (act === \"create-checkout\") createCheckout();\n          else if (act === \"wallet-pay\") payWithWallet();\n          else if (act === \"activate\") activate();\n          else if (act === \"use-key\") useExistingKey();\n          else if (act === \"signout\") signOut();\n          else if (act === \"download-csv\") downloadCsv();\n          else if (act === \"test-alert\") sendTestAlert();\n          else if (act === \"delete-alert\") deleteAlerts();\n          else if (act === \"copy\") copyText(actionBtn.dataset.copy || \"\");\n          else if (act === \"copy-amount\") copyText(state.checkout?.exactAmountUsdc || \"\");\n          else if (act === \"copy-pay\") copyText(state.checkout?.receiver || PAY_CONFIG[state.chain].address);\n          else if (act === \"copy-key\") copyText($(\"#key-output\").textContent || \"\");\n          return;\n        }\n        if (ev.target.closest(\"a[href]\")) return;\n        const row = ev.target.closest(\"tr.row-main\");\n        if (row && row.dataset.symbol) {\n          const sym = row.dataset.symbol;\n          state.expanded = state.expanded === sym ? null : sym;\n          renderTable();\n          const opp = state.opportunities.find((x) => x.symbol === sym);\n          if (state.expanded === sym && opp && !opp.ratesByVenue) {\n            loadCoinDetail(sym);\n          }\n        }\n      });\n\n      let searchTimer;\n      $(\"#symbol-search\")?.addEventListener(\"input\", (ev) => {\n        clearTimeout(searchTimer);\n        searchTimer = setTimeout(() => {\n          state.symbol = ev.target.value || \"\";\n          load();\n        }, 280);\n      });\n      $(\"#pm-search\")?.addEventListener(\"input\", (ev) => {\n        state.pmSearch = ev.target.value || \"\";\n        renderPolymarketPerps();\n      });\n      $(\"#alerts-form\")?.addEventListener(\"submit\", saveAlerts);\n      $(\"#modal\")?.addEventListener(\"click\", (ev) => {\n        if (ev.target === $(\"#modal\")) closeModal();\n      });\n      document.addEventListener(\"keydown\", (ev) => {\n        if (ev.key === \"Escape\" && !$(\"#modal\").hidden) closeModal();\n      });\n      document.addEventListener(\"visibilitychange\", () => {\n        if (document.visibilityState === \"visible\") load();\n      });\n\n      syncProUi();\n      applyIdeCheckoutHandoff();\n      load();\n      if (state.key) loadAlertsConfig();\n      state.timer = setInterval(() => {\n        if (document.visibilityState === \"visible\") load();\n      }, 30000);\n    })();\n  </script>\n</body>\n</html>\n";

export async function fetch(request, env = {}, ctx = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS });
  }

  try {
    if (path === "/" || path === "/index.html") {
      if (request.method === "POST" && path === "/" && (await isRootJsonRpcPost(request))) {
        return handleMcp(request, env);
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for the dashboard.");
      }
      return new Response(PAGE_HTML, { status: 200, headers: HTML_HEADERS });
    }

    if (path === "/polymarket-perps-funding") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for the Polymarket Perps funding page.");
      }
      return handlePolymarketPerpsSeo(request, env);
    }

    if (path.startsWith("/funding/")) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for symbol funding pages.");
      }
      const rawSeg = path.slice("/funding/".length);
      return handleSymbolFundingSeo(request, env, rawSeg);
    }

    if (path === "/og/default.svg") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for OpenGraph cards.");
      }
      return new Response(request.method === "HEAD" ? null : renderOgDefaultSvg(), {
        status: 200,
        headers: OG_SVG_HEADERS
      });
    }

    const ogFundingMatch = path.match(/^\/og\/funding\/([^/]+)\.svg$/);
    if (ogFundingMatch) {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for OpenGraph cards.");
      }
      let rawSym = ogFundingMatch[1];
      try {
        rawSym = decodeURIComponent(ogFundingMatch[1]);
      } catch {
        rawSym = ogFundingMatch[1];
      }
      return new Response(request.method === "HEAD" ? null : renderOgFundingSymbolSvg(rawSym), {
        status: 200,
        headers: OG_SVG_HEADERS
      });
    }

    if (path === "/api" || path === "/api/") {
      return jsonResponse({
        ok: true,
        service: SERVICE,
        version: VERSION,
        endpoints: {
          health: "/api/health",
          freeOpportunities: "/api/opportunities",
          polymarketPerps: "/api/polymarket-perps",
          polymarketPerpsPage: "/polymarket-perps-funding",
          symbolFundingPage: "/funding/{symbol}",
          proOpportunities: "/api/pro/opportunities",
          proAlerts: "/api/pro/alerts",
          proAlertsTest: "POST /api/pro/alerts/test",
          checkout: "POST /api/checkout",
          activate: "POST /api/activate",
          x402Discovery: "/.well-known/x402",
          x402Funding: "GET /api/x402/funding",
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
        signingSecret: Boolean(getCheckoutSecret(env)),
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

    if (path === "/api/polymarket-perps") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for Polymarket Perps funding.");
      }
      return handlePolymarketPerpsApi(request, env);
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

    if (path === "/api/checkout") {
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Use POST to create a checkout intent.");
      }
      return handleCheckout(request, env);
    }

    if (path === "/api/activate") {
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Use POST to activate a pass.");
      }
      return handleActivate(request, env);
    }

    if (path === "/.well-known/x402") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for x402 discovery.");
      }
      return await handleX402Discovery(request, env);
    }

    if (path === "/api/x402/funding") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET or HEAD for the x402 funding feed.");
      }
      return await handleX402Funding(request, env);
    }

    if (path === "/mcp") {
      if (request.method === "DELETE") {
        return new Response(null, { status: 204, headers: CORS });
      }
      if (request.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: { ...CORS, "content-type": "application/json; charset=utf-8" }
        });
      }
      if (request.method === "GET") {
        return jsonResponse({
          ok: true,
          name: "org.dpdns.monis/funding-radar",
          service: SERVICE,
          version: VERSION,
          title: "FundingRadar Cross-Exchange Perp Funding MCP",
          transport: "streamable-http",
          protocolVersion: "2025-03-26",
          endpoint: `${BASE_URL}/mcp`,
          auth: "none",
          authRequired: false,
          toolCount: MCP_TOOLS.length,
          tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
          registry: "https://registry.modelcontextprotocol.io/v0.1/servers/org.dpdns.monis%2Ffunding-radar/versions/latest",
          glama: "https://glama.ai/mcp/connectors/io.github.adityawirawan002/funding-radar",
          executionRail: "https://route.monis.dpdns.org"
        }, 200, { "cache-control": "public, max-age=300", allow: "GET, POST, HEAD, DELETE, OPTIONS" });
      }
      if (request.method !== "POST") {
        return errorResponse(405, "method_not_allowed", "Use GET or POST for MCP.");
      }
      return handleMcp(request, env);
    }

    if (path === "/openapi.json") {
      return jsonResponse(OPENAPI, 200, { "cache-control": "public, max-age=300" });
    }
    if (path === "/llms.txt") {
      return textResponse(
        LLMS_TXT +
        "\n## Agent Discovery\n- Official MCP Registry: org.dpdns.monis/funding-radar\n- npm stdio bridge: npx -y moni-funding-radar-mcp\n- A2A 0.3.0 Agent Card: https://funding.monis.dpdns.org/.well-known/agent-card.json\n- Execution Rail (0.25% swap/bridge): https://route.monis.dpdns.org/mcp\n",
        "text/plain"
      );
    }
    if (path === "/robots.txt") {
      return textResponse(ROBOTS_TXT, "text/plain");
    }
    if (path === "/.well-known/security.txt" || path === "/security.txt") {
      return textResponse(
        "Contact: https://github.com/adityawirawan002/funding-radar/security\nPreferred-Languages: en\nCanonical: https://funding.monis.dpdns.org/.well-known/security.txt\nPolicy: https://funding.monis.dpdns.org/llms.txt\nExpires: 2027-12-31T23:59:59Z\n",
        "text/plain"
      );
    }
    if (path === "/.well-known/mcp.json") {
      return jsonResponse({
        name: "org.dpdns.monis/funding-radar",
        title: "FundingRadar Cross-Exchange Perp Funding MCP",
        transport: "streamable-http",
        protocolVersion: "2025-03-26",
        endpoint: "https://funding.monis.dpdns.org/mcp",
        auth: "none",
        tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
        registry: "https://registry.modelcontextprotocol.io/v0.1/servers/org.dpdns.monis%2Ffunding-radar/versions/latest",
        glama: "https://glama.ai/mcp/connectors/io.github.adityawirawan002/funding-radar",
        executionRail: "https://route.monis.dpdns.org"
      }, 200, { "cache-control": "public, max-age=300" });
    }
    if (path === "/.well-known/402index-verify.txt") {
      return new Response("d7ea99a18390aebd858e2234b5f5da2fdcb205ba65c64bef087020afcf42255b", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300", "access-control-allow-origin": "*" }
      });
    }
    if (path === "/.well-known/glama.json") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for Glama metadata.");
      }
      if (request.method === "HEAD") {
        return new Response(null, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "x-content-type-options": "nosniff",
            "cache-control": "public, max-age=3600",
            ...CORS
          }
        });
      }
      return jsonResponse(
        { $schema: "https://glama.ai/mcp/schemas/connector.json", maintainers: ["adityawirawan002"] },
        200,
        { "cache-control": "public, max-age=3600" }
      );
    }
    if (path === "/.well-known/agent-card.json" || path === "/.well-known/agent.json") {
      return jsonResponse({
        protocolVersion: "0.3.0",
        name: "FundingRadar",
        description: "8-venue cross-exchange perpetual funding-rate arbitrage and delta-neutral carry scanner (including Polymarket Perps 89 markets) with keyless Streamable HTTP MCP and x402 USDC access.",
        url: "https://funding.monis.dpdns.org",
        version: "1.0.1",
        provider: { organization: "Moni", url: "https://monis.dpdns.org" },
        documentationUrl: "https://funding.monis.dpdns.org/llms.txt",
        capabilities: { streaming: false, pushNotifications: false, x402: true, mcp: true },
        defaultInputModes: ["application/json", "text/plain"],
        defaultOutputModes: ["application/json"],
        endpoints: { mcp: "https://funding.monis.dpdns.org/mcp", x402: "https://funding.monis.dpdns.org/.well-known/x402" },
        skills: [
          { id: "funding-carry", name: "Perp Funding Arbitrage Scanner", description: "Compare annualized funding rates across Hyperliquid, Polymarket Perps, Binance, Bybit, Lighter, dYdX v4, Aster DEX, Bitget, and Gate.io." },
          { id: "polymarket-perps", name: "Polymarket Perps Funding Monitor", description: "Live 1h funding rates, APR %, OI USD, and L/S trader counts across 89 Polymarket Perps contracts (Pre-IPO AI, GPU compute, Equities, Commodities, Crypto)." }
        ]
      }, 200, { "cache-control": "public, max-age=300" });
    }
    if (path === "/e4c9a17b3f5248d0a6e18c4b9d20f73a.txt") {
      return textResponse("e4c9a17b3f5248d0a6e18c4b9d20f73a", "text/plain");
    }
    if (path === "/a94e7c3f8b214d609e5f1a3c7d82b4e6.txt") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET.");
      }
      return textResponse(
        request.method === "HEAD" ? null : "a94e7c3f8b214d609e5f1a3c7d82b4e6",
        "text/plain",
        200,
        { "cache-control": "public, max-age=86400" }
      );
    }
    if (path === "/sitemap.xml") {
      return textResponse(SITEMAP_XML, "application/xml");
    }
    if (path === "/feed.xml") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET or HEAD for /feed.xml.");
      }
      if (request.method === "HEAD") {
        return new Response(null, { status: 200, headers: FEED_RSS_HEADERS });
      }
      const baseUrl = String(env.PUBLIC_BASE_URL || BASE_URL).replace(/\/+$/, "");
      const { items, buildDate } = await buildFundingFeedItems(env, baseUrl, { maxItems: 25 });
      return new Response(renderFundingRssXml(items, baseUrl, buildDate), {
        status: 200,
        headers: FEED_RSS_HEADERS
      });
    }
    if (path === "/feed.json") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET or HEAD for /feed.json.");
      }
      if (request.method === "HEAD") {
        return new Response(null, { status: 200, headers: FEED_JSON_HEADERS });
      }
      const baseUrl = String(env.PUBLIC_BASE_URL || BASE_URL).replace(/\/+$/, "");
      const { items } = await buildFundingFeedItems(env, baseUrl, { maxItems: 25 });
      return new Response(JSON.stringify(renderFundingJsonFeed(items, baseUrl), null, 2), {
        status: 200,
        headers: FEED_JSON_HEADERS
      });
    }
    if (path === "/server.json") {
      return jsonResponse(SERVER_JSON, 200, { "cache-control": "public, max-age=300" });
    }
    if (path === "/favicon.svg" || path === "/favicon.ico") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return errorResponse(405, "method_not_allowed", "Use GET for favicon.");
      }
      return new Response(request.method === "HEAD" ? null : FAVICON_SVG, {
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
