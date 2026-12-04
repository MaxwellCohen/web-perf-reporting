import { describe, expect, it } from "vitest";
import { detectRunInput, validateRun } from "./viewerRunValidation";
import { createEmptyViewerRun } from "./ViewerRunSlot";

describe("viewerRunValidation", () => {
  it("treats bare domains as runnable PSI URLs", () => {
    expect(detectRunInput("example.com")).toBe("psi");
    const run = { ...createEmptyViewerRun(), method: "psi" as const, psiUrl: "example.com" };
    expect(validateRun(run)).toMatchObject({
      status: "valid",
      message: "Will run PageSpeed Insights",
    });
  });
});