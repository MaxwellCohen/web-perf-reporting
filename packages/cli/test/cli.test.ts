import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lhr } from "./lhrFixture.js";

const bin = fileURLToPath(new URL("../dist/index.js", import.meta.url));

let dir = "";
const file = (name: string) => join(dir, name);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "web-perf-cli-test-"));
  const mobile = (lcp: number, score: number, audits = {}) => lhr("mobile", { score, lcp, tbt: 300, cls: 0.05 }, audits);
  writeFileSync(
    file("before.json"),
    JSON.stringify([
      mobile(4200, 55, { "render-blocking-insight": 0.3 }),
      mobile(4400, 57, { "render-blocking-insight": 0.3 }),
      mobile(4300, 56, { "render-blocking-insight": 0.3 }),
      lhr("desktop", { score: 92, lcp: 1500, tbt: 40, cls: 0.01 }),
    ]),
  );
  writeFileSync(
    file("after.json"),
    JSON.stringify([
      mobile(2900, 78, { "render-blocking-insight": 1 }),
      mobile(3000, 80, { "render-blocking-insight": 1 }),
      mobile(2950, 79, { "render-blocking-insight": 1 }),
      lhr("desktop", { score: 93, lcp: 1450, tbt: 45, cls: 0.01 }),
    ]),
  );
  writeFileSync(file("budget.json"), JSON.stringify({ score: 50, mobile: { lcp: 2500 } }));
  writeFileSync(file("not-a-report.json"), JSON.stringify({ hello: "world" }));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("cli entry", () => {
  it("treats a positional URL as the audit target, not a subcommand", () => {
    const r = spawnSync("node", [bin, "https://example.com", "--device", "nope"], { encoding: "utf8" });
    expect(r.stderr).toContain("--device must be");
    expect(r.stderr).not.toContain("Unknown command");
  });

  it("routes trace to the trace CLI", () => {
    const r = spawnSync("node", [bin, "trace", "--help"], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("web-perf-report trace");
    expect(r.stdout).toContain("scan");
  });

  it("routes delivery and validates its options", () => {
    const help = spawnSync("node", [bin, "delivery", "--help"], { encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("web-perf-report delivery");
    expect(help.stdout).toMatch(/ghost/i);

    const badUa = spawnSync("node", [bin, "delivery", "http://localhost:3000", "--ua", "safari"], {
      encoding: "utf8",
    });
    expect(badUa.status).toBe(1);
    expect(badUa.stderr).toContain("--ua must be googlebot or chrome");
  });

  it("rejects bad trace options before parsing the trace", () => {
    const badFormat = spawnSync("node", [bin, "trace", "f.json", "--format", "xml"], { encoding: "utf8" });
    expect(badFormat.status).toBe(1);
    expect(badFormat.stderr).toContain("--format must be md, json or toon");

    const badCategory = spawnSync("node", [bin, "trace", "insights", "f.json", "--category", "nope"], {
      encoding: "utf8",
    });
    expect(badCategory.status).toBe(1);
    expect(badCategory.stderr).toContain("--category must be");

    const noFunction = spawnSync("node", [bin, "trace", "find", "f.json"], { encoding: "utf8" });
    expect(noFunction.status).toBe(1);
    expect(noFunction.stderr).toContain("find needs --function");
  });

  it("rejects flags that belong to another command", () => {
    const r = spawnSync("node", [bin, "trace", "insights", "f.json", "--grep", "x"], { encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("--grep is not valid for the insights command");

    const range = spawnSync("node", [bin, "trace", "navigations", "f.json", "--time-range", "0,1s"], {
      encoding: "utf8",
    });
    expect(range.status).toBe(1);
    expect(range.stderr).toContain("--time-range is not valid for the navigations command");
  });

  it("prints command-specific help", () => {
    const r = spawnSync("node", [bin, "trace", "tasks", "--help"], { encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("trace tasks <file>");
    expect(r.stdout).toContain("--min-duration");
    expect(r.stdout).not.toContain("--category");
  });

  it("validates numeric options before parsing the trace", () => {
    const zero = spawnSync("node", [bin, "trace", "tasks", "f.json", "--top", "0"], { encoding: "utf8" });
    expect(zero.status).toBe(1);
    expect(zero.stderr).toContain("--top must be >= 1");

    const notANumber = spawnSync("node", [bin, "trace", "tasks", "f.json", "--min-duration", "abc"], {
      encoding: "utf8",
    });
    expect(notANumber.status).toBe(1);
    expect(notANumber.stderr).toContain("--min-duration must be a number");

    const negative = spawnSync("node", [bin, "trace", "network", "f.json", "--slowest", "-3"], { encoding: "utf8" });
    expect(negative.status).toBe(1);
    expect(negative.stderr).toContain("--slowest must be >= 1");
  });
});

describe("budget gate", () => {
  it("exits 2 when an assertion fails, without calling the API", () => {
    const r = spawnSync("node", [bin, "--file", file("before.json"), "--local", "--assert", "lcp<2500,desktop:score>=90"], {
      encoding: "utf8",
      env: { ...process.env, WEB_PERF_REPORT_API: "http://127.0.0.1:1" },
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("Budget failed.");
    expect(r.stdout).toContain("| Metric | mobile (3 runs) | desktop (1 run) |");
    expect(r.stdout).toContain("**Failed**: 1 of 3 assertions failed.");
    expect(r.stdout).toContain("| mobile | LCP | < 2,500 ms | 4,300 ms | **FAIL** |");
    expect(r.stdout).toContain("| desktop | Performance score | >= 90 | 92 | pass |");
  });

  it("exits 0 when the budget holds, and reads a budget file", () => {
    const pass = spawnSync("node", [bin, "--file", file("after.json"), "--local", "--assert", "lcp<3500"], { encoding: "utf8" });
    expect(pass.status).toBe(0);
    expect(pass.stdout).toContain("**Passed**: all 2 assertions hold.");

    const fromFile = spawnSync("node", [bin, "--file", file("after.json"), "--local", "--budget", file("budget.json"), "--format", "json"], {
      encoding: "utf8",
    });
    expect(fromFile.status).toBe(2);
    const out = JSON.parse(fromFile.stdout);
    expect(out.report).toBeUndefined();
    expect(out.budget).toMatchObject({ passed: false, failed: 1 });
    expect(out.runs[0]).toMatchObject({ device: "mobile", runs: 3 });
  });

  it("rejects a malformed budget before doing any work", () => {
    const badAssert = spawnSync("node", [bin, "https://example.com", "--assert", "inp<200"], { encoding: "utf8" });
    expect(badAssert.status).toBe(1);
    expect(badAssert.stderr).toContain('Unknown metric "inp"');
    expect(badAssert.stderr).not.toContain("Running Lighthouse");

    const badFile = spawnSync("node", [bin, "https://example.com", "--budget", file("not-a-report.json")], { encoding: "utf8" });
    expect(badFile.status).toBe(1);
    expect(badFile.stderr).toContain('Unknown budget metric "hello"');

    const badRuns = spawnSync("node", [bin, "https://example.com", "--runs", "9"], { encoding: "utf8" });
    expect(badRuns.status).toBe(1);
    expect(badRuns.stderr).toContain("--runs must be a whole number from 1 to 5");

    const runsWithFile = spawnSync("node", [bin, "--file", file("before.json"), "--runs", "3"], { encoding: "utf8" });
    expect(runsWithFile.status).toBe(1);
    expect(runsWithFile.stderr).toContain("--runs only applies when running Lighthouse");
  });
});

describe("diff", () => {
  it("compares two saved audits locally", () => {
    const r = spawnSync("node", [bin, "diff", file("before.json"), file("after.json")], {
      encoding: "utf8",
      env: { ...process.env, WEB_PERF_REPORT_API: "http://127.0.0.1:1" },
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("## mobile (3 runs before, 3 runs after)");
    expect(r.stdout).toContain("| LCP | 4,300 ms | 2,950 ms | -1,350 ms (-31%) | **improved** |");
    expect(r.stdout).toContain("## desktop (1 run before, 1 run after)");
    expect(r.stdout).toContain("| LCP | 1,500 ms | 1,450 ms | -50 ms (-3%) | within noise |");
    expect(r.stdout).toContain("- `render-blocking-insight`: Title of render-blocking-insight (score 0.3 to 1)");
    expect(r.stdout).toContain("**Warning:** At least one side has a single run.");
  });

  it("prints JSON, and fails clearly on bad input", () => {
    const json = spawnSync("node", [bin, "diff", file("before.json"), file("after.json"), "--format", "json"], { encoding: "utf8" });
    expect(JSON.parse(json.stdout).devices.map((d: { device: string }) => d.device)).toEqual(["mobile", "desktop"]);

    const missing = spawnSync("node", [bin, "diff", file("before.json"), file("nope.json")], { encoding: "utf8" });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("Could not read report");

    const notReport = spawnSync("node", [bin, "diff", file("not-a-report.json"), file("after.json")], { encoding: "utf8" });
    expect(notReport.status).toBe(1);
    expect(notReport.stderr).toContain("No Lighthouse result found in the before report");

    const oneArg = spawnSync("node", [bin, "diff", file("before.json")], { encoding: "utf8" });
    expect(oneArg.status).toBe(1);
  });
});

describe("crux and delivery routing", () => {
  it("prints help for each new subcommand", () => {
    for (const [sub, text] of [
      ["delivery", "--slow-read-rate"],
      ["crux", "--no-trend"],
      ["diff", "<BEFORE> <AFTER>"],
    ]) {
      const r = spawnSync("node", [bin, sub, "--help"], { encoding: "utf8" });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain(`web-perf-report ${sub}`);
      expect(r.stdout).toContain(text);
    }
  });

  it("reports an unreachable field data API", () => {
    const r = spawnSync("node", [bin, "crux", "https://example.com", "--no-trend", "--api", "http://127.0.0.1:1"], { encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("Could not reach the field data API at http://127.0.0.1:1");
  });
});
