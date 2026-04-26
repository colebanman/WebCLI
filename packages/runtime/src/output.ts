export function printBody(body: string, mime: string | undefined): void {
  if (!mime || mime.includes("json") || body.trim().startsWith("{") || body.trim().startsWith("[")) {
    try {
      const j = JSON.parse(body);
      process.stdout.write(`${JSON.stringify(j, null, 2)}\n`);
      return;
    } catch {
      /* non-json */
    }
  }
  process.stdout.write(body);
  if (!body.endsWith("\n")) process.stdout.write("\n");
}

export function statusExitClass(status: number): number {
  if (status >= 200 && status < 300) return 0;
  if (status >= 300 && status < 400) return 3;
  if (status >= 400 && status < 500) return 4;
  if (status >= 500) return 5;
  return 1;
}
