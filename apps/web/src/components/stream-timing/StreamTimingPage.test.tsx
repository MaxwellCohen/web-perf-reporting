import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encodeMeasurement } from "@/lib/stream-timing/share";
import type { StreamMeasurement } from "@/lib/stream-timing/types";
import StreamTimingPage from "./StreamTimingPage";

const measurement = (url: string): StreamMeasurement => ({
  url,
  status: 200,
  measuredFrom: "local",
  startedAt: "t",
  headersMs: 40,
  totalMs: 2100,
  chunks: [
    { t: 50, bytes: 1000, preview: "<html>" },
    { t: 2050, bytes: 300, late: true },
  ],
});

const shareHash = (url: string) => `#r=${encodeMeasurement(measurement(url))}`;

function navigateHash(hash: string) {
  act(() => {
    window.history.pushState(null, "", `/stream${hash}`);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("StreamTimingPage", () => {
  it("shows a share link opened after a live run instead of the stale run", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          measurement: measurement("https://live.test"),
          shareUrl: `https://site.test/stream${shareHash("https://live.test")}`,
        }),
      ),
    );
    window.history.replaceState(null, "", "/stream");
    render(<StreamTimingPage />);

    fireEvent.change(screen.getByPlaceholderText("https://example.com"), {
      target: { value: "https://live.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Measure" }));
    await waitFor(() => expect(window.location.hash).toBe(shareHash("https://live.test")));
    expect(screen.queryByText(/Snapshot from a link/)).toBeNull();

    navigateHash(shareHash("https://other.test"));
    expect(await screen.findByText(/Snapshot from a link/)).toBeTruthy();
    expect(screen.getAllByText(/other\.test/).length).toBeGreaterThan(0);
  });

  it("keeps the submit button busy while measuring from a share link", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    window.history.replaceState(null, "", `/stream${shareHash("https://shared.test")}`);
    render(<StreamTimingPage />);

    const submit = screen.getByRole("button", { name: "Measure" });
    fireEvent.click(submit);
    await waitFor(() => expect(submit.textContent).toBe("Measuring…"));
    expect((submit as HTMLButtonElement).disabled).toBe(true);
  });
});
