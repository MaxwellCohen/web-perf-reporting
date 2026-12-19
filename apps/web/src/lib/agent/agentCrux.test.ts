import { describe, expect, it } from "vitest";

import {
  buildCruxBrief,
  rateCruxMetric,
  renderCruxBriefMarkdown,
  type CruxSlotInput,
} from "@/lib/agent/agentCrux";

const SLOT_KEYS = [
  "originAll",
  "urlAll",
  "originDESKTOP",
  "urlDESKTOP",
  "originTABLET",
  "urlTABLET",
  "originPHONE",
  "urlPHONE",
];

type Values = {
  lcp?: number;
  inp?: number;
  cls?: number | string;
  fcp?: number;
  ttfb?: number;
  rtt?: number;
};

function histogram(p75: number | string, ends: [number, number], good = 0.7) {
  return {
    histogram: [
      { start: 0, end: ends[0], density: good },
      { start: ends[0], end: ends[1], density: (1 - good) / 2 },
      { start: ends[1], density: (1 - good) / 2 },
    ],
    percentiles: { p75 },
  };
}

function report(values: Values, lastDay = 16, extra: Record<string, unknown> = {}) {
  const metrics: Record<string, unknown> = { ...extra };
  if (values.lcp !== undefined)
    metrics.largest_contentful_paint = histogram(values.lcp, [2500, 4000]);
  if (values.inp !== undefined)
    metrics.interaction_to_next_paint = histogram(values.inp, [200, 500]);
  if (values.cls !== undefined)
    metrics.cumulative_layout_shift = histogram(values.cls, [0.1, 0.25], 0.9);
  if (values.fcp !== undefined)
    metrics.first_contentful_paint = histogram(values.fcp, [1800, 3000]);
  if (values.ttfb !== undefined)
    metrics.experimental_time_to_first_byte = histogram(values.ttfb, [800, 1800]);
  if (values.rtt !== undefined) metrics.round_trip_time = histogram(values.rtt, [75, 275]);
  // lastDay counts days from 2026-10-01 so weekly steps can cross a month boundary.
  const last = new Date(Date.UTC(2026, 9, lastDay));
  const first = new Date(last.getTime() - 27 * 86_400_000);
  const cruxDate = (d: Date) => ({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  });
  return {
    record: {
      key: {},
      metrics,
      collectionPeriod: { firstDate: cruxDate(first), lastDate: cruxDate(last) },
    },
  };
}

/** All eight slots ready; keys not in `reports` have no CrUX data. */
function currentSlots(reports: Record<string, unknown>): CruxSlotInput[] {
  return SLOT_KEYS.map((key) => ({ key, status: "ready", report: reports[key] ?? null }));
}

function historySlots(series: Record<string, unknown[]>): CruxSlotInput[] {
  return SLOT_KEYS.map((key) => ({ key, status: "ready", reports: series[key] ?? [] }));
}

const good: Values = { lcp: 1900, inp: 150, cls: "0.05", fcp: 1200, ttfb: 500, rtt: 90 };
const slowLcp: Values = { lcp: 3200, inp: 180, cls: "0.02", fcp: 2100, ttfb: 900, rtt: 120 };
const subparts = {
  largest_contentful_paint_image_time_to_first_byte: { percentiles: { p75: 700 } },
  largest_contentful_paint_image_resource_load_delay: { percentiles: { p75: 1400 } },
  largest_contentful_paint_image_resource_load_duration: { percentiles: { p75: 300 } },
  largest_contentful_paint_image_element_render_delay: { percentiles: { p75: 250 } },
  largest_contentful_paint_resource_type: { fractions: { image: 0.82, text: 0.18 } },
};

describe("rateCruxMetric", () => {
  it("uses the Core Web Vitals thresholds", () => {
    expect(rateCruxMetric("lcp", 2500)).toBe("good");
    expect(rateCruxMetric("lcp", 2501)).toBe("needs-improvement");
    expect(rateCruxMetric("inp", 501)).toBe("poor");
    expect(rateCruxMetric("cls", 0.25)).toBe("needs-improvement");
    expect(rateCruxMetric("rtt", 9999)).toBeNull();
  });
});

describe("buildCruxBrief", () => {
  it("reports URL-level and origin rows, coercing string p75s", () => {
    const brief = buildCruxBrief({
      url: "https://example.com/pricing",
      current: currentSlots({
        urlPHONE: report(slowLcp, 16, subparts),
        originPHONE: report(good),
        originAll: report(good),
      }),
    });

    expect(brief.urlData).toBe("available");
    expect(brief.originData).toBe("available");
    expect(brief.dataScope).toBe("url");
    expect(brief.origin).toBe("https://example.com");
    expect(brief.periodFirst).toBe("2026-09-19");
    expect(brief.periodLast).toBe("2026-10-16");
    expect(brief.rows.map((r) => `${r.scope}:${r.formFactor}`)).toEqual([
      "url:phone",
      "origin:phone",
      "origin:all",
    ]);
    const page = brief.rows[0];
    expect(page.metrics.cls).toEqual({ p75: 0.02, rating: "good", goodShare: 0.9 });
    expect(page.metrics.lcp).toEqual({ p75: 3200, rating: "needs-improvement", goodShare: 0.7 });
    expect(page.metrics.rtt?.rating).toBeNull();
    expect(page.coreWebVitals).toBe("fail");
    expect(brief.rows[1].coreWebVitals).toBe("pass");
    expect(page.lcpSubparts).toEqual({
      ttfb: 700,
      loadDelay: 1400,
      loadDuration: 300,
      renderDelay: 250,
    });
    expect(page.lcpImageShare).toBe(0.82);
    expect(brief.trend).toBeNull();
    expect(brief.unavailable).toEqual([]);
    expect(brief.focus).toContain("Work on LCP first");
    expect(brief.focus).toContain("resource load delay (1400 ms)");
  });

  it("says the numbers are for the origin when the page has no data", () => {
    const brief = buildCruxBrief({
      url: "https://example.com/rare-page",
      current: currentSlots({ originPHONE: report(good), originAll: report(good) }),
    });

    expect(brief.urlData).toBe("none");
    expect(brief.dataScope).toBe("origin");
    const md = renderCruxBriefMarkdown(brief);
    expect(md).toContain(
      "**No URL-level field data for this page. Every number below is for the whole origin (https://example.com), not this page.**",
    );
    expect(md).toContain("| origin | phone | 1900 ms (good, 70% good) | 150 ms (good, 70% good) |");
    expect(md).toContain("All reported Core Web Vitals are good for phone users (origin scope)");
    expect(md).not.toContain("## LCP subparts");
  });

  it("passes Core Web Vitals without INP, and has no verdict without LCP", () => {
    const brief = buildCruxBrief({
      url: "https://example.com/",
      current: currentSlots({
        urlPHONE: report({ lcp: 2000, cls: 0.01 }),
        urlDESKTOP: report({ inp: 100, cls: 0.01 }),
      }),
    });
    expect(brief.rows[0].coreWebVitals).toBe("pass");
    expect(brief.rows[1].coreWebVitals).toBeNull();
  });

  it("returns an empty brief when CrUX has nothing", () => {
    const brief = buildCruxBrief({ url: "https://tiny.example/", current: currentSlots({}) });

    expect(brief.dataScope).toBe("none");
    expect(brief.urlData).toBe("none");
    expect(brief.originData).toBe("none");
    expect(brief.rows).toEqual([]);
    expect(brief.focus).toBeNull();
    expect(brief.periodLast).toBeNull();
    expect(renderCruxBriefMarkdown(brief)).toContain(
      "**CrUX has no field data for this URL or its origin (https://tiny.example).**",
    );
  });

  it("keeps pending and failed slots visible", () => {
    const current = currentSlots({ originPHONE: report(good) }).map((slot): CruxSlotInput => {
      if (slot.key === "urlPHONE") return { key: slot.key, status: "pending", report: null };
      if (slot.key === "urlAll")
        return {
          key: slot.key,
          status: "failed",
          report: null,
          error: "CrUX queryRecord failed: 500",
        };
      return slot;
    });
    const brief = buildCruxBrief({ url: "https://example.com/a", current });

    expect(brief.urlData).toBe("unknown");
    expect(brief.unavailable).toEqual([
      { kind: "current", slot: "urlAll", status: "failed", error: "CrUX queryRecord failed: 500" },
      { kind: "current", slot: "urlPHONE", status: "pending" },
    ]);
    const md = renderCruxBriefMarkdown(brief);
    expect(md).toContain("**The URL-level lookups did not finish (see Not available).");
    expect(md).toContain("- current urlPHONE: still loading, retry in a few seconds");
    expect(md).toContain("- current urlAll: failed (CrUX queryRecord failed: 500)");
  });

  it("asks for a retry when nothing has loaded yet", () => {
    const brief = buildCruxBrief({
      url: "https://example.com/",
      current: SLOT_KEYS.map((key) => ({ key, status: "pending", report: null })),
    });
    expect(brief.dataScope).toBe("none");
    expect(brief.urlData).toBe("unknown");
    expect(renderCruxBriefMarkdown(brief)).toContain("Retry in a few seconds.");
  });

  it("flags a trend that changed rating bucket", () => {
    // Weekly periods, oldest first. INP climbs from good to needs-improvement.
    const inp = [150, 160, 170, 180, 190, 200, 220, 240];
    const brief = buildCruxBrief({
      url: "https://example.com/",
      current: currentSlots({ originPHONE: report({ ...good, inp: 240 }, 58) }),
      history: historySlots({
        originPHONE: inp.map((value, i) => report({ ...good, inp: value }, 9 + i * 7)),
      }),
    });

    const row = brief.trend?.find((r) => r.metric === "inp");
    expect(row).toMatchObject({
      scope: "origin",
      formFactor: "phone",
      latest: { date: "2026-11-27", p75: 240, rating: "needs-improvement" },
      recent: {
        date: "2026-10-30",
        p75: 180,
        rating: "good",
        weeks: 4,
        ratingChanged: true,
        direction: "regressed",
      },
      oldest: { date: "2026-10-09", p75: 150, weeks: 7, direction: "regressed" },
    });
    expect(row?.recent?.changePct).toBeCloseTo(33.33, 1);
    expect(brief.regressions).toEqual([
      "Phone INP p75 (origin) rose from 180 ms to 240 ms over 4 weeks and moved from good to needs-improvement.",
    ]);

    const md = renderCruxBriefMarkdown(brief);
    expect(md).toContain("## Trend (latest period ends 2026-11-27)");
    expect(md).toContain("- Phone INP p75 (origin) rose from 180 ms to 240 ms over 4 weeks");
    expect(md).toContain(
      "| origin | phone | INP | 240 ms (needs-improvement) | 180 ms (4 wk ago): +33% regressed, good to needs-improvement | 150 ms (7 wk ago): +60% regressed, good to needs-improvement |",
    );
    expect(md).toContain("4 other series are stable");
  });

  it("calls small moves stable and reports improvements without a regression line", () => {
    const lcp = [2000, 2050, 2020, 1990, 2060, 2100];
    const ttfb = [900, 880, 860, 840, 700, 600];
    const brief = buildCruxBrief({
      url: "https://example.com/",
      current: currentSlots({ originAll: report(good) }),
      history: historySlots({
        originAll: lcp.map((value, i) =>
          report({ lcp: value, cls: "0.00", ttfb: ttfb[i] }, 9 + i * 7),
        ),
      }),
    });

    const byMetric = Object.fromEntries((brief.trend ?? []).map((r) => [r.metric, r]));
    expect(byMetric.lcp.recent).toMatchObject({ p75: 2050, direction: "stable", weeks: 4 });
    expect(byMetric.lcp.oldest).toMatchObject({ p75: 2000, direction: "stable", weeks: 5 });
    // A zero baseline has no percentage and stays stable while the rating holds.
    expect(byMetric.cls.recent).toMatchObject({ changePct: null, direction: "stable" });
    expect(byMetric.ttfb.recent).toMatchObject({ direction: "improved", ratingChanged: true });
    expect(byMetric.inp).toBeUndefined();
    expect(brief.regressions).toEqual([]);

    const md = renderCruxBriefMarkdown(brief);
    expect(md).toContain(
      "| origin | all | TTFB | 600 ms (good) | 880 ms (4 wk ago): -32% improved",
    );
    expect(md).toContain("2 other series are stable");
  });

  it("says every series is stable when nothing moved", () => {
    const brief = buildCruxBrief({
      url: "https://example.com/",
      current: currentSlots({ originAll: report(good) }),
      history: historySlots({
        originAll: [0, 1, 2, 3, 4].map((i) => report({ lcp: 2000 + i, cls: 0.05 }, 9 + i * 7)),
      }),
    });
    expect(renderCruxBriefMarkdown(brief)).toContain("All 2 tracked series are stable");
  });

  it("skips history periods that have no data and short histories", () => {
    const empty = report({ lcp: 0 }, 9);
    (
      empty.record.metrics.largest_contentful_paint as ReturnType<typeof histogram>
    ).histogram.forEach((bin) => (bin.density = 0));
    const brief = buildCruxBrief({
      url: "https://example.com/",
      current: currentSlots({ originAll: report(good) }),
      history: [
        ...historySlots({
          originAll: [empty, report({ lcp: 2000 }, 16), report({ lcp: 3000 }, 23)],
          originPHONE: [report({ lcp: 2000 }, 23)],
        }).filter((slot) => slot.key !== "urlAll"),
        { key: "urlAll", status: "failed", reports: null, error: "boom" },
      ],
    });

    expect(brief.trend).toHaveLength(1);
    expect(brief.trend?.[0]).toMatchObject({
      formFactor: "all",
      recent: null,
      oldest: { p75: 2000, weeks: 1, direction: "regressed" },
    });
    expect(brief.unavailable).toEqual([
      { kind: "history", slot: "urlAll", status: "failed", error: "boom" },
    ]);
  });

  it("points at the server when LCP is slow, there are no subparts and TTFB is not good", () => {
    const brief = buildCruxBrief({
      url: "https://example.com/",
      current: currentSlots({ urlPHONE: report({ ...slowLcp, ttfb: 1900 }) }),
    });
    expect(brief.focus).toContain("TTFB p75 is 1900 ms (poor), so start with the server response.");
  });

  it("picks the worst-rated vital, then the one furthest past its threshold", () => {
    const poorInp = buildCruxBrief({
      url: "https://example.com/",
      current: currentSlots({ urlPHONE: report({ lcp: 3000, inp: 600, cls: 0.05 }) }),
    });
    expect(poorInp.focus).toContain("Work on INP first: p75 is 600 ms (poor)");

    const cls = buildCruxBrief({
      url: "https://example.com/",
      current: currentSlots({ urlAll: report({ lcp: 2600, inp: 210, cls: 0.2 }) }),
    });
    expect(cls.focus).toContain(
      "Work on CLS first: p75 is 0.20 (needs-improvement) for all devices users",
    );
  });
});

describe("renderCruxBriefMarkdown", () => {
  it("renders the page brief", () => {
    const md = renderCruxBriefMarkdown(
      buildCruxBrief({
        url: "https://example.com/pricing",
        current: currentSlots({
          urlPHONE: report(slowLcp, 16, subparts),
          originPHONE: report(good),
        }),
        notes: ["Trend not available: CrUX backend returned 500."],
      }),
    );

    expect(md.startsWith("# Field data (CrUX): https://example.com/pricing\n")).toBe(true);
    expect(md).toContain("Real Chrome users, 2026-09-19 to 2026-10-16 (trailing 28 days).");
    expect(md).toContain("URL-level field data exists for this page. `url` rows are this page");
    expect(md).toContain(
      "| url | phone | 3200 ms (needs-improvement, 70% good) | 180 ms (good, 70% good) | 0.02 (good, 90% good) | 2100 ms (needs-improvement, 70% good) | 900 ms (needs-improvement, 70% good) | 120 ms | fail |",
    );
    expect(md).toContain("| url | phone | 700 ms | 1400 ms | 300 ms | 250 ms | 82% |");
    expect(md).toContain("## What to work on");
    expect(md).toContain("- Trend not available: CrUX backend returned 500.");
    expect(md).toContain("_CrUX is real Chrome users over a trailing 28 days");
    expect(md).not.toContain("## Trend");
  });
});
