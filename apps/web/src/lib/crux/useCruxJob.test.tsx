import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCruxJob } from "./useCruxJob";

const readySnapshot = {
  jobId: "job-1",
  pageUrl: "https://example.com",
  kind: "current" as const,
  slots: [{ key: "originAll", status: "ready" as const, report: { ok: true } }],
};

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    json: async () => body,
  } as Response;
}

describe("useCruxJob", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads a ready job without polling", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(readySnapshot));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useCruxJob("current", "https://example.com"));

    await waitFor(() => {
      expect(result.current.snapshot?.jobId).toBe("job-1");
      expect(result.current.error).toBeNull();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("clears a previous error when a later job succeeds", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: "WORKER_URL is not set" }, false))
      .mockResolvedValueOnce(jsonResponse(readySnapshot));
    vi.stubGlobal("fetch", fetchMock);

    const { result, rerender } = renderHook(
      ({ url }: { url: string }) => useCruxJob("current", url),
      { initialProps: { url: "https://fail.example" } },
    );

    await waitFor(() => {
      expect(result.current.error).toBe("WORKER_URL is not set");
    });

    rerender({ url: "https://example.com" });

    await waitFor(() => {
      expect(result.current.snapshot?.jobId).toBe("job-1");
      expect(result.current.error).toBeNull();
    });
  });

  it("surfaces API error bodies when starting a job fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ error: "WORKER_URL is not set" }, false)),
    );

    const { result } = renderHook(() => useCruxJob("current", "https://example.com"));

    await waitFor(() => {
      expect(result.current.error).toBe("WORKER_URL is not set");
    });
  });

  it("polls until pending slots finish, then sets a terminal error when all fail", async () => {
    const pending = {
      ...readySnapshot,
      slots: [{ key: "originAll", status: "pending" as const, report: null }],
    };
    const failed = {
      ...readySnapshot,
      slots: [
        {
          key: "originAll",
          status: "failed" as const,
          report: null,
          error: "Origin not in CrUX",
        },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(pending))
      .mockResolvedValueOnce(jsonResponse(failed));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useCruxJob("current", "https://example.com"));

    await waitFor(() => {
      expect(result.current.snapshot?.slots[0]?.status).toBe("pending");
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    await waitFor(() => {
      expect(result.current.error).toBe("Origin not in CrUX");
      expect(result.current.snapshot?.slots[0]?.status).toBe("failed");
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
