import { handleAgentCruxGet, handleAgentCruxPost } from "@/lib/agent/agentCruxHandler";

// Worker lookups are capped at 12 s inside the handler.
export const maxDuration = 20;

/** GET ?url=https://example.com[&trend=0&format=md|json]: real-user (CrUX) p75s and trend. */
export function GET(request: Request) {
  return handleAgentCruxGet(request);
}

/** POST {url, trend?} */
export function POST(request: Request) {
  return handleAgentCruxPost(request);
}
