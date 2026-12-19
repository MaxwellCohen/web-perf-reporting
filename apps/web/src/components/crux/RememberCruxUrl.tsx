"use client";

import { rememberRecentCruxUrl } from "@/lib/crux/recentCruxUrls";
import { useEffect } from "react";

/** Persist a looked-up CrUX URL for the empty-state recent list. */
export function RememberCruxUrl({ url }: { url: string }) {
  useEffect(() => {
    rememberRecentCruxUrl(url);
  }, [url]);
  return null;
}
