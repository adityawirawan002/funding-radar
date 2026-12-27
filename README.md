# FundingRadar

> **Agent Discovery:** Official MCP Registry [`org.dpdns.monis/funding-radar`](https://registry.modelcontextprotocol.io/v0.1/servers/org.dpdns.monis%2Ffunding-radar/versions/latest) · `npx -y moni-funding-radar-mcp` · [A2A 0.3.0 Agent Card](https://funding.monis.dpdns.org/.well-known/agent-card.json) · [Glama Connector](https://glama.ai/mcp/connectors/io.github.adityawirawan002/funding-radar) · [x402 Manifest](https://funding.monis.dpdns.org/.well-known/x402) · [AgentRoute](https://route.monis.dpdns.org/)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-adityawirawan002-funding-radar-8451d7ac/badge.svg)](https://www.tensorblock.co/mcp/servers/github-adityawirawan002-funding-radar-8451d7ac)

> **Official MCP Registry:** [`org.dpdns.monis/funding-radar`](https://registry.modelcontextprotocol.io/v0.1/servers/org.dpdns.monis%2Ffunding-radar/versions/latest) · **Remote MCP (Streamable HTTP):** `https://funding.monis.dpdns.org/mcp` · **Glama:** [Connector](https://glama.ai/mcp/connectors/io.github.adityawirawan002/funding-radar)
> **Quick Install (stdio):** `npx -y moni-funding-radar-mcp`
> **1-Click Execution:** Need to bridge USDC to Arbitrum or buy spot ETH/SOL hedges? Route non-custodially via [AgentRoute](https://route.monis.dpdns.org/?mode=bridge&fromChain=base&toChain=arbitrum&tokenIn=USDC&amount=500&src=funding-gh) (`org.dpdns.monis/agentroute`).

[![funding-radar MCP server](https://glama.ai/mcp/servers/adityawirawan002/funding-radar/badges/score.svg)](https://glama.ai/mcp/servers/adityawirawan002/funding-radar)
[![M8ven Trust](https://m8ven.ai/badge/mcp/adityawirawan002/funding-radar)](https://m8ven.ai/mcp/adityawirawan002/funding-radar?s=readme)
[![M8ven Score](https://m8ven.ai/badge/mcp/adityawirawan002-funding-radar-ae64p8?v=5a05fb1a619703c287f6cd15e02fe906)](https://m8ven.ai/mcp/adityawirawan002-funding-radar-ae64p8?s=readme)

**8-venue perp funding rate arbitrage radar & MCP including Polymarket Perps (89 Pre-IPO, GPU, Equity & Crypto markets), Hyperliquid, Binance, Bybit, Lighter, dYdX, Aster, and Gate.io (v1.1.0).**


Live target: **https://funding.monis.dpdns.org**

FundingRadar aggregates 100% public, read-only funding rate feeds across **8 perp venues** (4 DEX + 4 CEX), normalizes exact `1h` / `4h` / `8h` funding intervals to annualized APR %, filters out illiquid traps by Hyperliquid Open Interest, computes conservative 7-day fee-adjusted net spreads, and pushes real-time **Discord Webhook** and **Telegram** alerts every 5 minutes via Cloudflare Cron Triggers. Zero KYC, zero Stripe, zero custody, zero runtime dependencies.

## Glama MCP Directory

[![FundingRadar MCP server](https://glama.ai/mcp/servers/adityawirawan002/funding-radar/badge)](https://glama.ai/mcp/servers/adityawirawan002/funding-radar)

FundingRadar exposes both a remote **Streamable HTTP MCP 2025-03-26** endpoint (`https://funding.monis.dpdns.org/mcp`) and an embedded zero-dependency **stdio MCP bridge** (`bin/funding-radar-mcp.mjs`) for Claude Desktop, Cursor, Windsurf, Cline, and Codex. View on [Glama MCP](https://glama.ai/mcp/connectors/io.github.adityawirawan002/funding-radar).

## Live Venues (Zero API Keys)

| Venue | Type | Funding Interval | Conservative Taker Fee | Public Source |
|---|---|---:|---:|---|
| **Hyperliquid** | DEX | 1h | 3.5 bps | `POST api.hyperliquid.xyz/info` (`metaAndAssetCtxs`, `predictedFundings`) |
| **Binance** | CEX | 4h / 8h (exact) | 5.0 bps | HL `predictedFundings` (`BinPerp`) + Lighter fallback (no US 451 geo-block) |
| **Bybit** | CEX | 4h / 8h (exact) | 5.5 bps | HL `predictedFundings` (`BybitPerp`) + Lighter fallback (no US 403 geo-block) |
| **Lighter (zkLighter)** | DEX | 8h normalized | 2.0 bps | `GET mainnet.zklighter.elliot.ai/api/v1/funding-rates` |
| **dYdX v4** | DEX | 1h | 5.0 bps | `GET indexer.dydx.trade/v4/perpetualMarkets` |
| **Aster DEX** | DEX | 1h / 4h / 8h (exact) | 3.5 bps | `GET fapi.asterdex.com/fapi/v1/premiumIndex` + `fundingInfo` |
| **Bitget** | CEX | 1h / 4h / 8h (exact) | 6.0 bps | `GET api.bitget.com/api/v2/mix/market/tickers` + `contracts` |
| **Gate.io** | CEX | 1h / 4h / 8h (exact) | 5.0 bps | `GET api.gateio.ws/api/v4/futures/usdt/contracts` |

## Arbitrage Math

- **Annualized APR %**: `rate × (24 / intervalHours) × 365 × 100`
- **Gross Spread APR**: `shortApr - longApr` (short highest-funding venue, long lowest/most-negative venue)
- **Est. Net Spread APR (7d)**: subtracts conservative round-trip taker fees `2 × (shortTakerBps + longTakerBps)` amortized over a 7-day holding window
- **DEX-Only Mode (`dexOnly=true`)**: recomputes best short/long legs strictly across DEX venues (`hyperliquid`, `lighter`, `dydx`, `aster`)
- **Liquidity Guard**: default `minOiUsd=500000` ($500K Hyperliquid Open Interest) kills illiquid spread traps

## Tiers (Zero KYC, Base or Solana USDC)

| Tier | Access | Price |
|---|---|---|
| **Free** | `GET /api/opportunities` (top 12 spreads), `POST /mcp` (`get_top_funding_arbs`, `get_symbol_funding_rates`), live web dashboard | **$0** |
| **7-Day Pass** | `GET /api/pro/opportunities` (top 100, full `ratesByVenue`, CSV export), `get_pro_funding_arbs` MCP tool, **5-min Discord Webhook & Telegram Push Alerts** | **9 USDC / 7 days** |
| **Pro 30** | Same full Pro Desk & push alerts for 30 days | **25 USDC / 30 days** |

### Self-Serve USDC Payment Addresses
- **Base USDC** (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`): `0x9FEBfE0faE405d8A150E4734bf65B02565B28D3C`
- **Solana USDC** (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`): `AWLoj1kvKdq5BGWVa4BVhUyyp7RUpwYDBS6sfUdHa8DA`

Verify on-chain and receive a stateless HMAC-SHA256 key (`funding_...`) via `POST /api/activate`:

```bash
curl -X POST https://funding.monis.dpdns.org/api/activate \
  -H "content-type: application/json" \
  -d '{"chain":"base","txHash":"0x..."}'
```

## Endpoints

| Method | Path | Description |
|---|---|---|
| `GET` | `/` | Dark-precision live quant dashboard + USDC activation modal + Pro push alert controls |
| `GET` | `/api/health` | Service version, storage mode (`kv` / `memory`), venues, signing/replay status, cron config |
| `GET` | `/api/opportunities` | Free top-12 funding arb spreads (`minOiUsd`, `minApr`, `dexOnly`, `symbol`) |
| `GET` | `/api/pro/opportunities` | Pro top-100 spreads, full per-venue APR matrix, `?format=csv` (Bearer `funding_...`) |
| `POST` | `/api/activate` | Verify Base/Solana USDC payment (`$9` = 7d, `$25` = 30d) with `FUNDING_KV` replay protection |
| `GET/POST/DELETE` | `/api/pro/alerts` | Manage Pro Discord Webhook & Telegram push alerts (strict Discord SSRF validation) |
| `POST` | `/api/pro/alerts/test` | Send a live test alert to your configured Discord/Telegram channel |
| `POST` | `/mcp` | Free Streamable HTTP MCP 2025-03-26 JSON-RPC server (3 tools) |
| `GET` | `/openapi.json`, `/llms.txt`, `/robots.txt`, `/sitemap.xml`, `/server.json` | Discovery & registry metadata |

## MCP Setup (Stdio Bridge)

```json
{
  "mcpServers": {
    "funding-radar": {
      "command": "npx",
      "args": ["-y", "funding-radar-mcp"],
      "env": {
        "FUNDING_RADAR_PRO_KEY": ""
      }
    }
  }
}
```

## Development & Testing

```bash
npm run build
npm test
npm run preview
```

## License

MIT — see [LICENSE](./LICENSE).

## Native In-Band MCP x402 Settlement ($0.01 USDC/call)

Autonomous AI agents can call `get_pro_funding_arbs` on `https://funding.monis.dpdns.org/mcp` without an API key by passing `payWithX402: true` (to receive the Coinbase x402 v2 challenge in `_meta["x402/error"]`) and retrying with `params._meta["x402/payment"]` (or HTTP `PAYMENT-SIGNATURE`) settled atomically on Base or Solana USDC (also available directly over HTTP at `https://funding.monis.dpdns.org/api/x402/funding`).
