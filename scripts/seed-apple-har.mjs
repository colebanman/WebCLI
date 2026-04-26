/**
 * Seeded HAR for E2E: Stooq CSV for AAPL (public; investor.apple.com is Cloudflare-walled for curl).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const toolDir = join(root, ".webtotool", "tools", "apple-stock");
mkdirSync(toolDir, { recursive: true });

const stooqUrl = "https://stooq.com/q/l/?s=aapl.us&f=sd2t2ohlcv&h&e=csv";
let bodyText =
  "Symbol,Date,Time,Open,High,Low,Close,Volume\nAAPL.US,2026-04-24,00:00:00,200,201,199,200.5,1000000\n";
try {
  const r = await fetch(stooqUrl, { headers: { "User-Agent": "webtotool-seed/1" } });
  if (r.ok) bodyText = await r.text();
} catch {
  /* use stub */
}

const size = Buffer.byteLength(bodyText, "utf8");
const har = {
  log: {
    version: "1.2",
    creator: { name: "webtotool-seed", version: "0" },
    pages: [],
    entries: [
      {
        startedDateTime: new Date().toISOString(),
        time: 50,
        request: {
          method: "GET",
          url: stooqUrl,
          httpVersion: "HTTP/1.1",
          headers: [
            { name: "User-Agent", value: "webtotool-seed/1" },
            { name: "Accept", value: "text/csv,*/*" },
          ],
          queryString: [
            { name: "s", value: "aapl.us" },
            { name: "f", value: "sd2t2ohlcv" },
            { name: "h", value: "" },
            { name: "e", value: "csv" },
          ],
          cookies: [],
          headersSize: -1,
          bodySize: 0,
        },
        response: {
          status: 200,
          statusText: "OK",
          httpVersion: "HTTP/1.1",
          headers: [{ name: "content-type", value: "text/csv" }],
          cookies: [],
          content: { size, mimeType: "text/csv", text: bodyText },
          redirectURL: "",
          headersSize: -1,
          bodySize: size,
        },
        cache: {},
        timings: {
          blocked: -1,
          dns: -1,
          connect: -1,
          send: 0,
          wait: 50,
          receive: 0,
          ssl: -1,
        },
      },
    ],
  },
};

writeFileSync(join(toolDir, "recording.har"), JSON.stringify(har, null, 2), "utf8");
writeFileSync(
  join(toolDir, "metadata.json"),
  JSON.stringify(
    {
      name: "apple-stock",
      startUrl: "https://investor.apple.com/stock-price/default.aspx",
      goals:
        "Get Apple (AAPL) stock price and key quote data from the recorded HTTP request.",
      recordedAt: new Date().toISOString(),
      origins: ["https://stooq.com"],
    },
    null,
    2,
  ),
  "utf8",
);
writeFileSync(join(toolDir, "cookies.json"), "[]\n", "utf8");
console.log("Wrote", join(toolDir, "recording.har"));
