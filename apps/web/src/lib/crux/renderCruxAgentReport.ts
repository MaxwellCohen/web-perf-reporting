import { cruxJobTerminalError, formatCruxSlotLabel } from "@/lib/crux/cruxJobStatus";
import { formatCruxReport } from "@/lib/utils";
import type { CruxReport } from "@/lib/schema";

export type AgentCruxSlot = {
  key: string;
  status: "pending" | "ready" | "failed";
  report?: unknown;
  reports?: unknown[] | null;
  error?: string;
};

export type AgentCruxJob = {
  jobId: string;
  pageUrl: string;
  kind: "current" | "history";
  slots: AgentCruxSlot[];
};

const CORE_METRICS = [
  ["largest_contentful_paint", "LCP"],
  ["interaction_to_next_paint", "INP"],
  ["cumulative_layout_shift", "CLS"],
  ["first_contentful_paint", "FCP"],
  ["experimental_time_to_first_byte", "TTFB"],
] as const;

function formatP75(metric: string, value: number): string {
  if (metric === "cumulative_layout_shift") return value.toFixed(3);
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  return `${Math.round(value)}ms`;
}

function rating(metric: string, p75: number, goodMax: number, niMax: number): string {
  if (p75 <= goodMax) return "good";
  if (p75 <= niMax) return "needs improvement";
  return "poor";
}

function rowsForReport(report: CruxReport | null | undefined): string[] {
  const items = formatCruxReport(report ?? null);
  if (!items?.length) return ["_(no Core Web Vitals in this scope)_"];
  const byName = Object.fromEntries(items.map((item) => [item.metric_name, item]));
  return CORE_METRICS.flatMap(([id, label]) => {
    const item = byName[id];
    if (!item) return [];
    const grade = rating(id, item.P75, item.good_max, item.ni_max);
    return [`| ${label} | ${formatP75(id, item.P75)} | ${grade} |`];
  });
}

function historyP75(reports: unknown[] | null | undefined, metric: string): number | null {
  if (!reports?.length) return null;
  const latest = reports[reports.length - 1] as CruxReport;
  const items = formatCruxReport(latest);
  const hit = items?.find((item) => item.metric_name === metric);
  return hit ? hit.P75 : null;
}

/** Compact markdown for agents from a finished CrUX job snapshot. */
export function renderCruxAgentMarkdown(job: AgentCruxJob): string {
  const terminal = cruxJobTerminalError(job.slots, { timedOut: false });
  if (terminal) {
    return [`# CrUX ${job.kind}: ${job.pageUrl}`, "", `Error: ${terminal}`].join("\n");
  }

  const lines = [
    `# CrUX ${job.kind}: ${job.pageUrl}`,
    "",
    job.kind === "current"
      ? "Real-user Chrome UX Report p75 values (field data)."
      : "Latest collection period from Chrome UX Report history (field data).",
    "",
  ];

  for (const slot of job.slots) {
    if (slot.status === "pending") continue;
    lines.push(`## ${formatCruxSlotLabel(slot.key)}`);
    if (slot.status === "failed") {
      lines.push("", slot.error?.trim() || "CrUX data could not be loaded for this scope.", "");
      continue;
    }
    lines.push("", "| Metric | p75 | Rating |", "|---|---|---|");
    if (job.kind === "current") {
      lines.push(...rowsForReport(slot.report as CruxReport | null));
    } else {
      const report = Array.isArray(slot.reports) ? (slot.reports.at(-1) as CruxReport) : null;
      if (!report) {
        lines.push("_(no history for this scope)_");
      } else {
        lines.push(...rowsForReport(report));
        lines.push("", `_History points: ${slot.reports?.length ?? 0}_`);
      }
    }
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

/** JSON payload for agents: one object per ready/failed slot with core p75s when present. */
export function renderCruxAgentJson(job: AgentCruxJob): unknown {
  return {
    url: job.pageUrl,
    kind: job.kind,
    jobId: job.jobId,
    error: cruxJobTerminalError(job.slots, { timedOut: false }),
    scopes: job.slots.map((slot) => {
      if (slot.status !== "ready") {
        return { key: slot.key, label: formatCruxSlotLabel(slot.key), status: slot.status, error: slot.error };
      }
      const metrics: Record<string, number | null> = {};
      if (job.kind === "current") {
        const items = formatCruxReport((slot.report as CruxReport | null) ?? null) ?? [];
        for (const [id] of CORE_METRICS) {
          metrics[id] = items.find((item) => item.metric_name === id)?.P75 ?? null;
        }
      } else {
        for (const [id] of CORE_METRICS) {
          metrics[id] = historyP75(slot.reports, id);
        }
      }
      return {
        key: slot.key,
        label: formatCruxSlotLabel(slot.key),
        status: slot.status,
        metrics,
        historyPoints: job.kind === "history" ? (slot.reports?.length ?? 0) : undefined,
      };
    }),
  };
}
