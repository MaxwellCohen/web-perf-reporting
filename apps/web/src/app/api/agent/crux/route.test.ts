import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Slot = { release: () => void } | { reason: string };
const acquireMock = vi.hoisted(() =>
  vi.fn<(key: string, options?: { concurrent?: boolean }) => Slot>(),
);
vi.mock("@/lib/stream-timing/rateLimit", () => ({
  acquire: acquireMock,
  clientKey: () => "test-client",
}));

import { GET, POST } from "@/app/api/agent/crux/route";

const WORKER = "https://worker.example";
const SLOT_KEYS = [
  "originAll",
  "urlAll",
  "originDESKTOP",
  "urlDESKTOP",
  "originTABLET",
  "urlTABLET",
  "originPHONE",
  "urlPHONE",
];

const cruxDate = (d: Date) => ({
  year: d.getUTCFullYear(),
  month: d.getUTCMonth() + 1,
  day: d.getUTCDate(),
});

/** `week` counts collection periods back from the one ending 2026-11-16. */
function cruxReport(lcp: number, week = 0) {
  const last = new Date(Date.UTC(2026, 10, 16) - week * 7 * 86_400_000);
  return {
    record: {
      key: {},
      metrics: {
        largest_contentful_paint: {
          histogram: [
            { start: 0, end: 2500, density: 0.6 },
            { start: 2500, end: 4000, density: 0.3 },
            { start: 4000, density: 0.1 },
          ],
          percentiles: { p75: lcp },
        },
        cumulative_layout_shift: {
          histogram: [
            { start: "0.00", end: "0.10", density: 0.9 },
            { start: "0.10", end: "0.25", density: 0.05 },
            { start: "0.25", density: 0.05 },
          ],
          percentiles: { p75: "0.04" },
        },
      },
      collectionPeriod: {
        firstDate: cruxDate(new Date(last.getTime() - 27 * 86_400_000)),
        lastDate: cruxDate(last),
      },
    },
  };
}

function currentJob(pendingKeys: string[] = []) {
  return {
    jobId: "job-current",
    pageUrl: "https://example.com/pricing",
    kind: "current",
    slots: SLOT_KEYS.map((key) =>
      pendingKeys.includes(key)
        ? { key, status: "pending", report: null }
        : { key, status: "ready", report: key === "originPHONE" ? cruxReport(3100) : null },
    ),
  };
}

function historyJob() {
  return {
    jobId: "job-history",
    pageUrl: "https://example.com/pricing",
    kind: "history",
    slots: SLOT_KEYS.map((key) => ({
      key,
      status: "ready",
      reports:
        key === "originPHONE"
          ? [2000, 2100, 2200, 2400, 2700, 3100].map((lcp, i) => cruxReport(lcp, 5 - i))
          : [],
    })),
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Routes worker calls by path and method; `current` answers successive calls in order. */
function stubWorker(current: unknown[], history: unknown = historyJob()) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const queue = [...current];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.includes("/crux/history")) return json(history);
    return json(queue.length > 1 ? queue.shift() : queue[0]);
  });
  return calls;
}

beforeEach(() => {
  vi.stubEnv("WORKER_URL", WORKER);
  vi.stubEnv("WORKER_API_KEY", "worker-secret");
  acquireMock.mockReset();
  acquireMock.mockReturnValue({ release: () => {} });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("/api/agent/crux", () => {
  it("returns the brief as JSON, with the trend, from one current and one history job", async () => {
    const calls = stubWorker([currentJob()]);
    const res = await GET(new Request("http://x/api/agent/crux?url=https://example.com/pricing"));

    expect(res.status).toBe(200);
    const brief = await res.json();
    expect(brief.url).toBe("https://example.com/pricing");
    expect(brief.urlData).toBe("none");
    expect(brief.dataScope).toBe("origin");
    expect(brief.rows).toHaveLength(1);
    expect(brief.rows[0].metrics.lcp).toEqual({
      p75: 3100,
      rating: "needs-improvement",
      goodShare: 0.6,
    });
    expect(brief.trend).toHaveLength(2);
    expect(brief.regressions).toEqual([
      "Phone LCP p75 (origin) rose from 2100 ms to 3100 ms over 4 weeks and moved from good to needs-improvement.",
    ]);
    expect(brief.unavailable).toEqual([]);

    expect(calls.map((c) => `${c.init?.method ?? "GET"} ${c.url}`).sort()).toEqual([
      `POST ${WORKER}/crux/current`,
      `POST ${WORKER}/crux/history`,
    ]);
    expect(calls[0].init?.headers).toMatchObject({ "x-api-key": "worker-secret" });
    expect(calls[0].init?.body).toBe(JSON.stringify({ url: "https://example.com/pricing" }));
    expect(acquireMock).toHaveBeenCalledWith("test-client", { concurrent: false });
  });

  it("returns markdown for format=md and for Accept: text/markdown", async () => {
    stubWorker([currentJob()]);
    const res = await GET(
      new Request("http://x/api/agent/crux?url=https://example.com/pricing&format=md"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    const md = await res.text();
    expect(md).toContain("# Field data (CrUX): https://example.com/pricing");
    expect(md).toContain("**No URL-level field data for this page.");
    expect(md).toContain("## Trend");

    const viaAccept = await GET(
      new Request("http://x/api/agent/crux?url=https://example.com/pricing", {
        headers: { accept: "text/markdown" },
      }),
    );
    expect(viaAccept.headers.get("content-type")).toContain("text/markdown");
  });

  it("skips the history job when trend=0 and for POST {trend: false}", async () => {
    const calls = stubWorker([currentJob()]);
    const res = await GET(
      new Request("http://x/api/agent/crux?url=https://example.com/pricing&trend=0"),
    );
    expect((await res.json()).trend).toBeNull();
    expect(calls.map((c) => c.url)).toEqual([`${WORKER}/crux/current`]);

    const posted = await POST(
      new Request("http://x/api/agent/crux?format=md", {
        method: "POST",
        body: JSON.stringify({ url: "https://example.com/pricing", trend: false }),
      }),
    );
    expect(posted.status).toBe(200);
    expect(await posted.text()).not.toContain("## Trend");
    expect(calls).toHaveLength(2);
  });

  it("accepts the older kind=current parameter as trend=0", async () => {
    const calls = stubWorker([currentJob()]);
    const res = await GET(
      new Request("http://x/api/agent/crux?url=https://example.com/pricing&kind=current"),
    );
    expect((await res.json()).trend).toBeNull();
    expect(calls.map((c) => c.url)).toEqual([`${WORKER}/crux/current`]);
  });

  it("polls the job until no slot is pending", async () => {
    vi.useFakeTimers();
    const calls = stubWorker([
      currentJob(["originPHONE", "urlPHONE"]),
      currentJob(["urlPHONE"]),
      currentJob(),
    ]);
    const pending = GET(
      new Request("http://x/api/agent/crux?url=https://example.com/pricing&trend=0"),
    );
    await vi.advanceTimersByTimeAsync(2_000);
    const brief = await (await pending).json();

    expect(brief.unavailable).toEqual([]);
    expect(brief.rows).toHaveLength(1);
    expect(calls.map((c) => `${c.init?.method ?? "GET"} ${c.url}`)).toEqual([
      `POST ${WORKER}/crux/current`,
      `GET ${WORKER}/crux/current?jobId=job-current`,
      `GET ${WORKER}/crux/current?jobId=job-current`,
    ]);
    // Polling reads the job without the worker key, like the browser proxy does.
    expect(calls[1].init?.headers).toBeUndefined();
  });

  it("reports slots still pending when the budget runs out", async () => {
    vi.useFakeTimers();
    stubWorker([currentJob(["urlPHONE"])]);
    const pending = GET(
      new Request("http://x/api/agent/crux?url=https://example.com/pricing&trend=0"),
    );
    await vi.advanceTimersByTimeAsync(13_000);
    const brief = await (await pending).json();

    expect(brief.urlData).toBe("unknown");
    expect(brief.unavailable).toEqual([{ kind: "current", slot: "urlPHONE", status: "pending" }]);
    expect(brief.rows).toHaveLength(1);
  });

  it("keeps the current data when only the history job fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) =>
        String(input).includes("/crux/history") ? json({ error: "db" }, 500) : json(currentJob()),
      ),
    );
    const res = await GET(new Request("http://x/api/agent/crux?url=https://example.com/pricing"));
    expect(res.status).toBe(200);
    const brief = await res.json();
    expect(brief.trend).toBeNull();
    expect(brief.notes).toEqual(["Trend not available: CrUX backend returned 500."]);
  });

  it("rejects a missing, malformed, non-http, private or oversized url with 400", async () => {
    const calls = stubWorker([currentJob()]);
    const bad = [
      "",
      "?url=",
      "?url=not%20a%20url",
      "?url=ftp://example.com/file",
      "?url=http://localhost:3000",
      "?url=http://10.0.0.1/",
      `?url=https://example.com/${"a".repeat(2100)}`,
    ];
    for (const query of bad) {
      const res = await GET(new Request(`http://x/api/agent/crux${query}`));
      expect({ query, status: res.status }).toEqual({ query, status: 400 });
      expect((await res.json()).error).toBeTruthy();
    }
    // Rejected before spending rate-limit budget or calling the worker.
    expect(acquireMock).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);

    const md = await GET(new Request("http://x/api/agent/crux?format=md"));
    expect(md.status).toBe(400);
    expect(md.headers.get("content-type")).toContain("text/markdown");
    expect(await md.text()).toMatch(/^Error: Missing url/);
  });

  it("rejects a POST body that is not a JSON object", async () => {
    const res = await POST(
      new Request("http://x/api/agent/crux", { method: "POST", body: "nope" }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Body must be JSON");
  });

  it("returns 429 when the rate limiter refuses", async () => {
    const calls = stubWorker([currentJob()]);
    acquireMock.mockReturnValue({ reason: "Rate limit: 10 requests per minute" });
    const res = await GET(new Request("http://x/api/agent/crux?url=https://example.com/"));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Rate limit: 10 requests per minute" });
    expect(calls).toHaveLength(0);
  });

  it("returns 502 when the worker errors, is unreachable or answers with junk", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ error: "Unauthorized" }, 401)),
    );
    const refused = await GET(
      new Request("http://x/api/agent/crux?url=https://example.com/&format=md"),
    );
    expect(refused.status).toBe(502);
    expect(await refused.text()).toBe("Error: CrUX backend returned 401");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect ECONNREFUSED");
      }),
    );
    const down = await GET(new Request("http://x/api/agent/crux?url=https://example.com/"));
    expect(down.status).toBe(502);
    expect((await down.json()).error).toBe(
      "Could not reach the CrUX backend: connect ECONNREFUSED",
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json({ hello: "world" })),
    );
    const junk = await GET(new Request("http://x/api/agent/crux?url=https://example.com/"));
    expect(junk.status).toBe(502);
  });

  it("returns 500 without calling out when WORKER_URL is not set", async () => {
    vi.stubEnv("WORKER_URL", "");
    const calls = stubWorker([currentJob()]);
    const res = await GET(new Request("http://x/api/agent/crux?url=https://example.com/"));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("The CrUX backend is not configured.");
    expect(calls).toHaveLength(0);
  });
});
