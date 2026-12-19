import { describe, expect, it } from "vitest";
import { deviceOf, extractMetrics, median, renderRunsMarkdown, summarizeRuns } from "../src/metrics.js";
import { lhr } from "./lhrFixture.js";

const full = { score: 72, fcp: 1800, lcp: 3200, tbt: 310, cls: 0.08, si: 4100, bytes: 1_250_000 };

describe("extractMetrics", () => {
  it("reads score and metrics from a Lighthouse result", () => {
    expect(extractMetrics(lhr("mobile", full))).toEqual(full);
  });

  it("unwraps a PageSpeed Insights response and a dashboard export row", () => {
    const psi = { lighthouseResult: lhr("desktop", full) };
    expect(extractMetrics(psi)).toEqual(full);
    expect(deviceOf(psi)).toBe("desktop");
    expect(extractMetrics({ item: psi, label: "Desktop" })).toEqual(full);
  });

  it("leaves out metrics the report does not have", () => {
    expect(extractMetrics(lhr("mobile", { lcp: 2000 }))).toEqual({ lcp: 2000 });
    expect(extractMetrics({ nope: true })).toEqual({});
    expect(extractMetrics(null)).toEqual({});
  });
});

describe("median", () => {
  it("averages the middle pair for an even count", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("summarizeRuns", () => {
  const runs = [
    lhr("mobile", { score: 60, lcp: 4000, tbt: 500 }),
    lhr("desktop", { score: 95, lcp: 1200, tbt: 20 }),
    lhr("mobile", { score: 70, lcp: 3000, tbt: 300 }),
    lhr("mobile", { score: 80, lcp: 3100, tbt: 100 }),
  ];

  it("groups by device with median, min and max", () => {
    const [mobile, desktop] = summarizeRuns(runs);
    expect(mobile).toMatchObject({ device: "mobile", runs: 3, indices: [0, 2, 3] });
    expect(mobile.metrics.lcp).toEqual({ median: 3100, min: 3000, max: 4000 });
    expect(mobile.metrics.score).toEqual({ median: 70, min: 60, max: 80 });
    expect(mobile.metrics.cls).toBeUndefined();
    expect(desktop).toMatchObject({ device: "desktop", runs: 1, representative: 1 });
  });

  it("picks the run closest to the median LCP and TBT, scaled so neither dominates", () => {
    // Medians: LCP 3100, TBT 300. Run 2 is 100 ms off on LCP and exact on TBT; run 3 is exact on LCP but 200 ms off on TBT.
    expect(summarizeRuns(runs)[0].representative).toBe(2);
  });

  it("uses device hints over the report, and keeps unknown devices apart", () => {
    const hinted = summarizeRuns([{ a: 1 }, { a: 2 }], ["mobile", "mobile"]);
    expect(hinted).toHaveLength(1);
    expect(hinted[0]).toMatchObject({ device: "mobile", runs: 2, representative: 0, metrics: {} });

    const unknown = summarizeRuns([lhr(undefined, { lcp: 1 }), lhr(undefined, { lcp: 2 })]);
    expect(unknown.map((d) => d.device)).toEqual(["report-1", "report-2"]);
  });
});

describe("renderRunsMarkdown", () => {
  it("shows the median with the range when there are several runs", () => {
    const md = renderRunsMarkdown(
      summarizeRuns([lhr("mobile", { lcp: 3000, cls: 0.1, bytes: 1_234_567 }), lhr("mobile", { lcp: 3400, cls: 0.2, bytes: 1_234_567 })]),
      { reportFollows: true },
    );
    expect(md).toContain("| Metric | mobile (2 runs) |");
    expect(md).toContain("| LCP | 3,200 ms (3,000 ms to 3,400 ms) |");
    expect(md).toContain("| CLS | 0.15 (0.1 to 0.2) |");
    expect(md).toContain("| Page weight | 1,235 kB (1,235 kB to 1,235 kB) |");
    expect(md).toContain("| TBT | - |");
    expect(md).toContain("closest to the median LCP and TBT");
  });

  it("suggests more runs for a single run", () => {
    const md = renderRunsMarkdown(summarizeRuns([lhr("desktop", { score: 91 })]));
    expect(md).toContain("| Performance score | 91 |");
    expect(md).toContain("--runs 3");
  });
});
