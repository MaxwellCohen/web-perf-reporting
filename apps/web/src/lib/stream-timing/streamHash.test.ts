import { describe, expect, it } from "vitest";
import { readStreamHash, streamPrefillUrl } from "./streamHash";

describe("streamPrefillUrl", () => {
  it("reads ?url= when there is no share hash", () => {
    expect(streamPrefillUrl("?url=https://example.com", "")).toBe("https://example.com");
  });

  it("keeps ?url= when the hash is not a valid share payload", () => {
    expect(streamPrefillUrl("?url=https://example.com", "#r=@@@")).toBe("https://example.com");
  });
});

describe("readStreamHash", () => {
  it("returns null for an empty or invalid hash", () => {
    expect(readStreamHash("")).toBeNull();
    expect(readStreamHash("#r=@@@")).toBeNull();
  });
});
