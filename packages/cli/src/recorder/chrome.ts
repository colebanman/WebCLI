import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Chrome M144+ can expose a permission-gated DevTools endpoint for the active
 * user profile. This mirrors chrome-devtools-mcp's auto-connect path: read the
 * DevToolsActivePort file that Chrome writes after remote debugging is enabled
 * at chrome://inspect/#remote-debugging, then connect directly over WebSocket.
 */
export type ChromeDebugEndpoint = {
  kind: "browserWs";
  wsEndpoint: string;
  port: number;
  userDataDir: string;
};

export function connectToUserChrome(userDataDir: string): ChromeDebugEndpoint {
  const activePortPath = join(userDataDir, "DevToolsActivePort");
  if (!existsSync(activePortPath)) {
    throw new Error(
      [
        "Chrome remote debugging is not enabled for the active user browser.",
        "Open Chrome, visit chrome://inspect/#remote-debugging, enable remote debugging,",
        "approve the Chrome prompt, then run webcli record again.",
        `Expected DevToolsActivePort at: ${activePortPath}`,
      ].join(" "),
    );
  }

  const [portLine, pathLine] = readFileSync(activePortPath, "utf8")
    .trim()
    .split(/\r?\n/);
  const port = Number(portLine);
  if (!Number.isInteger(port) || port <= 0 || !pathLine?.startsWith("/")) {
    throw new Error(`Invalid Chrome DevToolsActivePort contents at ${activePortPath}`);
  }

  return {
    kind: "browserWs",
    wsEndpoint: `ws://127.0.0.1:${port}${pathLine}`,
    port,
    userDataDir,
  };
}
