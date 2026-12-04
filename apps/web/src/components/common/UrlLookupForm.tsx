"use client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useId } from "react";

export const UrlLookupForm = () => {
  const id = useId();
  const inputId = `url-${id}`;
  const hintId = `url-hint-${id}`;
  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    // Dynamic import keeps posthog-js out of the initial client bundle.
    // Analytics is fire-and-forget; failures must not break form submit.
    const searchValue = (e.target as HTMLFormElement & { url?: { value?: string } })?.url?.value;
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
    </div>
  );
};
