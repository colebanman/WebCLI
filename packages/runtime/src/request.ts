import type { OpenAPIV3_1 } from "openapi-types";
import { getOperationId, listOperations, type HttpMethod, type OAS31 } from "./openapi-helpers.js";
import { printBody, statusExitClass } from "./output.js";
import type { EnvMap } from "./env.js";

export type ExecuteArgs = {
  spec: OAS31;
  method: HttpMethod;
  pathPattern: string;
  pathParams: Record<string, string>;
  query: Record<string, string | string[] | undefined>;
  bodyJson: unknown;
  baseUrl: string;
  extraHeaders: Record<string, string>;
  env: EnvMap;
};

export function serverBaseUrl(spec: OAS31, env: EnvMap): string {
  const e = env["WEBCLI_BASE_URL"] ?? process.env["WEBCLI_BASE_URL"];
  if (e) return e.replace(/\/$/, "");
  if (spec.servers?.[0]?.url) return spec.servers[0].url.replace(/\/$/, "");
  throw new Error(
    "Set servers[0].url in the OpenAPI spec, or set WEBCLI_BASE_URL in .env",
  );
}

/**
 * Build absolute URL: base + path with {param} expanded + query
 */
export function buildAbsoluteUrl(
  spec: OAS31,
  pathPattern: string,
  pathParams: Record<string, string>,
  query: Record<string, string | string[] | undefined>,
  env: EnvMap,
): string {
  const base = serverBaseUrl(spec, env);
  const origin = new URL(base);
  let path = pathPattern;
  for (const [k, v] of Object.entries(pathParams)) {
    path = path.split(`{${k}}`).join(encodeURIComponent(v));
  }
  if (path.includes("{")) {
    const m = path.match(/\{[^}]+\}/g);
    if (m) throw new Error(`Missing path parameters: ${m.join(", ")}`);
  }
  const u = new URL(path.startsWith("http") ? path : (path.startsWith("/") ? path : `/${path}`), origin);
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) v.forEach((x) => u.searchParams.append(k, x));
    else u.searchParams.set(k, v);
  }
  return u.toString();
}

export function headersForOperation(
  op: OpenAPIV3_1.OperationObject,
  _spec: OAS31,
  env: EnvMap,
  extra: Record<string, string>,
): Record<string, string> {
  const h: Record<string, string> = { ...extra };
  if (op.parameters) {
    for (const p of op.parameters) {
      if (typeof p === "object" && p && "in" in p && p.in === "header" && p.name) {
        const name = p.name;
        const envKey = `HEADER_${name.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;
        const v = env[envKey] ?? h[name];
        if (v !== undefined) h[name] = String(v);
      }
    }
  }
  if (op.security) {
    for (const s of op.security) {
      for (const key of Object.keys(s)) {
        if (key.toLowerCase() === "bearer" || key === "bearerAuth") {
          const t = env["BEARER_TOKEN"] ?? env["ACCESS_TOKEN"];
          if (t) h["Authorization"] = `Bearer ${t}`;
        }
      }
    }
  }
  const c = env["COOKIE"] ?? env["COOKIES"];
  if (c) h["Cookie"] = c;
  return h;
}

export async function executeOperation(args: ExecuteArgs): Promise<{
  status: number;
  body: string;
  exitCode: number;
  contentType: string | null;
}> {
  const { spec, method, pathPattern, pathParams, query, bodyJson, baseUrl, extraHeaders, env } = args;
  const ops = listOperations(spec);
  const op = ops.find((o) => o.method === method && o.path === pathPattern);
  if (!op) {
    throw new Error(`No operation for ${String(method).toUpperCase()} ${pathPattern}`);
  }
  const url = buildAbsoluteUrl(spec, pathPattern, pathParams, query, {
    ...env,
    WEBCLI_BASE_URL: baseUrl || env["WEBCLI_BASE_URL"],
  } as EnvMap);
  const h = headersForOperation(op.operation, spec, env, extraHeaders);
  if (
    bodyJson !== undefined &&
    (method === "post" || method === "put" || method === "patch" || method === "delete")
  ) {
    const hasBody = method !== "delete" || bodyJson !== null;
    if (hasBody && method !== "delete") {
      h["content-type"] = h["content-type"] ?? h["Content-Type"] ?? "application/json";
    }
  }
  const init: RequestInit = { method: method.toUpperCase(), headers: h };
  if (bodyJson !== undefined && (method === "post" || method === "put" || method === "patch")) {
    init.body = JSON.stringify(bodyJson);
  }
  if (method === "delete" && bodyJson !== undefined && bodyJson !== null) {
    init.body = JSON.stringify(bodyJson);
  }
  const res = await fetch(url, init);
  const text = await res.text();
  const exitCode = statusExitClass(res.status);
  return { status: res.status, body: text, exitCode, contentType: res.headers.get("content-type") };
}

export { getOperationId, listOperations, type HttpMethod, type OAS31 } from "./openapi-helpers.js";
export { printBody } from "./output.js";
export { loadEnvFile, mergeEnv, defaultEnvPath, type EnvMap } from "./env.js";
