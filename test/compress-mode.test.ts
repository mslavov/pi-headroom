import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { compress } from "headroom-ai";
import { createClientPool } from "../src/client-pool.ts";
import { COMPRESS_MODE_ENV, DEFAULT_COMPRESS_MODE, resolveCompressMode } from "../src/compress-mode.ts";

test("defaults to lossless when the env var is unset or blank", () => {
  assert.equal(DEFAULT_COMPRESS_MODE, "lossless");
  assert.deepEqual(resolveCompressMode({}), { mode: "lossless", label: "lossless" });
  assert.equal(resolveCompressMode({ [COMPRESS_MODE_ENV]: "   " }).mode, "lossless");
});

test("accepts the lossy modes, case-insensitively", () => {
  assert.equal(resolveCompressMode({ [COMPRESS_MODE_ENV]: "lossless_then_lossy" }).mode, "lossless_then_lossy");
  assert.equal(resolveCompressMode({ [COMPRESS_MODE_ENV]: " LOSSY_INLINE " }).mode, "lossy_inline");
});

test("server sends no mode so Headroom picks its default pipeline", () => {
  const resolved = resolveCompressMode({ [COMPRESS_MODE_ENV]: "server" });
  assert.equal(resolved.mode, undefined);
  assert.equal(resolved.invalid, undefined);
});

test("ccr and unknown values fall back to lossless and report the bad value", () => {
  for (const bad of ["ccr", "aggressive"]) {
    const resolved = resolveCompressMode({ [COMPRESS_MODE_ENV]: bad });
    assert.equal(resolved.mode, "lossless");
    assert.equal(resolved.invalid, bad);
  }
});

test("config.mode reaches /v1/compress as the snake_cased body field", async () => {
  let body: any;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      body = JSON.parse(raw);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          messages: [{ role: "user", content: "hi" }],
          tokens_before: 10,
          tokens_after: 10,
          tokens_saved: 0,
          compression_ratio: 1,
          transforms_applied: [],
          ccr_hashes: [],
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const pool = createClientPool({ baseUrl: `http://127.0.0.1:${port}`, timeout: 5_000 });
  try {
    await compress([{ role: "user", content: "hi" }], {
      client: pool.get("zai"),
      model: "glm-5.4",
      fallback: false,
      config: { mode: resolveCompressMode({}).mode },
    });
    assert.equal(body.config.mode, "lossless");
  } finally {
    pool.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
