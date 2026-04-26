import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export type EnvMap = Record<string, string>;

/**
 * Load KEY=value lines from a .env file. Does not expand variable substitution.
 * Ignores empty lines and # comments.
 */
export function loadEnvFile(path: string): EnvMap {
  if (!existsSync(path)) {
    return {};
  }
  const text = readFileSync(path, "utf8");
  const out: EnvMap = {};
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const eq = t.indexOf("=");
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1);
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

/**
 * Default .env next to a CLI script (e.g. cli.js in tool dir).
 */
export function defaultEnvPath(scriptUrlOrPath: string | URL): string {
  const p =
    typeof scriptUrlOrPath === "string" && !scriptUrlOrPath.startsWith("file:")
      ? scriptUrlOrPath
      : fileURLToPath(
          typeof scriptUrlOrPath === "string"
            ? new URL(scriptUrlOrPath)
            : scriptUrlOrPath,
        );
  return resolve(dirname(p), ".env");
}

/**
 * Merge process.env (snapshot) with loaded file, file wins.
 */
export function mergeEnv(
  filePath: string,
  base: NodeJS.ProcessEnv = process.env,
): EnvMap {
  const f = loadEnvFile(filePath);
  return { ...base, ...f } as EnvMap;
}
