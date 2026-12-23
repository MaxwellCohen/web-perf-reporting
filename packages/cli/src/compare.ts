import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { assertHttpUrl, LIGHTHOUSE_VERSION, runLighthouse, type Format } from "./core.js";
import { version } from "./version.js";

export type Arm = "A" | "B";
export type CompareDevice = "mobile" | "desktop";
export type MetricKey = "score" | "fcp" | "lcp" | "tbt" | "cls" | "si";
export type MetricVerdict = "improved" | "regressed" | "within noise";

export const MANIFEST_SCHEMA = "web-perf-report/compare@1";
export const DEFAULT_COMPARE_RUNS = 5;
export const MIN_COMPARE_RUNS = 4;
export const MAX_COMPARE_RUNS = 20;
export const DEFAULT_OUT_DIR = ".web-perf-report";

const METRICS: { key: MetricKey; label: string; audit?: string; unit: "ms" | ""; higherIsBetter?: boolean }[] = [
  { key: "score", label: "Performance score", unit: "", higherIsBetter: true },
  { key: "fcp", label: "First Contentful Paint", audit: "first-contentful-paint", unit: "ms" },
  { key: "lcp", label: "Largest Contentful Paint", audit: "largest-contentful-paint", unit: "ms" },
  { key: "tbt", label: "Total Blocking Time", audit: "total-blocking-time", unit: "ms" },
  { key: "cls", label: "Cumulative Layout Shift", audit: "cumulative-layout-shift", unit: "" },
  { key: "si", label: "Speed Index", audit: "speed-index", unit: "ms" },
];

export type Metrics = Record<MetricKey, number>;

export interface CompareRun {
  seq: number;
  arm: Arm;
  url: string;
  fetchTime?: string;
  /** Lighthouse's CPU benchmark for this run; a large swing between runs means a noisy machine. */
  benchmarkIndex?: number;
  metrics: Metrics;
}

export interface MetricSummary {
  key: MetricKey;
  medianA: number;
  medianB: number;
  /** B − A. */
  delta: number;
  /** A change must exceed this to count: twice the largest A/A gap. */
  noiseFloor: number;
  verdict: MetricVerdict;
}

export interface CompareManifest {
  schema: typeof MANIFEST_SCHEMA;
  tool: { name: string; version: string; lighthouse: string };
  createdAt: string;
  device: CompareDevice;
  baseline: string;
  candidate: string;
  runsPerArm: number;
  hostUserAgent?: string;
  runs: CompareRun[];
  summary: MetricSummary[];
  /** SHA-256 of this manifest serialized without the `sha256` field. */
  sha256: string;
}

/** Interleaved run order (ABBA, then BAAB, ...) so drift over time hits both sides equally. */
export function planOrder(runsPerArm: number): Arm[] {
  const order: Arm[] = [];
  for (let block = 0; order.length < runsPerArm * 2; block++) {
    order.push(...(block % 2 === 0 ? (["A", "B", "B", "A"] as const) : (["B", "A", "A", "B"] as const)));
  }
  return order.slice(0, runsPerArm * 2);
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** A/A gap: split one side's runs into two alternating halves and compare their medians. */
function selfGap(values: number[]): number {
  const even = values.filter((_, i) => i % 2 === 0);
  const odd = values.filter((_, i) => i % 2 === 1);
  return Math.abs(median(even) - median(odd));
}

export function summarize(runs: CompareRun[]): MetricSummary[] {
  return METRICS.map(({ key, higherIsBetter }) => {
    const a = runs.filter((r) => r.arm === "A").map((r) => r.metrics[key]);
    const b = runs.filter((r) => r.arm === "B").map((r) => r.metrics[key]);
    const medianA = median(a);
    const medianB = median(b);
    const delta = medianB - medianA;
    const noiseFloor = 2 * Math.max(selfGap(a), selfGap(b));
    let verdict: MetricVerdict = "within noise";
    if (Math.abs(delta) > noiseFloor) verdict = delta > 0 === Boolean(higherIsBetter) ? "improved" : "regressed";
    return { key, medianA, medianB, delta, noiseFloor, verdict };
  });
}

/** Pull the compared metrics out of a Lighthouse result; throws if the run did not produce them. */
export function extractMetrics(lhr: unknown): Metrics {
  const r = lhr as {
    runtimeError?: { message?: string };
    categories?: { performance?: { score?: number | null } };
    audits?: Record<string, { numericValue?: number }>;
  };
  if (r?.runtimeError?.message) throw new Error(`Lighthouse run failed: ${r.runtimeError.message}`);
  const out = {} as Metrics;
  for (const { key, audit, label } of METRICS) {
    const raw = audit ? r?.audits?.[audit]?.numericValue : (r?.categories?.performance?.score ?? NaN) * 100;
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      throw new Error(`Lighthouse run has no ${label}; refusing to compare with missing data.`);
    }
    out[key] = raw;
  }
  return out;
}

function hashManifest(manifest: Omit<CompareManifest, "sha256"> & { sha256?: string }): string {
  const { sha256: _ignored, ...rest } = manifest;
  return createHash("sha256").update(JSON.stringify(rest)).digest("hex");
}

export function buildManifest(input: {
  device: CompareDevice;
  baseline: string;
  candidate: string;
  runs: CompareRun[];
  hostUserAgent?: string;
  createdAt?: string;
}): CompareManifest {
  const body = {
    schema: MANIFEST_SCHEMA,
    tool: { name: "@maxwellcohen/web-perf-report", version, lighthouse: LIGHTHOUSE_VERSION },
    createdAt: input.createdAt ?? new Date().toISOString(),
    device: input.device,
    baseline: input.baseline,
    candidate: input.candidate,
    runsPerArm: input.runs.length / 2,
    hostUserAgent: input.hostUserAgent,
    runs: input.runs,
    summary: summarize(input.runs),
  } as const;
  return { ...body, sha256: hashManifest(body) };
}

/** Problems that make a manifest untrustworthy; empty when it checks out. */
export function verifyManifest(value: unknown): string[] {
  const m = value as Partial<CompareManifest> | null;
  if (!m || typeof m !== "object" || m.schema !== MANIFEST_SCHEMA) {
    return [`Not a ${MANIFEST_SCHEMA} manifest.`];
  }
  const problems: string[] = [];
  if (!Array.isArray(m.runs) || !Array.isArray(m.summary) || typeof m.sha256 !== "string") {
    return ["Manifest is missing runs, summary or sha256."];
  }
  if (hashManifest(m as CompareManifest) !== m.sha256) {
    problems.push("Checksum mismatch: the manifest was edited after it was written.");
  }
  const count = (arm: Arm) => m.runs!.filter((r) => r?.arm === arm).length;
  if (count("A") !== count("B") || count("A") + count("B") !== m.runs.length || count("A") !== m.runsPerArm) {
    problems.push("Run counts do not match runsPerArm for both sides.");
  } else if (count("A") < MIN_COMPARE_RUNS) {
    problems.push(`Fewer than ${MIN_COMPARE_RUNS} runs per side.`);
  } else {
    let recomputed = "";
    try {
      for (const r of m.runs) {
        for (const { key } of METRICS) {
          if (!Number.isFinite(r.metrics?.[key])) throw new Error("missing metric");
        }
      }
      recomputed = JSON.stringify(summarize(m.runs));
    } catch {
      problems.push("A run is missing metric values.");
    }
    if (recomputed && recomputed !== JSON.stringify(m.summary)) {
      problems.push("Summary does not match the recorded runs.");
    }
  }
  return problems;
}

function fmt(key: MetricKey, n: number, signed = false): string {
  const meta = METRICS.find((m) => m.key === key)!;
  const digits = key === "cls" ? 3 : 0;
  const body = `${Math.abs(n).toFixed(digits)}${meta.unit ? ` ${meta.unit}` : ""}`;
  if (!signed) return n < 0 ? `-${body}` : body;
  return Number(n.toFixed(digits)) === 0 ? body : `${n > 0 ? "+" : "−"}${body}`;
}

export function overallVerdict(summary: MetricSummary[]): string {
  const names = (v: MetricVerdict) =>
    summary.filter((s) => s.verdict === v).map((s) => METRICS.find((m) => m.key === s.key)!.label);
  const improved = names("improved");
  const regressed = names("regressed");
  if (!improved.length && !regressed.length) return "No change above the noise floor.";
  const parts = [];
  if (improved.length) parts.push(`Improved: ${improved.join(", ")}.`);
  if (regressed.length) parts.push(`Regressed: ${regressed.join(", ")}.`);
  return parts.join(" ");
}

export function renderManifest(manifest: CompareManifest, manifestPath?: string): string {
  const lines = [
    `# Lighthouse comparison (${manifest.device}, ${manifest.runsPerArm} runs per side, interleaved)`,
    "",
    `- A (baseline): ${manifest.baseline}`,
    `- B (candidate): ${manifest.candidate}`,
    "",
    `**Verdict: ${overallVerdict(manifest.summary)}**`,
    "",
    "| Metric | A median | B median | B − A | Noise floor | Verdict |",
    "|--------|----------|----------|-------|-------------|---------|",
    ...manifest.summary.map((s) => {
      const label = METRICS.find((m) => m.key === s.key)!.label;
      return `| ${label} | ${fmt(s.key, s.medianA)} | ${fmt(s.key, s.medianB)} | ${fmt(s.key, s.delta, true)} | ${fmt(s.key, s.noiseFloor)} | ${s.verdict} |`;
    }),
    "",
    "Noise floor is twice the largest A/A gap: each side's runs are split into two alternating halves and compared with themselves. A change counts only when it exceeds the floor; more runs give a steadier floor.",
  ];
  if (manifestPath) {
    lines.push("", `Manifest: ${manifestPath} (check it with \`web-perf-report verify ${manifestPath}\`)`);
  }
  return lines.join("\n");
}

export interface CompareOptions {
  baseline: string;
  candidate: string;
  device?: CompareDevice;
  runs?: number;
  /** Directory for the manifest; default `.web-perf-report`. */
  outDir?: string;
  format?: Format;
  onProgress?: (message: string) => void;
  /** Runs one Lighthouse audit and returns its JSON result; replaceable in tests. */
  measure?: (url: string, device: CompareDevice) => Promise<unknown>;
}

export async function compareAudits(opts: CompareOptions): Promise<{ manifest: CompareManifest; manifestPath: string }> {
  const { device = "mobile", runs: runsPerArm = DEFAULT_COMPARE_RUNS, measure = runLighthouse } = opts;
  if (!Number.isInteger(runsPerArm) || runsPerArm < MIN_COMPARE_RUNS || runsPerArm > MAX_COMPARE_RUNS) {
    throw new Error(`runs must be a whole number from ${MIN_COMPARE_RUNS} to ${MAX_COMPARE_RUNS}`);
  }
  const urls = { A: assertHttpUrl(opts.baseline), B: assertHttpUrl(opts.candidate) };
  const order = planOrder(runsPerArm);
  const runs: CompareRun[] = [];
  let hostUserAgent: string | undefined;
  for (const [i, arm] of order.entries()) {
    opts.onProgress?.(`Lighthouse run ${i + 1}/${order.length} (${arm}: ${urls[arm]})...`);
    const lhr = (await measure(urls[arm], device)) as {
      fetchTime?: string;
      environment?: { benchmarkIndex?: number; hostUserAgent?: string };
    };
    hostUserAgent ??= lhr?.environment?.hostUserAgent;
    runs.push({
      seq: i + 1,
      arm,
      url: urls[arm],
      fetchTime: lhr?.fetchTime,
      benchmarkIndex: lhr?.environment?.benchmarkIndex,
      metrics: extractMetrics(lhr),
    });
  }
  const manifest = buildManifest({ device, baseline: urls.A, candidate: urls.B, runs, hostUserAgent });
  const dir = resolve(opts.outDir || DEFAULT_OUT_DIR);
  await mkdir(dir, { recursive: true });
  const manifestPath = join(dir, `compare-${manifest.createdAt.replace(/[:.]/g, "-")}.json`);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  return { manifest, manifestPath };
}

/** Compare two URLs with interleaved Lighthouse runs and write a manifest of the raw measurements. */
export async function runCompare(opts: CompareOptions): Promise<string> {
  const { manifest, manifestPath } = await compareAudits(opts);
  if (opts.format === "json") return JSON.stringify({ manifestPath, ...manifest }, null, 2);
  return renderManifest(manifest, manifestPath);
}

/** Re-check a manifest on disk. `ok` is false when it was edited or its summary does not follow from its runs. */
export async function runVerify(file: string, format: Format = "md"): Promise<{ ok: boolean; output: string }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(file, "utf8"));
  } catch (e) {
    throw new Error(`Could not read manifest ${file}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const problems = verifyManifest(parsed);
  const ok = problems.length === 0;
  if (format === "json") {
    const summary = ok ? (parsed as CompareManifest).summary : undefined;
    return { ok, output: JSON.stringify({ ok, problems, summary }, null, 2) };
  }
  if (!ok) return { ok, output: [`# Manifest FAILED verification`, "", ...problems.map((p) => `- ${p}`)].join("\n") };
  const manifest = parsed as CompareManifest;
  return {
    ok,
    output: [
      `Manifest verified: checksum matches and the summary follows from its ${manifest.runs.length} recorded runs (${manifest.createdAt}).`,
      "",
      renderManifest(manifest),
    ].join("\n"),
  };
}
