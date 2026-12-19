import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const loadTrace = vi.fn<(input: File | string) => Promise<never>>(() => new Promise(() => {}));
vi.mock("./loadTrace", () => ({ loadTrace: (input: File | string) => loadTrace(input) }));

import { TraceViewer } from "./TraceViewer";

afterEach(() => {
  loadTrace.mockClear();
  window.history.replaceState(null, "", "/");
});

describe("TraceViewer", () => {
  it("fetches a pasted trace URL once even though it rewrites ?src=", async () => {
    window.history.replaceState(null, "", "/trace");
    render(<TraceViewer />);
    fireEvent.change(screen.getByLabelText("Trace file URL"), {
      target: { value: "https://cdn.test/trace.json" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Load URL" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(new URLSearchParams(window.location.search).get("src")).toBe(
      "https://cdn.test/trace.json",
    );
    expect(loadTrace).toHaveBeenCalledTimes(1);
  });
});
