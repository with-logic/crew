/**
 * Tap refresh: fetch upstream into each configured git-kind tap and
 * fast-forward its working tree. Path-kind taps have no upstream and
 * are silently skipped.
 *
 * Used by two commands:
 *   - `crew update` runs it at the top of the run (§10.1 step 1) so
 *     the per-skill update loop and tap re-expansion see latest
 *     upstream state.
 *   - `crew tap update [<name>]` runs it as the explicit "refresh
 *     taps, don't touch installed skills" operation.
 *
 * Per-tap failures are isolated into the returned `TapRefreshRow[]` so
 * callers can report them individually rather than aborting for one
 * offline tap.
 */

import { CrewError } from "../../core/errors.ts";
import { tapClonePath } from "../../core/repo-path.ts";
import { canonicalRepoUrl } from "../../core/repo-url.ts";
import type { TapConfig } from "../../core/types.ts";
import { ensureRepo } from "../../git/repo/index.ts";
import { displayText, displayUrl } from "../../refs/display-url.ts";
import type { GitDiscoveryState } from "../../sources/discovery.ts";
import { migrateTapClone } from "../../sources/migrate-clones.ts";
import { explicitRemedy } from "../../util/error-remedy.ts";
import { progress } from "../../util/progress.ts";
import { safeUrl, sanitizeLine } from "../../util/redact.ts";

/** Fields every refresh row carries, whatever its outcome. */
interface TapRefreshBase {
  readonly name: string;
  readonly url: string;
}

/**
 * One tap's refresh outcome. A discriminated union rather than optional
 * fields: only `skipped` has a `reason` and only `failed` has an
 * `error`, so a row can't claim both or neither.
 *
 * `pending` is the `--dry-run` outcome: would be fetched, wasn't.
 */
export type TapRefreshRow =
  | (TapRefreshBase & { readonly kind: "refreshed" })
  | (TapRefreshBase & { readonly kind: "pending" })
  | (TapRefreshBase & { readonly kind: "skipped"; readonly reason: string })
  | (TapRefreshBase & {
      readonly kind: "failed";
      readonly error: { readonly code: string; readonly message: string; readonly remedy?: string };
    });

function skippedPathRow(tap: TapConfig): TapRefreshRow {
  return { name: tap.name, url: "", kind: "skipped", reason: "path tap (no upstream to fetch)" };
}

type RefreshFailure = Extract<TapRefreshRow, { kind: "failed" }>["error"];

/** Both Git and local filesystem operations can fail during refresh. */
function refreshFailure(err: unknown): RefreshFailure {
  return {
    code:
      err instanceof Error && "code" in err && typeof err.code === "string"
        ? err.code
        : "source_unreachable",
    message: sanitizeLine(displayText(err instanceof Error ? err.message : String(err))),
    ...(err instanceof CrewError ? explicitRemedy(err) : {}),
  };
}

/**
 * One result for the initial refresh and every alias of the same repo.
 */
function refreshRow(tap: TapConfig, failure: RefreshFailure | null): TapRefreshRow {
  if (failure === null) return { name: tap.name, url: displayUrl(tap.url), kind: "refreshed" };
  return {
    name: tap.name,
    url: displayUrl(tap.url),
    kind: "failed",
    error: failure,
  };
}

/** The `--dry-run` twin of `refreshTaps`: same rows, no network (§16.3). */
export function planRefresh(taps: readonly TapConfig[]): TapRefreshRow[] {
  const rows: TapRefreshRow[] = [];
  for (const tap of taps) {
    if (tap.kind === "path") {
      rows.push(skippedPathRow(tap));
      continue;
    }
    rows.push({ name: tap.name, url: displayUrl(tap.url), kind: "pending" });
  }
  return rows;
}

/**
 * Fetch + fast-forward each git tap; skip path taps; never throws
 * per-tap.
 *
 * Taps sharing a repository share a clone (§6), so a repo is fetched at
 * most once per run — the second tap on the same URL reports the first
 * fetch's outcome instead of hitting the network again.
 */
export function refreshTaps(
  taps: readonly TapConfig[],
  home: string,
  discovery?: GitDiscoveryState,
): TapRefreshRow[] {
  const rows: TapRefreshRow[] = [];
  const fetched = new Map<string, RefreshFailure | null>();
  for (const tap of taps) {
    if (tap.kind === "path") {
      rows.push(skippedPathRow(tap));
      continue;
    }
    const repoKey = canonicalRepoUrl(tap.url);
    let fetchStarted = false;
    try {
      migrateTapClone(tap, home);
      const previous = fetched.get(repoKey);
      if (previous !== undefined) {
        rows.push(refreshRow(tap, previous));
        continue;
      }
      progress(`refreshing tap ${tap.name} from ${safeUrl(tap.url)}`);
      fetchStarted = true;
      ensureRepo(tap.url, tapClonePath(tap, home), discovery);
      fetched.set(repoKey, null);
      rows.push(refreshRow(tap, null));
    } catch (err) {
      // A migration failure belongs to this alias, not the shared repository (§6).
      const failure = refreshFailure(err);
      if (fetchStarted) fetched.set(repoKey, failure);
      rows.push(refreshRow(tap, failure));
    }
  }
  return rows;
}
