import { decodeMeasurement } from "@/lib/stream-timing/share";
import type { StreamMeasurement } from "@/lib/stream-timing/types";

export type StreamHashView = {
  a: StreamMeasurement;
  b: StreamMeasurement | null;
};

/** Parse `#r=…` / `#r=…&b=…` share hashes used by /stream. */
export function readStreamHash(hash: string): StreamHashView | null {
  const m = /^#r=([^&]+)(?:&b=(.+))?$/.exec(hash);
  const a = m ? decodeMeasurement(m[1]) : null;
  if (!m || !a) return null;
  return { a, b: m[2] ? decodeMeasurement(m[2]) : null };
}

/** Prefill URL from `?url=` when there is no share hash. */
export function streamPrefillUrl(search: string, hash: string): string {
  if (readStreamHash(hash)) return "";
  return new URLSearchParams(search).get("url") ?? "";
}
