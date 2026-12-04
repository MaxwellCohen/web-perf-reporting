export type CruxJobSlot = {
  status: "pending" | "ready" | "failed";
  error?: string;
};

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