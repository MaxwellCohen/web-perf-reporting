import { describe, expect, it } from "vitest";
import { isSiteUrl, normalizeSiteUrl } from "./siteUrl";

describe("isSiteUrl", () => {
  it("accepts bare domains and normalizes them", () => {
    expect(isSiteUrl("example.com")).toBe(true);
    expect(normalizeSiteUrl("example.com")).toBe("https://example.com/");
    expect(normalizeSiteUrl("https://example.com/path")).toBe("https://example.com/path");
  });

  it("rejects PSI share links", () => {
    expect(isSiteUrl("https://pagespeed.web.dev/analysis/https-example-com/abc")).toBe(false);
  });

  it("rejects empty and invalid values", () => {
    expect(isSiteUrl("")).toBe(false);
    expect(normalizeSiteUrl("nota url")).toBeNull();
  });

  it("rejects single-label hosts that are not real domains", () => {
    expect(isSiteUrl("nota")).toBe(false);
    expect(normalizeSiteUrl("nota")).toBeNull();
    expect(isSiteUrl("https://intranet")).toBe(false);
  });

  it("still accepts localhost for local audits", () => {
    expect(isSiteUrl("http://localhost:3000")).toBe(true);
    expect(normalizeSiteUrl("http://localhost:3000")).toBe("http://localhost:3000/");
  });
});