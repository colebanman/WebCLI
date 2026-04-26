#!/usr/bin/env bun
import { config as loadEnv } from "dotenv";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Argument, Command } from "commander";
import { runRecord } from "./commands/record.js";
import { runBuild } from "./commands/build.js";
import { runCompile } from "./commands/compile.js";
import { listTools } from "./commands/list.js";
import { runTool } from "./commands/run.js";
import type { WebCliTui } from "./tui/session.js";

if (!("bun" in process.versions)) {
  const rerun = spawnSync("bun", [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: process.env,
  });
  process.exit(rerun.status ?? 1);
}

loadEnv({ path: resolve(process.cwd(), ".env") });

async function createTui(title: string): Promise<WebCliTui> {
  const { WebCliTui } = await import("./tui/session.js");
  return await WebCliTui.create(title);
}

const program = new Command();
program.enablePositionalOptions();
program
  .name("webcli")
  .description("Record a website session, reverse engineer an API, and compile a CLI + skill")
  .version("0.0.1");

program
  .command("record")
  .description("Launch Chrome, record a HAR, then optionally run build+compile")
  .option("--url <url>", "Starting URL to open in the recording window")
  .option("--goals <text>", "What you want the final CLI to do (free text for the agent)")
  .option("--name <slug>", "Tool name (default: from hostname)")
  .option("--profile-dir <path>", "Chrome user data root containing DevToolsActivePort (default: system Chrome path)")
  .option("--no-build", "Do not run the agent after saving the HAR")
  .option("--no-compile", "After a successful build, skip compile (requires build unless you compile manually)")
  .action(
    async (o: {
      url?: string;
      goals?: string;
      name?: string;
      profileDir?: string;
      noBuild?: boolean;
      noCompile?: boolean;
    }) => {
      const tui = await createTui("record");
      try {
        const url = o.url ?? (await tui.promptText("Start URL", "https://example.com"));
        const goals = o.goals ?? (await tui.promptText("Goals"));
        const r = await runRecord({
          cwd: process.cwd(),
          name: o.name,
          url,
          goals,
          profileDir: o.profileDir,
          tui,
        });
        if (!o.noBuild) {
          await runBuild({ cwd: process.cwd(), name: r.toolName, tui });
        }
        if (!o.noBuild && !o.noCompile) {
          await runCompile({
            cwd: process.cwd(),
            name: r.toolName,
            installSkill: true,
            tui,
          });
        }
      } finally {
        tui.close();
      }
    },
  );

program
  .command("build")
  .description("Run the Claude + bash agent on a recorded HAR in .webcli/tools/<name>")
  .option("--name <slug>", "Tool directory name under .webcli/tools")
  .option("--model <id>", "Anthropic model id (overrides WEBCLI_MODEL)")
  .action(async (o: { name?: string; model?: string }) => {
    const tui = await createTui("build");
    try {
      const name = o.name ?? (await tui.promptText("Tool name"));
      await runBuild({ cwd: process.cwd(), name, model: o.model, tui });
    } finally {
      tui.close();
    }
  });

program
  .command("compile")
  .description("Generate cli.js and SKILL.md from openapi.yaml in a tool dir")
  .option("--name <slug>", "Tool name")
  .option("--no-install-skill", "Do not write .claude/skills/<name>/SKILL.md in this project")
  .action(async (o: { name?: string; installSkill?: boolean }) => {
    const tui = await createTui("compile");
    try {
      const name = o.name ?? (await tui.promptText("Tool name"));
      await runCompile({
        cwd: process.cwd(),
        name,
        installSkill: o.installSkill ?? true,
        tui,
      });
    } finally {
      tui.close();
    }
  });

program
  .command("rebuild")
  .description("Same as `build` (re-run the agent on existing recording)")
  .option("--name <slug>", "Tool name")
  .option("--model <id>", "Anthropic model id")
  .action(async (o: { name?: string; model?: string }) => {
    const tui = await createTui("rebuild");
    try {
      const name = o.name ?? (await tui.promptText("Tool name"));
      await runBuild({ cwd: process.cwd(), name, model: o.model, tui });
    } finally {
      tui.close();
    }
  });

program
  .command("list")
  .description("List tool folders under .webcli/tools")
  .action(async () => {
    const tui = await createTui("list");
    try {
      const tools = listTools(process.cwd());
      if (!tools.length) {
        tui.add("status", "Tools", "No tools under .webcli/tools yet.");
      } else {
        for (const tool of tools) {
          const flags = [tool.hasHar ? "har" : "—", tool.hasCli ? "cli" : "—"].join("/");
          tui.add("status", tool.name, flags);
        }
      }
      await tui.waitForEnter("Done.");
    } finally {
      tui.close();
    }
  });

const runCmd = program
  .command("run")
  .description(
    "Execute a compiled tool CLI. Put tool flags after the tool name (or use: webcli run <name> -- <cli-args>).",
  );
runCmd.addArgument(new Argument("<name>", "Tool name under .webcli/tools"));
runCmd.addArgument(
  new Argument("[args...]", "Arguments for the generated CLI").default([]),
);
runCmd.passThroughOptions(true);
runCmd.action(async (name: string, args: string[]) => {
  const tui = await createTui("run");
  tui.add("status", "Run", `${name} ${(args ?? []).join(" ")}`);
  tui.close();
  const code = await runTool(process.cwd(), name, args ?? []);
  process.exit(code);
});

program.parseAsync().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
