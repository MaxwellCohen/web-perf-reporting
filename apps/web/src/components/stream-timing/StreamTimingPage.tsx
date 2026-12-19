"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { analyze } from "@/lib/stream-timing/analyze";
import { normalizeStreamFormUrl } from "@/lib/stream-timing/streamFormUrl";
import { readStreamHash, streamPrefillUrl } from "@/lib/stream-timing/streamHash";
import type { StreamMeasurement } from "@/lib/stream-timing/types";
import { CompareTable } from "./CompareTable";
import { StreamResult } from "./StreamResult";

function shellQuote(value: string): string {
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;
}

const subscribeHash = (onStoreChange: () => void) => {
  window.addEventListener("hashchange", onStoreChange);
  window.addEventListener("popstate", onStoreChange);
  return () => {
    window.removeEventListener("hashchange", onStoreChange);
    window.removeEventListener("popstate", onStoreChange);
  };
};

// "\n" cannot appear in a serialized hash or search, so it is a safe separator.
const getHashSnapshot = () => `${window.location.hash}\n${window.location.search}`;
const getServerHashSnapshot = () => "\n";

export default function StreamTimingPage() {
  // Read location via the store so hydration uses the server snapshot (no mismatch).
  // pushState does not emit popstate/hashchange; bumping state re-renders, which re-reads the snapshot.
  const locationKey = useSyncExternalStore(subscribeHash, getHashSnapshot, getServerHashSnapshot);
  const [, setHistoryEpoch] = useState(0);
  const bumpHistory = () => setHistoryEpoch((n) => n + 1);
  const splitAt = locationKey.indexOf("\n");
  const hash = locationKey.slice(0, splitAt);
  const search = locationKey.slice(splitAt + 1);
  const fromHash = useMemo(() => readStreamHash(hash), [hash]);
  const prefillUrl = streamPrefillUrl(search, hash);

  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [url2Draft, setUrl2Draft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [cmdCopied, setCmdCopied] = useState(false);
  const [runResult, setRunResult] = useState<{
    hash: string;
    measurement: StreamMeasurement;
    measurement2: StreamMeasurement | null;
  } | null>(null);

  const inflight = useRef<AbortController | null>(null);
  const pushed = useRef(false);
  const prevHash = useRef(hash);

  // A live run only applies while its own share hash is showing, so a fresh measure is not
  // labeled "from a link" and navigating to another share link shows that link's data.
  const live = runResult && runResult.hash === hash ? runResult : null;
  const measurement = live?.measurement ?? fromHash?.a ?? null;
  const measurement2 = live ? live.measurement2 : (fromHash?.b ?? null);
  const fromLink = Boolean(fromHash) && !live;
  const url = urlDraft ?? measurement?.url ?? prefillUrl;
  const url2 = url2Draft ?? measurement2?.url ?? "";

  const goBack = () => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
      return;
    }
    window.history.pushState(null, "", window.location.pathname);
    bumpHistory();
    setUrlDraft(null);
    setUrl2Draft(null);
    setError("");
  };

  const run = useCallback(async (target: string, compareTarget?: string) => {
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    setLoading(true);
    setError("");
    try {
      const query = `url=${encodeURIComponent(target)}${compareTarget ? `&compare=${encodeURIComponent(compareTarget)}` : ""}`;
      const res = await fetch(`/api/agent/stream?${query}`, { signal: controller.signal });
      const raw = await res.text();
      let body: {
        error?: string;
        measurement?: StreamMeasurement;
        a?: { measurement: StreamMeasurement };
        b?: { measurement: StreamMeasurement };
        shareUrl?: string;
      } = {};
      try {
        body = JSON.parse(raw);
      } catch {
        // Non-JSON error page from the platform (429/502/timeout).
      }
      const first = body.measurement ?? body.a?.measurement;
      if (!res.ok || !first || !body.shareUrl) {
        throw new Error(body.error ?? `Measurement failed (HTTP ${res.status})`);
      }
      // push (not replace) so the browser Back button returns to the previous view
      window.history.pushState(null, "", body.shareUrl.replace(/^https?:\/\/[^/]+/, ""));
      pushed.current = true;
      prevHash.current = window.location.hash;
      setRunResult({
        hash: window.location.hash,
        measurement: first,
        measurement2: body.b?.measurement ?? null,
      });
      setUrlDraft(first.url);
      setUrl2Draft(body.b?.measurement.url ?? "");
      setCopied(false);
      bumpHistory();
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : "Measurement failed");
    } finally {
      if (inflight.current === controller) {
        inflight.current = null;
        setLoading(false);
      }
    }
  }, []);

  // Hash navigation (back/forward, pasted link) supersedes a run in flight. Abort only:
  // run()'s finally still owns inflight/loading cleanup. Leaving our pushed entry resets Back.
  useEffect(() => {
    if (prevHash.current === hash) return;
    prevHash.current = hash;
    inflight.current?.abort();
    pushed.current = false;
  }, [hash]);

  const a = measurement ? analyze(measurement) : null;
  const b = measurement2 ? analyze(measurement2) : null;
  const axisEnd =
    a && b
      ? Math.max(a.lastByteMs, b.lastByteMs, measurement?.totalMs ?? 0, measurement2?.totalMs ?? 0)
      : undefined;
  const primaryUrl = normalizeStreamFormUrl(url) ?? (url.trim() || "http://localhost:3000");
  const compareUrl = normalizeStreamFormUrl(url2);
  const runCommand = `npx -y @maxwellcohen/web-perf-report stream ${shellQuote(primaryUrl)}${compareUrl ? ` ${shellQuote(compareUrl)}` : ""}`;

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 p-4">
      <h1 className="text-xl font-semibold">Streaming timing</h1>
      <p className="text-sm text-muted-foreground">
        Measures when each HTML chunk arrives. Late stream-in chunks from React, Solid, Preact,
        SvelteKit, React Router, Marko, Hono, Remix, and native HTML{" "}
        <code>&lt;template for&gt;</code> out-of-order streaming are marked Streamed. Qwik, Vue,
        Astro, and Angular stream in order, so their gaps show without that label.
      </p>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const target = normalizeStreamFormUrl(url);
          if (!target) {
            setError(url.trim() ? "Enter a valid URL" : "Enter a URL to measure");
            return;
          }
          const compareRaw = url2.trim();
          const compare = compareRaw ? normalizeStreamFormUrl(url2) : undefined;
          if (compareRaw && !compare) {
            setError("Enter a valid compare URL");
            return;
          }
          setUrlDraft(target);
          if (compare) setUrl2Draft(compare);
          void run(target, compare ?? undefined);
        }}
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
            placeholder="https://example.com"
            aria-label="URL to measure"
            inputMode="url"
            autoComplete="url"
            value={url}
            onChange={(e) => {
              setUrlDraft(e.target.value);
              setCmdCopied(false);
            }}
          />
          <button
            type="submit"
            className="rounded-md border px-4 py-2 text-sm font-medium"
            disabled={loading}
          >
            {loading ? "Measuring…" : url2.trim() ? "Compare" : "Measure"}
          </button>
        </div>
        <input
          className="min-w-0 rounded-md border bg-background px-3 py-2 text-sm"
          placeholder="Compare with another URL (optional)"
          aria-label="URL to compare against"
          inputMode="url"
          autoComplete="url"
          value={url2}
          onChange={(e) => {
            setUrl2Draft(e.target.value);
            setCmdCopied(false);
          }}
        />
      </form>
      {error ? (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">
          Or run it from your terminal with the CLI (needed for localhost). The URL(s) above are
          added to the end; edit them to change the page.
        </p>
        <div className="flex items-center gap-2">
          <code className="flex-1 overflow-x-auto whitespace-nowrap rounded-md border bg-muted px-3 py-2 text-xs">
            {runCommand}
          </code>
          <button
            type="button"
            className="rounded-md border px-3 py-1 text-xs"
            onClick={() => {
              void navigator.clipboard
                .writeText(runCommand)
                .then(() => setCmdCopied(true))
                .catch(() => setError("Could not copy; select the command and copy it manually."));
            }}
          >
            {cmdCopied ? "Copied" : "Copy command"}
          </button>
        </div>
      </div>
      {measurement && a && (
        <>
          {fromLink && (
            <p className="text-xs text-muted-foreground">
              Snapshot from a link: timings are as recorded by whoever created it, not verified by
              this site.
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            <button type="button" className="rounded-md border px-3 py-1 text-xs" onClick={goBack}>
              ← Back
            </button>
            <p className="truncate text-sm text-muted-foreground">
              {measurement2 ? "Comparison" : (measurement.finalUrl ?? measurement.url)}
              {fromLink ? "" : ` · measured from ${measurement.measuredFrom}`}
            </p>
            <button
              type="button"
              className="rounded-md border px-3 py-1 text-xs"
              onClick={() => {
                void navigator.clipboard
                  .writeText(window.location.href)
                  .then(() => setCopied(true))
                  .catch(() => setError("Could not copy; copy the address bar URL instead."));
              }}
            >
              {copied ? "Copied" : "Copy share link"}
            </button>
          </div>
          {b && measurement2 ? (
            <>
              <CompareTable a={a} b={b} />
              <StreamResult label="A" measurement={measurement} analysis={a} axisEnd={axisEnd} />
              <StreamResult label="B" measurement={measurement2} analysis={b} axisEnd={axisEnd} />
            </>
          ) : (
            <StreamResult measurement={measurement} analysis={a} />
          )}
        </>
      )}
    </main>
  );
}
