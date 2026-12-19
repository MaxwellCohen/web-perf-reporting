import { P75MetricsTable } from "@/components/common/P75MetricsTable";
import type { CruxReport } from "@/lib/schema";

type CruxMetrics = CruxReport["record"]["metrics"];

// CrUX ad metrics are experimental, p75 only, and have no good/poor thresholds.
const adMetrics = [
  { key: "experimental_ad_count", label: "Ad Count", format: (v: number) => v.toFixed(2) },
  { key: "experimental_ad_density", label: "Ad Density", format: (v: number) => `${v}%` },
  {
    key: "experimental_ad_kilobytes",
    label: "Ad Weight (Network)",
    format: (v: number) => `${v.toLocaleString()} KB`,
  },
  {
    key: "experimental_ad_cpu",
    label: "Ad Weight (CPU)",
    format: (v: number) => `${v.toLocaleString()} ms`,
  },
] as const;

export function AdMetricsTable({
  metrics,
  className,
  dateRange,
}: {
  metrics?: CruxMetrics;
  className?: string;
  dateRange?: string;
}) {
  const entries = adMetrics.flatMap(({ key, label, format }) => {
    const p75 = metrics?.[key]?.percentiles?.p75;
    return p75 === undefined || Number.isNaN(p75) ? [] : [{ key, label, value: format(p75) }];
  });
  return (
    <P75MetricsTable
      title="Ad Experience (P75, experimental)"
      className={className}
      dateRange={dateRange}
      columns={entries}
      rows={[
        { key: "p75", cells: Object.fromEntries(entries.map(({ key, value }) => [key, value])) },
      ]}
    />
  );
}
