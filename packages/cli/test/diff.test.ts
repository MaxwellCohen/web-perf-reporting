import { describe, expect, it } from "vitest";
import { diffReports, renderDiffMarkdown, verdictFor } from "../src/diff.js";
import { lhr } from "./lhrFixture.js";

const stat = (median: number, min = median, max = median) => ({ median, min, max });

describe("verdictFor", () => {
  it("applies each metric's noise floor to single runs", () => {
    expect(verdictFor("score", stat(70), stat(73), 1, 1)).toBe("within noise");
    expect(verdictFor("score", stat(70), stat(74), 1, 1)).toBe("improved");
    expect(verdictFor("score", stat(70), stat(60), 1, 1)).toBe("regressed");
    // LCP floor is the larger of 10% and 150 ms.
    expect(verdictFor("lcp", stat(4000), stat(3600), 1, 1)).toBe("within noise");
    expect(verdictFor("lcp", stat(4000), stat(3500), 1, 1)).toBe("improved");
    expect(verdictFor("lcp", stat(1000), stat(1150), 1, 1)).toBe("within noise");
    expect(verdictFor("lcp", stat(1000), stat(1200), 1, 1)).toBe("regressed");
    // TBT floor is the larger of 20% and 50 ms.
    expect(verdictFor("tbt", stat(100), stat(150), 1, 1)).toBe("within noise");
    expect(verdictFor("tbt", stat(1000), stat(1190), 1, 1)).toBe("within noise");
    expect(verdictFor("tbt", stat(1000), stat(700), 1, 1)).toBe("improved");
    expect(verdictFor("cls", stat(0.1), stat(0.12), 1, 1)).toBe("within noise");
    expect(verdictFor("cls", stat(0.1), stat(0.2), 1, 1)).toBe("regressed");
    // Page weight floor is the larger of 1% and 1 kB.
    expect(verdictFor("bytes", stat(50_000), stat(50_900), 1, 1)).toBe("within noise");
    expect(verdictFor("bytes", stat(2_000_000), stat(1_900_000), 1, 1)).toBe("improved");
  });

  it("calls overlapping ranges noise only when both sides have two or more runs", () => {
    const before = stat(4000, 3000, 4500);
    const after = stat(3200, 2900, 3300);
    expect(verdictFor("lcp", before, after, 3, 3)).toBe("within noise");
    expect(verdictFor("lcp", before, after, 3, 1)).toBe("improved");
    expect(verdictFor("lcp", stat(4000, 3900, 4500), stat(3200, 2900, 3300), 3, 3)).toBe("improved");
  });
});

describe("diffReports", () => {
  const before = [
    lhr("mobile", { score: 55, lcp: 4200, tbt: 600, cls: 0.05 }, { "render-blocking": 0.3, "unused-js": 0.5, "image-size": 1, informative: null }),
    lhr("mobile", { score: 57, lcp: 4400, tbt: 640, cls: 0.05 }, { "render-blocking": 0.3, "unused-js": 0.5, "image-size": 1 }),
    lhr("desktop", { score: 90, lcp: 1500 }),
  ];
  const after = [
    lhr("mobile", { score: 78, lcp: 2900, tbt: 610, cls: 0.05 }, { "render-blocking": 1, "unused-js": 0.5, "image-size": 0.4, informative: null }),
    lhr("mobile", { score: 80, lcp: 3000, tbt: 650, cls: 0.05 }, { "render-blocking": 1, "unused-js": 0.5, "image-size": 0.4 }),
  ];

  it("compares medians per device and reports audits that changed state", () => {
    const diff = diffReports(before, after);
    expect(diff.devices).toHaveLength(1);
    const mobile = diff.devices[0];
    expect(mobile).toMatchObject({ device: "mobile", runsBefore: 2, runsAfter: 2 });
    expect(Object.fromEntries(mobile.metrics.map((m) => [m.metric, [m.before.median, m.after.median, m.verdict]]))).toEqual({
      score: [56, 79, "improved"],
      lcp: [4300, 2950, "improved"],
      tbt: [620, 630, "within noise"],
      cls: [0.05, 0.05, "within noise"],
    });
    expect(mobile.newlyFailing).toEqual([{ id: "image-size", title: "Title of image-size", before: 1, after: 0.4 }]);
    expect(mobile.fixed).toEqual([{ id: "render-blocking", title: "Title of render-blocking", before: 0.3, after: 1 }]);
    expect(diff.notCompared).toEqual([{ device: "desktop", onlyIn: "before" }]);
    expect(diff.warnings).toEqual([]);
  });

  it("leaves metric audits and hidden audits out of the audit lists", () => {
    const withHidden = (score: number, bytes: number) => {
      const report = lhr("mobile", { lcp: 1000, bytes }, { "max-potential-fid": score });
      const perf = (report.categories as { performance: { auditRefs: Array<{ id: string; group?: string }> } }).performance;
      perf.auditRefs.find((ref) => ref.id === "max-potential-fid")!.group = "hidden";
      (report.audits as Record<string, { score: number }>)["total-byte-weight"].score = score;
      return report;
    };
    const diff = diffReports(withHidden(1, 1000), withHidden(0.2, 900_000));
    expect(diff.devices[0].newlyFailing).toEqual([]);
    expect(diff.devices[0].metrics.find((m) => m.metric === "bytes")?.verdict).toBe("regressed");
  });

  it("warns when a side has one run, and accepts single reports", () => {
    const diff = diffReports(lhr("mobile", { lcp: 3000 }), { lighthouseResult: lhr("mobile", { lcp: 2000 }) });
    expect(diff.devices[0].metrics[0]).toMatchObject({ metric: "lcp", change: -1000, verdict: "improved" });
    expect(diff.warnings.join(" ")).toContain("single run");
  });

  it("says so when no device is on both sides, and rejects input with no report", () => {
    const diff = diffReports(lhr("mobile", { lcp: 1 }), lhr("desktop", { lcp: 1 }));
    expect(diff.devices).toEqual([]);
    expect(diff.notCompared).toEqual([
      { device: "mobile", onlyIn: "before" },
      { device: "desktop", onlyIn: "after" },
    ]);
    expect(diff.warnings[0]).toContain("nothing was compared");
    expect(() => diffReports({ nope: 1 }, lhr("mobile", {}))).toThrow(/No Lighthouse result found in the before report/);
    expect(() => diffReports(lhr("mobile", {}), [])).toThrow(/No Lighthouse result found in the after report/);
  });

  it("renders a table, audit lists and the noise rule", () => {
    const md = renderDiffMarkdown(diffReports(before, after), { before: "a.json", after: "b.json" });
    expect(md).toContain("Before: a.json. After: b.json.");
    expect(md).toContain("## mobile (2 runs before, 2 runs after)");
    expect(md).toContain("| Performance score | 56 | 79 | +23 | **improved** |");
    expect(md).toContain("| LCP | 4,300 ms | 2,950 ms | -1,350 ms (-31%) | **improved** |");
    expect(md).toContain("| TBT | 620 ms | 630 ms | +10 ms (+2%) | within noise |");
    expect(md).toContain("| CLS | 0.05 | 0.05 | 0 | within noise |");
    expect(md).toContain("- `image-size`: Title of image-size (score 1 to 0.4)");
    expect(md).toContain("- `render-blocking`: Title of render-blocking (score 0.3 to 1)");
    expect(md).toContain("- desktop: only in the before report");
    expect(md).toContain("the larger of 10% and 150 ms");
    expect(md).toContain("min-to-max ranges overlap");
  });
});
