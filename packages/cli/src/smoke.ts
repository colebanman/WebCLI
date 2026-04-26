/**
 * Smoke test: generate a minimal OpenAPI, compile to cli.js, run --help.
 * No network, no Anthropic key.
 */
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { generateCliSource } from "./compiler/codegen.js";
import { bundleCliEntry } from "./compiler/bundle.js";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const spec = {
  openapi: "3.1.0",
  info: { title: "smoke-api", version: "1.0.0" },
  servers: [{ url: "https://httpbin.org" }],
  paths: {
    "/get": {
      get: {
        operationId: "httpbinGet",
        summary: "GET echo",
        responses: { "200": { description: "ok" } },
      },
    },
  },
} as const;

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
  const out = join(root, ".webcli", "tools", "smoke");
  mkdirSync(out, { recursive: true });
  const entry = join(out, "gen", "entry.ts");
  mkdirSync(dirname(entry), { recursive: true });
  writeFileSync(entry, generateCliSource(spec as never), "utf8");
  const cli = join(out, "cli.js");
  await bundleCliEntry(entry, cli);
  if (!existsSync(cli)) {
    throw new Error("bundle failed");
  }
  const r = spawnSync(process.execPath, [cli, "--help"], { encoding: "utf8" });
  if (r.status !== 0) {
    console.error(r.stderr);
    process.exit(r.status ?? 1);
  }
  console.log(r.stdout.slice(0, 500));
  console.log("[smoke] ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
