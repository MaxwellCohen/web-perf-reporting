import { isPlausibleWebHost } from "@/lib/plausibleWebHost";
import { updateURl } from "@/lib/utils";
import { parseLighthouseViewerGistId } from "@/lib/viewer/lighthouseViewerGist";

function candidateHttpUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return updateURl(trimmed) || null;
}

/** True for a plain page URL that should be measured (not a PSI share or Viewer gist link). */
export function isSiteUrl(value: string): boolean {
  const trimmed = value.trim();
  if (parseLighthouseViewerGistId(trimmed)) return false;
  const candidate = candidateHttpUrl(trimmed);
  if (!candidate) return false;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (!isPlausibleWebHost(url.hostname)) return false;
    return !(url.hostname === "pagespeed.web.dev" && url.pathname.startsWith("/analysis/"));
  } catch {
    return false;
  }
}

/** Normalize bare domains (example.com) to https://… when the value is a measurable site URL. */
export function normalizeSiteUrl(value: string): string | null {
  if (!isSiteUrl(value)) return null;
  const candidate = candidateHttpUrl(value);
  if (!candidate) return null;
  try {
    return new URL(candidate).href;
  } catch {
    return null;
  }
}
