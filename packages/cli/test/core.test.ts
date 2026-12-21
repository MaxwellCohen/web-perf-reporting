import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn: spawnMock }));

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAssertions } from "../src/budget.js";
import { lighthouseArgs, postReport, runAudit, runAuditDetailed } from "../src/core.js";
import { lhr } from "./lhrFixture.js";

function fakeChild(code: number, stderr = "") {
  const child = new EventEmitter() as EventEmitter & { stderr: EventEmitter };
  child.stderr = new EventEmitter();
  setImmediate(() => {
    if (stderr) child.stderr.emit("data", stderr);
    child.emit("close", code);
  });
  return child;
}

beforeEach(() => {
  spawnMock.mockReset();
  vi.unstubAllGlobals();
});

describe("lighthouseArgs", () => {
  it("adds desktop preset only for desktop", () => {
    expect(lighthouseArgs("https://a.test", "/o.json", "desktop")).toContain("--preset=desktop");
    expect(lighthouseArgs("https://a.test", "/o.json", "mobile")).not.toContain("--preset=desktop");
  });
});

describe("runAudit", () => {
  it("posts an array for both devices to the configured API", async () => {
    spawnMock.mockImplementation((_cmd: string, args: string[]) => {
      const out = args.find((a) => a.startsWith("--output-path="))!.slice("--output-path=".length);
      writeFileSync(out, JSON.stringify({ d: args.includes("--preset=desktop") }));
      return fakeChild(0);
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response("# report"));
    vi.stubGlobal("fetch", fetchMock);
    const out = await runAudit({ url: "https://a.test", apiBase: "https://api.test/", format: "md" });
    expect(out).toBe("# report");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.test/api/agent/report?format=md");
    expect(JSON.parse(init.body)).toEqual([{ d: false }, { d: true }]);
  });

  it("includes stderr tail when Lighthouse fails", async () => {
    spawnMock.mockImplementation(() => fakeChild(1, "no chrome found"));
    await expect(runAudit({ url: "https://a.test", device: "mobile" })).rejects.toThrow(/no chrome found/);
  });

  it("skips Lighthouse with lighthouseJson", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("ok")));
    await runAudit({ lighthouseJson: { audits: {} } });
    expect(spawnMock).not.toHaveBeenCalled();
  });
});

describe("runAudit with several runs", () => {
  // LCP per run, in the order Lighthouse is started: three mobile runs, then three desktop runs.
  const lcps = { mobile: [4000, 3000, 3100], desktop: [1500, 1100, 1200] };

  function mockLighthouse() {
    const counts = { mobile: 0, desktop: 0 };
    spawnMock.mockImplementation((_cmd: string, args: string[]) => {
      const out = args.find((a) => a.startsWith("--output-path="))!.slice("--output-path=".length);
      const device = args.includes("--preset=desktop") ? "desktop" : "mobile";
      const lcp = lcps[device][counts[device]++];
      writeFileSync(out, JSON.stringify(lhr(device, { score: 70, lcp, tbt: 100 })));
      return fakeChild(0);
    });
  }

  it("posts the run closest to the median per device, prints the medians, and saves every run", async () => {
    mockLighthouse();
    const fetchMock = vi.fn().mockResolvedValue(new Response("# report"));
    vi.stubGlobal("fetch", fetchMock);
    const dir = mkdtempSync(join(tmpdir(), "web-perf-core-test-"));
    try {
      const savePath = join(dir, "runs.json");
      const progress: string[] = [];
      const out = await runAudit({ url: "https://a.test", runs: 3, savePath, onProgress: (m) => progress.push(m) });

      expect(spawnMock).toHaveBeenCalledTimes(6);
      expect(progress).toContain("Running Lighthouse (mobile, run 2 of 3)...");
      const posted = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(posted.map((r: { audits: Record<string, { numericValue: number }> }) => r.audits["largest-contentful-paint"].numericValue)).toEqual([3100, 1200]);

      expect(out).toMatch(/^# Lighthouse runs/);
      expect(out).toContain("| Metric | mobile (3 runs) | desktop (3 runs) |");
      expect(out).toContain("| LCP | 3,100 ms (3,000 ms to 4,000 ms) | 1,200 ms (1,100 ms to 1,500 ms) |");
      expect(out.endsWith("# report")).toBe(true);

      const saved = JSON.parse(readFileSync(savePath, "utf8"));
      expect(saved.map((r: { audits: Record<string, { numericValue: number }> }) => r.audits["largest-contentful-paint"].numericValue)).toEqual([
        ...lcps.mobile,
        ...lcps.desktop,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a run count outside 1-5 before starting Lighthouse", async () => {
    await expect(runAudit({ url: "https://a.test", runs: 6 })).rejects.toThrow(/runs must be a whole number from 1 to 5/);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("treats a file with several runs per device the same way", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("# report"));
    vi.stubGlobal("fetch", fetchMock);
    const runs = lcps.mobile.map((lcp) => lhr("mobile", { lcp, tbt: 100 }));
    const out = await runAudit({ lighthouseJson: runs });
    expect(spawnMock).not.toHaveBeenCalled();
    // A single device posts one object, not an array.
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).audits["largest-contentful-paint"].numericValue).toBe(3100);
    expect(out).toContain("| Metric | mobile (3 runs) |");
  });
});

describe("runAudit with a budget", () => {
  const report = [lhr("mobile", { score: 70, lcp: 3000 }), lhr("desktop", { score: 95, lcp: 1200 })];

  it("adds a Budget section and flags a failure without changing what is posted", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response("# report"));
    vi.stubGlobal("fetch", fetchMock);
    const failed = await runAuditDetailed({ lighthouseJson: report, assertions: parseAssertions("score>=90") });
    expect(failed.budgetFailed).toBe(true);
    expect(failed.output).toMatch(/^# Budget\n\n\*\*Failed\*\*: 1 of 2 assertions failed\./);
    expect(failed.output).not.toContain("# Lighthouse runs");
    expect(failed.output.endsWith("# report")).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(report);

    const passed = await runAuditDetailed({ lighthouseJson: report, assertions: parseAssertions("lcp<3500") });
    expect(passed.budgetFailed).toBe(false);
    expect(passed.output).toContain("**Passed**: all 2 assertions hold.");
  });

  it("skips the report API with local", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await runAuditDetailed({ lighthouseJson: report, assertions: parseAssertions("mobile:lcp<2500"), local: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.budgetFailed).toBe(true);
    expect(result.output).toContain("# Lighthouse runs");
    expect(result.output).toContain("| mobile | LCP | < 2,500 ms | 3,000 ms | **FAIL** |");
  });

  it("wraps JSON output as { runs, budget, report }, and leaves a plain audit's JSON alone", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => new Response('{"issues":[]}')));
    const wrapped = JSON.parse(
      (await runAuditDetailed({ lighthouseJson: report, assertions: parseAssertions("score>=50"), format: "json" })).output,
    );
    expect(wrapped.report).toEqual({ issues: [] });
    expect(wrapped.budget.passed).toBe(true);
    expect(wrapped.runs.map((d: { device: string }) => d.device)).toEqual(["mobile", "desktop"]);

    const local = JSON.parse((await runAuditDetailed({ lighthouseJson: report, local: true, format: "json" })).output);
    expect(local.report).toBeUndefined();
    expect(local.runs).toHaveLength(2);

    expect(await runAudit({ lighthouseJson: report, format: "json" })).toBe('{"issues":[]}');
  });
});

describe("postReport", () => {
  it("reports status and body on non-2xx", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("bad body", { status: 400 })));
    await expect(postReport({}, { apiBase: "https://api.test" })).rejects.toThrow(/400: bad body/);
  });
});
