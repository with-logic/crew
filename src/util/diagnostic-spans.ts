/** Monotonic unstructured diagnostic boundaries; ambiguous credential suffixes fail closed (§5.2, §13). */

import { isControlCharacterCode } from "./control-characters.ts";
import { firstMalformedHttpStart } from "./malformed-http/index.ts";

interface SchemeSpan {
  readonly start: number;
  readonly authorityStart: number;
}

/** Keys are parsed once; no delimiter in a credential value can release its suffix (§13). */
function firstUndisplayableQueryValueStart(
  text: string,
  displayableParams: ReadonlySet<string>,
): number | undefined {
  let keyStart = -1;
  let readingKey = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ((ch === "?" && !readingKey) || (ch === "&" && keyStart >= 0)) {
      keyStart = i + 1;
      readingKey = true;
    } else if (ch === "=" && readingKey) {
      // URLSearchParams strips one leading '?'; supply our own so the raw key survives (§13).
      const key = new URLSearchParams(`?${text.slice(keyStart, i)}=`).keys().next().value!;
      if (!displayableParams.has(key.toLowerCase())) return i + 1;
      readingKey = false;
    }
  }
  return undefined;
}

/**
 * A Git diagnostic can quote a URL containing an apostrophe or a query.
 * Check the entire token for a fragment before parsing punctuation. A
 * rejected shorthand can also appear verbatim, before URL expansion.
 */
function firstUrlFragment(text: string): number {
  if (!text.includes("#")) return Number.POSITIVE_INFINITY;
  for (const token of text.matchAll(/\S+/g)) {
    const at = token[0].indexOf("#");
    if (at < 1) continue;
    const prefix = token[0].slice(0, at);
    if (
      prefix.includes("://") ||
      /(?:^|[`'"(<])(?:@|gh:|gl:|bb:|(?:[a-z0-9-]+\.)+[a-z0-9-]+(?::\d+)?\/)/i.test(prefix)
    )
      return token.index + at;
  }
  return Number.POSITIVE_INFINITY;
}

function schemeSpans(text: string): SchemeSpan[] {
  const spans: SchemeSpan[] = [];
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (/[a-z0-9+.-]/i.test(ch)) {
      if (start < 0 && /[a-z]/i.test(ch)) start = i;
      continue;
    }
    if (start >= 0 && text.startsWith("://", i)) {
      spans.push({ start, authorityStart: i + 3 });
      i += 2;
    }
    start = -1;
  }
  return spans;
}

/**
 * Render URL spans with bounded monotonic scans and disjoint output slices (§13).
 * An undisplayable query value suppresses the remaining diagnostic, starting at that value.
 * A malformed HTTP(S) opener suppresses the diagnostic from that opener, even without ://.
 * Adjacent :// openers in one space-delimited token suppress the suffix from the first URL.
 * A renderUrl result of "***" is a truncation sentinel: suppress that URL and everything after it.
 */
export function redactDiagnostic(
  text: string,
  renderUrl: (value: string) => string,
  displayableParams: ReadonlySet<string>,
): string {
  const queryStart =
    firstUndisplayableQueryValueStart(text, displayableParams) ?? Number.POSITIVE_INFINITY;
  const httpStart = firstMalformedHttpStart(text) ?? Number.POSITIVE_INFINITY;
  const redactionStart = Math.min(queryStart, httpStart, firstUrlFragment(text));
  const visible = text.slice(0, redactionStart);
  // Original authority context prevents clipping from turning hidden userinfo into a host (§13).
  const spans = schemeSpans(text);
  const parts: string[] = [];
  let cursor = 0;
  for (let index = 0; index < spans.length; index++) {
    const span = spans[index]!;
    if (span.start >= redactionStart) break;
    let authorityEnd = span.authorityStart;
    while (authorityEnd < text.length && !"/?#".includes(text[authorityEnd]!)) {
      // Backslashes include CrewError-escaped controls and WHATWG slash normalization (§13).
      const ch = text[authorityEnd]!;
      const code = ch.charCodeAt(0);
      const ambiguous = /[\s'"<>`\\]/.test(ch) || isControlCharacterCode(code);
      if (ambiguous) return `${parts.join("")}${visible.slice(cursor, span.start)}***`;
      authorityEnd++;
    }
    if (authorityEnd > visible.length)
      return `${parts.join("")}${visible.slice(cursor, span.start)}***`;
    let tokenEnd = authorityEnd;
    while (tokenEnd < visible.length && visible[tokenEnd] !== " ") tokenEnd++;
    const next = spans[index + 1];
    if (next !== undefined && next.start < tokenEnd)
      return `${parts.join("")}${visible.slice(cursor, span.start)}***`;
    let bodyEnd = authorityEnd;
    while (bodyEnd < tokenEnd && !/[\s'"<>`?#]/.test(visible[bodyEnd]!)) bodyEnd++;
    let trimmedEnd = bodyEnd;
    if (visible[authorityEnd] === "/") {
      while (trimmedEnd > authorityEnd && /['"<>`.,;:)\]]/.test(visible[trimmedEnd - 1]!))
        trimmedEnd--;
    }
    const rendered = renderUrl(visible.slice(span.start, trimmedEnd));
    if (rendered === "***") return `${parts.join("")}${visible.slice(cursor, span.start)}***`;
    parts.push(visible.slice(cursor, span.start), rendered, visible.slice(trimmedEnd, bodyEnd));
    cursor = bodyEnd;
  }
  parts.push(visible.slice(cursor), redactionStart === Number.POSITIVE_INFINITY ? "" : "***");
  return parts.join("");
}
