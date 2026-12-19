#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { defineCommand, runMain } from "citty";
import { dropFirstPositional, firstPositional } from "./argv.js";
import { budgetToAssertions, parseAssertions, type Assertion } from "./budget.js";
import { MAX_RUNS, runAuditDetailed, type Device, type Format } from "./core.js";
import { runStream } from "./stream.js";
import { version } from "./version.js";

/** Exit code when a budget assertion fails; 1 stays for errors. */
const BUDGET_FAILED_EXIT_CODE = 2;

const fail = (msg: string): never => {
  console.error(`Error: ${msg}`);
  process.exit(1);
};
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const print = (out: string) => process.stdout.write(out.endsWith("\n") ? out : `${out}\n`);
const checkFormat = (format: string) => {
  if (!["md", "json"].includes(format)) fail("--format must be md or json");
};

async function readJsonFile(path: string, what: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (e) {
    return fail(`Could not read ${what} ${path}: ${message(e)}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    return fail(`${what} ${path} is not valid JSON`);
  }
}

const mcp = defineCommand({
  meta: { name: "mcp", description: "Start the MCP server (stdio)" },
  async run() {
    const { startMcpServer } = await import("./mcp.js");
    await startMcpServer();
  },
});

const stream = defineCommand({
  meta: {
    name: "web-perf-report stream",
    description:
      "Measure when each chunk of a page's streamed HTML arrives (works for localhost) and print where the server is waiting, with a shareable link. Pass a second URL to compare.",
  },
  args: {
    url: { type: "positional", required: true, description: "Page URL, e.g. http://localhost:3000" },
    compare: { type: "positional", required: false, description: "Second URL to compare against (A = url, B = compare)" },
    format: { type: "string", default: "md", description: "md | json" },
    api: { type: "string", description: "API base URL (env WEB_PERF_REPORT_API)" },
  },
  async run({ args }) {
    checkFormat(args.format);
    try {
      print(await runStream({ url: args.url, compareUrl: args.compare, format: args.format as Format, apiBase: args.api, onProgress: (m) => console.error(m) }));
    } catch (e) {
      fail(message(e));
    }
  },
});

const delivery = defineCommand({
  meta: {
    name: "web-perf-report delivery",
    description:
      "Fetch a page and its scripts and stylesheets from this machine (localhost and staging work) and report ghost responses: a 2xx status whose body arrived incomplete. Exits 0 whenever the check ran.",
  },
  args: {
    url: { type: "positional", required: true, description: "Page URL, e.g. http://localhost:3000" },
    runs: { type: "string", default: "1", description: "Fetch everything this many times and keep the worst result (1-10)" },
    "slow-read": { type: "boolean", description: "Read slowly (50,000 B/s) so server and proxy write timeouts can fire" },
    "slow-read-rate": { type: "string", description: "Slow-read rate in bytes per second (implies --slow-read)" },
    ua: { type: "string", default: "googlebot", description: "googlebot | chrome" },
    "max-assets": { type: "string", default: "20", description: "Most scripts and stylesheets to check" },
    insecure: { type: "boolean", description: "Accept self-signed certificates" },
    format: { type: "string", default: "md", description: "md | json" },
  },
  async run({ args }) {
    checkFormat(args.format);
    if (!["googlebot", "chrome"].includes(args.ua)) fail("--ua must be googlebot or chrome");
    const rate = args["slow-read-rate"];
    if (rate !== undefined && !Number.isFinite(Number(rate))) fail("--slow-read-rate must be a number of bytes per second");
    try {
      const { runDelivery } = await import("./delivery.js");
      print(
        await runDelivery({
          url: args.url,
          runs: Number(args.runs),
          slowRead: args["slow-read"],
          slowReadRate: rate === undefined ? undefined : Number(rate),
          userAgent: args.ua as "googlebot" | "chrome",
          maxAssets: Number(args["max-assets"]),
          insecure: args.insecure,
          format: args.format as Format,
          onProgress: (m) => console.error(m),
        }),
      );
    } catch (e) {
      fail(message(e));
    }
  },
});

const crux = defineCommand({
  meta: {
    name: "web-perf-report crux",
    description:
      "Real-user (CrUX) field data for a public URL: p75 LCP, INP, CLS, FCP and TTFB per form factor for the page and its origin, with a trend. No API key needed. Says when only origin-level data exists.",
  },
  args: {
    url: { type: "positional", required: true, description: "Public page URL, e.g. https://example.com/pricing" },
    format: { type: "string", default: "md", description: "md | json" },
    trend: { type: "boolean", default: true, description: "Include the trend over past collection periods (--no-trend to skip)" },
    api: { type: "string", description: "API base URL (env WEB_PERF_REPORT_API)" },
  },
  async run({ args }) {
    checkFormat(args.format);
    try {
      const { fetchFieldData } = await import("./crux.js");
      print(await fetchFieldData({ url: args.url, trend: args.trend, format: args.format as Format, apiBase: args.api }));
    } catch (e) {
      fail(message(e));
    }
  },
});

const diff = defineCommand({
  meta: {
    name: "web-perf-report diff",
    description:
      "Compare two Lighthouse/PSI JSON files (each one report or an array of runs, e.g. from --save) per device, using medians, and say which changes are larger than run-to-run noise. Runs locally; no network.",
  },
  args: {
    before: { type: "positional", required: true, description: "Baseline report JSON" },
    after: { type: "positional", required: true, description: "Candidate report JSON" },
    format: { type: "string", default: "md", description: "md | json" },
  },
  async run({ args }) {
    checkFormat(args.format);
    const [before, after] = [await readJsonFile(args.before, "report"), await readJsonFile(args.after, "report")];
    try {
      const { diffReports, renderDiffMarkdown } = await import("./diff.js");
      const result = diffReports(before, after);
      print(
        args.format === "json"
          ? JSON.stringify(result, null, 2)
          : renderDiffMarkdown(result, { before: args.before, after: args.after }),
      );
    } catch (e) {
      fail(message(e));
    }
  },
});

const main = defineCommand({
  meta: {
    name: "web-perf-report",
    version,
    description:
      "Run Lighthouse on a URL and print a ranked performance report (--runs for medians, --assert/--budget for a CI gate). Subcommands: `diff <before.json> <after.json>` compares two saved audits; `crux <url>` shows real-user field data; `delivery <url>` checks for incomplete (ghost) responses; `stream <url>` measures streamed-HTML chunk timing; `trace <file>` analyzes a Chrome trace; `mcp` starts the MCP server (stdio). Each has its own --help.",
  },
  args: {
    url: { type: "positional", required: false, description: "URL to audit" },
    device: { type: "string", default: "both", description: "mobile | desktop | both" },
    format: { type: "string", default: "md", description: "md | json" },
    file: { type: "string", description: "Analyze an existing Lighthouse/PSI JSON file (one report or an array of runs) instead of running Lighthouse" },
    runs: { type: "string", default: "1", description: `Lighthouse runs per device (1-${MAX_RUNS}); reports medians and the run closest to them` },
    save: { type: "string", description: "Write every raw Lighthouse result to this file as a JSON array (input for --file and diff)" },
    assert: { type: "string", description: 'Budget, e.g. "lcp<2500,mobile:tbt<200,score>=90"; exit code 2 when it fails' },
    budget: { type: "string", description: 'Budget JSON file, e.g. {"lcp": 2500, "score": 90, "mobile": {"tbt": 200}}' },
    local: { type: "boolean", description: "Skip the report API; print only the runs summary and budget result" },
    api: { type: "string", description: "API base URL (env WEB_PERF_REPORT_API)" },
  },
  async run({ args }) {
    if (!["mobile", "desktop", "both"].includes(args.device)) fail("--device must be mobile, desktop or both");
    checkFormat(args.format);
    if (!args.url && !args.file) fail("Provide a <url> or --file <path.json>");
    const runs = Number(args.runs);
    if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) fail(`--runs must be a whole number from 1 to ${MAX_RUNS}`);
    if (args.file && runs > 1) fail("--runs only applies when running Lighthouse; a --file array already holds its runs");
    // Budgets are parsed before anything slow runs, so a typo fails at once.
    const assertions: Assertion[] = [];
    try {
      if (args.assert !== undefined) assertions.push(...parseAssertions(args.assert));
      if (args.budget !== undefined) assertions.push(...budgetToAssertions(await readJsonFile(args.budget, "budget file")));
    } catch (e) {
      fail(message(e));
    }
    try {
      const lighthouseJson = args.file ? await readJsonFile(args.file, "report") : undefined;
      const result = await runAuditDetailed({
        url: args.url,
        device: args.device as Device,
        format: args.format as Format,
        apiBase: args.api,
        lighthouseJson,
        runs,
        savePath: args.save,
        assertions,
        local: args.local,
        onProgress: (m) => console.error(m),
      });
      print(result.output);
      if (result.budgetFailed) {
        console.error("Budget failed.");
        process.exitCode = BUDGET_FAILED_EXIT_CODE;
      }
    } catch (e) {
      fail(message(e));
    }
  },
});

// citty rejects a positional URL when subCommands exist, so route subcommands by hand.
const argv = process.argv.slice(2);
const sub = firstPositional(argv);
const rawArgs = dropFirstPositional(argv);
if (sub === "stream") void runMain(stream, { rawArgs });
else if (sub === "delivery") void runMain(delivery, { rawArgs });
else if (sub === "crux") void runMain(crux, { rawArgs });
else if (sub === "diff") void runMain(diff, { rawArgs });
else if (sub === "mcp") void runMain(mcp);
else if (sub === "trace") {
  const { runTraceCli } = await import("./traceCli.js");
  runTraceCli(rawArgs).catch((e: unknown) => {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
} else void runMain(main);
