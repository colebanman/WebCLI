# WebCLI — agent guide

This repository is a **pnpm monorepo** that implements **WebCLI**: a CLI that (1) records a real browser session to HAR, (2) runs a reverse-engineering agent to produce an OpenAPI spec and notes, and (3) compiles a **standalone `cli.js`** plus optional **Claude `SKILL.md`**.

**Not** a Prime/Verifiers “environment” project. If you add eval environments elsewhere, use `environments/AGENTS.md` and `prime env init` as appropriate.

## Product summary

| Step | Command | What it does |
| --- | --- | --- |
| Record | `webcli record` | Chrome DevTools connection + CDP; writes `recording.har`, `cookies.json`, `metadata.json` under `.webcli/tools/<name>/` |
| Build | `webcli build` | `ToolLoopAgent` (Claude + bash/just-bash) reads the recording; writes `openapi.yaml`, notes, etc. |
| Compile | `webcli compile` | Codegen from OpenAPI → `gen/entry.ts` → **esbuild** bundle → `cli.js` + skill files |
| Run | `webcli run <name> …` | Spawns the generated `cli.js` (defaults to `node`; see `WEBCLI_NODE`) |

- **UI**: The top-level `webcli` app uses [OpenTUI](https://github.com/anomalyco/opentui) (`@opentui/core`) for interactive flows; it **re-execs under Bun** when a Node shim starts the process so OpenTUI can load. Set `WEBCLI_NO_TUI=1` to force plain stdio in scripts/CI.
- **Secrets**: `ANTHROPIC_API_KEY` (and optional `WEBCLI_MODEL`) for build; the CLI loads `./.env` from the current working directory.

## Build & run (agents)

- After editing **`packages/runtime`** or **`packages/cli`** TypeScript: `pnpm run build` (runs `tsc` in each package).
- From repo root (with `@webcli/cli` linked): `pnpm exec -- webcli --help`.
- `packages/cli` dev: `pnpm --filter @webcli/cli run dev` (uses Bun; see that package’s `package.json`).

## Repository layout (source tree)

High-level; omitting `node_modules/`, `dist/`, and per-tool data under `.webcli/`.

```text
.
├── package.json                 # root scripts; devDependency on @webcli/cli for bin link
├── pnpm-workspace.yaml
├── tsconfig.json                # base TS config (NodeNext)
├── README.md
├── AGENTS.md                    # this file
├── examples/
│   └── twitter-recipe.md
├── scripts/
│   └── seed-apple-har.mjs        # seed synthetic HAR when sites block automation
└── packages/
    ├── runtime/                  # @webcli/runtime — used by *generated* CLIs
    │   ├── package.json
    │   ├── tsconfig.json
    │   └── src/
    │       ├── index.ts          # public entry
    │       ├── request.ts        # OpenAPI → fetch
    │       ├── openapi-helpers.ts
    │       ├── env.ts
    │       └── output.ts
    └── cli/                      # @webcli/cli — webcli top-level binary
        ├── package.json
        ├── tsconfig.json
        └── src/
            ├── index.ts          # commander CLI; OpenTUI; Bun re-exec
            ├── paths.ts         # .webcli root + toolDir helpers
            ├── smoke.ts         # no-network smoke: codegen + bundle + --help
            ├── commands/
            │   ├── record.ts    # HAR + metadata; optional TUI hooks
            │   ├── build.ts     # calls agent; cookie → .env helper
            │   ├── compile.ts   # codegen, bundle, skill install
            │   ├── list.ts
            │   └── run.ts        # spawns generated cli.js
            ├── recorder/
            │   ├── chrome.ts    # headed Chrome via chrome-launcher
            │   ├── cdp.ts       # HAR + banner injection
            │   ├── har.ts
            │   └── banner.ts
            ├── agent/
            │   ├── loop.ts      # ToolLoopAgent; streams events to TUI
            │   ├── sandbox.ts   # just-bash overlay + network allowlist
            │   ├── prompt.ts
            │   └── tools.ts     # submit_artifacts, etc.
            ├── compiler/
            │   ├── codegen.ts   # OpenAPI → TypeScript CLI source
            │   ├── bundle.ts    # esbuild
            │   ├── skill.ts     # SKILL.md generation / install
            │   └── naming.ts
            ├── tui/
            │   └── session.ts   # OpenTUI session wrapper; stream rows
            └── util/
                └── slug.ts
```

## Per-package notes

### `packages/runtime` (`@webcli/runtime`)

Shared **runtime** for **generated** `cli.js` files: request building, env, pretty output. The top-level `webcli` CLI does not re-export this; generated code imports it.

### `packages/cli` (`@webcli/cli`)

- **Entry**: `src/index.ts` — subcommands: `record`, `build`, `compile`, `rebuild`, `list`, `run`.
- **Recorder**: `src/recorder/*` — real Chrome, CDP HAR, optional in-page “stop” banner.
- **Agent**: `src/agent/loop.ts` — AI SDK `ToolLoopAgent` + bash tools; streams reasoning/tool/response events to the TUI when active.
- **Compiler**: `src/compiler/*` — OpenAPI parse → TS → esbuild `cli.js`.
- **TUI**: `src/tui/session.ts` — OpenTUI panel + one line per event type; fallback logging when TUI is off or non-TTY.

## Project-local data (not in git by default)

When you run `record` / `build` / `compile`, artifacts live under:

```text
.webcli/tools/<tool-name>/
  recording.har
  metadata.json
  cookies.json
  openapi.yaml               # after build
  gen/entry.ts               # generated, then bundled
  cli.js                     # after compile
  transcript.log             # agent log append
  skill/ or installed skill  # per compile options
```

Add `.webcli/` to the root `.gitignore` so HAR/cookies/skills are not committed.

## Conventions for changes

- Keep generated-tool behavior in **`packages/runtime`** and **compiler**; keep Chrome/CDP and agent in **`packages/cli`**.
- Do not assume **Node** can `import` `@opentui/core` directly (use Bun for the TUI path or dynamic import after re-exec). Prefer existing `tui/session.ts` rather than new terminal libraries.
- After TS edits: `pnpm run build` before hand-testing `pnpm exec -- webcli …`.

## Quick reference (files ↔ responsibility)

| Area | Main files |
| --- | --- |
| CLI wiring | `packages/cli/src/index.ts` |
| HAR / Chrome | `packages/cli/src/recorder/*.ts` |
| LLM + tools | `packages/cli/src/agent/*.ts` |
| OpenAPI → CLI | `packages/cli/src/compiler/*.ts` |
| Generated CLI runtime | `packages/runtime/src/*.ts` |
| Live terminal UI | `packages/cli/src/tui/session.ts` |

For end-user product behavior and command examples, see [README.md](./README.md).
