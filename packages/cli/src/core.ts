import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateBudget, renderBudgetMarkdown, type Assertion, type BudgetResult } from "./budget.js";
import { renderRunsMarkdown, summarizeRuns, type DeviceSummary } from "./metrics.js";

export type Device = "mobile" | "desktop" | "both";
export type Format = "md" | "json";

export const DEFAULT_API = "https://web-perf-report.vercel.app";
export const LIGHTHOUSE_VERSION = "13.6.0";
export const MAX_RUNS = 5;
const DEFAULT_LIGHTHOUSE_TIMEOUT_MS = 180_000;
const API_TIMEOUT_MS = 60_000;

export interface AuditOptions {
  url?: string;
  device?: Device;
  apiBase?: string;
  format?: Format;
  /** Pre-collected Lighthouse/PSI JSON (object or array); skips Lighthouse. */
  lighthouseJson?: unknown;
  /** Lighthouse runs per device (1-5). The run closest to the median is the one reported. */
  runs?: number;
  /** Write every raw Lighthouse result (all runs, all devices) to this path as one JSON array. */
  savePath?: string;
  /** Budget assertions, checked against the per-device medians. */
  assertions?: Assertion[];
  /** Skip the report API: return only the runs summary and the budget result. */
  local?: boolean;
  onProgress?: (message: string) => void;
}

export interface AuditResult {
  output: string;
  /** True when at least one budget assertion failed. */
  budgetFailed: boolean;
}

export function lighthouseArgs(url: string, outputPath: string, device: "mobile" | "desktop"): string[] {
  const args = [
    "-y",
    `lighthouse@${LIGHTHOUSE_VERSION}`,
    url,
    "--output=json",
    `--output-path=${outputPath}`,
    "--only-categories=performance,accessibility,best-practices,seo",
    "--disable-full-page-screenshot",
    "--skip-audits=screenshot-thumbnails,final-screenshot",
    "--chrome-flags=--headless=new",
    "--quiet",
  ];
  if (device === "desktop") args.push("--preset=desktop");
  return args;
}

export function npxBinary(platform: string = process.platform): string {
  return platform === "win32" ? "npx.cmd" : "npx";
}

export function parseHttpUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Only http(s) URLs can be audited: ${url}`);
  }
  return parsed;
}

export function assertHttpUrl(url: string): string {
  const parsed = parseHttpUrl(url);
  if (process.platform === "win32" && /[&|<>^%"]/.test(parsed.href)) {
    throw new Error("On Windows, URLs containing & | < > ^ % or quotes are not supported; percent-encode them.");
  }
  return parsed.href;
}

function lighthouseTimeoutMs(): number {
  const n = Number(process.env.WEB_PERF_REPORT_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_LIGHTHOUSE_TIMEOUT_MS;
}

function runNpx(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(npxBinary(), args, {
      stdio: ["ignore", "ignore", "pipe"],
      shell: process.platform === "win32",
    });
    const timeoutMs = lighthouseTimeoutMs();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5_000).unref();
    }, timeoutMs);
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
      if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new Error(`Could not start npx: ${err.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        return reject(
          new Error(`Lighthouse timed out after ${Math.round(timeoutMs / 1000)}s (set WEB_PERF_REPORT_TIMEOUT_MS to change).`),
        );
      }
      if (code === 0) return resolve();
      const tail = stderr.trim().split("\n").slice(-10).join("\n");
      reject(
        new Error(
          `Lighthouse failed (exit ${code}). Is Chrome installed and the URL reachable?${tail ? `\n${tail}` : ""}`,
        ),
      );
    });
  });
}

async function runLighthouse(url: string, device: "mobile" | "desktop"): Promise<unknown> {
  const dir = await mkdtemp(join(tmpdir(), "web-perf-report-"));
  try {
    const out = join(dir, `${device}.json`);
    await runNpx(lighthouseArgs(assertHttpUrl(url), out, device));
    return JSON.parse(await readFile(out, "utf8"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function resolveApiBase(apiBase?: string): string {
  return (apiBase || process.env.WEB_PERF_REPORT_API || DEFAULT_API).replace(/\/+$/, "");
}

export async function postReport(
  body: unknown,
  opts: { apiBase?: string; format?: Format } = {},
): Promise<string> {
  const base = resolveApiBase(opts.apiBase);
  let res: Response;
  let text: string;
  try {
    res = await fetch(`${base}/api/agent/report?format=${opts.format ?? "md"}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    text = await res.text();
  } catch (e) {
    const reason = e instanceof Error && e.name === "TimeoutError" ? `timed out after ${API_TIMEOUT_MS / 1000}s` : String(e instanceof Error ? e.message : e);
    throw new Error(`Could not reach the report API at ${base}: ${reason}`);
  }
  if (!res.ok) throw new Error(`Report API returned ${res.status}: ${text.slice(0, 500)}`);
  return text;
}

/**
 * Runs Lighthouse (or takes pre-collected reports), then returns the ranked report from the API.
 * With several runs per device, a budget, or `local`, the output also carries a runs summary and a budget result.
 */
export async function runAuditDetailed(opts: AuditOptions): Promise<AuditResult> {
  const { url, device = "both", format = "md", apiBase, lighthouseJson, onProgress } = opts;
  const assertions = opts.assertions ?? [];
  let entries: unknown[];
  let deviceHints: string[] | undefined;
  if (lighthouseJson !== undefined) {
    entries = Array.isArray(lighthouseJson) ? lighthouseJson : [lighthouseJson];
  } else {
    if (!url) throw new Error("A url (or a report file) is required.");
    const runs = opts.runs ?? 1;
    if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) throw new Error(`runs must be a whole number from 1 to ${MAX_RUNS}.`);
    entries = [];
    deviceHints = [];
    for (const d of device === "both" ? (["mobile", "desktop"] as const) : [device]) {
      for (let i = 1; i <= runs; i++) {
        onProgress?.(`Running Lighthouse (${d}${runs > 1 ? `, run ${i} of ${runs}` : ""})...`);
        entries.push(await runLighthouse(url, d));
        deviceHints.push(d);
      }
    }
  }
  if (opts.savePath) {
    await writeFile(opts.savePath, JSON.stringify(entries));
    onProgress?.(`Saved ${entries.length} Lighthouse result${entries.length === 1 ? "" : "s"} to ${opts.savePath}`);
  }

  const devices: DeviceSummary[] = summarizeRuns(entries, deviceHints);
  const multi = devices.some((d) => d.runs > 1);
  if (!multi && !assertions.length && !opts.local) {
    // Plain single-run audit: same request and output as before runs and budgets existed.
    onProgress?.("Analyzing report...");
    const body = lighthouseJson !== undefined ? lighthouseJson : entries.length === 1 ? entries[0] : entries;
    return { output: await postReport(body, { apiBase, format }), budgetFailed: false };
  }

  const budget: BudgetResult | undefined = assertions.length ? evaluateBudget(assertions, devices) : undefined;
  let report: string | undefined;
  if (!opts.local) {
    onProgress?.("Analyzing report...");
    const representatives = devices.map((d) => entries[d.representative]);
    const body = !multi && lighthouseJson !== undefined ? lighthouseJson : representatives.length === 1 ? representatives[0] : representatives;
    report = await postReport(body, { apiBase, format });
  }
  const budgetFailed = !!budget && !budget.passed;
  if (format === "json") {
    let parsed: unknown = report;
    try {
      if (report !== undefined) parsed = JSON.parse(report);
    } catch {
      // keep the raw text
    }
    return { output: JSON.stringify({ runs: devices, budget, report: parsed }, null, 2), budgetFailed };
  }
  const sections: string[] = [];
  if (multi || opts.local) sections.push(renderRunsMarkdown(devices, { reportFollows: multi && !opts.local }));
  if (budget) sections.push(renderBudgetMarkdown(budget));
  if (report !== undefined) sections.push(report);
  return { output: sections.join("\n\n"), budgetFailed };
}

export async function runAudit(opts: AuditOptions): Promise<string> {
  return (await runAuditDetailed(opts)).output;
}
