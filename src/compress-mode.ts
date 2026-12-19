import type { CompressRequestConfig } from "headroom-ai";

type CompressMode = NonNullable<CompressRequestConfig["mode"]>;

export const COMPRESS_MODE_ENV = "PI_HEADROOM_COMPRESS_MODE";

/**
 * Pi has no `headroom_retrieve` tool, so any mode that drops content behind a
 * retrieval pointer is unrecoverable for the model. `lossless` keeps every byte
 * the model needs (format-native folds only, no stale-read or dedup pointers),
 * which is why it is the default. `ccr` is excluded because its markers would
 * point at a tool Pi never registers.
 */
export const DEFAULT_COMPRESS_MODE: CompressMode = "lossless";

/** `server` sends no mode, leaving Headroom's default marker-free lossy pipeline. */
const SERVER_DEFAULT = "server";

const ALLOWED_MODES: ReadonlySet<string> = new Set<CompressMode>([
  "lossless",
  "lossless_then_lossy",
  "lossy_inline",
]);

export interface ResolvedCompressMode {
  /** Mode sent as `config.mode`, or undefined to use Headroom's default pipeline. */
  mode: CompressMode | undefined;
  /** Label for `/headroom status`. */
  label: string;
  /** Raw env value that was rejected, so the caller can warn about it once. */
  invalid?: string;
}

/**
 * Resolve the `/v1/compress` mode from `PI_HEADROOM_COMPRESS_MODE`. Unknown values
 * fall back to lossless rather than to a lossier pipeline, so a typo never costs
 * output quality.
 */
export function resolveCompressMode(env: NodeJS.ProcessEnv = process.env): ResolvedCompressMode {
  const raw = (env[COMPRESS_MODE_ENV] ?? "").trim().toLowerCase();
  if (!raw) return { mode: DEFAULT_COMPRESS_MODE, label: DEFAULT_COMPRESS_MODE };
  if (raw === SERVER_DEFAULT) return { mode: undefined, label: "server default (lossy, no retrieval)" };
  if (ALLOWED_MODES.has(raw)) return { mode: raw as CompressMode, label: raw };
  return { mode: DEFAULT_COMPRESS_MODE, label: DEFAULT_COMPRESS_MODE, invalid: raw };
}
