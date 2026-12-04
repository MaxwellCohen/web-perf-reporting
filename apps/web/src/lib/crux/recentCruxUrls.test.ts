import { afterEach, describe, expect, it } from "vitest";
import { readRecentCruxUrls, rememberRecentCruxUrl } from "./recentCruxUrls";

describe("recentCruxUrls", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("stores unique URLs newest first", () => {
    expect(rememberRecentCruxUrl("https://a.example")).toEqual(["https://a.example"]);
    expect(rememberRecentCruxUrl("https://b.example")).toEqual([
      "https://b.example",
      "https://a.example",
    ]);
    expect(rememberRecentCruxUrl("https://a.example")).toEqual([
      "https://a.example",
      "https://b.example",
    ]);
    expect(readRecentCruxUrls()).toEqual(["https://a.example", "https://b.example"]);
  });

  it("ignores implausible hosts and normalizes bare domains", () => {
    expect(rememberRecentCruxUrl("nota")).toEqual([]);
    expect(rememberRecentCruxUrl("example.com")).toEqual(["https://example.com"]);
    window.localStorage.setItem("crux-recent-urls", JSON.stringify(["nota", "javascript:alert(1)"]));
    expect(readRecentCruxUrls()).toEqual([]);
  });
});
