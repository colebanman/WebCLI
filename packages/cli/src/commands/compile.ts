import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type { OpenAPIV3_1 } from "openapi-types";
import { generateCliSource } from "../compiler/codegen.js";
import { bundleCliEntry } from "../compiler/bundle.js";
import { writeSkillFile } from "../compiler/skill.js";
import { toolDir } from "../paths.js";
import type { WebCliTui } from "../tui/session.js";

export type CompileOptions = {
  cwd: string;
  name: string;
  installSkill: boolean;
  tui?: WebCliTui;
};

export async function runCompile(opts: CompileOptions): Promise<void> {
  const tdir = toolDir(opts.cwd, opts.name);
  const openapiP = join(tdir, "openapi.yaml");
  if (!existsSync(openapiP)) {
    throw new Error(
      `No openapi.yaml in ${tdir}. Run \`webcli build\` to generate a spec first.`,
    );
  }
  const spec = parse(readFileSync(openapiP, "utf8")) as OpenAPIV3_1.Document;
  const source = generateCliSource(spec);
  const genDir = join(tdir, "gen");
  mkdirSync(genDir, { recursive: true });
  const entry = join(genDir, "entry.ts");
  writeFileSync(entry, source, "utf8");
  const out = join(tdir, "cli.js");
  await bundleCliEntry(entry, out);
  const w = writeSkillFile(tdir, opts.name, opts.installSkill, opts.cwd);
  opts.tui?.add("success", "Compiled", out);
  opts.tui?.add("success", "Skill", w.skillPath);
  if (!opts.tui) {
    console.log(`[webcli] Wrote ${out}`);
    console.log(`[webcli] Skill: ${w.skillPath}`);
  }
  if (w.installedPath) {
    opts.tui?.add("success", "Installed", w.installedPath);
    if (!opts.tui) {
      console.log(`[webcli] Installed project skill: ${w.installedPath}`);
    }
  }
}
