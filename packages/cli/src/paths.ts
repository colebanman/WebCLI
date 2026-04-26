import { homedir } from "node:os";
import { join } from "node:path";

export function defaultChromeUserDataDir(): string {
  switch (process.platform) {
    case "darwin":
      return join(homedir(), "Library", "Application Support", "Google", "Chrome");
    case "linux":
      return join(homedir(), ".config", "google-chrome");
    default:
      return join(homedir(), "AppData", "Local", "Google", "Chrome", "User Data");
  }
}

export function webcliRoot(cwd: string = process.cwd()): string {
  return join(cwd, ".webcli");
}

export function toolDir(cwd: string, name: string): string {
  return join(webcliRoot(cwd), "tools", name);
}
