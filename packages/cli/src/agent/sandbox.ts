import { Bash, OverlayFs, type NetworkConfig, type BashOptions } from "just-bash";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Sandbox } from "bash-tool";

export type ToolMetadata = {
  name: string;
  startUrl: string;
  goals: string;
  recordedAt: string;
  origins: string[];
};

/**
 * Build cookie header for curl replay from Network.getAllCookies output (or cookies.json)
 */
function cookieHeaderForOrigins(
  raw: unknown,
  origins: string[],
): string | undefined {
  if (!raw || !Array.isArray((raw as { cookies?: unknown[] }).cookies)) {
    if (Array.isArray(raw)) {
      return joinCookieParts(raw as { name: string; value: string; domain: string; secure: boolean }[]);
    }
    return undefined;
  }
  return joinCookieParts(
    (raw as { cookies: { name: string; value: string; domain: string }[] }).cookies,
  );
}

function joinCookieParts(
  arr: { name: string; value: string; domain: string }[],
): string {
  if (!arr.length) return "";
  return arr.map((c) => `${c.name}=${c.value}`).join("; ");
}

function validHttpOrigins(metadata: ToolMetadata): string[] {
  const origins = metadata.origins.length > 0
    ? metadata.origins
    : [new URL(metadata.startUrl).origin];
  return origins.filter((origin) => {
    try {
      const url = new URL(origin);
      return (url.protocol === "http:" || url.protocol === "https:") && url.origin === origin;
    } catch {
      return false;
    }
  });
}

/**
 * just-bash overlay over the tool directory + allow-listed fetch with injected Cookie
 */
export function createNetworkConfig(
  metadata: ToolMetadata,
  toolDir: string,
): NetworkConfig {
  const cookiePath = join(toolDir, "cookies.json");
  let raw: unknown = [];
  if (existsSync(cookiePath)) {
    try {
      raw = JSON.parse(readFileSync(cookiePath, "utf8")) as unknown;
    } catch {
      raw = [];
    }
  }
  const cookie = cookieHeaderForOrigins(raw, metadata.origins);
  const origins = validHttpOrigins(metadata);
  if (!origins.length) {
    throw new Error(`No valid HTTP origins in metadata for ${metadata.name}`);
  }
  const prefixes = origins.map((origin) => {
    if (cookie) {
      return {
        url: origin,
        transform: [{ headers: { Cookie: cookie } }],
      };
    }
    return origin;
  });
  return {
    allowedUrlPrefixes: prefixes,
    allowedMethods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  };
}

export function createBashForTool(
  toolDir: string,
  metadata: ToolMetadata,
): { bash: InstanceType<typeof Bash>; network: NetworkConfig; mount: string; wrapSandbox: Sandbox } {
  const network = createNetworkConfig(metadata, toolDir);
  const fs = new OverlayFs({
    root: toolDir,
    maxFileReadSize: 100 * 1024 * 1024,
  });
  const mount = fs.getMountPoint();
  const env: Partial<BashOptions> = {
    fs,
    cwd: mount,
    network,
    javascript: true,
  };
  const bash = new Bash(env);
  const wrapSandbox: Sandbox = {
    async executeCommand(command) {
      const r = await bash.exec(command);
      return {
        stdout: r.stdout,
        stderr: r.stderr,
        exitCode: r.exitCode,
      };
    },
    async readFile(p) {
      const buf = await bash.fs.readFile(p);
      return Buffer.isBuffer(buf) ? buf.toString("utf8") : String(buf);
    },
    async writeFiles(files) {
      for (const f of files) {
        const content =
          typeof f.content === "string" ? f.content : f.content.toString("utf8");
        await bash.fs.writeFile(f.path, content);
      }
    },
  };
  return { bash, network, mount, wrapSandbox: wrapSandbox };
}
