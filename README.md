# WebCLI

## Problem Statement

Many useful web workflows are locked behind browser-only network calls, session state, and undocumented APIs, making them hard to automate reliably from the command line.

## Description

WebCLI turns a user-approved browser session into a semantic CLI and installable agent skill. It records real Chrome network traffic, uses an agent to identify the API calls that satisfy the user's goal, then compiles a standalone `cli.js` with concise commands like `stock-quote` instead of raw endpoint names.

Turn a website into a small **CLI** plus **Claude Skill** by:

1. **Record** a manual session in Chrome (CDP HAR + cookies) — `webcli record --url ... --goals "..."`
2. **Build** a reverse-engineering agent (Claude + `just-bash` in a virtual shell) that writes `openapi.yaml`, `skillNotes.md`, `.env.example` — `webcli build --name <tool>`
3. **Compile** a single `cli.js` and install `SKILL.md` — `webcli compile --name <tool>`

## Requirements

- Bun 1.3+ for the `webcli` OpenTUI shell
- Node 20+ for generated tool CLIs (override with `WEBCLI_NODE` if needed)
- pnpm
- Google Chrome with remote debugging enabled at `chrome://inspect/#remote-debugging`
- `ANTHROPIC_API_KEY` for the `build` step (Opus 4 is used via `WEBCLI_MODEL`, default `claude-4-opus-20250514`)

## Monorepo

- `packages/cli` — `webcli` binary (OpenTUI, chrome-remote-interface, AI SDK, bash-tool)
- `packages/runtime` — shared OpenAPI → `fetch` execution for generated CLIs

## Environment

The CLI loads `./.env` from the current working directory (not only for `build`). Set `ANTHROPIC_API_KEY` and, if you like, `WEBCLI_MODEL` (default: `claude-4-opus-20250514`). `@ai-sdk/anthropic` v3+ is required for AI SDK 6 (v1 provider models are rejected).

## Quick start

```bash
pnpm install
pnpm run build
pnpm exec -- webcli --help
```

The root `package.json` depends on `@webcli/cli` so `webcli` is linked in `node_modules/.bin/`. If pnpm invokes the shim through Node, the entrypoint re-execs itself under Bun so OpenTUI can load.

## TUI behavior

Human-controlled commands render with OpenTUI. Flags still work for automation, but missing values prompt inside the TUI:

```bash
pnpm exec -- webcli record
pnpm exec -- webcli record --url "https://example.com" --goals "Extract quote data"
pnpm exec -- webcli build --name example-com
pnpm exec -- webcli compile --name example-com
```

`record` connects to your active Chrome profile through Chrome's DevTools remote debugging endpoint, following the same `DevToolsActivePort` WebSocket flow used by Chrome DevTools MCP `--autoConnect`. It does not copy your Chrome profile into `.webcli/`. Chrome will ask you to approve the debugging session before recording starts.

`compile` writes both `.webcli/tools/<name>/skill/SKILL.md` and installs the project skill at `.claude/skills/<name>/SKILL.md` by default. Use `--no-install-skill` to only write the local tool-folder skill.

The reverse-engineering agent streams one live row per event type: reasoning, assistant response, tool call params, tool output, step status, and errors. Set `WEBCLI_NO_TUI=1` for plain terminal output in non-interactive scripts.

## Run a compiled tool

Forward flags to the generated CLI (positional options are enabled on the `run` subcommand):

```bash
webcli run apple-stock stock-quote --symbol aapl.us
# equivalent:
webcli run apple-stock -- stock-quote --symbol aapl.us
```

## Smoke test

```bash
pnpm --filter @webcli/cli run test:smoke
```

## Seeded HAR (when a site is behind Cloudflare)

`https://investor.apple.com/...` often returns a Cloudflare challenge to automated clients. For CI or scripted tests, you can seed a tool folder with a static HAR (see `scripts/seed-apple-har.mjs` using a public Stooq CSV for AAPL), then `webcli build` / `compile` as usual. Use `webcli record` in a real browser to capture a live session when the site is reachable.

## Layout

Recordings and outputs live under `./.webcli/tools/<name>/` (per-project, not global PATH). Add `.webcli/` to your `.gitignore`.

## License

MIT