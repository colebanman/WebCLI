import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type { OpenAPIV3_1 } from "openapi-types";
import { listOperations, getOperationId } from "@webcli/runtime";
import { semanticCommandName, semanticOptionName, toFlag } from "./naming.js";

function readOpenApi(toolDir: string): OpenAPIV3_1.Document {
  const y = join(toolDir, "openapi.yaml");
  if (existsSync(y)) {
    return parse(readFileSync(y, "utf8")) as OpenAPIV3_1.Document;
  }
  throw new Error("openapi.yaml not found; run build first");
}

export function buildSkillMarkdown(toolDir: string, toolName: string): string {
  const doc = readOpenApi(toolDir);
  const title = doc.info?.title || toolName;
  const oneLine = (doc.info?.description || "API client generated from WebCLI")
    .split("\n")[0]
    .replace(/https?:\/\/\S+/g, "the recorded website")
    .replace(/:/g, "—");
  const ops = listOperations(doc);
  const lines: string[] = [
    "---",
    `name: ${toFlag(toolName)}`,
    `description: ${(title + ". " + oneLine).slice(0, 1500)}`,
    `when_to_use: Use when the user needs ${title} from the shell or in automation.`,
    "---",
    "",
    `# ${title} (WebCLI)`,
    "",
    `Generated CLI: \`./.webcli/tools/${toolName}/cli.js\` or \`webcli run ${toolName} [args]\`.`,
    "",
    `## Environment`,
    `Set variables from \`.webcli/tools/${toolName}/.env\` (see .env.example).`,
    "",
    `## Commands`,
  ];
  for (const o of ops) {
    const id = semanticCommandName(
      getOperationId(o.operation, o.method, o.path),
      o.operation.summary || o.operation.description,
    );
    const options = semanticOptions(o.operation);
    lines.push(
      `- \`webcli run ${toolName} ${id}${options ? ` ${options}` : ""}\` — ${o.operation.summary || id}`,
    );
  }
  const tips = ops.flatMap((o) => {
    const opTips = (o.operation as { "x-webcli-jq-tips"?: unknown })["x-webcli-jq-tips"];
    return Array.isArray(opTips) ? opTips.map((tip) => String(tip)) : [];
  });
  if (tips.length) {
    lines.push("", "## Output Tips");
    for (const tip of tips) lines.push(`- ${tip}`);
  }
  lines.push(
    "",
    "## Notes",
    "- Use the semantic commands above; the generated CLI handles the recorded API details internally.",
    "- Pipe JSON output to `jq` when you need a single field or a compact summary.",
  );
  return lines.join("\n");
}

function semanticOptions(operation: OpenAPIV3_1.OperationObject): string {
  const flags: string[] = [];
  for (const parameter of operation.parameters ?? []) {
    if (!parameter || "$ref" in parameter) continue;
    const p = parameter as OpenAPIV3_1.ParameterObject;
    if (p.in !== "query" && p.in !== "path") continue;
    if (hasDefault(p) && /api[-_]?key/i.test(p.name)) continue;
    flags.push(`[--${semanticOptionName(p.name)} <value>]`);
  }
  return flags.join(" ");
}

function hasDefault(parameter: OpenAPIV3_1.ParameterObject): boolean {
  const schema = parameter.schema;
  return Boolean(schema && typeof schema === "object" && !("$ref" in schema) && "default" in schema);
}

export function writeSkillFile(
  toolDir: string,
  toolName: string,
  installToClaude: boolean,
  cwd: string,
): { skillPath: string; installedPath?: string } {
  const body = buildSkillMarkdown(toolDir, toolName);
  const skillPath = join(toolDir, "skill", "SKILL.md");
  mkdirSync(join(toolDir, "skill"), { recursive: true });
  writeFileSync(skillPath, body, "utf8");
  let installedPath: string | undefined;
  if (installToClaude) {
    const dir = join(cwd, ".claude", "skills", toFlag(toolName));
    mkdirSync(dir, { recursive: true });
    installedPath = join(dir, "SKILL.md");
    writeFileSync(installedPath, body, "utf8");
  }
  return { skillPath, installedPath };
}
