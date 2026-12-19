import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import posthog from "posthog-js";
import { UrlLookupForm } from "@/components/common/UrlLookupForm";

vi.mock("posthog-js", () => ({
  default: {
    capture: vi.fn<() => void>(),
  },
}));

describe("UrlLookupForm", () => {
  it("renders an accessible text URL field that accepts bare domains", () => {
    window.localStorage.setItem("crux-recent-urls", JSON.stringify(["https://recent.example"]));
    render(<UrlLookupForm />);

    const input = screen.getByLabelText("URL");
    expect(input).toHaveAttribute("type", "text");
    expect(input).toHaveAttribute("inputMode", "url");
    expect(input).toHaveAttribute("name", "url");
    expect(input).toHaveAttribute("required");
    expect(screen.getByText(/bare domain/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Look up" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "recent.example" })).toHaveAttribute(
      "href",
      "?url=https%3A%2F%2Frecent.example",
    );
  });

  it("captures the submitted URL in analytics", async () => {
    const { container } = render(<UrlLookupForm />);

    const input = container.querySelector<HTMLInputElement>('input[name="url"]')!;
    const form = input.closest("form")!;

    fireEvent.change(input, { target: { value: "https://example.com" } });
    Object.defineProperty(form, "url", {
      configurable: true,
      value: { value: "https://example.com" },
    });

    fireEvent.submit(form);

    await waitFor(() => {
      expect(posthog.capture).toHaveBeenCalledWith("Search for URL", {
        search_value: "https://example.com",
      });
    });
  });
});
