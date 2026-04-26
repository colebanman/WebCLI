import { ToolLoopAgent, stepCountIs } from "ai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createBashTool } from "bash-tool";
import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createBashForTool, type ToolMetadata } from "./sandbox.js";
import { systemPrompt } from "./prompt.js";
import { createSubmitArtifactsTool } from "./tools.js";
import type { WebCliTui } from "../tui/session.js";

function loadMetadata(toolDir: string): ToolMetadata {
  const p = join(toolDir, "metadata.json");
  if (!existsSync(p)) {
    throw new Error(`metadata.json not found in ${toolDir}. Run webcli record first.`);
  }
  return JSON.parse(readFileSync(p, "utf8")) as ToolMetadata;
}

function appendTranscript(toolDir: string, line: string) {
  try {
    appendFileSync(
      join(toolDir, "transcript.log"),
      `${new Date().toISOString()} ${line}\n`,
      "utf8",
    );
  } catch {
    /* ignore */
  }
}

function appendTranscriptEvent(
  toolDir: string,
  type: string,
  value?: unknown,
) {
  const rendered = value === undefined ? "" : ` ${transcriptValue(value)}`;
  appendTranscript(toolDir, `${type}${rendered}`);
}

function harBrief(toolDir: string, metadata: ToolMetadata): string {
  try {
    const har = JSON.parse(readFileSync(join(toolDir, "recording.har"), "utf8")) as {
      log?: {
        entries?: Array<{
          request?: { method?: string; url?: string };
          response?: {
            status?: number;
            content?: { mimeType?: string; size?: number; text?: string };
          };
        }>;
      };
    };
    const entries = har.log?.entries ?? [];
    const goalTerms = [
      ...metadata.goals.toLowerCase().split(/[^a-z0-9]+/),
      ...new URL(metadata.startUrl).pathname.toLowerCase().split(/[^a-z0-9]+/),
    ].filter((x) => x.length > 2);
    const staticExt = /\.(css|js|mjs|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|map)(\?|$)/i;
    const rows = entries
      .map((entry) => {
        const url = entry.request?.url ?? "";
        const content = entry.response?.content;
        const text = content?.text ?? "";
        const haystack = `${url}\n${text.slice(0, 4000)}`.toLowerCase();
        const termHits = goalTerms.filter((term) => haystack.includes(term)).length;
        const mime = content?.mimeType ?? "";
        const apiish =
          /json|javascript|text|xml/i.test(mime) || /api|svc|feed|graphql|ajax|rest|search|quote|stock/i.test(url);
        const staticPenalty = staticExt.test(url) ? 5 : 0;
        return {
          method: entry.request?.method ?? "GET",
          url,
          status: entry.response?.status ?? 0,
          mime,
          size: content?.size ?? 0,
          preview: cleanPreview(text),
          score: termHits * 4 + (apiish ? 3 : 0) + (text ? 2 : 0) - staticPenalty,
        };
      })
      .filter((row) => row.url && row.status >= 200 && row.status < 400 && row.score > 0)
      .sort((a, b) => b.score - a.score || b.size - a.size)
      .slice(0, 20);
    return [
      `HAR entries: ${entries.length}`,
      "Likely non-static/API candidates, ranked by goal terms, body presence, and API-like URL/content:",
      ...rows.map(
        (row, i) =>
          `${i + 1}. ${row.method} ${row.status} ${row.url} (${row.mime || "unknown"}, ${row.size} bytes) preview=${JSON.stringify(row.preview)}`,
      ),
    ].join("\n");
  } catch (error) {
    return `HAR brief unavailable: ${(error as Error).message}`;
  }
}

function cleanPreview(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 220);
}

export async function runReverseEngineerAgent(
  toolDir: string,
  modelId?: string,
  tui?: WebCliTui,
): Promise<void> {
  const metadata = loadMetadata(toolDir);
  const { mount, wrapSandbox } = createBashForTool(toolDir, metadata);

  const { tools: bashTools } = await createBashTool({
    sandbox: wrapSandbox,
    destination: mount,
    extraInstructions: `You can read ./recording.har, ./metadata.json, ./cookies.json. Use jq to query HAR. Use curl to replay requests; allowed hosts already include cookies via the environment.`,
    maxOutputLength: 50_000,
  });

  let finished = false;
  const submit = createSubmitArtifactsTool(toolDir, () => {
    finished = true;
  });

  const provider = createAnthropic({
    apiKey: process.env.ANTHROPIC_API_KEY,
  });
  const model = modelId ?? process.env["WEBCLI_MODEL"] ?? "claude-opus-4-7";

  const agent = new ToolLoopAgent({
    model: provider(model) as never,
    instructions: systemPrompt(metadata, mount),
    stopWhen: [stepCountIs(80), () => finished],
    tools: {
      bash: bashTools.bash,
      readFile: bashTools.readFile,
      writeFile: bashTools.writeFile,
      submit_artifacts: submit,
    },
    onStepFinish: async (ev) => {
      const toolCalls = (ev as { toolCalls?: { toolName: string }[] }).toolCalls;
      const finishReason = (ev as { finishReason?: string }).finishReason;
      appendTranscript(
        toolDir,
        `tools=${(toolCalls || []).map((t) => t.toolName).join(",")} finish=${finishReason}`,
      );
    },
  });

  const userPrompt = `Begin reverse engineering. Tool directory (overlay root) is ${mount}.
Goals: ${metadata.goals}
Start from this precomputed HAR brief, then inspect only the most likely candidates in recording.har before submitting artifacts:

${harBrief(toolDir, metadata)}`;

  appendTranscriptEvent(toolDir, "run-start", { model, mount, goals: metadata.goals });
  appendTranscriptEvent(toolDir, "user-prompt", userPrompt);
  const stream = await agent.stream({ prompt: userPrompt });
  const activeLines = new Map<string, string>();

  for await (const part of stream.fullStream as AsyncIterable<Record<string, unknown>>) {
    switch (part.type) {
      case "start":
        appendTranscriptEvent(toolDir, "stream-start", { model });
        tui?.add("status", "Agent", `model ${model}`);
        break;
      case "start-step":
        appendTranscriptEvent(toolDir, "step-start");
        tui?.add("status", "Step", "calling model");
        break;
      case "reasoning-start":
        appendTranscriptEvent(toolDir, "reasoning-start", { id: part.id });
        activeLines.set(String(part.id), tui?.add("reasoning", "Reasoning") ?? "");
        break;
      case "reasoning-delta":
        appendTranscriptEvent(toolDir, "reasoning-delta", {
          id: part.id,
          text: part.text ?? "",
        });
        appendToTui(tui, activeLines, String(part.id), String(part.text ?? ""));
        break;
      case "text-start":
        appendTranscriptEvent(toolDir, "text-start", { id: part.id });
        activeLines.set(String(part.id), tui?.add("response", "Response") ?? "");
        break;
      case "text-delta":
        appendTranscriptEvent(toolDir, "text-delta", {
          id: part.id,
          text: part.text ?? "",
        });
        appendToTui(tui, activeLines, String(part.id), String(part.text ?? ""));
        break;
      case "tool-input-start": {
        const toolName = String(part.toolName ?? "tool");
        appendTranscriptEvent(toolDir, "tool-input-start", {
          id: part.id,
          toolName,
        });
        activeLines.set(String(part.id), tui?.add("tool", `Tool ${toolName}`, "collecting params") ?? "");
        break;
      }
      case "tool-input-delta":
        if (part.inputTextDelta || part.text) {
          appendTranscriptEvent(toolDir, "tool-input-delta", {
            id: part.id,
            toolName: part.toolName,
            inputTextDelta: part.inputTextDelta ?? part.text ?? "",
          });
        }
        // Tool inputs can be very large (for example the final OpenAPI payload).
        // Keep the row stable and replace it with compact JSON on tool-call.
        break;
      case "tool-call": {
        const p = part as { toolCallId?: string; toolName?: string; input?: unknown };
        appendTranscriptEvent(toolDir, "tool-call", {
          toolCallId: p.toolCallId,
          toolName: p.toolName,
          input: p.input,
        });
        const id = activeLines.get(String(p.toolCallId));
        const content = `params: ${compactJson(p.input)}`;
        if (id) tui?.update(id, content);
        else tui?.add("tool", `Tool ${String(p.toolName ?? "tool")}`, content);
        break;
      }
      case "tool-result": {
        const p = part as { toolName?: string; output?: unknown };
        appendTranscriptEvent(toolDir, "tool-result", {
          toolName: p.toolName,
          output: p.output,
        });
        tui?.add("output", `Output ${String(p.toolName ?? "tool")}`, compactJson(p.output));
        break;
      }
      case "tool-error": {
        const p = part as { toolName?: string; error?: unknown };
        appendTranscriptEvent(toolDir, "tool-error", {
          toolName: p.toolName,
          error: p.error,
        });
        tui?.add("error", `Tool ${String(p.toolName ?? "tool")}`, compactJson(p.error));
        break;
      }
      case "finish-step": {
        const p = part as { finishReason?: unknown };
        appendTranscriptEvent(toolDir, "step-finish", { finishReason: p.finishReason });
        tui?.add("status", "Step", `finish=${String(p.finishReason ?? "unknown")}`);
        break;
      }
      case "finish": {
        const p = part as { finishReason?: unknown };
        appendTranscriptEvent(toolDir, "run-finish", { finishReason: p.finishReason });
        tui?.add("success", "Agent", `finish=${String(p.finishReason ?? "unknown")}`);
        break;
      }
      case "error": {
        const p = part as { error?: unknown };
        appendTranscriptEvent(toolDir, "agent-error", p.error);
        tui?.add("error", "Agent", compactJson(p.error));
        break;
      }
      default:
        appendTranscriptEvent(toolDir, String(part.type ?? "unknown-event"), part);
        break;
    }
  }

  if (!finished) {
    appendTranscript(
      toolDir,
      "agent stopped without successful submit_artifacts; check transcript.log",
    );
    tui?.add("error", "Agent", "stopped without successful submit_artifacts; check transcript.log");
  }
}

function appendToTui(
  tui: WebCliTui | undefined,
  activeLines: Map<string, string>,
  streamId: string,
  delta: string,
) {
  const lineId = activeLines.get(streamId);
  if (!lineId) return;
  tui?.append(lineId, delta);
}

function compactJson(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function transcriptValue(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify(String(value));
  }
}
