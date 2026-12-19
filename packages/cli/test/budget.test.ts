import { describe, expect, it } from "vitest";
import { budgetToAssertions, evaluateBudget, parseAssertions, renderBudgetMarkdown } from "../src/budget.js";
import { summarizeRuns } from "../src/metrics.js";
import { lhr } from "./lhrFixture.js";

describe("parseAssertions", () => {
  it("reads metrics, operators and device prefixes", () => {
    expect(parseAssertions("lcp<2500, mobile:tbt<=200,cls<0.1,SCORE>=90,desktop:bytes > 1000")).toEqual([
      { device: undefined, metric: "lcp", op: "<", value: 2500 },
      { device: "mobile", metric: "tbt", op: "<=", value: 200 },
      { device: undefined, metric: "cls", op: "<", value: 0.1 },
      { device: undefined, metric: "score", op: ">=", value: 90 },
      { device: "desktop", metric: "bytes", op: ">", value: 1000 },
    ]);
  });

  it.each([
    ["", /--assert is empty/],
    ["lcp=2500", /Cannot read assertion "lcp=2500"/],
    ["inp<200", /Unknown metric "inp"/],
    ["tablet:lcp<1", /Cannot read assertion/],
    ["lcp<fast", /Cannot read assertion/],
  ])("rejects %j", (expression, error) => {
    expect(() => parseAssertions(expression)).toThrow(error);
  });
});

describe("budgetToAssertions", () => {
  it("treats score as a minimum and everything else as a maximum", () => {
    expect(budgetToAssertions({ lcp: 2500, score: 90, mobile: { tbt: 200 }, desktop: { score: 95 } })).toEqual([
      { device: undefined, metric: "lcp", op: "<=", value: 2500 },
      { device: undefined, metric: "score", op: ">=", value: 90 },
      { device: "mobile", metric: "tbt", op: "<=", value: 200 },
      { device: "desktop", metric: "score", op: ">=", value: 95 },
    ]);
  });

  it.each([
    [[1], /must be a JSON object/],
    [{}, /no limits/],
    [{ inp: 200 }, /Unknown budget metric "inp"/],
    [{ mobile: { nope: 1 } }, /Unknown budget metric "mobile.nope"/],
    [{ lcp: "2500" }, /"lcp" must be a non-negative number/],
    [{ mobile: 5 }, /"mobile" must be an object/],
  ])("rejects %j", (budget, error) => {
    expect(() => budgetToAssertions(budget)).toThrow(error);
  });
});

describe("evaluateBudget", () => {
  const devices = summarizeRuns([
    lhr("mobile", { score: 60, lcp: 4000 }),
    lhr("mobile", { score: 70, lcp: 3000 }),
    lhr("mobile", { score: 80, lcp: 2000 }),
    lhr("desktop", { score: 95, lcp: 1200, tbt: 20 }),
  ]);

  it("checks medians, on every device unless one is named", () => {
    const budget = evaluateBudget(parseAssertions("lcp<3500,desktop:score>=90"), devices);
    expect(budget.passed).toBe(true);
    expect(budget.results.map((r) => [r.target, r.metric, r.actual, r.pass])).toEqual([
      ["mobile", "lcp", 3000, true],
      ["desktop", "lcp", 1200, true],
      ["desktop", "score", 95, true],
    ]);
  });

  it("fails when a limit is broken, a metric is missing, or the device is absent", () => {
    const budget = evaluateBudget(parseAssertions("score>=90,mobile:tbt<200"), devices);
    expect(budget.passed).toBe(false);
    expect(budget.failed).toBe(2);
    expect(budget.results[0]).toMatchObject({ target: "mobile", actual: 70, pass: false });
    expect(budget.results[2]).toMatchObject({ target: "mobile", pass: false, message: "tbt is missing from the report" });

    const noDesktop = evaluateBudget(parseAssertions("desktop:lcp<1"), devices.slice(0, 1));
    expect(noDesktop.results).toEqual([
      { device: "desktop", metric: "lcp", op: "<", value: 1, target: "desktop", pass: false, message: "no desktop report in the input" },
    ]);
  });

  it("treats a strict limit as not met at equality", () => {
    expect(evaluateBudget(parseAssertions("desktop:lcp<1200"), devices).passed).toBe(false);
    expect(evaluateBudget(parseAssertions("desktop:lcp<=1200"), devices).passed).toBe(true);
  });
});

describe("renderBudgetMarkdown", () => {
  it("lists each assertion with the actual value", () => {
    const devices = summarizeRuns([lhr("mobile", { score: 70, lcp: 3000 })]);
    const md = renderBudgetMarkdown(evaluateBudget(parseAssertions("lcp<2500,score>=60,tbt<200"), devices));
    expect(md).toContain("**Failed**: 2 of 3 assertions failed.");
    expect(md).toContain("| mobile | LCP | < 2,500 ms | 3,000 ms | **FAIL** |");
    expect(md).toContain("| mobile | Performance score | >= 60 | 70 | pass |");
    expect(md).toContain("| mobile | TBT | < 200 ms | tbt is missing from the report | **FAIL** |");
    expect(renderBudgetMarkdown(evaluateBudget(parseAssertions("score>=60"), devices))).toContain("**Passed**: all 1 assertion hold.");
  });
});
