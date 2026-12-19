import { parseHttpUrl, resolveApiBase, type Format } from "./core.js";

const API_TIMEOUT_MS = 60_000;

/** Error text from a non-2xx response: the `{error}` field of a JSON body, else the body itself. */
function errorText(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: unknown };
    if (parsed && typeof parsed.error === "string") return parsed.error;
  } catch {
    // not JSON
  }
  // An HTML page means the route itself is missing, e.g. an API older than this CLI.
  if (/^\s*</.test(body)) return "the API has no /api/agent/crux endpoint";
  return body.replace(/^Error:\s*/, "").slice(0, 500);
}

/**
 * Real-user (CrUX) field data for a public URL from the Web Perf Report API: p75 per form factor for the page
 * and its origin, with a trend. No API key needed.
 */
export async function fetchFieldData(opts: {
  url: string;
  /** Include the trend over past collection periods (default true). */
  trend?: boolean;
  format?: Format;
  apiBase?: string;
}): Promise<string> {
  const base = resolveApiBase(opts.apiBase);
  const query = new URLSearchParams({
    url: parseHttpUrl(opts.url).href,
    format: opts.format ?? "md",
    trend: opts.trend === false ? "0" : "1",
  });
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${base}/api/agent/crux?${query}`, { signal: AbortSignal.timeout(API_TIMEOUT_MS) });
    text = await res.text();
  } catch (e) {
    const reason =
      e instanceof Error && e.name === "TimeoutError"
        ? `timed out after ${API_TIMEOUT_MS / 1000}s`
        : String(e instanceof Error ? e.message : e);
    throw new Error(`Could not reach the field data API at ${base}: ${reason}`);
  }
  if (!res.ok) throw new Error(`Field data API returned ${res.status}: ${errorText(text)}`);
  return text;
}
