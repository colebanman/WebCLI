import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runReverseEngineerAgent } from "../agent/loop.js";
import { toolDir } from "../paths.js";
import type { WebCliTui } from "../tui/session.js";

function syncCookieToEnv(tdir: string, tui?: WebCliTui) {
  const cookieF = join(tdir, "cookies.json");
  const envF = join(tdir, ".env");
  if (!existsSync(cookieF) || existsSync(envF)) return;
  try {
    const raw = JSON.parse(readFileSync(cookieF, "utf8")) as {
      cookies?: { name: string; value: string }[];
    };
    const c = Array.isArray(raw) ? (raw as { name: string; value: string }[]) : raw.cookies;
    if (c?.length) {
      const line = c.map((x) => `${x.name}=${x.value}`).join("; ");
      writeFileSync(
        envF,
        `WEBCLI_BASE_URL=\nCOOKIE=${line}\n`,
        "utf8",
      );
      tui?.add("status", "Env", "wrote .env with COOKIE from cookies.json (review secrets)");
      if (!tui) {
        console.log(`[webcli] Wrote .env with COOKIE from cookies.json (review secrets).`);
      }
    }
  } catch {
    /* ignore */
  }
}

export type BuildOptions = { cwd: string; name: string; model?: string; tui?: WebCliTui };

export async function runBuild(opts: BuildOptions): Promise<void> {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error(
      "Set ANTHROPIC_API_KEY in the environment to run the reverse-engineering agent.",
    );
  }
  const tdir = toolDir(opts.cwd, opts.name);
  if (!existsSync(join(tdir, "recording.har"))) {
    throw new Error(`No recording in ${tdir}. Run \`webcli record\` first.`);
  }
  opts.tui?.add("status", "Build", `running reverse-engineering agent for ${opts.name}`);
  await runReverseEngineerAgent(tdir, opts.model, opts.tui);
  syncCookieToEnv(tdir, opts.tui);
}
