"use client";

import { cruxJobTerminalError, readJsonError } from "@/lib/crux/cruxJobStatus";
import { useEffect, useState } from "react";

type CruxJobSlot = {
  key: string;
  status: "pending" | "ready" | "failed";
  report?: unknown;
  reports?: unknown[];
  error?: string;
};

type CruxJobSnapshot = {
  jobId: string;
  pageUrl: string;
  kind: "current" | "history";
  slots: CruxJobSlot[];
};

type CruxJobState = {
  requestKey: string;
  snapshot: CruxJobSnapshot | null;
  error: string | null;
};

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 120_000;

export function useCruxJob(kind: "current" | "history", pageUrl: string) {
  const requestKey = `${kind}:${pageUrl}`;
  const [state, setState] = useState<CruxJobState>({
    requestKey,
    snapshot: null,
    error: null,
  });

  // When the URL/kind changes, expose a cleared view immediately without setState-in-effect.
  const snapshot = state.requestKey === requestKey ? state.snapshot : null;
  const error = state.requestKey === requestKey ? state.error : null;

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function load() {
      const started = await fetch(`/api/crux/${kind}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: pageUrl }),
        signal: controller.signal,
      });
      if (!started.ok) {
        throw new Error(await readJsonError(started, "Could not start the CrUX lookup"));
      }
      let job = (await started.json()) as CruxJobSnapshot;
      const deadline = Date.now() + POLL_TIMEOUT_MS;

      while (!cancelled) {
        setState({ requestKey, snapshot: job, error: null });
        if (!job.slots.some((slot) => slot.status === "pending") || Date.now() >= deadline) break;
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
        if (cancelled) return;
        const next = await fetch(`/api/crux/${kind}?jobId=${encodeURIComponent(job.jobId)}`, {
          signal: controller.signal,
        });
        if (!next.ok) {
          throw new Error(await readJsonError(next, "Could not load the CrUX lookup"));
        }
        job = (await next.json()) as CruxJobSnapshot;
      }

      if (!cancelled) {
        setState({
          requestKey,
          snapshot: job,
          error: cruxJobTerminalError(job.slots, { timedOut: Date.now() >= deadline }),
        });
      }
    }

    load().catch((err: unknown) => {
      if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
      setState({
        requestKey,
        snapshot: null,
        error: err instanceof Error ? err.message : "Could not load CrUX data",
      });
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [kind, pageUrl, requestKey]);

  return { snapshot, error };
}
