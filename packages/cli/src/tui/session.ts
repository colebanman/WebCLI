import {
  BoxRenderable,
  InputRenderable,
  InputRenderableEvents,
  TextRenderable,
  TextAttributes,
  createCliRenderer,
  type CliRenderer,
} from "@opentui/core";

export type TuiKind =
  | "status"
  | "prompt"
  | "reasoning"
  | "response"
  | "tool"
  | "output"
  | "error"
  | "success";

export type TuiLine = {
  id: string;
  kind: TuiKind;
  label: string;
  content: string;
};

const MAX_VISIBLE_ROWS = 28;

const COLORS: Record<TuiKind, string> = {
  status: "#94A3B8",
  prompt: "#FBBF24",
  reasoning: "#A78BFA",
  response: "#E2E8F0",
  tool: "#38BDF8",
  output: "#A7F3D0",
  error: "#F87171",
  success: "#34D399",
};

function cleanLine(value: string): string {
  return value
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function clip(value: string, width: number): string {
  if (value.length <= width) return value;
  return `${value.slice(0, Math.max(0, width - 1))}…`;
}

export class WebCliTui {
  private constructor(
    private readonly renderer: CliRenderer | null,
    private readonly title: string,
  ) {}

  private lines: TuiLine[] = [];
  private textRows: Array<{ lineId: string; row: TextRenderable }> = [];
  private panel: BoxRenderable | null = null;
  private nextId = 0;

  static async create(title: string): Promise<WebCliTui> {
    if (!process.stdout.isTTY || process.env["WEBCLI_NO_TUI"] === "1") {
      return new WebCliTui(null, title);
    }

    const renderer = await createCliRenderer({
      exitOnCtrlC: true,
      clearOnShutdown: true,
      screenMode: "alternate-screen",
      consoleMode: "disabled",
      backgroundColor: "#0F172A",
    });

    const tui = new WebCliTui(renderer, title);
    tui.mount();
    return tui;
  }

  private mount(): void {
    if (!this.renderer) return;
    this.panel = new BoxRenderable(
      this.renderer,
      {
        width: "100%",
        height: "100%",
        borderStyle: "single",
        borderColor: "#263241",
        title: ` webcli ${this.title} `,
        paddingLeft: 2,
        paddingRight: 2,
        flexDirection: "column",
        overflow: "hidden",
      },
    );
    this.panel.add(
      new TextRenderable(this.renderer, {
        content: "OpenTUI live view. Ctrl+C exits.",
        fg: "#64748B",
        attributes: TextAttributes.DIM,
      }),
    );
    this.renderer.root.add(this.panel);
    this.renderer.start();
  }

  add(kind: TuiKind, label: string, content = ""): string {
    const id = `${kind}-${++this.nextId}`;
    const line = { id, kind, label: shortLabel(kind, label), content: compactContent(label, content) };
    this.lines.push(line);
    if (this.renderer && this.panel) {
      const row = new TextRenderable(this.renderer, {
        content: this.format(line),
        fg: COLORS[kind],
        selectable: true,
      });
      this.textRows.push({ lineId: id, row });
      this.panel.add(row);
      this.pruneRows();
      this.renderer.requestRender();
    } else {
      console.log(this.format(line));
    }
    return id;
  }

  update(id: string, content: string): void {
    const index = this.lines.findIndex((line) => line.id === id);
    if (index === -1) return;
    this.lines[index].content = compactContent(this.lines[index].label, content);
    const row = this.textRows.find((x) => x.lineId === id)?.row;
    if (row) {
      row.content = this.format(this.lines[index]);
      this.renderer?.requestRender();
    } else if (!this.renderer) {
      console.log(this.format(this.lines[index]));
    }
  }

  append(id: string, delta: string): void {
    const index = this.lines.findIndex((line) => line.id === id);
    if (index === -1) return;
    this.update(id, `${this.lines[index].content}${delta}`);
  }

  async promptText(label: string, fallback = ""): Promise<string> {
    if (!this.renderer || !this.panel) {
      const readline = await import("node:readline/promises");
      const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      try {
        const answer = await rl.question(`${label}${fallback ? ` (${fallback})` : ""}: `);
        return answer.trim() || fallback;
      } finally {
        rl.close();
      }
    }

    this.add("prompt", label, fallback ? `default: ${fallback}` : "");
    const input = new InputRenderable(this.renderer, {
      width: Math.max(20, Math.min(100, this.renderer.terminalWidth - 8)),
      value: fallback,
      placeholder: label,
      backgroundColor: "#111827",
      focusedBackgroundColor: "#1F2937",
      textColor: "#F8FAFC",
      cursorColor: "#38BDF8",
    });
    this.panel.add(input);
    input.focus();
    this.renderer.requestRender();

    return await new Promise((resolve) => {
      input.on(InputRenderableEvents.ENTER, (value: string) => {
        input.blur();
        input.destroy();
        this.renderer?.requestRender();
        resolve(value.trim() || fallback);
      });
    });
  }

  waitForEnter(label: string): Promise<void> {
    if (!this.renderer) {
      return import("node:readline/promises").then(async (readline) => {
        const rl = readline.createInterface({
          input: process.stdin,
          output: process.stdout,
        });
        try {
          await rl.question(`${label}\n`);
        } finally {
          rl.close();
        }
      });
    }

    const renderer = this.renderer;
    this.add("prompt", label, "press Enter");
    return new Promise((resolve) => {
      const handler = (sequence: string) => {
        if (sequence !== "\r" && sequence !== "\n") return false;
        renderer.removeInputHandler(handler);
        resolve();
        return true;
      };
      renderer.prependInputHandler(handler);
    });
  }

  close(): void {
    if (!this.renderer || this.renderer.isDestroyed) return;
    this.renderer.destroy();
  }

  private format(line: TuiLine): string {
    const width = this.renderer ? Math.max(20, this.renderer.terminalWidth - 8) : 120;
    const label = line.label.padEnd(9).slice(0, 9);
    const content = cleanLine(line.content);
    return clip(`${label} ${content}`, width);
  }

  private pruneRows(): void {
    while (this.textRows.length > MAX_VISIBLE_ROWS) {
      const old = this.textRows.shift();
      if (!old) return;
      old.row.destroy();
    }
  }
}

function shortLabel(kind: TuiKind, label: string): string {
  if (kind === "tool") return label.replace(/^Tool\s+/, "call ");
  if (kind === "output") return label.replace(/^Output\s+/, "out ");
  if (kind === "response") return "say";
  if (kind === "reasoning") return "think";
  return label.toLowerCase();
}

function compactContent(label: string, raw: string): string {
  const value = cleanLine(raw);
  if (!value) return "";
  try {
    const parsed = JSON.parse(value) as unknown;
    if (typeof parsed === "object" && parsed) {
      const obj = parsed as Record<string, unknown>;
      if (typeof obj.command === "string") return commandSummary(obj.command);
      if (typeof obj.stdout === "string" || typeof obj.stderr === "string") {
        const stdout = cleanLine(String(obj.stdout ?? ""));
        const stderr = cleanLine(String(obj.stderr ?? ""));
        const exit = obj.exitCode === undefined ? "" : ` exit=${String(obj.exitCode)}`;
        const body = stdout || stderr || "(no output)";
        return `${body}${exit}`;
      }
      if (typeof obj.content === "string") return preview(obj.content);
      if (Array.isArray(obj.written)) return `wrote ${obj.written.join(", ")}`;
      if (obj.ok !== undefined) return JSON.stringify(obj);
    }
  } catch {
    // Keep raw text when it is not JSON.
  }
  if (label.toLowerCase().includes("params:")) return value.replace(/^params:\s*/, "");
  return preview(value);
}

function commandSummary(command: string): string {
  return cleanLine(command)
    .replace(/\s+/g, " ")
    .replace(/^jq\s+-r\s+/, "jq ")
    .replace(/^jq\s+/, "jq ");
}

function preview(value: string): string {
  return cleanLine(value).replace(/\\n/g, " ");
}
