import { afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

describe("/api/agent/crux", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("requires a url", async () => {
    const res = await GET(new Request("http://x/api/agent/crux?format=md"));
    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/Missing url/i);
  });

  it("rejects single-label hosts", async () => {
    const res = await GET(new Request("http://x/api/agent/crux?url=nota&format=json"));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: expect.stringMatching(/valid/i) });
  });

  it("returns markdown for a ready CrUX job", async () => {
    vi.stubEnv("WORKER_URL", "https://worker.test");
    vi.stubEnv("WORKER_API_KEY", "secret");
    const job = {
      jobId: "job-1",
      pageUrl: "https://example.com",
      kind: "current",
      slots: [
        {
          key: "originAll",
          status: "ready",
          report: {
            urlNormalizationDetails: { originalUrl: "https://example.com/" },
            record: {
              key: {},
              collectionPeriod: {
                firstDate: { year: 2024, month: 1, day: 1 },
                lastDate: { year: 2024, month: 1, day: 28 },
              },
              metrics: {
                largest_contentful_paint: {
                  percentiles: { p75: 2000 },
                  histogram: [{ end: 2500, density: 0.6 }, { end: 4000, density: 0.3 }, { density: 0.1 }],
                },
              },
            },
          },
        },
      ],
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(job), { status: 200, headers: { "content-type": "application/json" } }),
    );

    const res = await GET(
      new Request("http://x/api/agent/crux?url=https://example.com&format=md"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/markdown/);
    expect(await res.text()).toContain("# CrUX current: https://example.com");
  });

  it("accepts POST JSON", async () => {
    vi.stubEnv("WORKER_URL", "https://worker.test");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          jobId: "job-1",
          pageUrl: "https://example.com",
          kind: "history",
          slots: [{ key: "originAll", status: "ready", reports: [] }],
        }),
        { status: 200 },
      ),
    );

    const res = await POST(
      new Request("http://x/api/agent/crux?format=json", {
        method: "POST",
        body: JSON.stringify({ url: "example.com", kind: "history" }),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.kind).toBe("history");
    expect(body.url).toBe("https://example.com");
  });
});
