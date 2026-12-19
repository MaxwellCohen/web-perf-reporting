# @maxwellcohen/web-perf-report

Agent-ready web performance CLI and MCP server. Requires Node 20+.

- **Audit**: runs Lighthouse on a URL and prints a ranked report (analysis by the Web Perf Report API). Needs Chrome. Repeated runs give medians, and a budget turns it into a CI gate.
- **Diff**: compares two saved audits and says which changes are larger than run-to-run noise.
- **Field data**: real-user (CrUX) p75s for a public URL, with a trend. No API key.
- **Delivery**: finds responses that claim success but arrive incomplete, including on localhost.
- **Stream**: measures when each chunk of a page's streamed HTML arrives.
- **Trace**: analyzes a Chrome Performance panel trace locally with the DevTools trace engine.
- **MCP**: exposes all of these to agents over stdio.

## Audit

```sh
npx -y @maxwellcohen/web-perf-report https://example.com                         # mobile + desktop, markdown
npx -y @maxwellcohen/web-perf-report https://example.com --device mobile --format json
npx -y @maxwellcohen/web-perf-report --file report.json                          # existing Lighthouse/PSI JSON
```

| Option | Values |
|--------|--------|
| `--device` | `mobile`, `desktop`, `both` (default) |
| `--format` | `md` (default), `json` |
| `--file <path>` | analyze an existing Lighthouse/PSI JSON (one report, or an array of runs) instead of running Lighthouse |
| `--runs <n>` | Lighthouse runs per device, 1–5 (default 1) |
| `--save <path>` | write every raw Lighthouse result to one JSON array, for `--file` and `diff` |
| `--assert <list>` | budget, e.g. `"lcp<2500,mobile:tbt<200,score>=90"` |
| `--budget <file.json>` | budget file, e.g. `{"lcp": 2500, "score": 90, "mobile": {"tbt": 200}}` |
| `--local` | skip the report API; print only the runs summary and the budget result |
| `--api <url>` | API base; or env `WEB_PERF_REPORT_API` (default `https://web-perf-report.vercel.app`) |

### Repeated runs

Lab numbers move between runs, so measure more than once:

```sh
npx -y @maxwellcohen/web-perf-report https://example.com --runs 3 --save before.json
```

With `--runs` above 1 the output starts with a table of the median, lowest and highest value per metric and device (performance score, FCP, LCP, TBT, CLS, Speed Index, page weight). The ranked report that follows is for one real run per device: the one closest to the median LCP and TBT. A `--file` that holds several runs for a device is treated the same way. Each run takes 30–90 seconds per device.

### Budgets

```sh
npx -y @maxwellcohen/web-perf-report https://example.com --runs 3 --assert "lcp<2500,cls<0.1,score>=90"
npx -y @maxwellcohen/web-perf-report --file before.json --local --budget perf-budget.json   # no Chrome, no network
```

- Metrics: `score` (0–100), `fcp`, `lcp`, `tbt`, `si` (ms), `cls`, `bytes` (total transfer size). Operators: `<`, `<=`, `>`, `>=`. Quote the list so the shell does not treat `<` and `>` as redirects.
- An assertion applies to every device in the run unless prefixed with `mobile:` or `desktop:`.
- In a budget file every value is a maximum, except `score`, which is a minimum. Nest limits under `mobile` or `desktop` to scope them.
- Assertions are checked against the per-device medians. A metric missing from the report fails its assertion.
- A malformed budget is rejected before Lighthouse starts.

With `--format json`, an audit that uses `--runs` above 1, a multi-run `--file`, a budget, or `--local` prints one object, `{ "runs": [...], "budget": {...}, "report": {...} }` (`report` is left out with `--local`). A plain audit prints the report JSON as before.

### Exit codes

| Code | Meaning |
|------|---------|
| `0` | the command ran, and any budget passed |
| `1` | an error: bad arguments, Lighthouse failed, a file or the API could not be read |
| `2` | the audit ran and at least one budget assertion failed |

`diff` and `delivery` exit `0` whenever they ran, whatever they found.

## Diff

```sh
npx -y @maxwellcohen/web-perf-report https://example.com --runs 3 --save before.json   # before the change
npx -y @maxwellcohen/web-perf-report https://example.com --runs 3 --save after.json    # after it
npx -y @maxwellcohen/web-perf-report diff before.json after.json
```

Runs locally with no network. Each file is a Lighthouse or PSI JSON, or an array of them. For every device in both files it prints a table of the medians before and after, the change, and a verdict of `improved`, `regressed` or `within noise`, followed by the performance audits that newly fail and the ones that were fixed (an audit fails when its score is below 0.9; the comparison uses each side's run closest to the median).

A change is within noise when it is no larger than the metric's noise floor:

| Metric | Noise floor |
|--------|-------------|
| Performance score | 3 points |
| FCP, LCP, Speed Index | the larger of 10% and 150 ms |
| TBT | the larger of 20% and 50 ms |
| CLS | 0.02 |
| Page weight | the larger of 1% and 1 kB |

When both sides have two or more runs, a change is also within noise when the before and after ranges (lowest to highest run) overlap. With one run on either side the output warns that a difference near the floor may not be real. Option: `--format md|json`.

## Field data

```sh
npx -y @maxwellcohen/web-perf-report crux https://example.com/pricing
```

Prints real-user data from the Chrome UX Report through the Web Perf Report API: p75 LCP, INP, CLS, FCP and TTFB per form factor, for the page and for its origin, with a trend over past collection periods. No API key needed. It only works for public URLs with enough Chrome traffic, and it says so when a page has no data of its own and only origin-level data exists. Options: `--no-trend`, `--format md|json`, `--api <url>`.

## Delivery

```sh
npx -y @maxwellcohen/web-perf-report delivery http://localhost:3000
npx -y @maxwellcohen/web-perf-report delivery https://staging.example.com --runs 3 --slow-read
```

Fetches the page and the scripts and stylesheets it references, and reports ghost responses: the server answers 2xx, and usually logs success, but the body arrives incomplete because a proxy, CDN or origin cut it short. It checks the bytes received against `content-length`, how the HTTP/2 stream or socket ended, whether compressed bodies decode, and whether JavaScript parses. Each ghost gets a ready-to-paste ticket with a `curl` repro.

The check runs on this machine, so localhost, staging and hosts behind your own proxy work.

| Option | Values |
|--------|--------|
| `--runs <n>` | fetch everything this many times and keep the worst result, 1–10 (default 1); raise it for intermittent failures |
| `--slow-read` | read at 50,000 B/s so server and proxy write timeouts can fire |
| `--slow-read-rate <n>` | slow-read rate in bytes per second, at least 1000 (implies `--slow-read`) |
| `--ua` | `googlebot` (default, smartphone) or `chrome` |
| `--max-assets <n>` | most scripts and stylesheets to check (default 20) |
| `--insecure` | accept self-signed certificates |
| `--format` | `md` (default), `json` |

Each fetch times out after 30 seconds, and a timed-out 2xx response counts as a ghost, so a very large asset read with `--slow-read` can be reported as one; the table shows `timeout` as how it ended.

## Stream

```sh
npx -y @maxwellcohen/web-perf-report stream http://localhost:3000                         # one page
npx -y @maxwellcohen/web-perf-report stream http://localhost:3000 http://localhost:3001   # compare A vs B
```

Prints TTFB, last byte, and the idle gaps where the server is waiting, plus a shareable `/stream` link. Late stream-in chunks are detected for React, Solid, Preact, SvelteKit, React Router, and similar frameworks, plus native HTML `<template for>` out-of-order streaming. Works for localhost. With a second URL it adds a delta table and a `/stream#r=…&b=…` comparison link. Options: `--format md|json`, `--api <url>`.

## Trace

```sh
npx -y @maxwellcohen/web-perf-report trace trace.json                  # overview
npx -y @maxwellcohen/web-perf-report trace insights trace.json.gz
npx -y @maxwellcohen/web-perf-report trace tasks trace.json --tree bottom-up --top 20
npx -y @maxwellcohen/web-perf-report trace find trace.json --function render
npx -y @maxwellcohen/web-perf-report trace scan ./traces --grep EventTiming
```

Runs locally on `.json` or `.json.gz` exports — no Chrome or network needed.

| Command | Shows |
|---------|-------|
| `overview` (default) | Core Web Vitals, main-thread breakdown, warnings |
| `insights` | LCP / INP / CLS / render-blocking / third-party insights |
| `tasks` | long main-thread tasks, or a call tree with `--tree bottom-up\|top-down` |
| `find` | executions of a function (`--function <name>`) |
| `network` | slowest requests (`--render-blocking`, `--slowest <n>`) |
| `interactions` | EventTiming interactions and INP subparts |
| `shifts` | layout-shift clusters and culprits (`--events`) |
| `events` | raw trace events (`--name`, `--cat a,b`, `--phase`, `--fields`) |
| `navigations` | navigations and their insight sets |
| `scan <dir-or-glob>` | search many traces (`--grep <pattern>`) |

`--format md|json|toon` applies to every command. `--time-range <start,end>` (ms, or with units like `3.5s,4.2s`) and `--absolute-timestamps` apply to the event-window commands (`overview`, `tasks`, `find`, `network`, `interactions`, `shifts`, `events`). Per-command flags: `trace <command> --help`.

Notes:

- Metric values (LCP, INP, …) are relative to the navigation; task, event, and navigation timestamps are relative to the trace start.
- Render-blocking follows DevTools' RenderBlocking insight: same frame and navigation, finished before first paint, and `in_body_parser_blocking` only at VeryHigh priority or for High-priority scripts. `insights`, `network`, and the web `/trace` viewer all use this rule.
- In `shifts`, as in DevTools, each shift's full score is credited to every element it moved, so culprit scores can add up to more than the cluster score.

## MCP server (stdio)

```json
{ "command": "npx", "args": ["-y", "@maxwellcohen/web-perf-report", "mcp"] }
```

| Tool | Input | Speed |
|------|-------|-------|
| `audit_site` | `url`, `device?`, `runs?`, `assert?`, `saveTo?` | ~30–90 s per run per device |
| `analyze_report` | Lighthouse/PSI report JSON | fast |
| `compare_reports` | `beforeFile` or `before`, `afterFile` or `after`, `format?` | local, fast |
| `get_field_data` | `url`, `trend?` | a few seconds |
| `check_delivery` | `url`, `runs?`, `slowRead?`, `userAgent?`, `insecure?` | a few seconds |
| `measure_stream` | `url`, `compareUrl?` | a few seconds |
| `analyze_trace` | `trace` JSON or a local `file`, optional drill-down `command` | local, fast |