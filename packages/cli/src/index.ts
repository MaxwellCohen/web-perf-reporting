#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { defineCommand, runMain } from "citty";
import { dropFirstPositional, firstPositional } from "./argv.js";
import { runAudit, type Device, type Format } from "./core.js";
import { runStream } from "./stream.js";
import { version } from "./version.js";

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
    if (!["md", "json"].includes(args.format)) {
      console.error("Error: --format must be md or json");
      process.exit(1);
    }
    try {
      const out = await runStream({ url: args.url, compareUrl: args.compare, format: args.format as Format, apiBase: args.api, onProgress: (m) => console.error(m) });
      process.stdout.write(out.endsWith("\n") ? out : `${out}\n`);
    } catch (e) {
      console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    }
  },
});

const delivery = defineCommand({
  meta: {
    name: "web-perf-report delivery",
    description:
      "Check a page for ghost errors (2xx responses whose body arrives incomplete). Works for localhost; fetches the document and its scripts/styles like a crawler.",
  },
  args: {
    url: { type: "positional", required: true, description: "Page URL, e.g. http://localhost:3000" },
    format: { type: "string", default: "md", description: "md | json" },
    runs: { type: "string", default: "1", description: "1–3 fetch attempts per resource" },
    ua: { type: "string", default: "googlebot", description: "googlebot | chrome" },
    "slow-read": { type: "boolean", description: "Read the body slowly so server write timeouts can fire" },
  },
  async run({ args }) {
    if (!["md", "json"].includes(args.format)) {
      console.error("Error: --format must be md or json");
      process.exit(1);
    }
    if (!["googlebot", "chrome"].includes(args.ua)) {
      console.error("Error: --ua must be googlebot or chrome");
      process.exit(1);
    }
    const runs = Number(args.runs);
    if (!Number.isInteger(runs) || runs < 1 || runs > 3) {
      console.error("Error: --runs must be 1, 2 or 3");
      process.exit(1);
    }
    try {
      const { runDelivery } = await import("./delivery.js");
      const out = await runDelivery({
        url: args.url,
        format: args.format as Format,
        runs,
        ua: args.ua as "googlebot" | "chrome",
        slowRead: Boolean(args["slow-read"]),
        onProgress: (m) => console.error(m),
      });
      process.stdout.write(out.endsWith("\n") ? out : `${out}\n`);
    } catch (e) {
      console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    }
  },
});

const compare = defineCommand({
  meta: {
    name: "web-perf-report compare",
    description:
      "Compare two URLs (A = baseline, B = candidate) with interleaved Lighthouse runs. Reports each metric as improved, regressed or within noise, and writes a manifest of the raw measurements.",
  },
  args: {
    baseline: { type: "positional", required: true, description: "Baseline URL (A)" },
    candidate: { type: "positional", required: true, description: "Candidate URL (B)" },
    device: { type: "string", default: "mobile", description: "mobile | desktop" },
    runs: { type: "string", default: "5", description: "Lighthouse runs per side (4–20)" },
    out: { type: "string", default: ".web-perf-report", description: "Directory for the measurement manifest" },
    format: { type: "string", default: "md", description: "md | json" },
  },
  async run({ args }) {
    if (!["mobile", "desktop"].includes(args.device)) {
      console.error("Error: --device must be mobile or desktop");
      process.exit(1);
    }
    if (!["md", "json"].includes(args.format)) {
      console.error("Error: --format must be md or json");
      process.exit(1);
    }
    try {
      const { runCompare } = await import("./compare.js");
      const out = await runCompare({
        baseline: args.baseline,
        candidate: args.candidate,
        device: args.device as "mobile" | "desktop",
        runs: Number(args.runs),
        outDir: args.out,
        format: args.format as Format,
        onProgress: (m) => console.error(m),
      });
      process.stdout.write(`${out}\n`);
    } catch (e) {
      console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    }
  },
});

const verify = defineCommand({
  meta: {
    name: "web-perf-report verify",
    description:
      "Check a compare manifest: the checksum matches and the summary follows from the recorded runs. Exits 1 if not.",
  },
  args: {
    file: { type: "positional", required: true, description: "Manifest written by `compare`" },
    format: { type: "string", default: "md", description: "md | json" },
  },
  async run({ args }) {
    if (!["md", "json"].includes(args.format)) {
      console.error("Error: --format must be md or json");
      process.exit(1);
    }
    try {
      const { runVerify } = await import("./compare.js");
      const { ok, output } = await runVerify(args.file, args.format as Format);
      process.stdout.write(`${output}\n`);
      if (!ok) process.exit(1);
    } catch (e) {
      console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    }
  },
});

const main = defineCommand({
  meta: {
    name: "web-perf-report",
    version,
    description:
      "Run Lighthouse on a URL and print a ranked performance report. Subcommands: `compare`, `verify`, `trace`, `stream`, `delivery`, `mcp`.",
  },
  args: {
    url: { type: "positional", required: false, description: "URL to audit" },
    device: { type: "string", default: "both", description: "mobile | desktop | both" },
    format: { type: "string", default: "md", description: "md | json" },
    file: { type: "string", description: "Analyze an existing Lighthouse/PSI JSON file instead of running Lighthouse" },
    api: { type: "string", description: "API base URL (env WEB_PERF_REPORT_API)" },
  },
  async run({ args }) {
    const fail = (msg: string): never => {
      console.error(`Error: ${msg}`);
      process.exit(1);
    };
    if (!["mobile", "desktop", "both"].includes(args.device)) fail("--device must be mobile, desktop or both");
    if (!["md", "json"].includes(args.format)) fail("--format must be md or json");
    if (!args.url && !args.file) fail("Provide a <url> or --file <path.json>");
    try {
      const lighthouseJson = args.file ? JSON.parse(await readFile(args.file, "utf8")) : undefined;
      const out = await runAudit({
        url: args.url,
        device: args.device as Device,
        format: args.format as Format,
        apiBase: args.api,
        lighthouseJson,
        onProgress: (m) => console.error(m),
      });
      process.stdout.write(out.endsWith("\n") ? out : `${out}\n`);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
  },
});

// citty rejects a positional URL when subCommands exist, so route subcommands by hand.
const argv = process.argv.slice(2);
const sub = firstPositional(argv);
if (sub === "stream") void runMain(stream, { rawArgs: dropFirstPositional(argv) });
else if (sub === "delivery") void runMain(delivery, { rawArgs: dropFirstPositional(argv) });
else if (sub === "compare") void runMain(compare, { rawArgs: dropFirstPositional(argv) });
else if (sub === "verify") void runMain(verify, { rawArgs: dropFirstPositional(argv) });
else if (sub === "mcp") void runMain(mcp);
else if (sub === "trace") {
  const { runTraceCli } = await import("./traceCli.js");
  runTraceCli(dropFirstPositional(argv)).catch((e: unknown) => {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
} else void runMain(main);
