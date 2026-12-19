import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createServer } from "../src/mcp.js";
import { lhr, startGhostServer } from "./lhrFixture.js";
import { miniTrace } from "./traceFixture.js";

let dir = "";
let traceFile = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "web-perf-mcp-test-"));
  traceFile = join(dir, "mini.json");
  await writeFile(traceFile, JSON.stringify(miniTrace()));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function connect() {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer().connect(a);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(b);
  return client;
}

const firstText = (result: { content: unknown }) =>
  (result.content as Array<{ type: string; text: string }>)[0].text;

it("lists every tool", async () => {
  const { tools } = await (await connect()).listTools();
  expect(tools.map((t) => t.name).sort()).toEqual([
    "analyze_report",
    "analyze_trace",
    "audit_site",
    "check_delivery",
    "compare_reports",
    "get_field_data",
    "measure_stream",
  ]);
  const audit = tools.find((t) => t.name === "audit_site");
  expect(Object.keys(audit?.inputSchema.properties ?? {}).sort()).toEqual(["assert", "device", "runs", "saveTo", "url"]);
});

it("rejects a malformed budget in audit_site before running Lighthouse", async () => {
  const result = await (await connect()).callTool({
    name: "audit_site",
    arguments: { url: "https://example.com", assert: "inp<200" },
  });
  expect(result.isError).toBe(true);
  expect(firstText(result)).toContain('Unknown metric "inp"');
});

it("compares reports given inline or as files", async () => {
  const client = await connect();
  const before = [lhr("mobile", { score: 55, lcp: 4200 }), lhr("mobile", { score: 57, lcp: 4400 })];
  const after = [lhr("mobile", { score: 78, lcp: 2900 }), lhr("mobile", { score: 80, lcp: 3000 })];
  const inline = await client.callTool({ name: "compare_reports", arguments: { before, after } });
  expect(inline.isError).toBeFalsy();
  expect(firstText(inline)).toContain("| LCP | 4,300 ms | 2,950 ms | -1,350 ms (-31%) | **improved** |");

  const beforeFile = join(dir, "before.json");
  await writeFile(beforeFile, JSON.stringify(before));
  const mixed = await client.callTool({ name: "compare_reports", arguments: { beforeFile, after, format: "json" } });
  expect(JSON.parse(firstText(mixed)).devices[0]).toMatchObject({ device: "mobile", runsBefore: 2, runsAfter: 2 });

  const both = await client.callTool({ name: "compare_reports", arguments: { beforeFile, before, after } });
  expect(both.isError).toBe(true);
  expect(firstText(both)).toContain("Provide exactly one of `beforeFile` or `before`.");

  const neither = await client.callTool({ name: "compare_reports", arguments: { before } });
  expect(neither.isError).toBe(true);
  expect(firstText(neither)).toContain("Provide exactly one of `afterFile` or `after`.");

  const missing = await client.callTool({ name: "compare_reports", arguments: { beforeFile: join(dir, "nope.json"), after } });
  expect(missing.isError).toBe(true);
  expect(firstText(missing)).toContain("Could not read");
});

it("checks delivery from this machine", async () => {
  const site = await startGhostServer();
  try {
    const result = await (await connect()).callTool({ name: "check_delivery", arguments: { url: site.url, userAgent: "chrome" } });
    expect(result.isError).toBeFalsy();
    expect(firstText(result)).toContain("**1 ghost response**");
    expect(firstText(result)).toContain("/cut.js");
  } finally {
    await site.close();
  }
});

it("fetches field data", async () => {
  const fetchMock = vi.fn().mockImplementation(async () => new Response("# Field data (CrUX)"));
  vi.stubGlobal("fetch", fetchMock);
  try {
    const client = await connect();
    const result = await client.callTool({ name: "get_field_data", arguments: { url: "https://example.com/", trend: false } });
    expect(firstText(result)).toBe("# Field data (CrUX)");
    const called = new URL(fetchMock.mock.calls[0][0]);
    expect(called.pathname).toBe("/api/agent/crux");
    expect(called.searchParams.get("trend")).toBe("0");

    fetchMock.mockImplementation(async () => Response.json({ error: "No CrUX data for this URL or its origin" }, { status: 404 }));
    const none = await client.callTool({ name: "get_field_data", arguments: { url: "https://example.com/" } });
    expect(none.isError).toBe(true);
    expect(firstText(none)).toContain("No CrUX data");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("analyzes a trace and runs drill-down commands", async () => {
  const client = await connect();
  const overview = await client.callTool({ name: "analyze_trace", arguments: { trace: miniTrace() } });
  const overviewText = firstText(overview);
  expect(overviewText).toContain("# Trace Overview");
  expect(overviewText).toContain("https://x.test/");
  expect(overviewText).toContain("| LCP | 2500ms | good |");

  const insights = await client.callTool({
    name: "analyze_trace",
    arguments: { trace: miniTrace(), command: "insights", category: "lcp" },
  });
  const insightsText = firstText(insights);
  expect(insightsText).toContain("## LCP Breakdown");
  expect(insightsText).toContain("**Element**: `IMG`");
  expect(insightsText).not.toContain("## INP Breakdown");
});

it("analyzes a local trace file and can return JSON", async () => {
  const client = await connect();
  const result = await client.callTool({
    name: "analyze_trace",
    arguments: { file: traceFile, format: "json" },
  });
  expect(JSON.parse(firstText(result)).command).toBe("overview");
});

it("returns a tool error when neither trace nor file is given", async () => {
  const result = await (await connect()).callTool({ name: "analyze_trace", arguments: {} });
  expect(result.isError).toBe(true);
  expect(firstText(result)).toContain("Provide exactly one of `trace` JSON");
});

it("returns a tool error when both trace and file are given", async () => {
  const result = await (await connect()).callTool({
    name: "analyze_trace",
    arguments: { trace: miniTrace(), file: traceFile },
  });
  expect(result.isError).toBe(true);
  expect(firstText(result)).toContain("Provide exactly one of `trace` JSON");
});

it("requires functionName for the find command", async () => {
  const result = await (await connect()).callTool({
    name: "analyze_trace",
    arguments: { trace: miniTrace(), command: "find" },
  });
  expect(result.isError).toBe(true);
  expect(firstText(result)).toContain("needs `functionName`");
});

it("rejects options that do not apply to the chosen command", async () => {
  const client = await connect();
  const tasks = await client.callTool({
    name: "analyze_trace",
    arguments: { trace: miniTrace(), command: "tasks", navigationId: "NAVIGATION_0" },
  });
  expect(tasks.isError).toBe(true);
  expect(firstText(tasks)).toContain("navigationId not valid for the tasks command.");

  const insights = await client.callTool({
    name: "analyze_trace",
    arguments: { trace: miniTrace(), command: "insights", timeRange: "0,1000" },
  });
  expect(insights.isError).toBe(true);
  expect(firstText(insights)).toContain("timeRange not valid for the insights command.");

  const overview = await client.callTool({
    name: "analyze_trace",
    arguments: { trace: miniTrace(), command: "overview", category: "lcp" },
  });
  expect(overview.isError).toBe(true);
  expect(firstText(overview)).toContain("category not valid for the overview command.");
});
