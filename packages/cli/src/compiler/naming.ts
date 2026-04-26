/**
 * kebab-case for option flags
 */
export function toFlag(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[_\s]+/g, "-")
    .toLowerCase();
}

/**
 * path-param-id -> pathParamId (rough commander-style; good enough for codegen)
 */
export function toPropertyNameFromFlag(flag: string): string {
  return flag.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
}

export function semanticCommandName(
  operationId: string,
  summary?: string,
): string {
  const id = toFlag(operationId);
  const source = /(^|[-_])(feed|svc|api|endpoint|request)([-_]|$)/i.test(id) && summary
    ? summary
    : operationId;
  const normalized = source
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(get|fetch|retrieve|list|read|the|a|an|for|by|with|latest|full)\b/gi, " ")
    .replace(/\b(current|live)\b/gi, "current")
    .replace(/\bohlcv\b/gi, "history")
    .replace(/[^a-zA-Z0-9]+/g, " ")
    .trim();
  const candidate = toFlag(normalized || operationId);
  return candidate || toFlag(operationId);
}

export function semanticOptionName(name: string): string {
  return toFlag(name)
    .replace(/^query-/, "")
    .replace(/^header-/, "");
}

export function isTechnicalParameter(name: string): boolean {
  return /^(api[-_]?key|key|token|access[-_]?token|auth|authorization|client[-_]?id|client[-_]?secret)$/i.test(name);
}
