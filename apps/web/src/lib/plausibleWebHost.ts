/**
 * True for hostnames that look like a site people would measure: a dotted domain,
 * localhost, or an IP literal. Rejects single-label words like "nota" that URL
 * parsing accepts but are not real websites.
 */
export function isPlausibleWebHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  if (host.startsWith("[") && host.endsWith("]")) return true; // IPv6 literal
  return host.includes(".");
}
