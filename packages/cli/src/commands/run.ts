import { spawn } from "node:child_process";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { toolDir } from "../paths.js";

export function runTool(cwd: string, name: string, args: string[]): Promise<number> {
  const cli = join(toolDir(cwd, name), "cli.js");
  if (!existsSync(cli)) {
    throw new Error(
      `No compiled cli.js for "${name}". Run \`webcli compile\` in this project after build.`,
    );
  }
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.env["WEBCLI_NODE"] ?? "node",
      [cli, ...args],
      { stdio: "inherit", cwd, env: process.env },
    );
    child.on("error", reject);
    child.on("close", (code) => {
      resolve(code ?? 0);
    });
  });
}
