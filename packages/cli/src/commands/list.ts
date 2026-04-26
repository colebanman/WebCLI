import { readdirSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
export function listTools(cwd: string): { name: string; hasCli: boolean; hasHar: boolean }[] {
  const root = join(cwd, ".webcli", "tools");
  if (!existsSync(root)) return [];
  const out: { name: string; hasCli: boolean; hasHar: boolean }[] = [];
  for (const name of readdirSync(root)) {
    const p = join(root, name);
    if (!statSync(p).isDirectory()) continue;
    out.push({
      name,
      hasCli: existsSync(join(p, "cli.js")),
      hasHar: existsSync(join(p, "recording.har")),
    });
  }
  return out;
}

export function runList(cwd: string): void {
  const t = listTools(cwd);
  if (!t.length) {
    console.log("No tools under .webcli/tools yet.");
    return;
  }
  for (const x of t) {
    const flags = [x.hasHar ? "har" : "—", x.hasCli ? "cli" : "—"].join("/");
    console.log(`${x.name}  [${flags}]`);
  }
}
