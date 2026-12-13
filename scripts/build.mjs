#!/usr/bin/env node
/**
 * Inlines src/page.html into src/worker.mjs and emits dist/worker.mjs.
 * Zero dependencies. Fails loudly if the output is not self-contained or >= 450 KB.
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFile(join(root, p), "utf8");

const workerSrc = await read("src/worker.mjs");
const pageHtml = await read("src/page.html");
const marker = 'const PAGE_HTML = "__PAGE_HTML__";';

if (!workerSrc.includes(marker)) {
  throw new Error(`build: marker ${marker} not found in src/worker.mjs`);
}
if (pageHtml.length < 2000) {
  throw new Error("build: src/page.html looks too small; refusing to ship an empty dashboard");
}

// Use a function replacer so `$$`, `$&`, etc. inside HTML/JS are preserved verbatim.
const out = workerSrc.replace(
  marker,
  () => `const PAGE_HTML = ${JSON.stringify(pageHtml)};`
);

// Zero runtime dependencies: no bare imports, no require().
if (/^\s*import\s/m.test(out) || /\brequire\s*\(/.test(out)) {
  throw new Error("build: output contains an import/require; FundingRadar must stay dependency-free");
}

const bytes = Buffer.from(out, "utf8");
if (bytes.length > 450 * 1024) {
  throw new Error(`build: dist/worker.mjs is ${bytes.length} B (> 450 KB budget)`);
}

await mkdir(join(root, "dist"), { recursive: true });
const sha256 = createHash("sha256").update(bytes).digest("hex");
await writeFile(join(root, "dist/worker.mjs"), bytes);

const manifest = {
  name: "funding-radar",
  version: "1.0.0",
  builtAt: new Date().toISOString(),
  bytes: bytes.length,
  kib: Number((bytes.length / 1024).toFixed(1)),
  sha256,
  exportsFetch:
    /export default\s*\{\s*fetch\b/.test(out) && out.includes("export async function fetch"),
  exportsScheduled:
    /export default\s*\{[^}]*\bscheduled\b[^}]*\}/.test(out) &&
    out.includes("export async function scheduled"),
  zeroRuntimeDependencies: true,
  pageHtmlBytes: Buffer.byteLength(pageHtml, "utf8")
};
await writeFile(join(root, "dist/manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

console.log(
  `built dist/worker.mjs  ${manifest.bytes} B (${manifest.kib} KiB)  sha256=${sha256.slice(0, 16)}…  exportsFetch=${manifest.exportsFetch}  exportsScheduled=${manifest.exportsScheduled}`
);
