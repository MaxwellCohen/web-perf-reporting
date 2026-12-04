import { updateURl } from "@/lib/utils";

/** Normalize a stream-form URL (bare domains get https://). Null when empty or invalid. */
export function normalizeStreamFormUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return updateURl(trimmed) || null;
}
