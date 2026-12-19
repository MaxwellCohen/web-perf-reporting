"use client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  readRecentCruxUrls,
  rememberRecentCruxUrl,
  subscribeRecentCruxUrls,
} from "@/lib/crux/recentCruxUrls";
import { updateURl } from "@/lib/utils";
import Link from "next/link";
import { useId, useSyncExternalStore } from "react";

const EMPTY_RECENT: string[] = [];
const emptyRecent = () => EMPTY_RECENT;

export const UrlLookupForm = () => {
  const id = useId();
  const inputId = `url-${id}`;
  const hintId = `url-hint-${id}`;
  const recent = useSyncExternalStore(subscribeRecentCruxUrls, readRecentCruxUrls, emptyRecent);

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    const searchValue = (e.target as HTMLFormElement & { url?: { value?: string } })?.url?.value;
    const normalized = updateURl(searchValue);
    if (normalized) rememberRecentCruxUrl(normalized);
    // Dynamic import keeps posthog-js out of the initial client bundle.
    void import("posthog-js").then(({ default: posthog }) => {
      posthog.capture("Search for URL", {
        search_value: searchValue,
      });
    });
  };

  return (
    <div className="mx-auto flex w-full max-w-[80ch] flex-col gap-3 px-4 sm:px-0">
      <label htmlFor={inputId} className="w-full text-sm font-medium">
        URL
      </label>
      <p id={hintId} className="text-muted-foreground -mt-1 text-sm">
        Paste a full URL or a bare domain like example.com.
      </p>
      <form
        className="flex w-full flex-col gap-3 sm:flex-row sm:items-stretch"
        method="GET"
        onSubmit={handleSubmit}
      >
        <Input
          id={inputId}
          className="min-w-0 flex-1"
          type="text"
          inputMode="url"
          autoComplete="url"
          name="url"
          required
          aria-describedby={hintId}
          placeholder="https://example.com"
        />
        <Button type="submit" className="sm:w-auto">
          Look up
        </Button>
      </form>
      {recent.length ? (
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">Recent</p>
          <ul className="flex flex-wrap gap-2" aria-label="Recent CrUX lookups">
            {recent.map((url) => (
              <li key={url}>
                <Link
                  href={`?url=${encodeURIComponent(url)}`}
                  className="hover:bg-muted inline-flex max-w-full truncate rounded-md border px-2 py-1 text-xs no-underline"
                  onClick={() => rememberRecentCruxUrl(url)}
                >
                  {url.replace(/^https?:\/\//, "")}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
};
