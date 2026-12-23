import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  compareAudits,
  extractMetrics,
  median,
  planOrder,
  renderManifest,
  runVerify,
  summarize,
  verifyManifest,
  type CompareRun,
} from "../src/compare.js";

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "web-perf-compare-test-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function lhr(lcp: number, extra: Record<string, unknown> = {}) {
  return {
    fetchTime: "2026-01-01T00:00:00.000Z",
    environment: { benchmarkIndex: 1500, hostUserAgent: "Chrome/999" },
    categories: { performance: { score: 0.8 } },
    audits: {
      "first-contentful-paint": { numericValue: 1000 },
      "largest-contentful-paint": { numericValue: lcp },
      "total-blocking-time": { numericValue: 100 },
      "cumulative-layout-shift": { numericValue: 0.01 },
      "speed-index": { numericValue: 2000 },
    },
    ...extra,
  };
}

/** LCP per call for each URL, in call order. */
function fakeMeasure(lcpByUrl: Record<string, number[]>) {
  const calls: string[] = [];
  const seen: Record<string, number> = {};
  const measure = async (url: string) => {
    calls.push(url);
    const i = seen[url] ?? 0;
    seen[url] = i + 1;
    return lhr(lcpByUrl[url][i]);
  };
  return { measure, calls };
}

const A = "http://a.test/";
const B = "http://b.test/";

describe("planOrder", () => {
  it("interleaves ABBA then BAAB with equal runs per side", () => {
    expect(planOrder(4).join("")).toBe("ABBABAAB");
    const five = planOrder(5);
    expect(five.join("")).toBe("ABBABAABAB");
    expect(five.filter((a) => a === "A")).toHaveLength(5);
  });
});

describe("median", () => {
  it("handles odd and even counts", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe("extractMetrics", () => {
  it("reads score and metric values", () => {
    expect(extractMetrics(lhr(2500))).toEqual({ score: 80, fcp: 1000, lcp: 2500, tbt: 100, cls: 0.01, si: 2000 });
  });

  it("fails closed on runtime errors and missing metrics", () => {
    expect(() => extractMetrics(lhr(1, { runtimeError: { message: "NO_FCP" } }))).toThrow(/NO_FCP/);
    expect(() => extractMetrics(lhr(1, { categories: { performance: { score: null } } }))).toThrow(
      /no Performance score/,
    );
  });
});

describe("summarize", () => {
  const runsFor = (a: number[], b: number[]): CompareRun[] => [
    ...a.map((lcp, i) => ({ seq: i, arm: "A" as const, url: A, metrics: extractMetrics(lhr(lcp)) })),
    ...b.map((lcp, i) => ({ seq: i, arm: "B" as const, url: B, metrics: extractMetrics(lhr(lcp)) })),
  ];
  const lcpOf = (runs: CompareRun[]) => summarize(runs).find((s) => s.key === "lcp")!;

  it("calls a change larger than the noise floor improved or regressed", () => {
    // A halves: [3000, 3040] vs [3020, 3060] -> gap 20, floor 40.
    const faster = lcpOf(runsFor([3000, 3020, 3040, 3060], [2500, 2520, 2540, 2560]));
    expect(faster).toMatchObject({ medianA: 3030, medianB: 2530, delta: -500, noiseFloor: 40, verdict: "improved" });
    expect(lcpOf(runsFor([2500, 2520, 2540, 2560], [3000, 3020, 3040, 3060])).verdict).toBe("regressed");
  });

  it("calls a change smaller than the noise floor within noise", () => {
    // A halves: [3000, 3100] vs [3600, 3700] -> gap 600, floor 1200.
    const noisy = lcpOf(runsFor([3000, 3600, 3100, 3700], [2900, 3000, 2950, 3050]));
    expect(noisy.noiseFloor).toBe(1200);
    expect(noisy.verdict).toBe("within noise");
  });

  it("treats a higher score as an improvement", () => {
    const runs = runsFor([1, 1, 1, 1], [1, 1, 1, 1]);
    for (const r of runs) r.metrics.score = r.arm === "A" ? 70 : 90;
    expect(summarize(runs).find((s) => s.key === "score")!.verdict).toBe("improved");
  });
});

describe("compareAudits", () => {
  it("runs both sides interleaved and writes a manifest that verifies", async () => {
    const { measure, calls } = fakeMeasure({ [A]: [3000, 3020, 3040, 3060], [B]: [2500, 2520, 2540, 2560] });
    const { manifest, manifestPath } = await compareAudits({ baseline: A, candidate: B, runs: 4, outDir: dir, measure });
    expect(calls).toEqual([A, B, B, A, B, A, A, B]);
    expect(manifest.runsPerArm).toBe(4);
    expect(manifest.hostUserAgent).toBe("Chrome/999");
    expect(manifest.runs[0]).toMatchObject({ seq: 1, arm: "A", benchmarkIndex: 1500 });

    const onDisk = JSON.parse(await readFile(manifestPath, "utf8"));
    expect(onDisk).toEqual(manifest);
    expect(verifyManifest(onDisk)).toEqual([]);

    const md = renderManifest(manifest, manifestPath);
    expect(md).toContain("**Verdict: Improved: Largest Contentful Paint.**");
    expect(md).toContain("| Largest Contentful Paint | 3030 ms | 2530 ms | −500 ms | 40 ms | improved |");
    expect(md).toContain(manifestPath);
  });

  it("reports no change for an A/A comparison", async () => {
    const { measure } = fakeMeasure({ [A]: [3000, 3020, 3040, 3060, 3010, 3030, 3050, 3070] });
    const { manifest } = await compareAudits({ baseline: A, candidate: A, runs: 4, outDir: dir, measure });
    expect(renderManifest(manifest)).toContain("**Verdict: No change above the noise floor.**");
  });

  it("stops without a manifest when a run fails", async () => {
    const measure = async () => lhr(1, { runtimeError: { message: "PAGE_HUNG" } });
    await expect(compareAudits({ baseline: A, candidate: B, runs: 4, outDir: dir, measure })).rejects.toThrow(/PAGE_HUNG/);
  });

  it("rejects run counts outside the allowed range", async () => {
    const { measure } = fakeMeasure({});
    await expect(compareAudits({ baseline: A, candidate: B, runs: 2, outDir: dir, measure })).rejects.toThrow(/runs must be/);
  });
});

describe("verify", () => {
  async function manifestOnDisk() {
    const { measure } = fakeMeasure({ [A]: [3000, 3020, 3040, 3060], [B]: [2500, 2520, 2540, 2560] });
    return compareAudits({ baseline: A, candidate: B, runs: 4, outDir: dir, measure });
  }

  it("passes an untouched manifest", async () => {
    const { manifestPath } = await manifestOnDisk();
    const { ok, output } = await runVerify(manifestPath);
    expect(ok).toBe(true);
    expect(output).toContain("Manifest verified");
  });

  it("fails a manifest whose numbers were edited", async () => {
    const { manifest, manifestPath } = await manifestOnDisk();
    manifest.runs[1].metrics.lcp = 100;
    await writeFile(manifestPath, JSON.stringify(manifest));
    const { ok, output } = await runVerify(manifestPath);
    expect(ok).toBe(false);
    expect(output).toContain("Checksum mismatch");
    expect(output).toContain("Summary does not match the recorded runs");
  });

  it("fails a summary that does not follow from the runs and rejects other JSON", async () => {
    const { manifest } = await manifestOnDisk();
    manifest.summary[2].verdict = "regressed";
    expect(verifyManifest(manifest)).toContain("Summary does not match the recorded runs.");
    expect(verifyManifest({ audits: {} })[0]).toMatch(/Not a web-perf-report\/compare@1 manifest/);
  });
});
