/**
 * Build HAR 1.2 from CDP Network events (per browser target session).
 */

export type HarHeader = { name: string; value: string };

export type HarQueryString = { name: string; value: string };

export type HarPostData = {
  mimeType: string;
  text?: string;
  params?: { name: string; value?: string }[];
};

export type HarContent = {
  size: number;
  compression?: number;
  mimeType: string;
  text?: string;
  encoding?: string;
};

export type HarRequest = {
  method: string;
  url: string;
  httpVersion: string;
  headers: HarHeader[];
  queryString: HarQueryString[];
  cookies: HarHeader[];
  headersSize: number;
  bodySize: number;
  postData?: HarPostData;
};

export type HarResponse = {
  status: number;
  statusText: string;
  httpVersion: string;
  headers: HarHeader[];
  cookies: HarHeader[];
  content: HarContent;
  redirectURL: string;
  headersSize: number;
  bodySize: number;
};

export type HarEntry = {
  pageref?: string;
  startedDateTime: string;
  time: number;
  request: HarRequest;
  response: HarResponse;
  cache: Record<string, unknown>;
  timings: {
    blocked: number;
    dns: number;
    connect: number;
    send: number;
    wait: number;
    receive: number;
    ssl: number;
  };
  _webcli?: { targetUrl?: string };
};

type Inflight = {
  requestId: string;
  targetId: string;
  method: string;
  url: string;
  requestHeaders: HarHeader[];
  requestHeadersText?: string;
  postData?: HarPostData;
  startTime: number;
  response?: {
    status: number;
    statusText: string;
    headers: HarHeader[];
    mimeType: string;
    remoteIPAddress?: string;
  };
  responseBody?: { body: string; base64Encoded: boolean };
  loadFailed?: { errorText: string };
};

function headersToHar(raw?: { name: string; value: string }[]): HarHeader[] {
  if (!raw) return [];
  return raw.map((h) => ({ name: h.name, value: h.value ?? "" }));
}

function queryStringFromUrl(url: string): HarQueryString[] {
  try {
    const u = new URL(url);
    const out: HarQueryString[] = [];
    u.searchParams.forEach((v, k) => {
      out.push({ name: k, value: v });
    });
    return out;
  } catch {
    return [];
  }
}

function parseQueryFromExtra(extra?: string | null): HarQueryString[] {
  if (!extra) return [];
  return extra
    .split("\n")
    .map((line) => {
      const i = line.indexOf(":");
      if (i === -1) return null;
      return { name: line.slice(0, i).trim(), value: line.slice(i + 1).trim() };
    })
    .filter((x): x is HarQueryString => x !== null);
}

export class HarSession {
  private inflight = new Map<string, Inflight>();
  readonly entries: HarEntry[] = [];

  private makeKey(targetId: string, requestId: string): string {
    return `${targetId}::${requestId}`;
  }

  onRequestWillBeSent(
    targetId: string,
    params: {
      requestId: string;
      request: {
        url: string;
        method: string;
        headers: Record<string, string>;
        postData?: string;
        hasPostData?: boolean;
      };
      timestamp: number;
    },
  ): void {
    const { requestId, request, timestamp } = params;
    const headers: HarHeader[] = Object.entries(request.headers).map(
      ([name, value]) => ({ name, value: String(value) }),
    );
    let postData: HarPostData | undefined;
    if (request.postData) {
      postData = { mimeType: request.headers["Content-Type"] ?? "text/plain", text: request.postData };
    } else if (request.hasPostData) {
      postData = { mimeType: request.headers["Content-Type"] ?? "application/octet-stream" };
    }
    this.inflight.set(this.makeKey(targetId, requestId), {
      requestId,
      targetId,
      method: request.method,
      url: request.url,
      requestHeaders: headers,
      postData,
      startTime: timestamp * 1000,
    });
  }

  onRequestWillBeSentExtraInfo(
    targetId: string,
    params: { requestId: string; headers?: { name: string; value: string }[] },
  ): void {
    const k = this.makeKey(targetId, params.requestId);
    const cur = this.inflight.get(k);
    if (cur) {
      const h = headersToHar(params.headers);
      if (h.length) cur.requestHeaders = h;
    }
  }

  onResponseReceived(
    targetId: string,
    params: {
      requestId: string;
      response: {
        status: number;
        statusText: string;
        headers: Record<string, string>;
        mimeType: string;
        remoteIPAddress?: string;
        protocol: string;
      };
      timestamp: number;
    },
  ): void {
    const k = this.makeKey(targetId, params.requestId);
    const cur = this.inflight.get(k);
    if (!cur) return;
    const headers: HarHeader[] = Object.entries(params.response.headers).map(
      ([name, value]) => ({ name, value: String(value) }),
    );
    cur.response = {
      status: params.response.status,
      statusText: params.response.statusText,
      headers,
      mimeType: params.response.mimeType,
      remoteIPAddress: params.response.remoteIPAddress,
    };
  }

  onResponseReceivedExtraInfo(
    targetId: string,
    params: {
      requestId: string;
      headersText?: string;
    },
  ): void {
    const k = this.makeKey(targetId, params.requestId);
    const cur = this.inflight.get(k);
    if (cur) cur.requestHeadersText = params.headersText;
  }

  async onLoadingFinished(
    targetId: string,
    params: { requestId: string; timestamp: number; encodedDataLength: number },
    getBody: (requestId: string) => Promise<{ body: string; base64Encoded: boolean } | null>,
  ): Promise<void> {
    const k = this.makeKey(targetId, params.requestId);
    const cur = this.inflight.get(k);
    if (!cur) return;
    try {
      const body = await getBody(params.requestId);
      if (body) cur.responseBody = body;
    } catch {
      // optional body
    }
    this.flush(targetId, cur, params.timestamp * 1000, false);
    this.inflight.delete(k);
  }

  onLoadingFailed(
    targetId: string,
    params: { requestId: string; timestamp: number; errorText: string; canceled?: boolean },
  ): void {
    const k = this.makeKey(targetId, params.requestId);
    const cur = this.inflight.get(k);
    if (!cur) return;
    cur.loadFailed = { errorText: params.errorText };
    this.flush(targetId, cur, params.timestamp * 1000, true);
    this.inflight.delete(k);
  }

  private flush(
    _targetId: string,
    cur: Inflight,
    endTimeMs: number,
    _failed: boolean,
  ): void {
    const started = new Date(cur.startTime).toISOString();
    const time = Math.max(0, endTimeMs - cur.startTime);
    const reqHeaders = cur.requestHeaders;
    const resHeaders = cur.response?.headers ?? [];
    let text: string | undefined;
    if (cur.responseBody) {
      if (cur.responseBody.base64Encoded) {
        try {
          text = Buffer.from(cur.responseBody.body, "base64").toString("utf8");
        } catch {
          text = cur.responseBody.body;
        }
      } else {
        text = cur.responseBody.body;
      }
    }
    const mime = cur.response?.mimeType ?? "application/octet-stream";
    const size = text ? Buffer.byteLength(text, "utf8") : 0;
    const status = cur.response?.status ?? (cur.loadFailed ? 0 : 0);
    const statusText = cur.response?.statusText ?? (cur.loadFailed ? "failed" : "");
    const entry: HarEntry = {
      startedDateTime: started,
      time,
      _webcli: { targetUrl: cur.url },
      request: {
        method: cur.method,
        url: cur.url,
        httpVersion: "HTTP/1.1",
        headers: reqHeaders,
        queryString: queryStringFromUrl(cur.url),
        cookies: [],
        headersSize: -1,
        bodySize: cur.postData?.text ? Buffer.byteLength(cur.postData.text, "utf8") : -1,
        postData: cur.postData,
      },
      response: {
        status,
        statusText,
        httpVersion: "HTTP/1.1",
        headers: resHeaders,
        cookies: [],
        content: {
          size: cur.loadFailed ? 0 : size,
          mimeType: mime,
          text: text,
        },
        redirectURL: "",
        headersSize: -1,
        bodySize: cur.loadFailed ? 0 : size,
      },
      cache: {},
      timings: {
        blocked: -1,
        dns: -1,
        connect: -1,
        send: 0,
        wait: time,
        receive: 0,
        ssl: -1,
      },
    };
    this.entries.push(entry);
  }
}

export function toHarLog(entries: HarEntry[]): object {
  return {
    log: {
      version: "1.2",
      creator: { name: "WebCLI", version: "0.0.1" },
      pages: [],
      entries,
    },
  };
}

export function uniqueOriginsFromEntries(entries: HarEntry[]): string[] {
  const s = new Set<string>();
  for (const e of entries) {
    try {
      const url = new URL(e.request.url);
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      if (url.origin === "null") continue;
      s.add(url.origin);
    } catch {
      /* skip */
    }
  }
  return [...s].sort();
}
