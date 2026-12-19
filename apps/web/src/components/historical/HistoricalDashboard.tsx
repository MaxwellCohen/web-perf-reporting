"use client";
import { CruxReport } from "@/lib/schema";
import { formatCruxReport, formatDate, groupBy } from "@/lib/utils";
import { CurrentPerformanceChartContext } from "@/components/latest-crux/PerformanceCard";
import { useState } from "react";
import { LoadingMessage } from "@/components/common/LoadingMessage";

import {
  DeviceType,
  PerformanceOptions,
  Scope,
  DateRange,
} from "@/components/latest-crux/PerformanceOptions";
import {
  ChartMap,
  HistoricalPerformanceCard,
} from "@/components/historical/HistoricalPerformanceCard";
import { PercentTable } from "@/components/common/PercentTable";
import { AdMetricsTable } from "@/components/common/AdMetricsTable";
import { LcpSubpartsTable } from "@/components/common/LcpSubpartsTable";
import { Details } from "@/components/ui/accordion";

// Helper function to convert CruxDate to YYYY-MM-DD string
function cruxDateToDateString(cruxDate: { year: number; month: number; day: number }): string {
  const month = String(cruxDate.month).padStart(2, "0");
  const day = String(cruxDate.day).padStart(2, "0");
  return `${cruxDate.year}-${month}-${day}`;
}

function filterCruxReportsByDateRange(
  reports: CruxReport[],
  range: { startDate: string | null; endDate: string | null },
): CruxReport[] {
  if (!range.startDate && !range.endDate) {
    return reports;
  }

  return reports.filter((report) => {
    const reportDate = cruxDateToDateString(report.record.collectionPeriod.lastDate);

    if (range.startDate && reportDate < range.startDate) {
      return false;
    }
    if (range.endDate && reportDate > range.endDate) {
      return false;
    }
    return true;
  });
}

export function HistoricalDashboard({
  reportMap,
  pendingKeys = [],
  failedByKey = {},
}: {
  reportMap: Record<`${Scope}${DeviceType}`, CruxReport[] | null>;
  pendingKeys?: readonly string[];
  failedByKey?: Readonly<Record<string, string>>;
}) {
  const [ChartType, setChartType] = useState("bar");
  const [reportScope, setReportScope] = useState<Scope>("origin");
  const [deviceType, setDeviceType] = useState<DeviceType>("All");
  const [selectedDateRange, setSelectedDateRange] = useState<DateRange | null>(null);

  const slotKey = `${reportScope}${deviceType}` as `${Scope}${DeviceType}`;
  const slotPending = pendingKeys.includes(slotKey);
  const slotFailed = failedByKey[slotKey];
  const allReports = reportMap[slotKey] || [];

  // Calculate available date range from reports
  const firstAvailableDate = allReports[0]?.record?.collectionPeriod.lastDate;
  const lastAvailableDate = allReports.at(-1)?.record?.collectionPeriod.lastDate;
  const dateRange =
    firstAvailableDate && lastAvailableDate
      ? {
          startDate: cruxDateToDateString(firstAvailableDate),
          endDate: cruxDateToDateString(lastAvailableDate),
        }
      : { startDate: null, endDate: null };

  // Use selected date range if set, otherwise use available date range
  const activeDateRange = selectedDateRange || dateRange;

  const reports = filterCruxReportsByDateRange(allReports, activeDateRange);

  // Get filtered reports for "All" device type to calculate form factors
  const allDeviceReports = filterCruxReportsByDateRange(
    reportMap[`${reportScope}All`] || [],
    activeDateRange,
  );

  const data = reports
    .map((report) => formatCruxReport(report))
    .flatMap((i) => i)
    .filter((i) => !!i);
  const form_factors = allDeviceReports.at(-1)?.record?.metrics?.form_factors?.fractions;
  const form_factors_date_range = allDeviceReports.at(-1)?.record?.collectionPeriod;
  const groupedMetics = data ? groupBy(data, ({ metric_name }) => metric_name || "") : {};
  const firstDate = reports[0]?.record?.collectionPeriod.lastDate;
  const endDate = reports.at(-1)?.record?.collectionPeriod.lastDate;
  const latestReport = reports.at(-1);
  const latestDateRange = latestReport
    ? `${formatDate(latestReport.record.collectionPeriod.firstDate)} - ${formatDate(latestReport.record.collectionPeriod.lastDate)}`
    : undefined;
  // Compare against the first report in the selected range; with one report there is nothing to compare.
  const firstReport = reports.length > 1 ? reports[0] : undefined;
  return (
    <CurrentPerformanceChartContext.Provider value={ChartType}>
      <Details>
        <summary className="flex flex-col gap-2 p-2">
          <h2 className="text-xl">
            Historical CrUX Report for
            {firstDate ? ` ${formatDate(firstDate)}` : null}{" "}
            {firstDate && endDate ? ` to ${formatDate(endDate)}` : null}
          </h2>
        </summary>
        <PerformanceOptions
          setChartType={setChartType}
          setReportScope={setReportScope}
          setDeviceType={setDeviceType}
          chartKeys={Object.keys(ChartMap)}
          dateRange={activeDateRange}
          setDateRange={(range) => setSelectedDateRange(range)}
        >
          {form_factors ? (
            <PercentTable
              title={"Form Factors"}
              data={form_factors}
              className="min-w-full flex-1 flex-row items-center justify-between gap-2 pl-2 md:grid md:min-w-75 md:grid-cols-[auto,1fr]"
              dateRange={
                form_factors_date_range
                  ? `${formatDate(form_factors_date_range.firstDate)} - ${formatDate(form_factors_date_range.lastDate)}`
                  : undefined
              }
            />
          ) : null}
        </PerformanceOptions>
        {slotPending ? (
          <LoadingMessage variant="crux" />
        ) : slotFailed ? (
          <p className="text-destructive mt-4 text-center" role="status">
            {slotFailed}
          </p>
        ) : (
          <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(14.5rem,1fr))] flex-wrap gap-1">
            <HistoricalPerformanceCard
              title="Largest Contentful Paint (LCP)"
              histogramData={groupedMetics?.largest_contentful_paint}
            />
            <HistoricalPerformanceCard
              title="Interaction to Next Paint (INP)"
              histogramData={groupedMetics?.interaction_to_next_paint}
            />
            <HistoricalPerformanceCard
              title="Cumulative Layout Shift (CLS)"
              histogramData={groupedMetics?.cumulative_layout_shift}
            />
            <HistoricalPerformanceCard
              title="First Contentful Paint (FCP)"
              histogramData={groupedMetics?.first_contentful_paint}
            />
            <HistoricalPerformanceCard
              title="Time to First Byte (TTFB)"
              histogramData={groupedMetics?.experimental_time_to_first_byte}
            />
            <HistoricalPerformanceCard
              title="Round Trip Time (RTT)"
              histogramData={groupedMetics?.round_trip_time}
            />
            <HistoricalPerformanceCard
              title="LCP with Soft Navigations (experimental)"
              histogramData={groupedMetics?.experimental_largest_contentful_paint_with_softnavs}
            />
            <HistoricalPerformanceCard
              title="INP with Soft Navigations (experimental)"
              histogramData={groupedMetics?.experimental_interaction_to_next_paint_with_softnavs}
            />
            <HistoricalPerformanceCard
              title="CLS with Soft Navigations (experimental)"
              histogramData={groupedMetics?.experimental_cumulative_layout_shift_with_softnavs}
            />
          </div>
        )}
        {!slotPending && !slotFailed ? (
          <LcpSubpartsTable
            className="mt-1"
            metrics={latestReport?.record?.metrics}
            previousMetrics={firstReport?.record?.metrics}
            previousLabel={
              firstReport ? formatDate(firstReport.record.collectionPeriod.lastDate) : undefined
            }
            dateRange={latestDateRange}
          />
        ) : null}
        {!slotPending && !slotFailed ? (
          <AdMetricsTable
            className="mt-1"
            metrics={latestReport?.record?.metrics}
            dateRange={latestDateRange}
          />
        ) : null}
      </Details>
    </CurrentPerformanceChartContext.Provider>
  );
}
