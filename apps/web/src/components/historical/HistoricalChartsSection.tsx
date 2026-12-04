"use client";

import dynamic from "next/dynamic";
import { LoadingMessage } from "@/components/common/LoadingMessage";
import type { DeviceType, Scope } from "@/components/latest-crux/types";
import { cruxFailedSlotErrors, cruxPartialFailureSummary } from "@/lib/crux/cruxJobStatus";
import { useCruxJob } from "@/lib/crux/useCruxJob";
import type { CruxReport } from "@/lib/schema";

const HistoricalDashboard = dynamic(
  () => import("@/components/historical/HistoricalDashboard").then((m) => m.HistoricalDashboard),
  { ssr: false, loading: () => <LoadingMessage variant="crux" /> },
);

export function HistoricalChartsSection({ url }: { url: string }) {
  const { snapshot, error } = useCruxJob("history", url);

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

  const reportMap = {} as Record<`${Scope}${DeviceType}`, CruxReport[] | null>;
  for (const slot of snapshot.slots) {
    reportMap[slot.key as `${Scope}${DeviceType}`] = (slot.reports ?? null) as CruxReport[] | null;
  }

  const partialFailure = cruxPartialFailureSummary(snapshot.slots);

  return (
    <div className="mt-4 flex flex-col">
      {partialFailure ? (
        <p className="text-destructive mb-2 text-center text-sm" role="status">
          {partialFailure}
        </p>
      ) : null}
      <HistoricalDashboard
        reportMap={reportMap}
        pendingKeys={pending.map((slot) => slot.key)}
        failedByKey={cruxFailedSlotErrors(snapshot.slots)}
      />
    </div>
  );
}
