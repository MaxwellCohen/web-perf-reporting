import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchFieldData } from "../src/crux.js";

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchFieldData", () => {
  it("calls the agent crux endpoint with url, format and trend", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("# Field data"));
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchFieldData({ url: "https://example.com/a?b=1&c=2", apiBase: "https://api.test/" });
    expect(out).toBe("# Field data");
    const called = new URL(fetchMock.mock.calls[0][0]);
    expect(called.origin + called.pathname).toBe("https://api.test/api/agent/crux");
    expect(Object.fromEntries(called.searchParams)).toEqual({ url: "https://example.com/a?b=1&c=2", format: "md", trend: "1" });
  });

  it("passes trend=0 and format=json", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    await fetchFieldData({ url: "https://example.com", trend: false, format: "json", apiBase: "https://api.test" });
    const params = new URL(fetchMock.mock.calls[0][0]).searchParams;
    expect(params.get("trend")).toBe("0");
    expect(params.get("format")).toBe("json");
  });

  it("reports the status with the error from a JSON or text body", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "No field data" }, { status: 404 })));
    await expect(fetchFieldData({ url: "https://example.com" })).rejects.toThrow("Field data API returned 404: No field data");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("Error: Rate limit", { status: 429 })));
    await expect(fetchFieldData({ url: "https://example.com" })).rejects.toThrow("Field data API returned 429: Rate limit");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<!DOCTYPE html><html>not found</html>", { status: 404 })));
    await expect(fetchFieldData({ url: "https://example.com" })).rejects.toThrow(
      "Field data API returned 404: the API has no /api/agent/crux endpoint",
    );
  });

  it("rejects a non-http URL without calling the API, and explains a network failure", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("getaddrinfo ENOTFOUND"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchFieldData({ url: "ftp://example.com" })).rejects.toThrow(/Only http\(s\) URLs/);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(fetchFieldData({ url: "https://example.com", apiBase: "https://api.test" })).rejects.toThrow(
      "Could not reach the field data API at https://api.test: getaddrinfo ENOTFOUND",
    );
  });
});
