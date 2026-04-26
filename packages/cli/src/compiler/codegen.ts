import type { OpenAPIV3_1 } from "openapi-types";
import { getOperationId, listOperations } from "@webcli/runtime";
import {
  isTechnicalParameter,
  semanticCommandName,
  semanticOptionName,
  toPropertyNameFromFlag,
} from "./naming.js";

type CliParameter = {
  name: string;
  required: boolean;
  defaultValue?: unknown;
  expose: boolean;
  flag: string;
};

/**
 * Source for esbuild: bundle to CJS with `__dirname` = tool output dir.
 */
export function generateCliSource(doc: OpenAPIV3_1.Document): string {
  const specJson = JSON.stringify(doc, null, 0);
  const ops = listOperations(doc);
  const blocks: string[] = [];
  for (const { method, path: pathPattern, operation: op } of ops) {
    const opId = getOperationId(op, method, pathPattern);
    const sub = semanticCommandName(opId, op.summary || op.description);
    const desc = (op.summary || op.description || opId).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const pathParams: CliParameter[] = [];
    const queryParams: CliParameter[] = [];
    const headerParams: CliParameter[] = [];
    if (op.parameters) {
      for (const p of op.parameters) {
        if (!p || "$ref" in p) continue;
        const po = p as OpenAPIV3_1.ParameterObject;
        const defaultValue = parameterDefault(po);
        const expose = !isTechnicalParameter(po.name) || defaultValue === undefined;
        const param = {
          name: po.name,
          required: Boolean(po.required) && defaultValue === undefined,
          defaultValue,
          expose,
          flag: semanticOptionName(po.name),
        };
        if (po.in === "path") {
          pathParams.push(param);
        } else if (po.in === "query") {
          queryParams.push(param);
        } else if (po.in === "header") {
          headerParams.push(param);
        }
      }
    }
    const optionLines: string[] = [];
    for (const p of pathParams) {
      const label = p.required ? `path: ${p.name}` : `path: ${p.name} (optional)`;
      if (p.expose) optionLines.push(`  .option("--${p.flag} <v>", ${JSON.stringify(label)})`);
    }
    for (const p of queryParams) {
      const label = p.required ? p.name : `${p.name} (optional)`;
      if (p.expose) optionLines.push(`  .option("--${p.flag} <v>", ${JSON.stringify(label)})`);
    }
    for (const p of headerParams) {
      const label = p.required ? `header: ${p.name}` : `header: ${p.name} (optional)`;
      if (p.expose) optionLines.push(`  .option("--${p.flag} <v>", ${JSON.stringify(label)})`);
    }
    const hasBody =
      Boolean(op.requestBody) &&
      method !== "get" &&
      method !== "head" &&
      method !== "delete";
    if (hasBody) {
      optionLines.push(
        `  .option("--body <text>", "JSON string or string body for the request")`,
      );
    }
    const pathInits: string[] = pathParams.map((p) => {
      const prop = toPropertyNameFromFlag(p.flag);
      const fallback = p.defaultValue === undefined ? "" : ` else pathParams[${JSON.stringify(p.name)}] = ${JSON.stringify(String(p.defaultValue))};`;
      return p.expose
        ? `  if (opts.${prop} != null) pathParams[${JSON.stringify(p.name)}] = String(opts.${prop});${fallback}`
        : `  pathParams[${JSON.stringify(p.name)}] = ${JSON.stringify(String(p.defaultValue ?? ""))};`;
    });
    const queryInits: string[] = queryParams.map((p) => {
      const prop = toPropertyNameFromFlag(p.flag);
      const fallback = p.defaultValue === undefined ? "" : ` else query[${JSON.stringify(p.name)}] = ${JSON.stringify(String(p.defaultValue))};`;
      return p.expose
        ? `  if (opts.${prop} != null) query[${JSON.stringify(p.name)}] = String(opts.${prop});${fallback}`
        : `  query[${JSON.stringify(p.name)}] = ${JSON.stringify(String(p.defaultValue ?? ""))};`;
    });
    const headerInits: string[] = headerParams.map((p) => {
      const prop = toPropertyNameFromFlag(p.flag);
      const fallback = p.defaultValue === undefined ? "" : ` else extra[${JSON.stringify(p.name)}] = ${JSON.stringify(String(p.defaultValue))};`;
      return p.expose
        ? `  if (opts.${prop} != null) extra[${JSON.stringify(p.name)}] = String(opts.${prop});${fallback}`
        : `  extra[${JSON.stringify(p.name)}] = ${JSON.stringify(String(p.defaultValue ?? ""))};`;
    });
    const bodyCode = hasBody
      ? `  let bodyJson: unknown = undefined;
  if (opts.body != null) {
    const t = String(opts.body).trim();
    if (t.startsWith("{") || t.startsWith("[")) {
      try { bodyJson = JSON.parse(t); } catch {
        process.stderr.write("Invalid JSON in --body\\n"); process.exit(2);
      }
    } else { bodyJson = t; }
  }`
      : "  const bodyJson = undefined;";

    blocks.push(`
program
  .command(${JSON.stringify(sub)})
  .description(${JSON.stringify(desc)})
${optionLines.join("\n") || "  "}
  .action(async (opts) => {
  const { mergeEnv, executeOperation, serverBaseUrl } = await import("@webcli/runtime");
  const { join } = await import("node:path");
  const env = mergeEnv(join(__dirname, ".env"), process.env);
  const spec = SPEC;
  const baseUrl = serverBaseUrl(spec, env);
  const pathParams: Record<string, string> = {};
${pathInits.join("\n") || "  "}
  const query: Record<string, string> = {};
${queryInits.join("\n") || "  "}
  const extra: Record<string, string> = {};
${headerInits.join("\n") || "  "}
${bodyCode}
  const r = await executeOperation({
    spec, method: ${JSON.stringify(method)} as "get"|"put"|"post"|"delete"|"patch"|"head"|"options",
    pathPattern: ${JSON.stringify(pathPattern)},
    pathParams, query, bodyJson, baseUrl, extraHeaders: extra, env
  });
  process.stdout.write("HTTP " + r.status + "\\n");
  if (r.contentType?.includes("json") || r.body.trim().match(/^\\s*[\\[\\{]/)) {
    try { process.stdout.write(JSON.stringify(JSON.parse(r.body), null, 2) + "\\n"); }
    catch { process.stdout.write(r.body + (r.body.endsWith("\\n")?"":"\\n")); }
  } else { process.stdout.write(r.body + (r.body.endsWith("\\n")?"":"\\n")); }
  process.exit(r.exitCode);
  });`.trim());
  }
  return `// @generated by WebCLI
import { Command } from "commander";
import type { OpenAPIV3_1 } from "openapi-types";

const SPEC: OpenAPIV3_1.Document = ${specJson} as OpenAPIV3_1.Document;

const program = new Command();
const toolName = ${JSON.stringify(doc.info?.title || "api")};

program
  .name(toolName)
  .description("Generated CLI. See skillNotes in tool folder for jq examples.");

${blocks.join("\n\n")}

program.parse(process.argv);
`;
}

function parameterDefault(parameter: OpenAPIV3_1.ParameterObject): unknown {
  const schema = parameter.schema;
  if (schema && typeof schema === "object" && !("$ref" in schema) && "default" in schema) {
    return (schema as { default?: unknown }).default;
  }
  return undefined;
}
