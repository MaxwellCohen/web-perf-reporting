import { describe, expect, it } from "vitest";
import {
  cruxFailedSlotErrors,
  cruxJobTerminalError,
  cruxPartialFailureSummary,
  formatCruxSlotLabel,
  readJsonError,
} from "./cruxJobStatus";

describe("cruxJobTerminalError", () => {
  it("returns null when at least one slot is ready", () => {
    expect(
      cruxJobTerminalError([{ status: "ready" }, { status: "pending" }], { timedOut: true }),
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

describe("formatCruxSlotLabel", () => {
  it("labels scope and form factor", () => {
    expect(formatCruxSlotLabel("originPHONE")).toBe("Origin · Phone");
    expect(formatCruxSlotLabel("urlAll")).toBe("URL · All devices");
  });
});

describe("cruxPartialFailureSummary", () => {
  it("lists failed scopes when other slots are ready", () => {
    expect(
      cruxPartialFailureSummary([
        { key: "originAll", status: "ready" },
        { key: "urlPHONE", status: "failed", error: "no data" },
      ]),
    ).toBe("Some scopes could not be loaded: URL · Phone.");
  });

  it("returns null when nothing is ready (terminal error covers that)", () => {
    expect(
      cruxPartialFailureSummary([{ key: "originAll", status: "failed", error: "x" }]),
    ).toBeNull();
  });
});

describe("cruxFailedSlotErrors", () => {
  it("maps failed keys to messages", () => {
    expect(
      cruxFailedSlotErrors([
        { key: "originPHONE", status: "failed", error: "quota" },
        { key: "urlAll", status: "ready" },
      ]),
    ).toEqual({ originPHONE: "quota" });
  });
});

describe("readJsonError", () => {
  it("prefers a trimmed error field from the JSON body", async () => {
    const response = {
      json: async () => ({ error: "  boom  " }),
    } as Response;
    await expect(readJsonError(response, "fallback")).resolves.toBe("boom");
  });

  it("falls back when the body is not JSON or has no error", async () => {
    await expect(
      readJsonError({ json: async () => ({}) } as Response, "fallback"),
    ).resolves.toBe("fallback");
    await expect(
      readJsonError(
        {
          json: async () => {
            throw new Error("nope");
          },
        } as unknown as Response,
        "fallback",
      ),
    ).resolves.toBe("fallback");
  });
});