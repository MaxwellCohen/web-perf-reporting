import type { LhJsonFileEntry, LhJsonTextEntry } from "@/components/lh/types";
import { PageSpeedInsights } from "@/lib/schema";
import { parseViewerJsonString } from "@/components/viewer/parseViewerJson";
import { normalizeSiteUrl } from "@/lib/viewer/siteUrl";
import { requestPageSpeedData } from "@/lib/services/pageSpeedInsights.service";
import { fetchPageSpeedInsightsByPublicId } from "@/lib/page-speed-insights/pageSpeedInsightsClient";
import { prefixPsiReportLabels, resolvePsiRunLabels } from "@/lib/viewer/psiCompareLabels";

export type ViewerRunMethod = "psi" | "file" | "text";

export type ViewerRunInput = {
  method: ViewerRunMethod;
  label?: string;
  psiUrl?: string;
  jsonFiles?: LhJsonFileEntry[];
  jsonInputs?: LhJsonTextEntry[];
};

type CollectedReports = { data: PageSpeedInsights[]; labels: string[]; publicId?: string };

async function runSiteReport(url: string): Promise<CollectedReports> {
  const publicId = await requestPageSpeedData(url);
  if (!publicId) throw new Error("We couldn't start a PageSpeed Insights run. Please try again.");
  const result = await fetchPageSpeedInsightsByPublicId(publicId);
  if (result.status === "failed") {
    throw new Error(result.error || "PageSpeed Insights run failed");
  }
  const names = ["Mobile", "Desktop"];
  const data: PageSpeedInsights[] = [];
  const labels: string[] = [];
  result.data.forEach((report, index) => {
    if (!report) return;
    data.push(report);
    labels.push(names[index] ?? `Report ${index + 1}`);
  });
  if (!data.length) throw new Error("PageSpeed Insights returned no data");
  return { data, labels, publicId };
}

async function importPsiShare(url: string): Promise<CollectedReports> {
  const trimmed = url.trim();
  if (!trimmed) {
    throw new Error("Enter a PageSpeed Insights share URL");
  }
  const siteUrl = normalizeSiteUrl(trimmed);
  if (siteUrl) return runSiteReport(siteUrl);

  const response = await fetch("/api/viewer/psi-share", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: trimmed }),
  });

  let payload: { data?: PageSpeedInsights[]; labels?: string[]; error?: string } | null = null;
  try {
    payload = (await response.json()) as {
      data?: PageSpeedInsights[];
      labels?: string[];
      error?: string;
    };
  } catch {
    payload = null;
  }

  if (!response.ok || !payload?.data?.length || !payload.labels) {
    throw new Error(payload?.error || "Could not import PageSpeed report");
  }

  return { data: payload.data, labels: payload.labels };
}

function appendReports(
  data: PageSpeedInsights[],
  labels: string[],
  reports: PageSpeedInsights[],
  label: string,
) {
  for (const report of reports) {
    data.push(report);
    labels.push(reports.length > 1 ? `${label} (${labels.length + 1})` : label);
  }
}

async function collectFileRun(
  jsonFiles: LhJsonFileEntry[],
): Promise<{ data: PageSpeedInsights[]; labels: string[] }> {
  if (jsonFiles.length === 0) {
    throw new Error("Please upload at least one JSON file");
  }

  const data: PageSpeedInsights[] = [];
  const labels: string[] = [];

  for (const fileEntry of jsonFiles) {
    const fileContent = await fileEntry.file.text();
    const reports = parseViewerJsonString(fileContent);
    const label = fileEntry.name.trim() || fileEntry.file.name.replace(/\.[^/.]+$/, "");
    appendReports(data, labels, reports, label);
  }

  return { data, labels };
}

async function collectTextRun(
  jsonInputs: LhJsonTextEntry[],
): Promise<{ data: PageSpeedInsights[]; labels: string[] }> {
  const filledInputs = jsonInputs.filter((input) => input.content.trim());
  if (filledInputs.length === 0) {
    throw new Error("Please add at least one JSON entry");
  }

  const data: PageSpeedInsights[] = [];
  const labels: string[] = [];

  for (const [index, input] of filledInputs.entries()) {
    const reports = parseViewerJsonString(input.content);
    const label = input.name.trim() || `Report ${index + 1}`;
    appendReports(data, labels, reports, label);
  }

  return { data, labels };
}

async function collectOneRun(run: ViewerRunInput): Promise<CollectedReports> {
  if (run.method === "psi") {
    return importPsiShare(run.psiUrl ?? "");
  }
  if (run.method === "file") {
    return collectFileRun(run.jsonFiles ?? []);
  }
  return collectTextRun(run.jsonInputs ?? []);
}

/** `publicId` is set only for a single page-URL run, which is saved at `/page-speed/[publicId]`. */
export async function collectViewerReports(runs: ViewerRunInput[]): Promise<CollectedReports> {
  if (runs.length === 0) {
    throw new Error("Add at least one run");
  }
  if (runs.length > 2) {
    throw new Error("At most two runs can be compared");
  }

  if (runs.length === 1) {
    return collectOneRun(runs[0]!);
  }

  const [runAInput, runBInput] = runs;
  const [runA, runB] = resolvePsiRunLabels(runAInput!.label, runBInput!.label);
  const [resultA, resultB] = await Promise.all([
    collectOneRun(runAInput!),
    collectOneRun(runBInput!),
  ]);

  return {
    data: [...resultA.data, ...resultB.data],
    labels: [
      ...prefixPsiReportLabels(resultA.labels, runA),
      ...prefixPsiReportLabels(resultB.labels, runB),
    ],
  };
}
