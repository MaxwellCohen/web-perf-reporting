import { formatMetric, METRIC_KEYS, METRIC_LABELS, type DeviceSummary, type MetricKey } from "./metrics.js";

/** Pure budget helpers: parse `--assert` / `--budget` into assertions and check them against run medians. */

export type BudgetOp = "<" | "<=" | ">" | ">=";
export interface Assertion {
  device?: "mobile" | "desktop";
  metric: MetricKey;
  op: BudgetOp;
  value: number;
}

export interface AssertionResult extends Assertion {
  /** Device the assertion was checked against. */
  target: string;
  actual?: number;
  pass: boolean;
  message?: string;
}

export interface BudgetResult {
  passed: boolean;
  failed: number;
  results: AssertionResult[];
}

const METRIC_HELP = `Metrics: ${METRIC_KEYS.join(", ")}. Operators: < <= > >=. Example: "lcp<2500,mobile:tbt<200,score>=90".`;
const isMetric = (key: string): key is MetricKey => (METRIC_KEYS as readonly string[]).includes(key);

/** Parses `lcp<2500,mobile:tbt<200,score>=90`. Throws on anything it does not understand. */
export function parseAssertions(expression: string): Assertion[] {
  const parts = expression
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) throw new Error(`--assert is empty. ${METRIC_HELP}`);
  return parts.map((part) => {
    const match = /^(?:(mobile|desktop):)?([a-z]+)\s*(<=|>=|<|>)\s*(\d+(?:\.\d+)?)$/.exec(part.toLowerCase());
    if (!match) throw new Error(`Cannot read assertion "${part}". ${METRIC_HELP}`);
    const [, device, metric, op, value] = match;
    if (!isMetric(metric)) throw new Error(`Unknown metric "${metric}" in assertion "${part}". ${METRIC_HELP}`);
    return { device: device as Assertion["device"], metric, op: op as BudgetOp, value: Number(value) };
  });
}

/** Reads `{"lcp": 2500, "score": 90, "mobile": {"tbt": 200}}`: score is a minimum, everything else a maximum. */
export function budgetToAssertions(budget: unknown): Assertion[] {
  if (!budget || typeof budget !== "object" || Array.isArray(budget)) {
    throw new Error('A budget file must be a JSON object such as {"lcp": 2500, "score": 90}.');
  }
  const out: Assertion[] = [];
  const read = (object: Record<string, unknown>, device?: Assertion["device"]) => {
    for (const [key, value] of Object.entries(object)) {
      if (!device && (key === "mobile" || key === "desktop")) {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          throw new Error(`Budget "${key}" must be an object of metric limits.`);
        }
        read(value as Record<string, unknown>, key);
        continue;
      }
      const where = device ? `${device}.${key}` : key;
      if (!isMetric(key)) throw new Error(`Unknown budget metric "${where}". Metrics: ${METRIC_KEYS.join(", ")}.`);
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
        throw new Error(`Budget "${where}" must be a non-negative number.`);
      }
      out.push({ device, metric: key, op: key === "score" ? ">=" : "<=", value });
    }
  };
  read(budget as Record<string, unknown>);
  if (!out.length) throw new Error("The budget file has no limits.");
  return out;
}

const holds = (actual: number, op: BudgetOp, value: number) =>
  op === "<" ? actual < value : op === "<=" ? actual <= value : op === ">" ? actual > value : actual >= value;

/** Checks each assertion against the per-device medians. An unprefixed assertion applies to every device present. */
export function evaluateBudget(assertions: Assertion[], devices: DeviceSummary[]): BudgetResult {
  const results: AssertionResult[] = [];
  for (const assertion of assertions) {
    const targets = assertion.device ? devices.filter((d) => d.device === assertion.device) : devices;
    if (!targets.length) {
      results.push({
        ...assertion,
        target: assertion.device ?? "any",
        pass: false,
        message: assertion.device ? `no ${assertion.device} report in the input` : "no report in the input",
      });
      continue;
    }
    for (const target of targets) {
      const actual = target.metrics[assertion.metric]?.median;
      results.push(
        actual === undefined
          ? { ...assertion, target: target.device, pass: false, message: `${assertion.metric} is missing from the report` }
          : { ...assertion, target: target.device, actual, pass: holds(actual, assertion.op, assertion.value) },
      );
    }
  }
  const failed = results.filter((r) => !r.pass).length;
  return { passed: failed === 0, failed, results };
}

export function renderBudgetMarkdown(budget: BudgetResult): string {
  const total = budget.results.length;
  return [
    "# Budget",
    "",
    budget.passed
      ? `**Passed**: all ${total} assertion${total === 1 ? "" : "s"} hold.`
      : `**Failed**: ${budget.failed} of ${total} assertion${total === 1 ? "" : "s"} failed.`,
    "",
    "| Device | Metric | Limit | Actual (median) | Result |",
    "|---|---|---|---|---|",
    ...budget.results.map(
      (r) =>
        `| ${r.target} | ${METRIC_LABELS[r.metric]} | ${r.op} ${formatMetric(r.metric, r.value)} | ${
          r.actual === undefined ? (r.message ?? "-") : formatMetric(r.metric, r.actual)
        } | ${r.pass ? "pass" : "**FAIL**"} |`,
    ),
  ].join("\n");
}
