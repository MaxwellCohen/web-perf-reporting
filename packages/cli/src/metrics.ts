/** Pure helpers for reading lab metrics out of Lighthouse results and summarising repeated runs. No I/O. */

export const METRIC_KEYS = ["score", "fcp", "lcp", "tbt", "cls", "si", "bytes"] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

export const METRIC_LABELS: Record<MetricKey, string> = {
  score: "Performance score",
  fcp: "FCP",
  lcp: "LCP",
  tbt: "TBT",
  cls: "CLS",
  si: "Speed Index",
  bytes: "Page weight",
};

const AUDIT_IDS: Record<Exclude<MetricKey, "score">, string> = {
  fcp: "first-contentful-paint",
  lcp: "largest-contentful-paint",
  tbt: "total-blocking-time",
  cls: "cumulative-layout-shift",
  si: "speed-index",
  bytes: "total-byte-weight",
};

/** Lighthouse audit ids behind the metrics above. */
export const METRIC_AUDIT_IDS: ReadonlySet<string> = new Set(Object.values(AUDIT_IDS));

type Rec = Record<string, unknown>;
export type MetricValues = Partial<Record<MetricKey, number>>;
export interface MetricStat {
  median: number;
  min: number;
  max: number;
}

export interface DeviceSummary {
  /** "mobile", "desktop", or "report-N" for an entry whose device is unknown. */
  device: string;
  runs: number;
  /** Indexes into the input array, in input order. */
  indices: number[];
  /** Input index of the run closest to the median LCP and TBT. */
  representative: number;
  metrics: Partial<Record<MetricKey, MetricStat>>;
}

const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** Unwraps a Lighthouse result, a PageSpeed Insights response, or a dashboard export row. */
export function toLighthouseResult(entry: unknown): Rec | null {
  if (!isRec(entry)) return null;
  if (isRec(entry.lighthouseResult)) return entry.lighthouseResult;
  if (isRec(entry.audits)) return entry;
  if (isRec(entry.item)) return toLighthouseResult(entry.item);
  return null;
}

export function deviceOf(entry: unknown): "mobile" | "desktop" | undefined {
  const settings = toLighthouseResult(entry)?.configSettings;
  const formFactor = isRec(settings) && typeof settings.formFactor === "string" ? settings.formFactor.toLowerCase() : "";
  return formFactor === "mobile" || formFactor === "desktop" ? formFactor : undefined;
}

export function extractMetrics(entry: unknown): MetricValues {
  const lhr = toLighthouseResult(entry);
  if (!lhr) return {};
  const out: MetricValues = {};
  const categories = isRec(lhr.categories) ? lhr.categories : {};
  const performance = isRec(categories.performance) ? categories.performance : {};
  const score = num(performance.score);
  if (score !== undefined) out.score = Math.round(score * 100);
  const audits = isRec(lhr.audits) ? lhr.audits : {};
  for (const [key, id] of Object.entries(AUDIT_IDS) as Array<[Exclude<MetricKey, "score">, string]>) {
    const audit = audits[id];
    const value = isRec(audit) ? num(audit.numericValue) : undefined;
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Groups runs by device and computes median/min/max per metric. `devices` overrides the device read from
 * each report (used for fresh runs, where the device is known). An entry with no known device is its own group.
 */
export function summarizeRuns(entries: unknown[], devices?: Array<string | undefined>): DeviceSummary[] {
  const groups = new Map<string, number[]>();
  entries.forEach((entry, index) => {
    const device = devices?.[index] ?? deviceOf(entry) ?? `report-${index + 1}`;
    const list = groups.get(device);
    if (list) list.push(index);
    else groups.set(device, [index]);
  });
  return [...groups].map(([device, indices]) => {
    const values = indices.map((index) => extractMetrics(entries[index]));
    const metrics: DeviceSummary["metrics"] = {};
    for (const key of METRIC_KEYS) {
      const present = values.flatMap((v) => (v[key] === undefined ? [] : [v[key]]));
      if (present.length) metrics[key] = { median: median(present), min: Math.min(...present), max: Math.max(...present) };
    }
    // Squared distance from the medians of LCP and TBT, each scaled by its median so neither dominates.
    const distance = (v: MetricValues) =>
      (["lcp", "tbt"] as const).reduce((sum, key) => {
        const stat = metrics[key];
        const value = v[key];
        if (!stat || value === undefined) return sum;
        return sum + ((value - stat.median) / Math.max(stat.median, 1)) ** 2;
      }, 0);
    let best = 0;
    values.forEach((v, i) => {
      if (distance(v) < distance(values[best])) best = i;
    });
    return { device, runs: indices.length, indices, representative: indices[best], metrics };
  });
}

const round1 = (n: number) => String(Math.round(n * 10) / 10);

export function formatMetric(key: MetricKey, value: number): string {
  if (key === "score") return round1(value);
  if (key === "cls") return String(Math.round(value * 1000) / 1000);
  if (key === "bytes") return `${Math.round(value / 1000).toLocaleString("en-US")} kB`;
  return `${Math.round(value).toLocaleString("en-US")} ms`;
}

function cell(key: MetricKey, summary: DeviceSummary): string {
  const stat = summary.metrics[key];
  if (!stat) return "-";
  const value = formatMetric(key, stat.median);
  return summary.runs > 1 ? `${value} (${formatMetric(key, stat.min)} to ${formatMetric(key, stat.max)})` : value;
}

const runsLabel = (n: number) => `${n} run${n === 1 ? "" : "s"}`;

export function renderRunsMarkdown(devices: DeviceSummary[], opts: { reportFollows?: boolean } = {}): string {
  const multi = devices.some((d) => d.runs > 1);
  const lines = ["# Lighthouse runs", ""];
  if (multi) {
    lines.push(
      `Median per metric, with the lowest and highest run in brackets.${
        opts.reportFollows ? " The report below is for the run closest to the median LCP and TBT on each device." : ""
      }`,
      "",
    );
  }
  lines.push(
    `| Metric | ${devices.map((d) => `${d.device} (${runsLabel(d.runs)})`).join(" | ")} |`,
    `|---|${devices.map(() => "---").join("|")}|`,
    ...METRIC_KEYS.map((key) => `| ${METRIC_LABELS[key]} | ${devices.map((d) => cell(key, d)).join(" | ")} |`),
  );
  if (!multi) lines.push("", "One run per device. Lab numbers move between runs, so use `--runs 3` before trusting a small change.");
  return lines.join("\n");
}
