import { describe, expect, it } from "vitest";
import { dropFirstPositional, firstPositional } from "../src/argv.js";
import { assertHttpUrl, lighthouseArgs, LIGHTHOUSE_VERSION, npxBinary } from "../src/core.js";

describe("firstPositional", () => {
  it.each([
    [["mcp"], "mcp"],
    [["--api", "http://x", "mcp"], "mcp"],
    [["--device", "mobile", "https://x.com"], "https://x.com"],
    [["https://x.com", "--device", "mobile"], "https://x.com"],
    [["--device=mobile", "--format", "json"], undefined],
    [["--time-range", "3s,4s", "trace", "f.json"], "trace"],
    [["--runs", "3", "--assert", "lcp<2500", "https://x.com"], "https://x.com"],
    [["--save", "runs.json", "--budget", "budget.json", "https://x.com"], "https://x.com"],
    [["--ua", "chrome", "--max-assets", "5", "--slow-read-rate", "20000", "delivery", "http://x"], "delivery"],
    [["--local", "--slow-read", "--insecure", "--no-trend", "crux", "https://x.com"], "crux"],
  ])("%j -> %s", (argv, want) => {
    expect(firstPositional(argv as string[])).toBe(want);
  });
});

describe("dropFirstPositional", () => {
  it.each([
    [["stream", "http://x"], ["http://x"]],
    [["--api", "http://a", "stream", "http://x", "--format", "json"], ["--api", "http://a", "http://x", "--format", "json"]],
    [["--format", "json"], ["--format", "json"]],
    [["--runs", "2", "delivery", "http://x", "--slow-read"], ["--runs", "2", "http://x", "--slow-read"]],
    [["diff", "a.json", "b.json"], ["a.json", "b.json"]],
  ])("%j", (argv, want) => {
    expect(dropFirstPositional(argv as string[])).toEqual(want);
  });
});

describe("core helpers", () => {
  it("rejects non-http(s) URLs", () => {
    expect(() => assertHttpUrl("file:///etc/passwd")).toThrow(/http/);
    expect(() => assertHttpUrl("nope")).toThrow(/Invalid URL/);
    expect(assertHttpUrl("http://localhost:3000")).toBe("http://localhost:3000/");
  });
  it("pins lighthouse", () => {
    expect(lighthouseArgs("https://x", "/tmp/o.json", "mobile")).toContain(`lighthouse@${LIGHTHOUSE_VERSION}`);
  });
  it("uses npx.cmd on windows", () => {
    expect(npxBinary("win32")).toBe("npx.cmd");
    expect(npxBinary("darwin")).toBe("npx");
  });
});
