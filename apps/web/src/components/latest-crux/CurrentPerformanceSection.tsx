"use client";

import dynamic from "next/dynamic";
import { LoadingMessage } from "@/components/common/LoadingMessage";
import type { CruxReportMap } from "@/components/latest-crux/types";
import { cruxFailedSlotErrors, cruxPartialFailureSummary } from "@/lib/crux/cruxJobStatus";
import { useCruxJob } from "@/lib/crux/useCruxJob";
import type { CruxReport } from "@/lib/schema";

function reportFromSlots(slots: { key: string; report?: unknown }[]): CruxReportMap {
  const map = {} as CruxReportMap;
  for (const slot of slots) {
    map[slot.key as keyof CruxReportMap] = (slot.report ?? null) as CruxReport | null;
  }
  return map;
}

const CurrentPerformanceDashboard = dynamic(
  () =>
    import("@/components/latest-crux/PerformanceDashboard").then(
      (m) => m.CurrentPerformanceDashboard,
    ),
  { ssr: false, loading: () => <LoadingMessage variant="crux" /> },
);

export function CurrentPerformanceSection({ url }: { url: string }) {
  const { snapshot, error } = useCruxJob("current", url);

  if (error) {
    return (
      <p className="text-destructive mt-4 text-center" role="alert">
        {error}
      </p>
    );
  }

  const pending = snapshot?.slots.filter((slot) => slot.status === "pending") ?? [];
  const hasReadySlot = snapshot?.slots.some((slot) => slot.status === "ready") ?? false;
  if (!snapshot || !hasReadySlot) {
    return <LoadingMessage variant="crux" />;
  }

  const partialFailure = cruxPartialFailureSummary(snapshot.slots);

  return (
    <div className="mt-4 flex flex-col">
      {partialFailure ? (
        <p className="text-destructive mb-2 text-center text-sm" role="status">
          {partialFailure}
        </p>
      ) : null}
      <CurrentPerformanceDashboard
        reportMap={reportFromSlots(snapshot.slots)}
        pendingKeys={pending.map((slot) => slot.key)}
        failedByKey={cruxFailedSlotErrors(snapshot.slots)}
      />
    </div>
  );
}
