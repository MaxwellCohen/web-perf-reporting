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
});
