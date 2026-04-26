import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { chmodSync } from "node:fs";

const __root = fileURLToPath(new URL("../../../..", import.meta.url));

/**
 * Bundle generated entry + @webcli/runtime into a single CJS file with a node shebang.
 */
export async function bundleCliEntry(
  absEntry: string,
  outFile: string,
): Promise<void> {
  const runtimeRoot = join(__root, "packages", "runtime", "src", "index.ts");
  await build({
    entryPoints: [absEntry],
    outfile: outFile,
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    sourcemap: true,
    absWorkingDir: dirname(absEntry),
    banner: { js: "#!/usr/bin/env node" },
    alias: {
      "@webcli/runtime": resolve(runtimeRoot),
    },
  });
  chmodSync(outFile, 0o755);
}
