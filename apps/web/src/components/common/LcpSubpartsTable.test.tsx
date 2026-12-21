import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AdMetricsTable } from "@/components/common/AdMetricsTable";
import { LcpSubpartsTable } from "@/components/common/LcpSubpartsTable";
import type { CruxReport } from "@/lib/schema";

type Metrics = CruxReport["record"]["metrics"];

const p75 = (value: number) => ({ percentiles: { p75: value } });

const allFour: Metrics = {
  largest_contentful_paint_image_time_to_first_byte: p75(800),
  largest_contentful_paint_image_resource_load_delay: p75(200),
  largest_contentful_paint_image_resource_load_duration: p75(600),
  largest_contentful_paint_image_element_render_delay: p75(400),
};

const headers = () => screen.getAllByRole("columnheader").map((cell) => cell.textContent);
const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);

describe("LcpSubpartsTable", () => {
  it("shows each subpart in ms with its share of the total", () => {
    render(<LcpSubpartsTable metrics={allFour} dateRange="1/1/2026 - 1/28/2026" />);

    expect(screen.getByText("LCP image subparts (P75)")).toBeInTheDocument();
    expect(screen.getByText("1/1/2026 - 1/28/2026")).toBeInTheDocument();
    expect(headers()).toEqual([
      "Time to first byte",
      "Resource load delay",
      "Resource load duration",
      "Element render delay",
    ]);
    expect(cells(screen.getAllByRole("row")[1])).toEqual([
      "800 ms (40%)",
      "200 ms (10%)",
      "600 ms (30%)",
      "400 ms (20%)",
    ]);
    expect(screen.queryByText(/Image LCPs/)).toBeNull();
  });

  it("coerces string p75s and says how much traffic has an image LCP", () => {
    const metrics = {
      ...allFour,
      largest_contentful_paint_image_time_to_first_byte: { percentiles: { p75: "1234" } },
      largest_contentful_paint_resource_type: { fractions: { image: 0.62, text: 0.38 } },
    } as unknown as Metrics;
    render(<LcpSubpartsTable metrics={metrics} />);

    expect(cells(screen.getAllByRole("row")[1])[0]).toBe("1,234 ms (51%)");
    expect(screen.getByText("Image LCPs: 62% of page loads")).toBeInTheDocument();
  });

  it("renders nothing when CrUX has no subparts", () => {
    const none = render(<LcpSubpartsTable metrics={{}} />);
    expect(none.container).toBeEmptyDOMElement();
    none.unmount();

    const undefinedMetrics = render(<LcpSubpartsTable />);
    expect(undefinedMetrics.container).toBeEmptyDOMElement();
    undefinedMetrics.unmount();

    // History rows store 0 for periods where CrUX sent no value.
    const zeros = render(
      <LcpSubpartsTable
        metrics={{
          largest_contentful_paint_image_time_to_first_byte: p75(0),
          largest_contentful_paint_image_resource_load_delay: p75(0),
          largest_contentful_paint_image_resource_load_duration: p75(0),
          largest_contentful_paint_image_element_render_delay: p75(0),
        }}
      />,
    );
    expect(zeros.container).toBeEmptyDOMElement();
  });

  it("shows only the subparts present, without shares", () => {
    render(
      <LcpSubpartsTable
        metrics={{
          largest_contentful_paint_image_time_to_first_byte: p75(800),
          largest_contentful_paint_image_element_render_delay: p75(Number.NaN),
          largest_contentful_paint_image_resource_load_duration: p75(612.4),
        }}
      />,
    );

    expect(headers()).toEqual(["Time to first byte", "Resource load duration"]);
    expect(cells(screen.getAllByRole("row")[1])).toEqual(["800 ms", "612 ms"]);
  });

  it("adds a change row against an earlier report", () => {
    render(
      <LcpSubpartsTable
        metrics={allFour}
        previousLabel="1/7/2026"
        previousMetrics={{
          largest_contentful_paint_image_time_to_first_byte: p75(720),
          largest_contentful_paint_image_resource_load_delay: p75(240),
          largest_contentful_paint_image_resource_load_duration: p75(600),
        }}
      />,
    );

    const [, latest, change] = screen.getAllByRole("row");
    expect(within(latest).getByRole("rowheader")).toHaveTextContent("Latest");
    expect(within(change).getByRole("rowheader")).toHaveTextContent("Change since 1/7/2026");
    expect(cells(change)).toEqual(["+80 ms", "−40 ms", "0 ms", "n/a"]);
  });

  it("omits the change row when the earlier report has no subparts", () => {
    render(
      <LcpSubpartsTable
        metrics={allFour}
        previousLabel="1/7/2026"
        previousMetrics={{ largest_contentful_paint_image_time_to_first_byte: p75(0) }}
      />,
    );

    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(screen.queryByRole("rowheader")).toBeNull();
  });
});

describe("AdMetricsTable", () => {
  it("keeps its single-row layout on the shared table", () => {
    const { container } = render(
      <AdMetricsTable
        dateRange="1/1/2026 - 1/28/2026"
        metrics={{
          experimental_ad_count: p75(3),
          experimental_ad_density: p75(12),
          experimental_ad_kilobytes: p75(1500),
        }}
      />,
    );

    expect(screen.getByText("Ad Experience (P75, experimental)")).toBeInTheDocument();
    expect(screen.getByText("1/1/2026 - 1/28/2026")).toBeInTheDocument();
    expect(headers()).toEqual(["Ad Count", "Ad Density", "Ad Weight (Network)"]);
    expect(cells(screen.getAllByRole("row")[1])).toEqual(["3.00", "12%", "1,500 KB"]);
    expect(container.querySelectorAll("tr")).toHaveLength(2);
    expect(container.querySelectorAll("th")).toHaveLength(3);
  });

  it("renders nothing without ad metrics", () => {
    const { container } = render(<AdMetricsTable metrics={{}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
