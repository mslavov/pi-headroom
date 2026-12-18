/**
 * Per-provider HeadroomClient pool.
 *
 * Headroom's Agent Usage panel groups /v1/compress requests by the X-Headroom-Stack
 * header. headroom-ai sends that header from the client's `stack` option, and
 * `compress()` ignores its per-call `stack` when a client is passed in, so each Pi
 * stack (normally one per provider, see `stackFor`) gets its own long-lived client
 * instead of one shared client.
 */

import { HeadroomClient } from "headroom-ai";
import type { HeadroomClientOptions } from "headroom-ai";

/** Stack used when Pi reports no provider (e.g. before a model is selected). */
export const DEFAULT_STACK = "pi";

const MAX_STACK_LENGTH = 64;

/**
 * Normalize a Pi provider id into a safe X-Headroom-Stack value.
 *
 * Provider ids come from user config (models.json), so anything outside
 * [a-z0-9._-] is dropped to keep header values and dashboard labels predictable.
 */
export function normalizeStack(provider: string | undefined | null): string {
  const cleaned = (provider ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, MAX_STACK_LENGTH);
  return cleaned || DEFAULT_STACK;
}

/**
 * Providers that route to models from other vendors. Their provider id alone hides
 * the model family, which Headroom would otherwise infer from the model name.
 */
const DEFAULT_ROUTER_PROVIDERS = ["cursor"];

/** Comma-separated extra router provider ids, e.g. `smart-router,openrouter`. */
export const ROUTER_PROVIDERS_ENV = "PI_HEADROOM_ROUTER_PROVIDERS";

/**
 * Router providers: the built-in defaults plus any listed in PI_HEADROOM_ROUTER_PROVIDERS.
 * Entries that normalize to nothing are skipped rather than mapped to the `pi` fallback.
 */
export function routerProviders(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const routers = new Set(DEFAULT_ROUTER_PROVIDERS);
  for (const entry of (env[ROUTER_PROVIDERS_ENV] ?? "").split(",")) {
    if (/[a-z0-9._-]/i.test(entry)) routers.add(normalizeStack(entry));
  }
  return routers;
}

/** Same families, in the same order, as Headroom's model-name fallback in `_classify_agent_from_log`. */
const MODEL_FAMILIES = ["codex", "claude", "gemini"] as const;

/**
 * Choose the X-Headroom-Stack value for a Pi provider/model pair.
 *
 * A stack tag outranks Headroom's model-name guess, so a router provider with a
 * named model (e.g. `cursor/claude-opus-5-5`) gets a combined tag such as
 * `cursor-claude` ("Cursor Claude" on the dashboard) to keep both the route and the
 * family. Routers with opaque ids like `default` or `auto` stay as the provider.
 */
export function stackFor(
  provider: string | undefined | null,
  modelId?: string | null,
  routers: ReadonlySet<string> = routerProviders(),
): string {
  const base = normalizeStack(provider);
  if (!routers.has(base)) return base;

  const model = (modelId ?? "").toLowerCase();
  const family = MODEL_FAMILIES.find((f) => model.includes(f));
  return family ? normalizeStack(`${base}-${family}`) : base;
}

export interface PoolClient {
  close(): void;
}

export interface ClientPool<C extends PoolClient> {
  /**
   * Return the client for this stack, creating it on first use. Accepts a raw provider
   * id or a `stackFor()` result; both are normalized the same way.
   */
  get(stack?: string | null): C;
  /** Close every client and forget them; later `get` calls create fresh clients. */
  closeAll(): void;
}

export function createClientPool<C extends PoolClient = HeadroomClient>(
  options: Pick<HeadroomClientOptions, "baseUrl" | "timeout">,
  factory: (opts: HeadroomClientOptions) => C = (opts) => new HeadroomClient(opts) as unknown as C,
): ClientPool<C> {
  const clients = new Map<string, C>();

  return {
    get(rawStack) {
      const stack = normalizeStack(rawStack);
      let client = clients.get(stack);
      if (!client) {
        client = factory({ ...options, fallback: true, stack });
        clients.set(stack, client);
      }
      return client;
    },
    closeAll() {
      for (const client of clients.values()) client.close();
      clients.clear();
    },
  };
}
