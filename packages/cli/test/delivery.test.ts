import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runDelivery } from "../src/delivery.js";

let server: http.Server;
let base = "";

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === "/ghost.js") {
      res.writeHead(200, {
        "content-type": "application/javascript",
        "content-length": "20",
      });
      res.end("short");
      return;
    }
    res.writeHead(200, {
      "content-type": "text/html",
      "content-length": "120",
    });
    res.end('<html><script src="/ghost.js"></script><body>ok</body></html>');
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => server.close());

describe("runDelivery", () => {
  it("reports ghost responses for incomplete bodies", async () => {
    const md = await runDelivery({ url: base, format: "md" });
    expect(md).toMatch(/ghost/i);
    expect(md).toContain("/ghost.js");
  });

  it("returns JSON when requested", async () => {
    const raw = await runDelivery({ url: base, format: "json", ua: "chrome" });
    const report = JSON.parse(raw) as { ghosts: number; measuredFrom: string };
    expect(report.measuredFrom).toBe("local");
    expect(report.ghosts).toBeGreaterThan(0);
  });
});
