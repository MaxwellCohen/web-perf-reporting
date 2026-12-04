import { describe, expect, it } from "vitest";
import { cruxJobTerminalError } from "./cruxJobStatus";

describe("cruxJobTerminalError", () => {
  it("returns null when at least one slot is ready", () => {
    expect(
      cruxJobTerminalError(
        [{ status: "ready" }, { status: "pending" }],
        { timedOut: true },
      ),
    ).toBeNull();
  });

  it("reports an expired job with no slots", () => {
    expect(cruxJobTerminalError([], { timedOut: false })).toMatch(/expired/i);
  });

  it("surfaces a slot failure when nothing is ready", () => {
    expect(
      cruxJobTerminalError(
        [
          { status: "failed", error: "Origin not in CrUX" },
          { status: "failed", error: "Origin not in CrUX" },
        ],
        { timedOut: false },
      ),
    ).toBe("Origin not in CrUX");
  });

  it("reports a timeout when slots are still pending", () => {
    expect(
      cruxJobTerminalError([{ status: "pending" }, { status: "pending" }], { timedOut: true }),
    ).toMatch(/longer than expected/i);
  });
});