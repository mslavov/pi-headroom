# pi-headroom

Transparent LLM context compression for [Pi](https://github.com/mariozechner/pi-coding-agent) using [Headroom](https://github.com/chopratejas/headroom). Automatically compresses conversation context before every LLM call, saving 70–95% of tokens without changing your workflow.

**Zero-config:** The extension automatically installs the Headroom proxy (`pip install headroom-ai[proxy]`), starts it on session start, and stops it on exit. You don't need to touch the proxy manually.

## How It Works

```
Session start → auto-install headroom-ai[proxy] → spawn proxy on :8787
                                                          ↓
User prompt → Pi builds context → pi-headroom compresses → LLM receives compressed context
                                                          ↓
Session exit → proxy stopped automatically
```

1. **`session_start`**: Checks if proxy is running. If not, installs `headroom-ai[proxy]` via pip (if needed), spawns it as a background process, and polls until healthy.
2. **`context` event**: Before every LLM call, converts Pi messages to OpenAI format, sends them to the proxy for compression, converts back, and returns compressed messages.
3. **`session_shutdown`**: Gracefully stops the proxy (only if the extension started it).

## Prerequisites

- **Python ≥ 3.10** — needed to run the Headroom proxy (the extension auto-installs it via pip)

That's it. The extension handles everything else.

## Installation

```bash
# From local path (development)
pi install ./pi-headroom

# From npm (once published)
pi install npm:pi-headroom

# Quick test without installing
pi -e ./pi-headroom
```

## Configuration

| Env Variable     | Default                 | Description                                                |
|------------------|-------------------------|------------------------------------------------------------|
| `HEADROOM_URL`   | _(none)_                | Set to use your own proxy. **Disables auto-management.**   |
| `HEADROOM_PORT`  | `8787`                  | Port for the auto-managed proxy                            |
| `PI_HEADROOM_ROUTER_PROVIDERS` | _(none)_  | Extra comma-separated router provider ids, added to `cursor` (see [Dashboard attribution](#dashboard-attribution)) |
| `PI_HEADROOM_COMPRESS_MODE` | `lossless` | Compression mode sent to `/v1/compress` (see [Compression mode](#compression-mode)) |

### Auto-management vs. manual mode

- **No env vars set** (default): The extension auto-installs, auto-starts, and auto-stops the proxy. Zero-config.
- **`HEADROOM_URL` set**: The extension skips auto-management and health-checks the URL you provide. You manage the proxy yourself.
- **`HEADROOM_PORT` set**: The auto-managed proxy starts on your chosen port instead of 8787.

## Compression mode

Pi has no `headroom_retrieve` tool, so the model cannot fetch anything Headroom drops. The extension therefore asks for `lossless` compression by default. That mode applies only formatting folds such as JSON minification and dedupe, and it never replaces content with a retrieval pointer.

| `PI_HEADROOM_COMPRESS_MODE` | Behavior |
|-----------------------------|----------|
| `lossless` (default)        | No information loss. Smaller savings. |
| `lossless_then_lossy`       | Lossless first, then lossy compression for what is still large. |
| `lossy_inline`              | Lossy compression inline. |
| `server`                    | Sends no mode, so Headroom uses its default lossy pipeline. |

`ccr` and unknown values fall back to `lossless` with a warning, because CCR markers point at a tool Pi never registers. `/headroom status` shows the active mode.

## Dashboard attribution

Every compress call sends an `X-Headroom-Stack` header named after the active Pi provider. Headroom's dashboard uses it to show a separate Agent Usage row per provider instead of one "Compress" row.

| Pi provider/model           | Stack sent      | Dashboard row |
|-----------------------------|-----------------|---------------|
| `zai/glm-5.4`               | `zai`           | Zai           |
| `kimi-coding/k3.1-pro`      | `kimi-coding`   | Kimi Coding   |
| `anthropic/claude-opus-5-5` | `anthropic`     | Claude        |
| `google/gemini-3.1-pro-preview` | `google`    | Gemini        |
| `cursor/default`            | `cursor`        | Cursor        |
| `cursor/claude-opus-5-5`    | `cursor-claude` | Cursor Claude |

A stack tag takes priority over Headroom's model-name guess. For **router providers**, which serve models from other vendors, the extension adds the model family (`claude`, `gemini` or `codex`) when the model id names one. That way the row shows both the route and the model family. `cursor` is a router by default; add others with `PI_HEADROOM_ROUTER_PROVIDERS=smart-router,openrouter`.

Stack values are lowercased and limited to `a-z`, `0-9`, `.`, `_` and `-`. When Pi reports no provider, the stack is `pi`. `/headroom status` shows the stack used for the last call.

## Commands

### `/headroom [on|off|status]`

Toggle compression or show status.

- `/headroom` or `/headroom status` — Show current state, proxy mode, and session compression stats
- `/headroom on` — Enable compression (auto-starts proxy if needed)
- `/headroom off` — Disable compression (passthrough mode)

### `/headroom-health`

Check proxy health and show diagnostics. Shows whether the proxy is managed by the extension or external.

## Status Bar

The extension shows progress and compression status in Pi's footer:

- `⏳ Installing headroom-ai...` — Auto-installing the proxy
- `⏳ Starting Headroom proxy...` — Spawning the proxy
- `✓ Headroom` — Proxy online, ready to compress
- `✓ Headroom -42% (1,234 saved)` — Last compression result
- `⚠ Headroom offline` — Proxy unavailable, using uncompressed context
- `○ Headroom off` — Compression disabled by user

## Behavior

- **Zero-config**: Installs and starts the proxy automatically on first use
- **Smart detection**: Won't reinstall or restart if already running (e.g., you started it manually)
- **Graceful fallback**: If anything fails, Pi continues with uncompressed context
- **Crash recovery**: If the proxy crashes mid-session, one automatic restart is attempted
- **Clean shutdown**: The proxy is stopped on session exit (only if the extension started it)
- **Cross-platform**: Works on macOS, Linux, and Windows

## Architecture

```
pi-headroom/
├── package.json          # Pi package manifest
├── tsconfig.json
├── src/
│   ├── index.ts          # Extension: context hook, lifecycle, commands
│   ├── client-pool.ts    # Per-provider Headroom clients and X-Headroom-Stack values
│   ├── compress-mode.ts  # PI_HEADROOM_COMPRESS_MODE → /v1/compress config.mode
│   ├── format-bridge.ts  # Pi-AI ↔ OpenAI message format conversion
│   └── proxy-manager.ts  # Auto-install, start, stop, health check
└── README.md
```

## License

MIT
