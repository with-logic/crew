/**
 * Error rendering helpers for tap-reference resolution (§8.3, §13).
 */

import { CrewError } from "../../core/errors.ts";
import { shellQuote } from "../../util/format.ts";
import { safePath } from "../../util/redact.ts";
import type { NameCandidate } from "../attribute-bare-name.ts";
import { withTapAuthFailures } from "./diagnostics.ts";
import { formatCandidate } from "./format.ts";

/** Convert a resolver kind hint into its CLI flag spelling. */
export function flagFor(k: "tap" | "namespace" | "skill"): string {
  if (k === "tap") return "tap";
  if (k === "namespace") return "bundle";
  return "skill";
}

/**
 * `invalid_ref` for a two-segment reference that names neither a tap
 * nor a namespace (§8.5 "Two-segment misses"). The shape is also how
 * people write a GitHub repo, so the remedy points at `@first/second`.
 *
 * `ref` carries the user's `@tail` through to the suggestion: dropping
 * it would advise a command that installs a different revision than the
 * one they asked for. If authentication blocked any tap or namespace
 * lookup, explain how to restore access instead of suggesting another repo.
 */
export function twoSegmentMissError(
  first: string,
  second: string,
  ref: string | null,
  failures: ReadonlyMap<string, unknown>,
): CrewError {
  const tail = ref === null ? "" : `@${ref}`;
  const details = { first, second, ...(ref === null ? {} : { ref }) };
  const label = `${first}/${second}${tail}`;
  const suggestion = shellQuote(`@${label}`);
  const miss = new CrewError(
    "invalid_ref",
    `\`${label}\` does not match any configured tap or namespace.\nNo tap or namespace named \`${first}\` has a skill named \`${second}\`.`,
    details,
    `If you meant the GitHub repository ${first}/${second}, use \`${suggestion}\` instead. Otherwise run \`crew search ${second}\` to look for matching skills, or \`crew tap list\` to see your taps.`,
  );
  return withTapAuthFailures(miss, label, failures);
}

/** Build the shared ambiguity error for tap, namespace, and skill collisions. */
export function ambiguityError(
  name: string,
  candidates: readonly NameCandidate[],
  reason?: string,
): CrewError {
  const safeName = safePath(name);
  const lines: string[] = [];
  lines.push(
    reason === undefined
      ? `\`${safeName}\` is ambiguous across taps, skills, and namespaces`
      : safePath(reason),
  );
  lines.push("");
  lines.push("  Rerun with one of:");
  lines.push("");
  for (const c of candidates) {
    lines.push(`    ${formatCandidate(c, name)}`);
  }
  lines.push("");
  const detail = candidates.map((c) => formatCandidate(c, name));
  return new CrewError(
    "ambiguous_reference",
    lines.join("\n"),
    { name, candidates: detail },
    undefined,
    true,
  );
}
