import {
  formatMetric,
  METRIC_AUDIT_IDS,
  METRIC_KEYS,
  METRIC_LABELS,
  summarizeRuns,
  toLighthouseResult,
  type DeviceSummary,
  type MetricKey,
  type MetricStat,
} from "./metrics.js";

/** Local before/after comparison of Lighthouse results. Pure: callers read the files. */

export type Verdict = "improved" | "regressed" | "within noise";

export interface MetricDiff {
  metric: MetricKey;
  before: MetricStat;
  after: MetricStat;
  change: number;
  /** Change as a fraction of the before value; absent when before is 0. */
  changeRatio?: number;
  verdict: Verdict;
}

export interface AuditChange {
  id: string;
  title: string;
  before: number | null;
  after: number | null;
}

export interface DeviceDiff {
  device: string;
  runsBefore: number;
  runsAfter: number;
  metrics: MetricDiff[];
  newlyFailing: AuditChange[];
  fixed: AuditChange[];
}

export interface DiffResult {
  devices: DeviceDiff[];
  notCompared: Array<{ device: string; onlyIn: "before" | "after" }>;
  warnings: string[];
}

export const NOISE_RULE =
  "A change is within noise when it is no larger than the metric's noise floor (score 3 points; FCP, LCP and Speed Index the larger of 10% and 150 ms; TBT the larger of 20% and 50 ms; CLS 0.02; page weight the larger of 1% and 1 kB), or, when both sides have two or more runs, when the before and after min-to-max ranges overlap.";

const FAIL_BELOW = 0.9;

function noiseFloor(metric: MetricKey, before: number): number {
  switch (metric) {
    case "score":
      return 3;
    case "cls":
      return 0.02;
    case "tbt":
      return Math.max(Math.abs(before) * 0.2, 50);
    case "bytes":
      return Math.max(Math.abs(before) * 0.01, 1000);
    default:
      return Math.max(Math.abs(before) * 0.1, 150);
  }
}

export function verdictFor(
  metric: MetricKey,
  before: MetricStat,
  after: MetricStat,
  runsBefore: number,
  runsAfter: number,
): Verdict {
  const change = after.median - before.median;
  if (Math.abs(change) <= noiseFloor(metric, before.median)) return "within noise";
  if (runsBefore >= 2 && runsAfter >= 2 && before.min <= after.max && after.min <= before.max) return "within noise";
  // Only the score is better when higher.
  return change > 0 === (metric === "score") ? "improved" : "regressed";
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Performance-category audits with their numeric score (null when unscored). Leaves out the metrics, which the
 * table already covers, and Lighthouse's hidden audits, which its own report does not show.
 */
function performanceAudits(entry: unknown): Map<string, { title: string; score: number | null }> {
  const out = new Map<string, { title: string; score: number | null }>();
  const lhr = toLighthouseResult(entry);
  const categories = lhr && isRec(lhr.categories) ? lhr.categories : {};
  const performance = isRec(categories.performance) ? categories.performance : {};
  const audits = lhr && isRec(lhr.audits) ? lhr.audits : {};
  for (const ref of Array.isArray(performance.auditRefs) ? performance.auditRefs : []) {
    if (!isRec(ref) || typeof ref.id !== "string") continue;
    if (ref.group === "metrics" || ref.group === "hidden" || METRIC_AUDIT_IDS.has(ref.id)) continue;
    const audit = audits[ref.id];
    if (!isRec(audit)) continue;
    out.set(ref.id, {
      title: typeof audit.title === "string" ? audit.title : ref.id,
      score: typeof audit.score === "number" ? audit.score : null,
    });
  }
  return out;
}

const fails = (score: number | null | undefined) => typeof score === "number" && score < FAIL_BELOW;

function auditChanges(before: unknown, after: unknown): Pick<DeviceDiff, "newlyFailing" | "fixed"> {
  const a = performanceAudits(before);
  const b = performanceAudits(after);
  const newlyFailing: AuditChange[] = [];
  const fixed: AuditChange[] = [];
  for (const [id, audit] of b) {
    const prev = a.get(id);
    if (fails(audit.score) && !fails(prev?.score)) {
      newlyFailing.push({ id, title: audit.title, before: prev?.score ?? null, after: audit.score });
    }
    if (prev && fails(prev.score) && !fails(audit.score)) {
      fixed.push({ id, title: audit.title, before: prev.score, after: audit.score });
    }
  }
  return { newlyFailing, fixed };
}

const asList = (body: unknown): unknown[] => (Array.isArray(body) ? body : [body]);

function summarize(body: unknown, side: string): { entries: unknown[]; devices: DeviceSummary[] } {
  const entries = asList(body).filter((entry) => toLighthouseResult(entry));
  if (!entries.length) throw new Error(`No Lighthouse result found in the ${side} report.`);
  return { entries, devices: summarizeRuns(entries) };
}

/** Compares two Lighthouse/PSI reports (or arrays of runs) per device, using medians. */
export function diffReports(beforeBody: unknown, afterBody: unknown): DiffResult {
  const before = summarize(beforeBody, "before");
  const after = summarize(afterBody, "after");
  const devices: DeviceDiff[] = [];
  const notCompared: DiffResult["notCompared"] = [];
  for (const b of before.devices) {
    const a = after.devices.find((d) => d.device === b.device);
    if (!a) {
      notCompared.push({ device: b.device, onlyIn: "before" });
      continue;
    }
    const metrics: MetricDiff[] = [];
    for (const metric of METRIC_KEYS) {
      const x = b.metrics[metric];
      const y = a.metrics[metric];
      if (!x || !y) continue;
      const change = y.median - x.median;
      metrics.push({
        metric,
        before: x,
        after: y,
        change,
        changeRatio: x.median ? change / x.median : undefined,
        verdict: verdictFor(metric, x, y, b.runs, a.runs),
      });
    }
    devices.push({
      device: b.device,
      runsBefore: b.runs,
      runsAfter: a.runs,
      metrics,
      ...auditChanges(before.entries[b.representative], after.entries[a.representative]),
    });
  }
  for (const a of after.devices) {
    if (!before.devices.some((d) => d.device === a.device)) notCompared.push({ device: a.device, onlyIn: "after" });
  }
  const warnings: string[] = [];
  if (!devices.length) warnings.push("No device appears in both reports, so nothing was compared.");
  if (devices.some((d) => d.runsBefore < 2 || d.runsAfter < 2)) {
    warnings.push(
      "At least one side has a single run. Lab metrics move between runs, so a single-run difference near the noise floor may not be real; use `--runs 3 --save <file>` on both sides.",
    );
  }
  return { devices, notCompared, warnings };
}

const runs = (n: number) => `${n} run${n === 1 ? "" : "s"}`;

function changeText(d: MetricDiff): string {
  if (d.change === 0) return "0";
  const sign = d.change > 0 ? "+" : "-";
  const amount = `${sign}${formatMetric(d.metric, Math.abs(d.change))}`;
  if (d.metric === "score" || d.changeRatio === undefined) return amount;
  return `${amount} (${sign}${Math.abs(Math.round(d.changeRatio * 100))}%)`;
}

const auditLine = (a: AuditChange) => `- \`${a.id}\`: ${a.title} (score ${a.before ?? "-"} to ${a.after ?? "-"})`;

export function renderDiffMarkdown(diff: DiffResult, labels: { before?: string; after?: string } = {}): string {
  const lines = ["# Lighthouse diff", ""];
  if (labels.before || labels.after) lines.push(`Before: ${labels.before ?? "-"}. After: ${labels.after ?? "-"}.`, "");
  for (const device of diff.devices) {
    lines.push(
      `## ${device.device} (${runs(device.runsBefore)} before, ${runs(device.runsAfter)} after)`,
      "",
      "| Metric | Before | After | Change | Verdict |",
      "|---|---|---|---|---|",
      ...device.metrics.map(
        (m) =>
          `| ${METRIC_LABELS[m.metric]} | ${formatMetric(m.metric, m.before.median)} | ${formatMetric(m.metric, m.after.median)} | ${changeText(m)} | ${m.verdict === "within noise" ? m.verdict : `**${m.verdict}**`} |`,
      ),
      "",
      device.newlyFailing.length ? "Newly failing audits:" : "Newly failing audits: none.",
      ...device.newlyFailing.map(auditLine),
      "",
      device.fixed.length ? "Fixed audits:" : "Fixed audits: none.",
      ...device.fixed.map(auditLine),
      "",
    );
  }
  if (diff.notCompared.length) {
    lines.push("## Not compared", "", ...diff.notCompared.map((n) => `- ${n.device}: only in the ${n.onlyIn} report`), "");
  }
  for (const warning of diff.warnings) lines.push(`**Warning:** ${warning}`, "");
  lines.push(`_Values are medians across runs. ${NOISE_RULE} An audit fails when its score is below ${FAIL_BELOW}._`);
  return lines.join("\n");
}
