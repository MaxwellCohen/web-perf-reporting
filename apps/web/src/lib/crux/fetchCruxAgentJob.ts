import { updateURl } from "@/lib/utils";
import type { AgentCruxJob } from "@/lib/crux/renderCruxAgentReport";

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 90_000;

function workerCruxUrl(kind: "current" | "history", jobId?: string): string {
  const origin = process.env.WORKER_URL;
  if (!origin) throw new Error("WORKER_URL is not set");
  const url = new URL(`/crux/${kind}`, origin);
  if (jobId) url.searchParams.set("jobId", jobId);
  return url.toString();
}

export function normalizeCruxAgentUrl(raw: string): string {
  const normalized = updateURl(raw.trim());
  if (!normalized) throw new Error("Enter a valid http(s) URL or domain");
  return normalized;
}

/** Start a CrUX job on the Void worker and poll until every slot settles or we time out. */
export async function fetchCruxAgentJob(
  kind: "current" | "history",
  pageUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<AgentCruxJob> {
  const started = await fetchFn(workerCruxUrl(kind), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.WORKER_API_KEY ?? "",
    },
    body: JSON.stringify({ url: pageUrl }),
  });
  if (!started.ok) {
    const text = await started.text();
    throw new Error(`CrUX worker returned ${started.status}: ${text.slice(0, 300)}`);
  }
  let job = (await started.json()) as AgentCruxJob;
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (job.slots.some((slot) => slot.status === "pending") && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    const next = await fetchFn(workerCruxUrl(kind, job.jobId));
    if (!next.ok) {
      const text = await next.text();
      throw new Error(`CrUX worker returned ${next.status}: ${text.slice(0, 300)}`);
    }
    job = (await next.json()) as AgentCruxJob;
  }
  return job;
}
