import { describe, expect, it } from "vitest";
import { isPlausibleWebHost, normalizeMeasureUrl } from "./url";

describe("isPlausibleWebHost", () => {
  it("accepts dotted domains, localhost and IPv4", () => {
    expect(isPlausibleWebHost("example.com")).toBe(true);
    expect(isPlausibleWebHost("localhost")).toBe(true);
    expect(isPlausibleWebHost("127.0.0.1")).toBe(true);
    expect(isPlausibleWebHost("[::1]")).toBe(true);
  });

  it("rejects single-label hosts", () => {
    expect(isPlausibleWebHost("nota")).toBe(false);
    expect(isPlausibleWebHost("intranet")).toBe(false);
  });
});

describe("normalizeMeasureUrl", () => {
  it("adds https and accepts bare domains", () => {
    expect(normalizeMeasureUrl("example.com")).toBe("https://example.com");
    expect(normalizeMeasureUrl("https://example.com/path")).toBe("https://example.com/path");
  });

  it("rejects single-label hosts and junk", () => {
    expect(normalizeMeasureUrl("nota")).toBeNull();
    expect(normalizeMeasureUrl("")).toBeNull();
    expect(normalizeMeasureUrl("ftp://example.com")).toBeNull();
  });
});
