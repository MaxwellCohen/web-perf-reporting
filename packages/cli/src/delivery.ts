import { checkDelivery, CHROME_UA, GOOGLEBOT_SMARTPHONE_UA, renderDeliveryMarkdown } from "@maxwellcohen/delivery-core";
import { parseHttpUrl, type Format } from "./core.js";

export const DELIVERY_MAX_RUNS = 10;
export const DEFAULT_MAX_ASSETS = 20;
export const DEFAULT_SLOW_READ_BYTES_PER_SEC = 50_000;
// Local checks have no serverless time limit, so allow slower origins than the hosted check does.
const FETCH_TIMEOUT_MS = 30_000;

export type DeliveryUserAgent = "googlebot" | "chrome";

export interface DeliveryRunOptions {
  url: string;
  /** Fetch the document and each asset this many times and keep the worst result (1-10). */
  runs?: number;
  /** Read slowly (50,000 B/s) so server and proxy write timeouts can fire. */
  slowRead?: boolean;
  /** Slow-read rate in bytes per second; implies slowRead. */
  slowReadRate?: number;
  userAgent?: DeliveryUserAgent;
  maxAssets?: number;
  /** Accept self-signed certificates. */
  insecure?: boolean;
  format?: Format;
  onProgress?: (message: string) => void;
}

function wholeNumber(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

/**
 * Fetch a page and its scripts/stylesheets from this machine (localhost and private hosts work) and report
 * ghost responses: a 2xx status whose body arrived incomplete.
 */
export async function runDelivery(opts: DeliveryRunOptions): Promise<string> {
  const url = parseHttpUrl(opts.url).href;
  const runs = wholeNumber("runs", opts.runs ?? 1, 1, DELIVERY_MAX_RUNS);
  const maxAssets = wholeNumber("maxAssets", opts.maxAssets ?? DEFAULT_MAX_ASSETS, 0, 200);
  if (opts.slowReadRate !== undefined && !(Number.isFinite(opts.slowReadRate) && opts.slowReadRate >= 1000)) {
    throw new Error("The slow-read rate must be at least 1000 bytes per second.");
  }
  const slowReadBytesPerSec = opts.slowReadRate ?? (opts.slowRead ? DEFAULT_SLOW_READ_BYTES_PER_SEC : undefined);
  opts.onProgress?.(`Checking delivery of ${url}${runs > 1 ? ` (${runs} runs)` : ""}...`);
  const report = await checkDelivery(url, {
    runs,
    slowReadBytesPerSec,
    maxAssets,
    userAgent: opts.userAgent === "chrome" ? CHROME_UA : GOOGLEBOT_SMARTPHONE_UA,
    insecure: opts.insecure,
    timeoutMs: FETCH_TIMEOUT_MS,
    measuredFrom: "local",
  });
  if (!report.document.status) {
    throw new Error(`Could not fetch the page: ${report.document.note ?? "no response"}`);
  }
  return opts.format === "json" ? JSON.stringify(report, null, 2) : renderDeliveryMarkdown(report);
}
