import { describe, expect, it } from "vitest";
import { renderCruxAgentJson, renderCruxAgentMarkdown } from "./renderCruxAgentReport";
import type { CruxReport } from "@/lib/schema";

function report(p75: { lcp: number; inp: number; cls: number }): CruxReport {
  return {
    urlNormalizationDetails: { originalUrl: "https://example.com/" },
    record: {
      key: { formFactor: "PHONE" },
      collectionPeriod: {
        firstDate: { year: 2024, month: 1, day: 1 },
        lastDate: { year: 2024, month: 1, day: 28 },
      },
      metrics: {
        largest_contentful_paint: {
          percentiles: { p75: p75.lcp },
          histogram: [{ end: 2500, density: 0.5 }, { end: 4000, density: 0.3 }, { density: 0.2 }],
        },
        interaction_to_next_paint: {
          percentiles: { p75: p75.inp },
          histogram: [{ end: 200, density: 0.5 }, { end: 500, density: 0.3 }, { density: 0.2 }],
        },
        cumulative_layout_shift: {
          percentiles: { p75: p75.cls },
          histogram: [{ end: 0.1, density: 0.5 }, { end: 0.25, density: 0.3 }, { density: 0.2 }],
        },
      },
    },
  } as CruxReport;
}

describe("renderCruxAgentMarkdown", () => {
  it("renders p75 tables for ready current slots", () => {
    const md = renderCruxAgentMarkdown({
      jobId: "j1",
      pageUrl: "https://example.com",
      kind: "current",
      slots: [
        { key: "originPHONE", status: "ready", report: report({ lcp: 1800, inp: 120, cls: 0.05 }) },
        { key: "urlPHONE", status: "failed", error: "no url data" },
      ],
    });
    expect(md).toContain("# CrUX current: https://example.com");
    expect(md).toContain("## Origin · Phone");
    expect(md).toMatch(/LCP \| 1\.80s \| good/);
    expect(md).toContain("## URL · Phone");
    expect(md).toContain("no url data");
  });

  it("surfaces a terminal error when nothing is ready", () => {
    const md = renderCruxAgentMarkdown({
      jobId: "j1",
      pageUrl: "https://example.com",
      kind: "current",
      slots: [{ key: "originAll", status: "failed", error: "Origin not in CrUX" }],
    });
    expect(md).toContain("Error: Origin not in CrUX");
  });
});

describe("renderCruxAgentJson", () => {
  it("includes per-scope metrics", () => {
    const json = renderCruxAgentJson({
      jobId: "j1",
      pageUrl: "https://example.com",
      kind: "current",
      slots: [
        { key: "originPHONE", status: "ready", report: report({ lcp: 1800, inp: 120, cls: 0.05 }) },
      ],
    }) as { scopes: Array<{ metrics: Record<string, number | null> }> };
    expect(json.scopes[0]?.metrics.largest_contentful_paint).toBe(1800);
  });
});
