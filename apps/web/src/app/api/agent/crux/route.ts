import { fetchCruxAgentJob, normalizeCruxAgentUrl } from "@/lib/crux/fetchCruxAgentJob";
import { renderCruxAgentJson, renderCruxAgentMarkdown } from "@/lib/crux/renderCruxAgentReport";
import { acquire, clientKey } from "@/lib/stream-timing/rateLimit";

export const maxDuration = 120;

function wantsMarkdown(request: Request): boolean {
  const format = new URL(request.url).searchParams.get("format")?.toLowerCase();
  if (format === "md" || format === "markdown") return true;
  if (format === "json") return false;
  return (request.headers.get("accept") ?? "").includes("text/markdown");
}

function fail(md: boolean, status: number, message: string) {
  return md
    ? new Response(`Error: ${message}`, {
        status,
        headers: { "content-type": "text/markdown; charset=utf-8" },
      })
    : Response.json({ error: message }, { status });
}

type Input = { url?: unknown; kind?: unknown };

async function run(request: Request, input: Input) {
  const md = wantsMarkdown(request);
  if (typeof input.url !== "string" || !input.url.trim()) {
    return fail(md, 400, "Missing url parameter. See /llms.txt.");
  }
  let pageUrl: string;
  try {
    pageUrl = normalizeCruxAgentUrl(input.url);
  } catch (e) {
    return fail(md, 400, e instanceof Error ? e.message : "Invalid URL");
  }
  const kindRaw = typeof input.kind === "string" ? input.kind.toLowerCase() : "current";
  if (kindRaw !== "current" && kindRaw !== "history") {
    return fail(md, 400, "kind must be current or history");
  }
  const slot = acquire(clientKey(request), { concurrent: false });
  if ("reason" in slot) return fail(md, 429, slot.reason);
  try {
    const job = await fetchCruxAgentJob(kindRaw, pageUrl);
    if (md) {
      return new Response(renderCruxAgentMarkdown(job), {
        headers: { "content-type": "text/markdown; charset=utf-8" },
      });
    }
    return Response.json(renderCruxAgentJson(job));
  } catch (e) {
    return fail(md, 502, e instanceof Error ? e.message : "CrUX lookup failed");
  } finally {
    slot.release();
  }
}

/** GET ?url=https://example.com[&kind=current|history&format=md|json] */
export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  return run(request, {
    url: params.get("url") ?? undefined,
    kind: params.get("kind") ?? undefined,
  });
}

/** POST {url, kind?} */
export async function POST(request: Request) {
  const text = await request.text();
  let body: Input | null = null;
  try {
    body = JSON.parse(text) as Input;
  } catch {
    // handled below
  }
  if (!body || typeof body !== "object") {
    return fail(wantsMarkdown(request), 400, "Body must be JSON: {url, kind?}");
  }
  return run(request, body);
}
