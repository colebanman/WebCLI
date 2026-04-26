import type { OpenAPIV3, OpenAPIV3_1 } from "openapi-types";

export type OAS31 = OpenAPIV3_1.Document;
export type OperationObject = OpenAPIV3_1.OperationObject;
export type PathItemObject = OpenAPIV3_1.PathItemObject;

const METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
] as const;

export type HttpMethod = (typeof METHODS)[number];

export function listOperations(doc: OAS31): {
  method: HttpMethod;
  path: string;
  operation: OperationObject;
}[] {
  const out: { method: HttpMethod; path: string; operation: OperationObject }[] =
    [];
  if (!doc.paths) return out;
  for (const [p, item] of Object.entries(doc.paths)) {
    if (!item) continue;
    for (const m of METHODS) {
      const op = (item as PathItemObject)[m];
      if (op) {
        out.push({ method: m, path: p, operation: op as OperationObject });
      }
    }
  }
  return out;
}

export function kebab(s: string): string {
  return s
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[\s_]+/g, "-")
    .toLowerCase();
}

/**
 * When operationId is missing, generate from method+path
 */
export function defaultOperationId(
  method: HttpMethod,
  path: string,
): string {
  const segs = path
    .split("/")
    .filter(Boolean)
    .map((s) => s.replace(/[{}]/g, ""))
    .join("-");
  return kebab(`${method}-${segs || "root"}`);
}

export function getOperationId(
  op: OperationObject,
  method: HttpMethod,
  path: string,
): string {
  if (op.operationId) return kebab(op.operationId);
  return defaultOperationId(method, path);
}
