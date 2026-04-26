// eslint-disable-next-line @typescript-eslint/no-explicit-any
import CDP from "chrome-remote-interface";
import { HarSession, toHarLog, type HarEntry } from "./har.js";
import type { ChromeDebugEndpoint } from "./chrome.js";

type CdpListTarget = { id: string; type: string; url: string; title: string };
type BrowserTargetInfo = { targetId: string; type: string; url: string; title: string };
type CdpClient = Awaited<ReturnType<typeof CDP>>;
type RecorderConnection = number | ChromeDebugEndpoint;

type AttachedSession = {
  client: CdpClient;
  targetId: string;
  sessionId?: string;
};

type CdpSend = (
  method: string,
  params?: Record<string, unknown>,
  sessionId?: string,
) => Promise<unknown>;

function sendCdp(
  client: CdpClient,
  method: string,
  params?: Record<string, unknown>,
  sessionId?: string,
): Promise<unknown> {
  const rawSend = client.send as unknown as CdpSend;
  return sessionId
    ? rawSend.call(client, method, params, sessionId)
    : rawSend.call(client, method, params);
}

function headersToPairs(
  h: Record<string, string> | { name: string; value: string }[] | undefined,
): { name: string; value: string }[] {
  if (!h) return [];
  if (Array.isArray(h)) {
    return h.map((x) => ({ name: x.name, value: x.value ?? "" }));
  }
  return Object.entries(h).map(([name, value]) => ({ name, value: String(value) }));
}

function toHeaderObject(pairs: { name: string; value: string }[]): Record<string, string> {
  const o: Record<string, string> = {};
  for (const p of pairs) o[p.name] = p.value;
  return o;
}

export type RecordingHandle = {
  /** Merge new page targets; call periodically */
  runDiscovery: () => Promise<void>;
  stop: () => Promise<{ har: object; rawEntries: HarEntry[]; cookies: unknown }>;
};

/**
 * Attaches to all "page" targets and records a combined HAR from Network events.
 */
export function createCdpRecorder(connection: RecorderConnection, initialUrl: string): {
  handle: RecordingHandle;
  onStopRequested: (cb: () => void) => () => void;
} {
  const har = new HarSession();
  const attached = new Set<string>();
  const sessions: AttachedSession[] = [];
  let poller: ReturnType<typeof setInterval> | undefined;
  let browserClient: CdpClient | undefined;
  let browserClientPromise: Promise<CdpClient> | undefined;
  let openedInitialTarget = false;
  let initialTargetId: string | undefined;

  const connectionKind = typeof connection === "number" ? "http" : connection.kind;

  const onStopRequested = (cb: () => void) => {
    void cb;
    return () => {};
  };

  const send: CdpSend = async (method, params, sessionId) => {
    if (!browserClient && connectionKind === "browserWs") {
      throw new Error("Browser CDP client is not connected");
    }
    const client = browserClient;
    if (!client) throw new Error("CDP client is not connected");
    return await sendCdp(client, method, params, sessionId);
  };

  const recordNetwork = async (session: AttachedSession) => {
    const { client, sessionId, targetId } = session;
    const sessionSend: CdpSend = async (method, params) =>
      await sendCdp(client, method, params, sessionId);
    const onEvent = (
      method: string,
      handler: (params: Record<string, unknown>) => void,
    ) => {
      client.on(sessionId ? `${method}.${sessionId}` : method, (params) => {
        handler(params as Record<string, unknown>);
      });
    };
    await sessionSend("Network.enable", {
      maxResourceBufferSize: 100_000_000,
      maxTotalBufferSize: 200_000_000,
    });

    onEvent("Network.requestWillBeSent", (params) => {
      const req = (params as { requestId: string; request: { url: string; method: string; headers: any; postData?: string; hasPostData?: boolean }; timestamp: number });
      har.onRequestWillBeSent(targetId, {
        requestId: req.requestId,
        request: {
          url: req.request.url,
          method: req.request.method,
          headers: toHeaderObject(headersToPairs(req.request.headers as any)),
          postData: req.request.postData,
          hasPostData: req.request.hasPostData,
        },
        timestamp: (params as { timestamp: number }).timestamp,
      });
    });

    onEvent("Network.requestWillBeSentExtraInfo", (params) => {
      const p = params as unknown as {
        requestId: string;
        headers?: { name: string; value: string }[] | Record<string, string>;
      };
      const h = p.headers
        ? Array.isArray(p.headers)
          ? p.headers
          : Object.entries(p.headers as Record<string, string>).map(([name, value]) => ({
              name,
              value,
            }))
        : undefined;
      har.onRequestWillBeSentExtraInfo(targetId, {
        requestId: p.requestId,
        headers: h,
      });
    });

    onEvent("Network.responseReceived", (params) => {
      const p = params as {
        requestId: string;
        timestamp: number;
        response: {
          status: number;
          statusText: string;
          headers: any;
          mimeType: string;
          remoteIPAddress?: string;
          protocol: string;
        };
      };
      const pairs = headersToPairs(p.response.headers);
      har.onResponseReceived(targetId, {
        requestId: p.requestId,
        response: {
          status: p.response.status,
          statusText: p.response.statusText,
          headers: toHeaderObject(pairs),
          mimeType: p.response.mimeType,
          remoteIPAddress: p.response.remoteIPAddress,
          protocol: p.response.protocol,
        },
        timestamp: p.timestamp,
      });
    });

    onEvent("Network.responseReceivedExtraInfo", (params) => {
      const p = params as { requestId: string; headersText?: string };
      har.onResponseReceivedExtraInfo(targetId, p);
    });

    onEvent("Network.loadingFailed", (params) => {
      const p = params as { requestId: string; timestamp: number; errorText: string; canceled?: boolean };
      har.onLoadingFailed(targetId, {
        requestId: p.requestId,
        timestamp: p.timestamp,
        errorText: p.errorText,
        canceled: p.canceled,
      });
    });

    onEvent("Network.loadingFinished", (params) => {
      void (async () => {
        const p = params as { requestId: string; timestamp: number; encodedDataLength: number };
        const getBody = async (requestId: string) => {
          try {
            const b = await sessionSend("Network.getResponseBody", { requestId });
            return b as { body: string; base64Encoded: boolean };
          } catch {
            return null;
          }
        };
        await har.onLoadingFinished(
          targetId,
          p,
          getBody,
        );
      })();
    });
  };

  const attachHttpTarget = async (t: CdpListTarget) => {
    if (t.type !== "page") return;
    if (attached.has(t.id)) return;
    attached.add(t.id);
    const client = (await CDP({ port: connection as number, target: t.id } as {
      port: number;
      target: string;
    })) as CdpClient;
    const session = { client, targetId: t.id };
    sessions.push(session);
    await recordNetwork(session);
  };

  const connectBrowserClient = async () => {
    if (browserClient) return browserClient;
    if (browserClientPromise) return await browserClientPromise;
    if (typeof connection === "number") {
      throw new Error("Cannot create browser client for HTTP target discovery");
    }
    browserClientPromise = CDP({
      target: connection.wsEndpoint,
      local: true,
    } as { target: string; local: boolean }) as Promise<CdpClient>;
    browserClient = await browserClientPromise;
    return browserClient;
  };

  const ensureInitialTarget = async () => {
    if (openedInitialTarget || typeof connection === "number") return;
    openedInitialTarget = true;
    const response = await send("Target.createTarget", { url: "about:blank" });
    initialTargetId = (response as { targetId?: string }).targetId;
  };

  const attachBrowserTarget = async (t: BrowserTargetInfo) => {
    if (t.type !== "page") return;
    if (attached.has(t.targetId)) return;
    attached.add(t.targetId);
    const response = await send("Target.attachToTarget", {
      targetId: t.targetId,
      flatten: true,
    });
    const { sessionId } = response as { sessionId: string };
    const session = { client: browserClient as CdpClient, targetId: t.targetId, sessionId };
    sessions.push(session);
    await recordNetwork(session);
    if (t.targetId === initialTargetId && initialUrl && initialUrl !== "about:blank") {
      await sendCdp(session.client, "Page.enable", {}, session.sessionId);
      await sendCdp(session.client, "Page.navigate", { url: initialUrl }, session.sessionId);
    }
  };

  const runDiscovery = async () => {
    if (typeof connection === "number") {
      const list = (await CDP.List({ port: connection } as { port: number })) as CdpListTarget[];
      for (const tab of list) {
        try {
          await attachHttpTarget(tab);
        } catch (e) {
          console.error(`[webcli] attach failed for ${tab.id}:`, (e as Error).message);
        }
      }
      return;
    }

    await connectBrowserClient();
    await ensureInitialTarget();
    const result = await send("Target.getTargets");
    const targets = (result as { targetInfos: BrowserTargetInfo[] }).targetInfos ?? [];
    for (const tab of targets) {
      try {
        await attachBrowserTarget(tab);
      } catch (e) {
        console.error(`[webcli] attach failed for ${tab.targetId}:`, (e as Error).message);
      }
    }
  };

  void runDiscovery().catch(() => undefined);

  const handle: RecordingHandle = {
    runDiscovery,
    stop: async () => {
      if (poller) clearInterval(poller);
      let cookies: unknown = [];
      for (const session of sessions) {
        try {
          const list = session.sessionId
            ? await sendCdp(session.client, "Network.getAllCookies", {}, session.sessionId)
            : await sendCdp(session.client, "Network.getAllCookies", {});
          cookies = (list as { cookies: unknown[] }).cookies;
        } catch {
          /* ignore */
        }
        if (session.sessionId) {
          try {
            await sendCdp(session.client, "Target.detachFromTarget", {
              sessionId: session.sessionId,
            });
          } catch {
            /* ignore */
          }
        }
      }
      const clients = new Set(sessions.map((session) => session.client));
      for (const c of clients) {
        try {
          await c.close();
        } catch {
          /* ignore */
        }
      }
      return {
        har: toHarLog(har.entries),
        rawEntries: har.entries,
        cookies,
      };
    },
  };

  poller = setInterval(() => {
    runDiscovery().catch(() => undefined);
  }, 2_000);

  return { handle, onStopRequested };
}
