import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface LhrValues {
  score?: number;
  fcp?: number;
  lcp?: number;
  tbt?: number;
  cls?: number;
  si?: number;
  bytes?: number;
}

const AUDITS: Record<string, keyof LhrValues> = {
  "first-contentful-paint": "fcp",
  "largest-contentful-paint": "lcp",
  "total-blocking-time": "tbt",
  "cumulative-layout-shift": "cls",
  "speed-index": "si",
  "total-byte-weight": "bytes",
};

/** A minimal Lighthouse result. `extraAudits` maps a performance audit id to its score. */
export function lhr(
  device: "mobile" | "desktop" | undefined,
  values: LhrValues,
  extraAudits: Record<string, number | null> = {},
): Record<string, unknown> {
  const audits: Record<string, unknown> = {};
  const auditRefs: Array<{ id: string; group?: string }> = [];
  for (const [id, key] of Object.entries(AUDITS)) {
    if (values[key] === undefined) continue;
    audits[id] = { id, title: id, score: 0.5, numericValue: values[key] };
    auditRefs.push({ id, group: id === "total-byte-weight" ? "diagnostics" : "metrics" });
  }
  for (const [id, score] of Object.entries(extraAudits)) {
    audits[id] = { id, title: `Title of ${id}`, score };
    auditRefs.push({ id, group: "diagnostics" });
  }
  return {
    lighthouseVersion: "13.6.0",
    finalDisplayedUrl: "https://x.test/",
    configSettings: device ? { formFactor: device } : {},
    categories: { performance: { score: values.score === undefined ? null : values.score / 100, auditRefs } },
    audits,
  };
}

/**
 * A local site with one ghost: `/cut.js` declares a content-length of 1000 but the server closes the
 * socket after 100 bytes. The page and `/ok.js` are delivered whole.
 */
export async function startGhostServer(): Promise<{ url: string; server: Server; close: () => Promise<void> }> {
  const page = '<!doctype html><html><head><script src="/ok.js"></script><script src="/cut.js"></script></head><body>hi</body></html>';
  const server = createServer((req, res) => {
    if (req.url === "/") {
      res.writeHead(200, { "content-type": "text/html", "content-length": Buffer.byteLength(page) }).end(page);
    } else if (req.url === "/ok.js") {
      const body = "console.log(1);";
      res.writeHead(200, { "content-type": "text/javascript", "content-length": Buffer.byteLength(body) }).end(body);
    } else if (req.url === "/cut.js") {
      res.writeHead(200, { "content-type": "text/javascript", "content-length": 1000 });
      res.write("x".repeat(100), () => res.socket?.destroy());
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    server,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
