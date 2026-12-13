#!/usr/bin/env node
/**
 * Local preview server for dist/worker.mjs on http://127.0.0.1:8788
 */
import http from "node:http";
import worker from "../dist/worker.mjs";

const PORT = Number(process.env.PORT || 8788);
const env = {
  PUBLIC_BASE_URL: `http://127.0.0.1:${PORT}`,
  SIGNING_SECRET: process.env.SIGNING_SECRET || "local-preview-secret-do-not-use-in-prod",
  SNAPSHOT_TTL_SECONDS: process.env.SNAPSHOT_TTL_SECONDS || "25"
};

const server = http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const url = `http://127.0.0.1:${PORT}${req.url || "/"}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach((val) => headers.append(k, val));
      else if (v !== undefined) headers.set(k, v);
    }
    const request = new Request(url, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : body
    });
    const response = await worker.fetch(request, env, {});
    res.statusCode = response.status;
    response.headers.forEach((val, key) => res.setHeader(key, val));
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`FundingRadar preview listening on http://127.0.0.1:${PORT}`);
});
