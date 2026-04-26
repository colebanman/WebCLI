import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { createCdpRecorder } from "../recorder/cdp.js";
import { connectToUserChrome } from "../recorder/chrome.js";
import { defaultChromeUserDataDir, toolDir, webcliRoot } from "../paths.js";
import { slugify } from "../util/slug.js";
import { uniqueOriginsFromEntries } from "../recorder/har.js";
import type { WebCliTui } from "../tui/session.js";

export type RecordOptions = {
  cwd: string;
  name?: string;
  url: string;
  goals: string;
  profileDir?: string;
  tui?: WebCliTui;
};

function ensureGitignore(cwd: string) {
  const p = join(webcliRoot(cwd), ".gitignore");
  if (existsSync(p)) return;
  try {
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, ["*", "!.gitignore", ""].join("\n"), "utf8");
  } catch {
    /* ignore */
  }
}

function warnIfRootUnignored(cwd: string) {
  const g = join(cwd, ".gitignore");
  if (!existsSync(g)) return;
  const s = readFileSync(g, "utf8");
  if (s.includes(".webcli")) return;
  console.warn(
    "[webcli] Add `.webcli/` to your root .gitignore to avoid committing HAR, cookies, and .env",
  );
}

export async function runRecord(opts: RecordOptions): Promise<{
  toolName: string;
  toolPath: string;
  harPath: string;
}> {
  const name = opts.name
    ? slugify(opts.name)
    : slugify(new URL(opts.url).hostname || "site");
  const tdir = toolDir(opts.cwd, name);
  mkdirSync(tdir, { recursive: true });
  ensureGitignore(opts.cwd);
  warnIfRootUnignored(opts.cwd);

  const userDataDir = opts.profileDir ?? defaultChromeUserDataDir();
  opts.tui?.add("status", "Chrome", `connecting to user Chrome profile at ${userDataDir}`);
  const chrome = connectToUserChrome(userDataDir);
  opts.tui?.add("status", "Chrome", `waiting for Chrome DevTools approval on port ${chrome.port}`);
  const { handle, onStopRequested } = createCdpRecorder(chrome, opts.url);
  await handle.runDiscovery();
  opts.tui?.add("success", "Chrome", "connected to user browser");

  const shutdown = async () => {
    const { har, rawEntries, cookies } = await handle.stop();
    const harPath = join(tdir, "recording.har");
    writeFileSync(harPath, JSON.stringify(har, null, 2), "utf8");
    writeFileSync(join(tdir, "cookies.json"), JSON.stringify(cookies, null, 2), "utf8");
    const metadata = {
      name,
      startUrl: opts.url,
      goals: opts.goals,
      recordedAt: new Date().toISOString(),
      origins: uniqueOriginsFromEntries(rawEntries),
    };
    writeFileSync(join(tdir, "metadata.json"), JSON.stringify(metadata, null, 2), "utf8");
    opts.tui?.add("success", "Saved", harPath);
    return { toolName: name, toolPath: tdir, harPath };
  };

  return await new Promise((resolve, reject) => {
    let done = false;
    let offBanner: () => void = () => {};
    const finish = () => {
      if (done) return;
      done = true;
      offBanner();
      shutdown()
        .then((r) => resolve(r))
        .catch(reject);
    };
    offBanner = onStopRequested(finish);
    opts.tui
      ?.waitForEnter("Recording. Use Chrome normally, then press Enter here or Stop in the page banner.")
      .then(() => {
        if (!done) finish();
      })
      .catch(reject);
    if (!opts.tui) {
      console.log(
        `[webcli] Recording in user Chrome. Remote debugging on port ${chrome.port}. ` +
          `When finished, press Enter here or use Stop in the page banner.\n`,
      );
      void import("node:readline/promises").then(async (readline) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        try {
          await rl.question("> Press Enter to stop and save HAR\n");
        } finally {
          rl.close();
        }
        if (!done) finish();
      });
    }
  });
}
