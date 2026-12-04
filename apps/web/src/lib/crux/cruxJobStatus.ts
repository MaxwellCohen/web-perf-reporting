export type CruxJobSlot = {
  key?: string;
  status: "pending" | "ready" | "failed";
  error?: string;
};

const FACTOR_LABELS: Record<string, string> = {
  All: "All devices",
  DESKTOP: "Desktop",
  TABLET: "Tablet",
  PHONE: "Phone",
};

/** Human label for a CrUX slot key like `originPHONE`. */
export function formatCruxSlotLabel(key: string): string {
  const match = /^(origin|url)(.*)$/.exec(key);
  if (!match) return key;
  const scope = match[1] === "origin" ? "Origin" : "URL";
  const factor = match[2] || "All";
  return `${scope} · ${FACTOR_LABELS[factor] ?? factor}`;
}

/** Banner when some slots failed but others are ready (partial data). */
export function cruxPartialFailureSummary(slots: CruxJobSlot[]): string | null {
  const failed = slots.filter((slot) => slot.status === "failed");
  if (!failed.length || !slots.some((slot) => slot.status === "ready")) return null;
  const labels = failed.map((slot) => (slot.key ? formatCruxSlotLabel(slot.key) : "Unknown"));
  return `Some scopes could not be loaded: ${labels.join(", ")}.`;
}

/** Map of failed slot key → error message for the selected-scope empty state. */
export function cruxFailedSlotErrors(slots: CruxJobSlot[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const slot of slots) {
    if (slot.status !== "failed" || !slot.key) continue;
    out[slot.key] = slot.error?.trim() || "CrUX data could not be loaded for this scope.";
  }
  return out;
}

/** User-facing message when a job will never produce a dashboard, or null if UI can render. */
export function cruxJobTerminalError(
  slots: CruxJobSlot[],
  options: { timedOut: boolean },
): string | null {
  if (slots.length === 0) {
    return "This lookup expired. Enter the URL again.";
  }

  const ready = slots.some((slot) => slot.status === "ready");
  if (ready) return null;

  const failed = slots.filter((slot) => slot.status === "failed");
  if (failed.length > 0) {
    return failed.find((slot) => slot.error)?.error ?? "CrUX data could not be loaded for this URL.";
  }

  if (options.timedOut) {
    return "The CrUX lookup is taking longer than expected. Try again in a moment.";
  }

  return null;
}

export async function readJsonError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (typeof body?.error === "string" && body.error.trim()) return body.error.trim();
  } catch {
    // ignore
  }
  return fallback;
}