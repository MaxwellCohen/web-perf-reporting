import { P75MetricsTable, type P75Row } from "@/components/common/P75MetricsTable";
import type { CruxReport } from "@/lib/schema";

type CruxMetrics = CruxReport["record"]["metrics"];

// CrUX reports these four p75s only for page loads whose LCP element is an image.
const subparts = [
  { key: "largest_contentful_paint_image_time_to_first_byte", label: "Time to first byte" },
  { key: "largest_contentful_paint_image_resource_load_delay", label: "Resource load delay" },
  { key: "largest_contentful_paint_image_resource_load_duration", label: "Resource load duration" },
  { key: "largest_contentful_paint_image_element_render_delay", label: "Element render delay" },
] as const;

type SubpartKey = (typeof subparts)[number]["key"];

/** Present p75s in ms. Empty when CrUX sent none, or only the all-zero placeholders history rows store. */
function readSubparts(metrics?: CruxMetrics): Partial<Record<SubpartKey, number>> {
  const values: Partial<Record<SubpartKey, number>> = {};
  for (const { key } of subparts) {
    const raw = metrics?.[key]?.percentiles?.p75;
    if (raw === undefined || raw === null) continue;
    const value = Number(raw);
    if (Number.isFinite(value)) values[key] = value;
  }
  return Object.values(values).some((value) => value !== 0) ? values : {};
}

const ms = (value: number) => `${Math.round(value).toLocaleString("en-US")} ms`;

function signedMs(delta: number): string {
  const rounded = Math.round(delta);
  if (rounded === 0) return "0 ms";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toLocaleString("en-US")} ms`;
}

export function LcpSubpartsTable({
  metrics,
  previousMetrics,
  previousLabel,
  className,
  dateRange,
}: {
  metrics?: CruxMetrics;
  /** Earlier report to compare against; adds a "Change" row. */
  previousMetrics?: CruxMetrics;
  /** Date of the earlier report, shown in the change row heading. */
  previousLabel?: string;
  className?: string;
  dateRange?: string;
}) {
  const values = readSubparts(metrics);
  const columns = subparts.filter(({ key }) => values[key] !== undefined);
  if (!columns.length) {
    return null;
  }

  // A share of the total only means something when all four parts are known.
  const total =
    columns.length === subparts.length
      ? columns.reduce((sum, { key }) => sum + (values[key] ?? 0), 0)
      : 0;
  const latestCells = Object.fromEntries(
    columns.map(({ key }) => {
      const value = values[key] ?? 0;
      const share = total > 0 ? ` (${Math.round((value / total) * 100)}%)` : "";
      return [key, `${ms(value)}${share}`];
    }),
  );

  const previous = readSubparts(previousMetrics);
  const hasChange = columns.some(({ key }) => previous[key] !== undefined);
  const rows: P75Row[] = hasChange
    ? [
        { key: "latest", label: "Latest", cells: latestCells },
        {
          key: "change",
          label: previousLabel ? `Change since ${previousLabel}` : "Change",
          cells: Object.fromEntries(
            columns.map(({ key }) => {
              const before = previous[key];
              return [key, before === undefined ? "n/a" : signedMs((values[key] ?? 0) - before)];
            }),
          ),
        },
      ]
    : [{ key: "latest", cells: latestCells }];

  const imageShare = Number(metrics?.largest_contentful_paint_resource_type?.fractions?.image);
  const note =
    Number.isFinite(imageShare) && imageShare > 0
      ? `Image LCPs: ${Math.round(imageShare * 100)}% of page loads`
      : undefined;

  return (
    <P75MetricsTable
      title="LCP image subparts (P75)"
      className={className}
      dateRange={dateRange}
      note={note}
      columns={columns}
      rows={rows}
    />
  );
}
