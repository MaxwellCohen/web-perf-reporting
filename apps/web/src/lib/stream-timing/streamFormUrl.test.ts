import { describe, expect, it } from "vitest";
import { normalizeStreamFormUrl } from "./streamFormUrl";

describe("normalizeStreamFormUrl", () => {
  it("adds https to bare domains", () => {
    expect(normalizeStreamFormUrl("example.com")).toBe("https://example.com");
  });

  it("keeps absolute http(s) URLs", () => {
    expect(normalizeStreamFormUrl("https://example.com/path")).toBe("https://example.com/path");
    expect(normalizeStreamFormUrl("http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("returns null for empty or invalid input", () => {
    expect(normalizeStreamFormUrl("")).toBeNull();
    expect(normalizeStreamFormUrl("  ")).toBeNull();
    expect(normalizeStreamFormUrl("nota url")).toBeNull();
  });
});
