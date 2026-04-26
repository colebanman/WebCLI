import { tool } from "ai";
import { z } from "zod";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import SwaggerParser from "@apidevtools/swagger-parser";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

const artifactsSchema = z.object({
  openapi: z
    .string()
    .describe("Full OpenAPI 3.x document as YAML or JSON string"),
  envExample: z.string().describe("Dotenv example with placeholder values only"),
  skillNotes: z
    .string()
    .describe("Markdown: CLI usage, jq recipes, and tips for agents"),
  summary: z.string().describe("Short summary of what you reverse engineered"),
});

export function createSubmitArtifactsTool(
  toolDir: string,
  onSuccess: () => void,
) {
  return tool({
    description:
      "Validate and save the final OpenAPI spec, .env.example, and skill notes into the tool directory, then end the run.",
    inputSchema: artifactsSchema,
    execute: async (input) => {
      let doc: object;
      const s = input.openapi.trim();
      try {
        doc = s.startsWith("{") ? (JSON.parse(s) as object) : (parseYaml(s) as object);
      } catch (e) {
        return {
          ok: false as const,
          error: `Failed to parse OpenAPI as JSON/YAML: ${(e as Error).message}`,
        };
      }
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await validateOpenApi(doc, toolDir);
      } catch (e) {
        return {
          ok: false as const,
          error: `OpenAPI validation failed: ${(e as Error).message}. Fix the spec and call submit_artifacts again.`,
        };
      }
      const yamlOut = stringifyYaml(doc, { lineWidth: 0 });
      const openapiPath = join(toolDir, "openapi.yaml");
      writeFileSync(openapiPath, yamlOut, "utf8");
      writeFileSync(join(toolDir, ".env.example"), input.envExample, "utf8");
      writeFileSync(join(toolDir, "skillNotes.md"), input.skillNotes, "utf8");
      onSuccess();
      return { ok: true as const, written: [openapiPath, "skillNotes.md", ".env.example"] };
    },
  });
}

async function validateOpenApi(doc: object, toolDir: string): Promise<void> {
  const globalObject = globalThis as unknown as Record<string, unknown>;
  const hadLocation = "location" in globalObject;
  const previousLocation = globalObject.location;
  if (!hadLocation) {
    globalObject.location = { href: `file://${toolDir.replace(/\/?$/, "/")}openapi.yaml` };
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await SwaggerParser.validate(doc as any);
  } finally {
    if (hadLocation) {
      globalObject.location = previousLocation;
    } else {
      delete globalObject.location;
    }
  }
}
