import type { CruxDate, CruxReport } from "@/lib/schema";

export type CruxScope = "url" | "origin";
export type CruxFormFactor = "phone" | "desktop" | "tablet" | "all";
export type CruxRating = "good" | "needs-improvement" | "poor";
export type CruxMetricKey = "lcp" | "inp" | "cls" | "fcp" | "ttfb" | "rtt";
export type CruxSubpartKey = "ttfb" | "loadDelay" | "loadDuration" | "renderDelay";

/** One slot of a worker CrUX job (`CruxSlotResult` in apps/api/src/crux/jobs.ts). */
export type CruxSlotInput = {
  key: string;
  status: "pending" | "ready" | "failed";
  /** Current jobs: the CrUX record, or null when CrUX has no data. */
  report?: unknown;
  /** History jobs: one report per collection period, oldest first. */
  reports?: unknown[] | null;
  error?: string;
};

export type CruxMetricValue = {
  /** ms, except CLS (unitless) */
  p75: number;
  /** null for RTT, which has no thresholds */
  rating: CruxRating | null;
  /** Share of page loads in the "good" bucket, 0..1 */
  goodShare: number | null;
};

export type CruxRow = {
  scope: CruxScope;
  formFactor: CruxFormFactor;
  /** Collection period, YYYY-MM-DD */
  periodFirst: string;
  periodLast: string;
  metrics: Partial<Record<CruxMetricKey, CruxMetricValue>>;
  /** LCP, CLS and (when reported) INP all good. null when LCP or CLS is missing. */
  coreWebVitals: "pass" | "fail" | null;
  /** p75 ms of each part of an image LCP; null when CrUX does not report them */
  lcpSubparts: Record<CruxSubpartKey, number> | null;
  /** Share of page loads whose LCP element is an image, 0..1 */
  lcpImageShare: number | null;
};

export type CruxTrendPoint = { date: string; p75: number; rating: CruxRating | null };

export type CruxTrendComparison = CruxTrendPoint & {
  /** Weeks between this period and the latest one */
  weeks: number;
  /** Percent change from this period to the latest; null when this period's p75 is 0 */
  changePct: number | null;
  ratingChanged: boolean;
  direction: "regressed" | "improved" | "stable";
};

export type CruxTrendRow = {
  scope: CruxScope;
  formFactor: CruxFormFactor;
  metric: Exclude<CruxMetricKey, "rtt">;
  latest: CruxTrendPoint;
  /** About four collection periods back: the first 28-day window that does not overlap the latest */
  recent: CruxTrendComparison | null;
  /** Oldest stored period, when it is older than `recent` */
  oldest: CruxTrendComparison | null;
};

export type CruxUnavailable = {
  kind: "current" | "history";
  slot: string;
  status: "pending" | "failed";
  error?: string;
};

/** Real-user (CrUX) field data for one URL, as served by /api/agent/crux. */
export type CruxBrief = {
  url: string;
  origin: string;
  /** "unknown": the lookups for that scope did not finish */
  urlData: "available" | "none" | "unknown";
  originData: "available" | "none" | "unknown";
  /** Which scope an agent should read: the page itself when it has data, else the whole origin */
  dataScope: CruxScope | "none";
  /** Collection period of the rows, YYYY-MM-DD; null without data */
  periodFirst: string | null;
  periodLast: string | null;
  rows: CruxRow[];
  /** null when the trend was not requested or no history was returned */
  trend: CruxTrendRow[] | null;
  /** Plain sentences, one per series that got worse */
  regressions: string[];
  /** What to work on first */
  focus: string | null;
  /** Lookups that were still running or failed; their data is absent above */
  unavailable: CruxUnavailable[];
  notes: string[];
};

type MetricDef = {
  key: CruxMetricKey;
  field: keyof CruxReport["record"]["metrics"];
  label: string;
  good?: number;
  poor?: number;
  /** Smallest change worth flagging in a trend */
  floor: number;
};

const METRICS: MetricDef[] = [
  {
    key: "lcp",
    field: "largest_contentful_paint",
    label: "LCP",
    good: 2500,
    poor: 4000,
    floor: 20,
  },
  { key: "inp", field: "interaction_to_next_paint", label: "INP", good: 200, poor: 500, floor: 20 },
  {
    key: "cls",
    field: "cumulative_layout_shift",
    label: "CLS",
    good: 0.1,
    poor: 0.25,
    floor: 0.02,
  },
  { key: "fcp", field: "first_contentful_paint", label: "FCP", good: 1800, poor: 3000, floor: 20 },
  {
    key: "ttfb",
    field: "experimental_time_to_first_byte",
    label: "TTFB",
    good: 800,
    poor: 1800,
    floor: 20,
  },
  { key: "rtt", field: "round_trip_time", label: "RTT", floor: 20 },
];
const METRIC: Record<CruxMetricKey, MetricDef> = Object.fromEntries(
  METRICS.map((m) => [m.key, m]),
) as Record<CruxMetricKey, MetricDef>;
const TREND_METRICS = ["lcp", "inp", "cls", "fcp", "ttfb"] as const;
const CORE: CruxMetricKey[] = ["lcp", "inp", "cls"];

const SUBPARTS: Array<{
  key: CruxSubpartKey;
  field: keyof CruxReport["record"]["metrics"];
  label: string;
  advice: string;
}> = [
  {
    key: "ttfb",
    field: "largest_contentful_paint_image_time_to_first_byte",
    label: "Time to first byte",
    advice: "the server response: look at origin time, caching/CDN and redirects",
  },
  {
    key: "loadDelay",
    field: "largest_contentful_paint_image_resource_load_delay",
    label: "Resource load delay",
    advice:
      "the image is discovered late: put it in the initial HTML, preload it with fetchpriority=high and do not lazy-load it",
  },
  {
    key: "loadDuration",
    field: "largest_contentful_paint_image_resource_load_duration",
    label: "Resource load duration",
    advice: "the image download: right-size it, use AVIF/WebP and serve it from a CDN",
  },
  {
    key: "renderDelay",
    field: "largest_contentful_paint_image_element_render_delay",
    label: "Element render delay",
    advice:
      "the image is loaded but not painted: cut render-blocking CSS/JS and main-thread work, and avoid client-side rendering of the LCP element",
  },
];

const SLOTS: Array<{ key: string; scope: CruxScope; formFactor: CruxFormFactor }> = [
  { key: "urlPHONE", scope: "url", formFactor: "phone" },
  { key: "urlDESKTOP", scope: "url", formFactor: "desktop" },
  { key: "urlTABLET", scope: "url", formFactor: "tablet" },
  { key: "urlAll", scope: "url", formFactor: "all" },
  { key: "originPHONE", scope: "origin", formFactor: "phone" },
  { key: "originDESKTOP", scope: "origin", formFactor: "desktop" },
  { key: "originTABLET", scope: "origin", formFactor: "tablet" },
  { key: "originAll", scope: "origin", formFactor: "all" },
];
const FOCUS_ORDER: CruxFormFactor[] = ["phone", "all", "desktop", "tablet"];
const FORM_FACTOR_LABEL: Record<CruxFormFactor, string> = {
  phone: "Phone",
  desktop: "Desktop",
  tablet: "Tablet",
  all: "All devices",
};
/** History periods are 28-day windows stepped weekly, so four back is the first that does not overlap. */
const RECENT_PERIODS_BACK = 4;
const FLAG_PERCENT = 10;
const MAX_REGRESSION_LINES = 8;
const RATING_RANK: Record<CruxRating, number> = { good: 0, "needs-improvement": 1, poor: 2 };

export function rateCruxMetric(metric: CruxMetricKey, p75: number): CruxRating | null {
  const { good, poor } = METRIC[metric];
  if (good === undefined || poor === undefined) return null;
  if (p75 <= good) return "good";
  return p75 <= poor ? "needs-improvement" : "poor";
}

function isoDate(date?: CruxDate): string {
  if (!date) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.year}-${pad(date.month)}-${pad(date.day)}`;
}

function asReport(value: unknown): CruxReport | null {
  if (!value || typeof value !== "object") return null;
  const report = value as CruxReport;
  return report.record?.metrics && typeof report.record.metrics === "object" ? report : null;
}

/** p75 as a number (CrUX sends CLS as a string). null when the metric has no data. */
function readMetric(report: CruxReport, metric: CruxMetricKey): CruxMetricValue | null {
  const item = report.record.metrics[METRIC[metric].field] as
    | { histogram?: Array<{ density?: number | string }>; percentiles?: { p75?: number | string } }
    | undefined;
  const raw = item?.percentiles?.p75;
  if (raw === undefined || raw === null || raw === "") return null;
  const p75 = Number(raw);
  if (!Number.isFinite(p75)) return null;
  let goodShare: number | null = null;
  if (Array.isArray(item?.histogram)) {
    const densities = item.histogram.map((bin) => Number(bin?.density) || 0);
    // Stored history fills periods without data with zeros.
    if (densities.reduce((a, b) => a + b, 0) === 0) return null;
    goodShare = densities[0] ?? null;
  }
  return { p75, rating: rateCruxMetric(metric, p75), goodShare };
}

function readSubparts(report: CruxReport): Record<CruxSubpartKey, number> | null {
  const out = {} as Record<CruxSubpartKey, number>;
  for (const part of SUBPARTS) {
    const raw = (report.record.metrics[part.field] as { percentiles?: { p75?: number | string } })
      ?.percentiles?.p75;
    const value = Number(raw);
    if (raw === undefined || raw === null || !Number.isFinite(value)) return null;
    out[part.key] = value;
  }
  // All zeros is how stored history marks "not reported".
  return Object.values(out).some((v) => v > 0) ? out : null;
}

function rowFromReport(
  scope: CruxScope,
  formFactor: CruxFormFactor,
  report: CruxReport,
): CruxRow | null {
  const metrics: CruxRow["metrics"] = {};
  for (const { key } of METRICS) {
    const value = readMetric(report, key);
    if (value) metrics[key] = value;
  }
  if (Object.keys(metrics).length === 0) return null;
  const { lcp, inp, cls } = metrics;
  const coreWebVitals =
    lcp && cls
      ? [lcp, cls, ...(inp ? [inp] : [])].every((m) => m.rating === "good")
        ? "pass"
        : "fail"
      : null;
  const imageShare = Number(
    report.record.metrics.largest_contentful_paint_resource_type?.fractions?.image,
  );
  return {
    scope,
    formFactor,
    periodFirst: isoDate(report.record.collectionPeriod?.firstDate),
    periodLast: isoDate(report.record.collectionPeriod?.lastDate),
    metrics,
    coreWebVitals,
    lcpSubparts: readSubparts(report),
    lcpImageShare: Number.isFinite(imageShare) ? imageShare : null,
  };
}

function scopeStatus(
  scope: CruxScope,
  slots: CruxSlotInput[],
  rows: CruxRow[],
): CruxBrief["urlData"] {
  if (rows.some((row) => row.scope === scope)) return "available";
  const own = SLOTS.filter((s) => s.scope === scope).map((s) => slots.find((x) => x.key === s.key));
  return own.every((slot) => slot?.status === "ready") ? "none" : "unknown";
}

function compare(
  metric: MetricDef,
  before: CruxTrendPoint,
  latest: CruxTrendPoint,
): CruxTrendComparison {
  const delta = latest.p75 - before.p75;
  const changePct = before.p75 === 0 ? null : (delta / before.p75) * 100;
  const ratingChanged = before.rating !== latest.rating;
  const moved =
    changePct !== null && Math.abs(changePct) > FLAG_PERCENT && Math.abs(delta) >= metric.floor;
  let direction: CruxTrendComparison["direction"] = "stable";
  if (ratingChanged && before.rating && latest.rating) {
    direction = RATING_RANK[latest.rating] > RATING_RANK[before.rating] ? "regressed" : "improved";
  } else if (moved) {
    direction = delta > 0 ? "regressed" : "improved";
  }
  const days = (Date.parse(latest.date) - Date.parse(before.date)) / 86_400_000;
  return {
    ...before,
    weeks: Number.isFinite(days) ? Math.round(days / 7) : 0,
    changePct,
    ratingChanged,
    direction,
  };
}

function trendRows(historySlots: CruxSlotInput[]): CruxTrendRow[] {
  const rows: CruxTrendRow[] = [];
  for (const slot of SLOTS) {
    const reports = (historySlots.find((s) => s.key === slot.key)?.reports ?? [])
      .map(asReport)
      .filter((r): r is CruxReport => r !== null);
    if (reports.length < 2) continue;
    const last = reports.length - 1;
    for (const key of TREND_METRICS) {
      const point = (index: number): CruxTrendPoint | null => {
        const value = readMetric(reports[index], key);
        const date = isoDate(reports[index].record.collectionPeriod?.lastDate);
        return value && date ? { date, p75: value.p75, rating: value.rating } : null;
      };
      const latest = point(last);
      if (!latest) continue;
      const recentIndex = last - RECENT_PERIODS_BACK;
      const recentPoint = recentIndex >= 0 ? point(recentIndex) : null;
      let oldestPoint: CruxTrendPoint | null = null;
      const oldestLimit = recentIndex >= 0 ? recentIndex : last;
      for (let i = 0; i < oldestLimit && !oldestPoint; i++) oldestPoint = point(i);
      if (!recentPoint && !oldestPoint) continue;
      rows.push({
        scope: slot.scope,
        formFactor: slot.formFactor,
        metric: key,
        latest,
        recent: recentPoint ? compare(METRIC[key], recentPoint, latest) : null,
        oldest: oldestPoint ? compare(METRIC[key], oldestPoint, latest) : null,
      });
    }
  }
  return rows;
}

function formatValue(metric: CruxMetricKey, p75: number): string {
  return metric === "cls" ? p75.toFixed(2) : `${Math.round(p75)} ms`;
}

function regressionSentence(row: CruxTrendRow): string | null {
  const from =
    row.recent?.direction === "regressed"
      ? row.recent
      : row.oldest?.direction === "regressed"
        ? row.oldest
        : null;
  if (!from) return null;
  const moved =
    from.ratingChanged && from.rating && row.latest.rating
      ? ` and moved from ${from.rating} to ${row.latest.rating}`
      : "";
  return `${FORM_FACTOR_LABEL[row.formFactor]} ${METRIC[row.metric].label} p75 (${row.scope}) rose from ${formatValue(row.metric, from.p75)} to ${formatValue(row.metric, row.latest.p75)} over ${from.weeks} week${from.weeks === 1 ? "" : "s"}${moved}.`;
}

function focusRow(rows: CruxRow[], scope: CruxScope): CruxRow | undefined {
  for (const formFactor of FOCUS_ORDER) {
    const row = rows.find((r) => r.scope === scope && r.formFactor === formFactor);
    if (row) return row;
  }
  return undefined;
}

function buildFocus(row: CruxRow | undefined): string | null {
  if (!row) return null;
  const who = `${FORM_FACTOR_LABEL[row.formFactor].toLowerCase()} users (${row.scope} scope)`;
  const rated = CORE.flatMap((key) => {
    const value = row.metrics[key];
    return value?.rating ? [{ key, value, rank: RATING_RANK[value.rating] }] : [];
  });
  if (rated.length === 0) return null;
  // Worst rating first; within a rating, the metric furthest past its "good" threshold.
  const over = (m: (typeof rated)[number]) => m.value.p75 / (METRIC[m.key].good ?? 1);
  rated.sort((a, b) => b.rank - a.rank || over(b) - over(a));
  const worst = rated[0];
  if (worst.rank === 0) {
    return `All reported Core Web Vitals are good for ${who}. Field data shows no priority; keep them there.`;
  }
  const head = `Work on ${METRIC[worst.key].label} first: p75 is ${formatValue(worst.key, worst.value.p75)} (${worst.value.rating}) for ${who}; good is ${formatValue(worst.key, METRIC[worst.key].good ?? 0)} or less.`;
  if (worst.key === "lcp") {
    if (row.lcpSubparts) {
      const parts = row.lcpSubparts;
      const top = SUBPARTS.reduce((a, b) => (parts[b.key] > parts[a.key] ? b : a));
      return `${head} The largest LCP subpart is ${top.label.toLowerCase()} (${Math.round(parts[top.key])} ms): ${top.advice}.`;
    }
    const ttfb = row.metrics.ttfb;
    if (ttfb && ttfb.rating !== "good") {
      return `${head} TTFB p75 is ${formatValue("ttfb", ttfb.p75)} (${ttfb.rating}), so start with the server response.`;
    }
    return head;
  }
  if (worst.key === "inp") {
    return `${head} Break up long main-thread tasks and trim event handlers; a trace of the slow interaction shows which.`;
  }
  return `${head} Reserve space for images, ads and embeds, and avoid inserting content above what is already on screen.`;
}

/** Turn the worker's current slots (and, for the trend, history slots) into the agent brief. */
export function buildCruxBrief(input: {
  url: string;
  current: CruxSlotInput[];
  /** Omit when the trend was not requested. */
  history?: CruxSlotInput[] | null;
  notes?: string[];
}): CruxBrief {
  const rows: CruxRow[] = [];
  for (const slot of SLOTS) {
    const found = input.current.find((s) => s.key === slot.key);
    const report = found?.status === "ready" ? asReport(found.report) : null;
    const row = report ? rowFromReport(slot.scope, slot.formFactor, report) : null;
    if (row) rows.push(row);
  }
  const urlData = scopeStatus("url", input.current, rows);
  const originData = scopeStatus("origin", input.current, rows);
  const dataScope =
    urlData === "available" ? "url" : originData === "available" ? "origin" : "none";

  const unavailable: CruxUnavailable[] = [];
  const collect = (kind: CruxUnavailable["kind"], slots: CruxSlotInput[]) => {
    for (const slot of slots) {
      if (slot.status === "ready") continue;
      unavailable.push({
        kind,
        slot: slot.key,
        status: slot.status,
        ...(slot.error ? { error: slot.error } : {}),
      });
    }
  };
  collect("current", input.current);
  if (input.history) collect("history", input.history);

  const trend = input.history ? trendRows(input.history) : null;
  const regressions = (trend ?? []).flatMap((row) => regressionSentence(row) ?? []);
  let origin = "";
  try {
    origin = new URL(input.url).origin;
  } catch {
    // keep empty
  }
  const first = rows[0];
  return {
    url: input.url,
    origin,
    urlData,
    originData,
    dataScope,
    periodFirst: first?.periodFirst || null,
    periodLast: first?.periodLast || null,
    rows,
    trend: trend && trend.length ? trend : null,
    regressions,
    focus: dataScope === "none" ? null : buildFocus(focusRow(rows, dataScope)),
    unavailable,
    notes: input.notes ?? [],
  };
}

function metricCell(row: CruxRow, key: CruxMetricKey): string {
  const value = row.metrics[key];
  if (!value) return "-";
  const share = value.goodShare === null ? "" : `, ${Math.round(value.goodShare * 100)}% good`;
  return value.rating
    ? `${formatValue(key, value.p75)} (${value.rating}${share})`
    : formatValue(key, value.p75);
}

function changeCell(row: CruxTrendRow, from: CruxTrendComparison | null): string {
  if (!from) return "-";
  const pct =
    from.changePct === null
      ? ""
      : ` ${from.changePct >= 0 ? "+" : ""}${Math.round(from.changePct)}%`;
  const rating =
    from.ratingChanged && from.rating && row.latest.rating
      ? `, ${from.rating} to ${row.latest.rating}`
      : "";
  return `${formatValue(row.metric, from.p75)} (${from.weeks} wk ago):${pct} ${from.direction}${rating}`;
}

const isFlagged = (row: CruxTrendRow) =>
  (row.recent !== null && row.recent.direction !== "stable") ||
  (row.oldest !== null && row.oldest.direction !== "stable");

/** Compact markdown for LLM agents. */
export function renderCruxBriefMarkdown(brief: CruxBrief): string {
  const lines = [`# Field data (CrUX): ${brief.url}`, ""];
  const waiting = brief.unavailable.some((u) => u.kind === "current");

  if (brief.dataScope === "none") {
    lines.push(
      waiting
        ? "**No field data came back yet: the CrUX lookups did not finish. Retry in a few seconds.**"
        : `**CrUX has no field data for this URL or its origin (${brief.origin}).** The site has too little Chrome traffic to be in the dataset; use lab measurements (Lighthouse, a trace) instead.`,
    );
  } else {
    lines.push(
      `Real Chrome users, ${brief.periodFirst} to ${brief.periodLast} (trailing 28 days).`,
      "",
    );
    if (brief.urlData === "available") {
      lines.push(
        brief.originData === "available"
          ? "URL-level field data exists for this page. `url` rows are this page; `origin` rows are the whole site."
          : "URL-level field data exists for this page.",
      );
    } else if (brief.urlData === "none") {
      lines.push(
        `**No URL-level field data for this page. Every number below is for the whole origin (${brief.origin}), not this page.**`,
      );
    } else {
      lines.push(
        `**The URL-level lookups did not finish (see Not available). Every number below is for the whole origin (${brief.origin}), not this page.**`,
      );
    }
    lines.push(
      "",
      "## p75 by scope and form factor",
      "",
      "| Scope | Form factor | LCP | INP | CLS | FCP | TTFB | RTT | Core Web Vitals |",
      "|---|---|---|---|---|---|---|---|---|",
      ...brief.rows.map(
        (row) =>
          `| ${row.scope} | ${row.formFactor} | ${METRICS.map((m) => metricCell(row, m.key)).join(" | ")} | ${row.coreWebVitals ?? "-"} |`,
      ),
    );

    const withSubparts = brief.rows.filter((row) => row.lcpSubparts);
    if (withSubparts.length) {
      lines.push(
        "",
        "## LCP subparts (p75, image LCPs only)",
        "",
        `| Scope | Form factor | ${SUBPARTS.map((p) => p.label).join(" | ")} | Image LCP share |`,
        "|---|---|---|---|---|---|---|",
        ...withSubparts.map(
          (row) =>
            `| ${row.scope} | ${row.formFactor} | ${SUBPARTS.map((p) => `${Math.round(row.lcpSubparts![p.key])} ms`).join(" | ")} | ${row.lcpImageShare === null ? "-" : `${Math.round(row.lcpImageShare * 100)}%`} |`,
        ),
      );
    }
  }

  if (brief.trend) {
    const flagged = brief.trend.filter(isFlagged);
    const stable = brief.trend.length - flagged.length;
    lines.push("", `## Trend (latest period ends ${brief.trend[0].latest.date})`, "");
    if (brief.regressions.length) {
      lines.push(...brief.regressions.slice(0, MAX_REGRESSION_LINES).map((s) => `- ${s}`));
      if (brief.regressions.length > MAX_REGRESSION_LINES) {
        lines.push(
          `- ...and ${brief.regressions.length - MAX_REGRESSION_LINES} more regressions in the table.`,
        );
      }
      lines.push("");
    }
    if (flagged.length) {
      lines.push(
        "| Scope | Form factor | Metric | Latest p75 | vs about 4 weeks ago | vs oldest period |",
        "|---|---|---|---|---|---|",
        ...flagged.map(
          (row) =>
            `| ${row.scope} | ${row.formFactor} | ${METRIC[row.metric].label} | ${formatValue(row.metric, row.latest.p75)} (${row.latest.rating}) | ${changeCell(row, row.recent)} | ${changeCell(row, row.oldest)} |`,
        ),
        "",
        stable
          ? `${stable} other series are stable (same rating, p75 within ${FLAG_PERCENT}%).`
          : "No other series tracked.",
      );
    } else {
      lines.push(
        `All ${brief.trend.length} tracked series are stable (same rating, p75 within ${FLAG_PERCENT}%).`,
      );
    }
  }

  if (brief.focus) lines.push("", "## What to work on", "", brief.focus);

  if (brief.unavailable.length) {
    lines.push(
      "",
      "## Not available",
      "",
      ...brief.unavailable.map(
        (u) =>
          `- ${u.kind} ${u.slot}: ${u.status === "pending" ? "still loading, retry in a few seconds" : `failed${u.error ? ` (${u.error})` : ""}`}`,
      ),
    );
  }
  if (brief.notes.length) lines.push("", ...brief.notes.map((n) => `- ${n}`));

  lines.push(
    "",
    "_CrUX is real Chrome users over a trailing 28 days, updated daily; pages and sites with little traffic have no data. A code change takes up to 28 days to show fully._",
  );
  return lines.join("\n");
}
