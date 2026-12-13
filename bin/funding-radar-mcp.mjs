#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import dns from "node:dns";
import net from "node:net";

if (typeof dns.setDefaultResultOrder === "function") {
  dns.setDefaultResultOrder("ipv4first");
}
if (typeof net.setDefaultAutoSelectFamilyAttemptTimeout === "function") {
  const current =
    typeof net.getDefaultAutoSelectFamilyAttemptTimeout === "function"
      ? net.getDefaultAutoSelectFamilyAttemptTimeout()
      : 250;
  if (current < 5000) net.setDefaultAutoSelectFamilyAttemptTimeout(5000);
}

export const VERSION = "1.0.0";
export const DEFAULT_ENDPOINT = "https://funding.monis.dpdns.org/mcp";
export const DEFAULT_TIMEOUT_MS = 20000;

function isNotificationMessage(message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) return false;
  const hasId =
    Object.prototype.hasOwnProperty.call(message, "id") &&
    message.id !== undefined &&
    message.id !== null;
  if (typeof message.method === "string" && message.method.startsWith("notifications/")) {
    return true;
  }
  return !hasId && typeof message.method === "string";
}

function jsonRpcError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: "2.0", id: id === undefined ? null : id, error };
}

function parseSsePayloads(rawText) {
  const payloads = [];
  const blocks = rawText.split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const dataLines = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (!dataLines.length) continue;
    const joined = dataLines.join("\n").trim();
    if (!joined || joined === "[DONE]") continue;
    payloads.push(JSON.parse(joined));
  }
  return payloads;
}

export async function forwardJsonRpc(message, options = {}) {
  const endpoint = String(options.endpoint || DEFAULT_ENDPOINT).trim() || DEFAULT_ENDPOINT;
  const proKey = String(options.proKey || "").trim();
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const maxTransientRetries = Number.isInteger(options.maxTransientRetries)
    ? options.maxTransientRetries
    : 3;
  const isBatch = Array.isArray(message);
  const singleNotification = !isBatch && isNotificationMessage(message);
  const expectsResponse = isBatch
    ? message.some((item) => !isNotificationMessage(item))
    : !singleNotification;

  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "user-agent": `funding-radar-mcp/${VERSION}`
  };
  if (proKey) {
    headers.authorization = `Bearer ${proKey}`;
  }
  if (options.protocolVersion) {
    headers["mcp-protocol-version"] = String(options.protocolVersion);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(message),
      signal: controller.signal
    });
  } catch (err) {
    clearTimeout(timer);
    if (maxTransientRetries > 0 && err?.name !== "AbortError") {
      const attempt = Number.isInteger(options._retryAttempt) ? options._retryAttempt : 0;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      return forwardJsonRpc(message, {
        ...options,
        maxTransientRetries: maxTransientRetries - 1,
        _retryAttempt: attempt + 1
      });
    }
    if (!expectsResponse) return [];
    const reason =
      err && err.name === "AbortError"
        ? `Upstream MCP timeout after ${timeoutMs}ms`
        : String(err?.message || err);
    return [
      jsonRpcError(
        isBatch ? null : message?.id,
        -32000,
        `Upstream request failed: ${reason}`
      )
    ];
  }

  let text;
  try {
    text = await response.text();
  } catch (err) {
    clearTimeout(timer);
    if (!expectsResponse) return [];
    return [
      jsonRpcError(
        isBatch ? null : message?.id,
        -32000,
        `Failed reading upstream response: ${String(err?.message || err)}`
      )
    ];
  }
  clearTimeout(timer);

  if (response.status === 202 || response.status === 204 || !text.trim()) {
    return [];
  }

  const contentType = (response.headers && response.headers.get("content-type")) || "";
  if (contentType.includes("text/event-stream")) {
    try {
      const events = parseSsePayloads(text);
      return expectsResponse ? events : [];
    } catch (err) {
      if (!expectsResponse) return [];
      return [
        jsonRpcError(
          isBatch ? null : message?.id,
          -32000,
          `Invalid SSE payload from upstream: ${String(err?.message || err)}`
        )
      ];
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    if (!expectsResponse) return [];
    const snippet = text.trim().slice(0, 200);
    return [
      jsonRpcError(
        isBatch ? null : message?.id,
        -32000,
        `Upstream HTTP ${response.status} non-JSON response`,
        { status: response.status, body: snippet }
      )
    ];
  }

  if (!expectsResponse) return [];

  if (
    maxTransientRetries > 0 &&
    parsed &&
    !Array.isArray(parsed) &&
    parsed.error?.code === -32603 &&
    /temporarily unavailable/i.test(String(parsed.error?.message || ""))
  ) {
    const attempt = Number.isInteger(options._retryAttempt) ? options._retryAttempt : 0;
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    return forwardJsonRpc(message, {
      ...options,
      maxTransientRetries: maxTransientRetries - 1,
      _retryAttempt: attempt + 1
    });
  }

  if (!response.ok && (!parsed || typeof parsed !== "object" || (!parsed.error && !Array.isArray(parsed)))) {
    return [
      jsonRpcError(isBatch ? null : message?.id, -32000, `Upstream HTTP ${response.status}`, {
        status: response.status,
        body: parsed
      })
    ];
  }

  return [parsed];
}

export function startStdioBridge(options = {}) {
  const input = options.input || process.stdin;
  const output = options.output || process.stdout;
  const endpoint = String(options.endpoint || DEFAULT_ENDPOINT).trim() || DEFAULT_ENDPOINT;
  const proKey = String(options.proKey || "").trim();
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;

  let buffer = "";
  let protocolVersion = null;
  let ended = false;
  let inFlight = 0;
  let queue = Promise.resolve();
  let resolveDone;
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });

  function maybeFinish() {
    if (ended && inFlight === 0) resolveDone();
  }

  function emit(payload) {
    if (payload === null || payload === undefined) return;
    output.write(`${JSON.stringify(payload)}\n`);
  }

  function handleLine(rawLine) {
    const line = rawLine.replace(/\r$/, "").trim();
    if (!line) return;

    let message;
    try {
      message = JSON.parse(line);
    } catch {
      emit(jsonRpcError(null, -32700, "Parse error"));
      return;
    }

    if (
      message &&
      !Array.isArray(message) &&
      message.method === "initialize" &&
      message.params?.protocolVersion
    ) {
      protocolVersion = String(message.params.protocolVersion);
    }

    inFlight += 1;
    queue = queue
      .then(() => forwardJsonRpc(message, { endpoint, proKey, fetchImpl, timeoutMs, protocolVersion }))
      .then((responses) => {
        for (const item of responses) {
          if (item && !Array.isArray(item) && item.result?.protocolVersion) {
            protocolVersion = String(item.result.protocolVersion);
          }
          emit(item);
        }
      })
      .catch((err) => {
        if (message && !Array.isArray(message) && !isNotificationMessage(message)) {
          emit(
            jsonRpcError(
              message.id,
              -32603,
              `Internal bridge error: ${String(err?.message || err)}`
            )
          );
        }
      })
      .finally(() => {
        inFlight -= 1;
        maybeFinish();
      });
  }

  input.setEncoding("utf8");
  input.on("data", (chunk) => {
    buffer += chunk;
    let nlIndex;
    while ((nlIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nlIndex);
      buffer = buffer.slice(nlIndex + 1);
      handleLine(line);
    }
  });

  input.on("end", () => {
    if (buffer.trim()) {
      handleLine(buffer);
      buffer = "";
    }
    ended = true;
    maybeFinish();
  });

  input.on("error", () => {
    ended = true;
    maybeFinish();
  });

  input.resume();
  return { done };
}

export function parseCliArgs(argv = [], env = process.env) {
  const opts = {
    help: false,
    version: false,
    endpoint: env.FUNDING_RADAR_MCP_URL || DEFAULT_ENDPOINT,
    proKey: env.FUNDING_RADAR_PRO_KEY || "",
    timeoutMs: Number(env.FUNDING_RADAR_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") opts.help = true;
    else if (arg === "-v" || arg === "--version") opts.version = true;
    else if (arg === "--url" && argv[i + 1]) opts.endpoint = argv[++i];
    else if (arg.startsWith("--url=")) opts.endpoint = arg.slice(6);
    else if (arg === "--pro-key" && argv[i + 1]) opts.proKey = argv[++i];
    else if (arg.startsWith("--pro-key=")) opts.proKey = arg.slice(10);
    else if (arg === "--timeout" && argv[i + 1]) opts.timeoutMs = Number(argv[++i]) || DEFAULT_TIMEOUT_MS;
    else if (arg.startsWith("--timeout=")) opts.timeoutMs = Number(arg.slice(10)) || DEFAULT_TIMEOUT_MS;
  }
  return opts;
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  const opts = parseCliArgs(process.argv.slice(2), process.env);
  if (opts.version) {
    process.stdout.write(`funding-radar-mcp/${VERSION}\n`);
    process.exit(0);
  }
  if (opts.help) {
    process.stdout.write(
      `funding-radar-mcp v${VERSION}\n\n` +
        `Zero-dependency stdio MCP bridge for FundingRadar (${DEFAULT_ENDPOINT}).\n\n` +
        `Options:\n` +
        `  --url <endpoint>      Override MCP endpoint (env: FUNDING_RADAR_MCP_URL)\n` +
        `  --pro-key <key>       Optional Pro Bearer key funding_... (env: FUNDING_RADAR_PRO_KEY)\n` +
        `  --timeout <ms>        Request timeout in ms (default: ${DEFAULT_TIMEOUT_MS})\n` +
        `  -v, --version         Print version\n` +
        `  -h, --help            Print help\n`
    );
    process.exit(0);
  }
  startStdioBridge(opts);
}
