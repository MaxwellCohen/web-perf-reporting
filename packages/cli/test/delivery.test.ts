import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runDelivery } from "../src/delivery.js";
import { startGhostServer } from "./lhrFixture.js";

const bin = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const run = promisify(execFile);

let site: Awaited<ReturnType<typeof startGhostServer>>;

beforeAll(async () => {
  site = await startGhostServer();
});

afterAll(async () => {
  await site.close();
});

describe("runDelivery", () => {
  it("reports the truncated script as a ghost and the rest as complete", async () => {
    const report = JSON.parse(await runDelivery({ url: site.url, format: "json" }));
    expect(report.measuredFrom).toBe("local");
    expect(report.ghosts).toBe(1);
    expect(report.document).toMatchObject({ status: 200, complete: true });
    const byPath = Object.fromEntries(report.assets.map((a: { url: string }) => [new URL(a.url).pathname, a]));
    expect(byPath["/ok.js"]).toMatchObject({ status: 200, complete: true });
    expect(byPath["/cut.js"]).toMatchObject({ status: 200, complete: false, declaredBytes: 1000, receivedBytes: 100, check: "content-length" });
    expect(byPath["/cut.js"].end.kind).toBe("socket_close");
  });

  it("honours maxAssets and the user agent", async () => {
    const report = JSON.parse(await runDelivery({ url: site.url, format: "json", maxAssets: 1, userAgent: "chrome" }));
    expect(report.assets).toHaveLength(1);
    expect(report.ghosts).toBe(0);
    expect(report.userAgent).not.toContain("Googlebot");
  });

  it("fails when the page cannot be fetched, and on bad options", async () => {
    await expect(runDelivery({ url: "http://127.0.0.1:1/" })).rejects.toThrow(/Could not fetch the page/);
    await expect(runDelivery({ url: site.url, runs: 11 })).rejects.toThrow(/runs must be a whole number from 1 to 10/);
    await expect(runDelivery({ url: site.url, slowReadRate: 10 })).rejects.toThrow(/at least 1000 bytes per second/);
    await expect(runDelivery({ url: "file:///etc/passwd" })).rejects.toThrow(/http/);
  });
});

// The server lives in this process, so the CLI must run without blocking the event loop (no spawnSync).
describe("delivery through the built CLI", () => {
  it("prints the markdown report with a ticket for the ghost and exits 0", async () => {
    const { stdout, stderr } = await run("node", [bin, "delivery", site.url, "--runs", "2", "--slow-read"]);
    expect(stderr).toContain("Checking delivery of");
    expect(stdout).toContain(`# Delivery check: ${site.url}`);
    expect(stdout).toContain("**1 ghost response**");
    expect(stdout).toMatch(/\| \*\*GHOST\*\* http:\/\/127\.0\.0\.1:\d+\/cut\.js \| http\/1\.1 \| 200 \| 100 \/ 1,000 \| socket closed/);
    expect(stdout).toContain("### Ticket: ghost error on");
    expect(stdout).toContain("measured from this machine");
  });

  it("prints JSON with --format json", async () => {
    const { stdout } = await run("node", [bin, "delivery", site.url, "--format", "json", "--ua", "chrome"]);
    expect(JSON.parse(stdout).ghosts).toBe(1);
  });

  it("exits 1 on bad options or an unreachable page", async () => {
    await expect(run("node", [bin, "delivery", site.url, "--ua", "nope"])).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("--ua must be googlebot or chrome"),
    });
    await expect(run("node", [bin, "delivery", "http://127.0.0.1:1/"])).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining("Could not fetch the page"),
    });
  });
});
