import { describe, expect, it } from "vitest";
import { isPlausibleWebHost } from "./plausibleWebHost";

describe("isPlausibleWebHost", () => {
  it("accepts dotted domains, localhost and IPv4", () => {
    expect(isPlausibleWebHost("example.com")).toBe(true);
    expect(isPlausibleWebHost("www.example.com")).toBe(true);
    expect(isPlausibleWebHost("localhost")).toBe(true);
    expect(isPlausibleWebHost("app.localhost")).toBe(true);
    expect(isPlausibleWebHost("127.0.0.1")).toBe(true);
    expect(isPlausibleWebHost("[::1]")).toBe(true);
  });

  it("rejects single-label hosts and empty values", () => {
    expect(isPlausibleWebHost("nota")).toBe(false);
    expect(isPlausibleWebHost("intranet")).toBe(false);
    expect(isPlausibleWebHost("")).toBe(false);
  });
});
