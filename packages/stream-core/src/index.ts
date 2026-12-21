export type StreamChunk = {
  /** Arrival time in ms since the request started (first byte of this chunk, or of a merged burst). */
  t: number;
  /** Arrival of the last byte of a merged burst; absent for a single read. */
  end?: number;
  bytes: number;
  /** First characters of the chunk; kept only for notable chunks. */
  preview?: string;
  /** Looks like a late streamed-in boundary (framework completion script or swapped-in fragment). */
  late?: boolean;
  /** Framework whose stream-in marker made this chunk late (web only; the CLI leaves it unset). */
  framework?: LateFramework;
};

export const GAP_THRESHOLD_MS = 100;
export const COALESCE_MS = 5;
export const PREVIEW_CHARS = 80;

/**
 * Completion markers for late streamed-in content, by framework. Shell placeholders are not late:
 * React `<template id="B:n">`, Solid `<template id="pl-n">`, Preact `<!-- $s:n -->`,
 * Hono `<template id="H:n">`, Marko 6 `<t hidden>` (no id attribute).
 *
 * Qwik, Vue/Nuxt, Astro and Angular stream in document order, so they have no late markers:
 * their gaps still show, just without the Streamed label.
 *
 * "Native HTML" is generic out-of-order streaming with `<template for="target">` (the declarative
 * partial updates proposal, also usable by hand-rolled servers). A framework marker in the same
 * read takes precedence, so it is listed last and only labels chunks no framework claims.
 */
export const LATE_MARKERS = [
  // `$RC(`/`$RS(`/`$RX(`/`$RB(` completion scripts and hidden `S:` segments.
  ["React", String.raw`\$R[CSXB]\(|<div hidden id="S:`],
  // Solid 1.x/2.x `$df(` / `$dfl(` / `$dflj(` / `$dfj(` / `$dfs(` / `$dfc(`.
  ["Solid", String.raw`\$df(?:lj|[jlsc])?\(`],
  ["Preact", String.raw`\$PRS\(|<preact-island`],
  ["SvelteKit", String.raw`__sveltekit_[A-Za-z0-9]{1,24}\.resolve\(`],
  // Also Remix 2.
  ["React Router", String.raw`streamController\.enqueue\(`],
  // Marko 6 reorder blocks: `<t hidden M_=n>`.
  ["Marko", String.raw`<t hidden [\w$]+=`],
  ["Hono", String.raw`<template data-hono-target=`],
  // Remix 3 frames.
  ["Remix", String.raw`<!--rmx:template-end-->`],
  // `<template for="x">`, optionally after other attributes (`<template id="p" for="x">`); not `data-for=`.
  ["Native HTML", String.raw`<template(?:\s[^>]{0,40})?\sfor=`],
] as const satisfies readonly (readonly [string, string])[];

export type LateFramework = (typeof LATE_MARKERS)[number][0];
export const LATE_FRAMEWORKS: readonly LateFramework[] = LATE_MARKERS.map(([name]) => name);

export const LATE_MARKER_SOURCE = LATE_MARKERS.map(([, src]) => src).join("|");
/** Longest marker (`<template` + up to 41 attribute chars + ` for=`, 55 chars) minus one: the most of it that can sit in an earlier read. */
export const LATE_TAIL_CHARS = 54;

/** Generic marker that only labels a read when no framework marker ends in it. */
export const GENERIC_LATE_FRAMEWORK = "Native HTML";

/** Framework whose marker ends inside `text`; a marker fully inside `previousTail` was already counted. */
export function lateFramework(text: string, previousTail = ""): LateFramework | undefined {
  const re = new RegExp(LATE_MARKER_SOURCE, "g");
  const all = previousTail + text;
  let generic: LateFramework | undefined;
  for (let m = re.exec(all); m; m = re.exec(all)) {
    if (m.index + m[0].length <= previousTail.length) continue;
    const hit = m[0];
    const name = LATE_MARKERS.find(([, src]) => new RegExp(`^(?:${src})$`).test(hit))?.[0];
    if (name !== GENERIC_LATE_FRAMEWORK) return name;
    generic = name;
  }
  return generic;
}

/** True if a marker ends inside `text`; a marker fully inside `previousTail` was already counted. */
export function isLateChunk(text: string, previousTail = ""): boolean {
  return lateFramework(text, previousTail) !== undefined;
}

/** Add a chunk, merging it into the previous one when it arrives within COALESCE_MS. */
export function appendChunk(chunks: StreamChunk[], c: StreamChunk, cutoff = COALESCE_MS - 0.001): void {
  const head = chunks[chunks.length - 1];
  if (head && c.t - (head.end ?? head.t) <= cutoff) {
    head.bytes += c.bytes;
    head.end = Math.max(head.end ?? head.t, c.end ?? c.t);
    // A late (streamed-in) chunk's content wins the preview so the gap hint points at the right content.
    if (c.late && !head.late && c.preview) head.preview = c.preview;
    // An empty preview (a whitespace-only read) counts as none.
    else head.preview ||= c.preview;
    head.late = head.late || c.late;
    head.framework ??= c.framework;
  } else {
    chunks.push({ ...c });
  }
}

export function makePreview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, PREVIEW_CHARS);
}
