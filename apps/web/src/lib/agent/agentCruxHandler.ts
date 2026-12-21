import { isIP } from "node:net";
import { buildCruxBrief, renderCruxBriefMarkdown, type CruxSlotInput } from "@/lib/agent/agentCrux";
import { acquire, clientKey } from "@/lib/stream-timing/rateLimit";

const USAGE = "GET ?url=https://example.com[&trend=0&format=md|json]. See /llms.txt.";
const MAX_URL_LENGTH = 2048;
const MAX_BODY_BYTES = 10_000;
/** Whole-request budget for the worker lookups; the route's maxDuration leaves headroom above it. */
const BUDGET_MS = 12_000;
const POLL_MS = 1_000;

type CruxKind = "current" | "history";
/** `kind` is the older API shape: `kind=current` means no trend, `kind=history` means trend. */
type AgentCruxInput = { url?: unknown; trend?: unknown; kind?: unknown };

class CruxBackendError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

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

/** The trimmed URL when it is a public-looking http(s) URL; otherwise the reason it is not. */
function checkUrl(input: unknown): { url: string } | { reason: string } {
  if (typeof input !== "string" || !input.trim()) return { reason: `Missing url. ${USAGE}` };
  const url = input.trim();
  if (url.length > MAX_URL_LENGTH)
    return { reason: `url is longer than ${MAX_URL_LENGTH} characters.` };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { reason: `Invalid url: ${url.slice(0, 200)}` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { reason: "Only http(s) URLs have CrUX data." };
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (!host.includes(".") || isIP(host) || /\.(local|localhost|internal|test)$/i.test(host)) {
    return {
      reason:
        "CrUX only has data for public sites, not localhost or IP addresses. Use the production URL.",
    };
  }
  return { url };
}

async function callWorker(url: string, init: RequestInit | undefined, deadline: number) {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
    });
  } catch (e) {
    const reason =
      e instanceof Error && e.name === "TimeoutError"
        ? "timed out"
        : e instanceof Error
          ? e.message
          : String(e);
    throw new CruxBackendError(`Could not reach the CrUX backend: ${reason}`, 502);
  }
  if (!response.ok) throw new CruxBackendError(`CrUX backend returned ${response.status}`, 502);
  const job = (await response.json().catch(() => null)) as {
    jobId?: unknown;
    slots?: unknown;
  } | null;
  if (!job || typeof job.jobId !== "string" || !Array.isArray(job.slots)) {
    throw new CruxBackendError("CrUX backend returned an unexpected response", 502);
  }
  return { jobId: job.jobId, slots: job.slots as CruxSlotInput[] };
}

/** Start a worker CrUX job and poll it until no slot is pending or the budget runs out. */
async function runJob(kind: CruxKind, pageUrl: string, deadline: number): Promise<CruxSlotInput[]> {
  const origin = process.env.WORKER_URL;
  if (!origin) throw new CruxBackendError("The CrUX backend is not configured.", 500);
  const endpoint = new URL(`/crux/${kind}`, origin);
  let job = await callWorker(
    endpoint.toString(),
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": process.env.WORKER_API_KEY ?? "",
      },
      body: JSON.stringify({ url: pageUrl }),
    },
    deadline,
  );
  endpoint.searchParams.set("jobId", job.jobId);
  while (job.slots.some((slot) => slot.status === "pending") && deadline - Date.now() > POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    try {
      job = await callWorker(endpoint.toString(), undefined, deadline);
    } catch {
      // Keep the last snapshot; its pending slots are reported as not available.
      break;
    }
  }
  return job.slots;
}

const isOff = (value: unknown) => [false, 0, "0", "false", "off", "no"].includes(value as string);

async function handleAgentCrux(request: Request, input: AgentCruxInput): Promise<Response> {
  const md = wantsMarkdown(request);
  const checked = checkUrl(input.url);
  // Invalid URLs are rejected before they spend rate-limit budget.
  if ("reason" in checked) return fail(md, 400, checked.reason);
  const slot = acquire(clientKey(request), { concurrent: false });
  if ("reason" in slot) return fail(md, 429, slot.reason);

  const deadline = Date.now() + BUDGET_MS;
  const wantTrend = !isOff(input.trend ?? (input.kind === "current" ? false : undefined));
  const [current, history] = await Promise.allSettled([
    runJob("current", checked.url, deadline),
    wantTrend ? runJob("history", checked.url, deadline) : Promise.resolve(null),
  ]);
  if (current.status === "rejected") {
    const e = current.reason;
    return e instanceof CruxBackendError
      ? fail(md, e.status, e.message)
      : fail(md, 502, e instanceof Error ? e.message : "CrUX lookup failed");
  }
  const notes: string[] = [];
  if (history.status === "rejected") {
    const reason = history.reason instanceof Error ? history.reason.message : "lookup failed";
    notes.push(`Trend not available: ${reason}.`);
  }
  const brief = buildCruxBrief({
    url: checked.url,
    current: current.value,
    history: history.status === "fulfilled" ? history.value : null,
    notes,
  });
  return md
    ? new Response(renderCruxBriefMarkdown(brief), {
        headers: { "content-type": "text/markdown; charset=utf-8" },
      })
    : Response.json(brief);
}

/** GET ?url=https://example.com[&trend=0&format=md|json] */
export function handleAgentCruxGet(request: Request): Promise<Response> {
  const p = new URL(request.url).searchParams;
  return handleAgentCrux(request, {
    url: p.get("url") ?? undefined,
    trend: p.get("trend") ?? undefined,
    kind: p.get("kind") ?? undefined,
  });
}

/** POST {url, trend?} */
export async function handleAgentCruxPost(request: Request): Promise<Response> {
  const text = (await request.text()).slice(0, MAX_BODY_BYTES + 1);
  let body: AgentCruxInput | null = null;
  try {
    if (text.length <= MAX_BODY_BYTES) body = JSON.parse(text);
  } catch {
    // handled below
  }
  if (!body || typeof body !== "object") {
    return fail(wantsMarkdown(request), 400, "Body must be JSON: {url, trend?}");
  }
  return handleAgentCrux(request, body);
}
