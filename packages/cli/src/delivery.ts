import {
  checkDelivery,
  CHROME_UA,
  GOOGLEBOT_SMARTPHONE_UA,
  type DeliveryReport,
} from "@maxwellcohen/delivery-core";
import { renderDeliveryMarkdown } from "@maxwellcohen/delivery-core/render";
import { assertHttpUrl, type Format } from "./core.js";

const DEFAULT_SLOW_READ = 50_000;
const MAX_ASSETS = 10;
const FETCH_TIMEOUT_MS = 10_000;
const BUDGET_MS = 25_000;

export type DeliveryUa = "googlebot" | "chrome";

export interface DeliveryCliOptions {
  url: string;
  format?: Format;
  runs?: number;
  ua?: DeliveryUa;
  slowRead?: boolean;
  onProgress?: (message: string) => void;
}

/** Check a URL (localhost works) for ghost 2xx responses with incomplete bodies. */
export async function runDelivery(opts: DeliveryCliOptions): Promise<string> {
  const url = assertHttpUrl(opts.url);
  const runs = Math.min(3, Math.max(1, Math.floor(opts.runs ?? 1) || 1));
  opts.onProgress?.(`Checking delivery for ${url}...`);
  const report: DeliveryReport = await checkDelivery(url, {
    runs,
    maxAssets: MAX_ASSETS,
    userAgent: opts.ua === "chrome" ? CHROME_UA : GOOGLEBOT_SMARTPHONE_UA,
    slowReadBytesPerSec: opts.slowRead ? DEFAULT_SLOW_READ : undefined,
    timeoutMs: FETCH_TIMEOUT_MS,
    deadlineMs: BUDGET_MS,
    measuredFrom: "local",
  });
  if (!report.document.status) {
    throw new Error(`Could not fetch the page: ${report.document.note ?? "no response"}`);
  }
  if ((opts.format ?? "md") === "json") {
    return `${JSON.stringify(report, null, 2)}\n`;
  }
  return renderDeliveryMarkdown(report);
}
