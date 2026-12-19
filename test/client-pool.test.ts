import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { HeadroomClientOptions } from "headroom-ai";
import { compress } from "headroom-ai";
import {
  createClientPool,
  normalizeStack,
  routerProviders,
  stackFor,
  DEFAULT_STACK,
  ROUTER_PROVIDERS_ENV,
} from "../src/client-pool.ts";

class FakeClient {
  closed = 0;
  readonly options: HeadroomClientOptions;
  constructor(options: HeadroomClientOptions) {
    this.options = options;
  }
  close() {
    this.closed++;
  }
}

function fakePool() {
  const created: FakeClient[] = [];
  const pool = createClientPool({ baseUrl: "http://127.0.0.1:1", timeout: 1_000 }, (opts) => {
    const client = new FakeClient(opts);
    created.push(client);
    return client;
  });
  return { pool, created };
}

test("same provider reuses one client", () => {
  const { pool, created } = fakePool();
  const a = pool.get("zai");
  const b = pool.get("zai");
  assert.equal(a, b);
  assert.equal(created.length, 1);
});

test("different providers get separate clients tagged with their stack", () => {
  const { pool, created } = fakePool();
  pool.get("zai");
  pool.get("kimi-coding");
  pool.get("cursor");
  assert.deepEqual(
    created.map((c) => c.options.stack),
    ["zai", "kimi-coding", "cursor"],
  );
  for (const c of created) {
    assert.equal(c.options.baseUrl, "http://127.0.0.1:1");
    assert.equal(c.options.timeout, 1_000);
    assert.equal(c.options.fallback, true);
  }
});

test("missing or empty provider falls back to the default stack", () => {
  const { pool, created } = fakePool();
  pool.get(undefined);
  pool.get(null);
  pool.get("");
  pool.get("   ");
  assert.equal(created.length, 1);
  assert.equal(created[0].options.stack, DEFAULT_STACK);
});

test("normalizeStack lowercases, strips unsafe characters, and truncates", () => {
  assert.equal(normalizeStack("  Kimi-Coding "), "kimi-coding");
  assert.equal(normalizeStack("zai\r\nX-Evil: 1"), "zaix-evil1");
  assert.equal(normalizeStack("local pi/adapted"), "localpiadapted");
  assert.equal(normalizeStack("llama.cpp"), "llama.cpp");
  assert.equal(normalizeStack("x".repeat(200)).length, 64);
  assert.equal(normalizeStack("!!!"), DEFAULT_STACK);
});

const defaultRouters = routerProviders({});
const withSmartRouter = routerProviders({ [ROUTER_PROVIDERS_ENV]: "smart-router" });

test("routerProviders defaults to cursor only", () => {
  assert.deepEqual([...defaultRouters], ["cursor"]);
});

test("routerProviders adds normalized entries from the env var and skips junk", () => {
  const routers = routerProviders({ [ROUTER_PROVIDERS_ENV]: " Smart-Router , ,!!!,openrouter," });
  assert.deepEqual([...routers].sort(), ["cursor", "openrouter", "smart-router"]);
});

test("stackFor combines router providers with a recognizable model family", () => {
  assert.equal(stackFor("cursor", "claude-opus-5-5", defaultRouters), "cursor-claude");
  assert.equal(stackFor("cursor", "gemini-4-neon", defaultRouters), "cursor-gemini");
  assert.equal(stackFor("cursor", "gpt-5.3-codex", defaultRouters), "cursor-codex");
  assert.equal(stackFor("Cursor", "Claude-Sonnet-5-5", defaultRouters), "cursor-claude");
  assert.equal(stackFor("smart-router", "claude-haiku-5-5", withSmartRouter), "smart-router-claude");
});

test("stackFor treats smart-router as a plain provider unless configured as a router", () => {
  assert.equal(stackFor("smart-router", "claude-haiku-5-5", defaultRouters), "smart-router");
});

test("stackFor keeps the plain provider for opaque router models", () => {
  assert.equal(stackFor("cursor", "default", defaultRouters), "cursor");
  assert.equal(stackFor("cursor", "auto", defaultRouters), "cursor");
  assert.equal(stackFor("cursor", undefined, defaultRouters), "cursor");
  assert.equal(stackFor("smart-router", "auto", withSmartRouter), "smart-router");
});

test("stackFor leaves non-router providers alone even when the model names a family", () => {
  assert.equal(stackFor("anthropic", "claude-opus-5-5", defaultRouters), "anthropic");
  assert.equal(stackFor("google", "gemini-4-neon", defaultRouters), "google");
  assert.equal(stackFor("zai", "glm-5.4", defaultRouters), "zai");
  assert.equal(stackFor("kimi-coding", "k3.1-pro", defaultRouters), "kimi-coding");
  assert.equal(stackFor(undefined, "claude-opus-5-5", defaultRouters), DEFAULT_STACK);
});

test("pool keyed by stackFor gives cursor-claude and plain cursor separate clients", () => {
  const { pool, created } = fakePool();
  pool.get(stackFor("cursor", "claude-opus-5-5", defaultRouters));
  pool.get(stackFor("cursor", "default", defaultRouters));
  pool.get(stackFor("cursor", "claude-sonnet-5-5", defaultRouters));
  assert.deepEqual(created.map((c) => c.options.stack), ["cursor-claude", "cursor"]);
});

test("providers that normalize to the same stack share a client", () => {
  const { pool, created } = fakePool();
  assert.equal(pool.get("ZAI"), pool.get("zai"));
  assert.equal(created.length, 1);
});

test("closeAll closes every client and later gets create fresh ones", () => {
  const { pool, created } = fakePool();
  pool.get("zai");
  pool.get("google");
  pool.closeAll();
  assert.deepEqual(created.map((c) => c.closed), [1, 1]);

  const fresh = pool.get("zai");
  assert.notEqual(fresh, created[0]);
  assert.equal(created.length, 3);
});

test("real HeadroomClient sends X-Headroom-Stack on /v1/compress", async () => {
  const seen: { path?: string; stack?: string } = {};
  const server = createServer((req, res) => {
    seen.path = req.url;
    seen.stack = req.headers["x-headroom-stack"] as string | undefined;
    req.resume();
    req.on("end", () => {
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
      client: pool.get("kimi-coding"),
      model: "k3.1-pro",
      fallback: false,
    });
    assert.equal(seen.path, "/v1/compress");
    assert.equal(seen.stack, "kimi-coding");
  } finally {
    pool.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
