/**
 * True for hostnames that look like a site people would measure: a dotted domain,
 * localhost, or an IP literal. Rejects single-label words like "nota".
 */
export function isPlausibleWebHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  if (host.startsWith("[") && host.endsWith("]")) return true; // IPv6 literal
  return host.includes(".");
}

/**
 * Normalize a request URL (or bare domain) for CrUX / PageSpeed. Returns null when
 * the value is empty, unparsable, non-http(s), or not a plausible web host.
 */
export function normalizeMeasureUrl(raw: string): string | null {
  let normalized = raw.trim();
  if (!normalized) return null;
  if (!normalized.startsWith("http://") && !normalized.startsWith("https://")) {
    normalized = `https://${normalized}`;
  }
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!isPlausibleWebHost(parsed.hostname)) return null;
    return normalized;
  } catch {
    return null;
  }
}
