/**
 * Materialize several taps at one requested ref (§9 step 3).
 *
 * Only a three-segment reference (`<tap>/<namespace>/<skill>@v1`)
 * binds one tap. Bare names and two-segment namespace fallback can
 * match another configured tap, so each candidate reads its commit, and
 * §9 step 3 requires resolution itself to read the requested commit —
 * a skill present at `@v1` but deleted at the default branch must still
 * resolve. That means every candidate tap has to be materialized at the
 * ref before the name is matched against any of them.
 *
 * Ordinary ref-unavailable failures omit a tap from the result; failed
 * export cleanup remains fatal. A bare name searches the whole tap set, and a tap
 * that never had this ref cannot contribute a candidate. Resolution
 * then reports `invalid_ref` naming the searched taps, which is the
 * right answer — not `ref_not_found` for an unrelated tap.
 */

import type { TapConfig } from "../../core/types.ts";
import { hasExportCleanupFailure } from "../../util/export-cleanup.ts";
import { GitDiscoveryState } from "../discovery.ts";
import { withAcquiredTap } from "./index.ts";
import { revisionResolverForDiscovery } from "./revision.ts";

/**
 * Run `fn` with a root directory per tap that can supply `ref`, keyed
 * by tap name. Every scratch export lives only for the duration of
 * `fn`, matching `withAcquiredTap`'s lifetime rule.
 *
 * Nested rather than sequential: each export's cleanup is bound to its
 * own callback returning, so all roots must be live simultaneously for
 * `fn` to see them all.
 */
export function withTapsAtRef<T>(
  taps: readonly TapConfig[],
  ref: string,
  home: string,
  fn: (roots: Record<string, string | undefined>, unavailable: ReadonlyMap<string, unknown>) => T,
  discovery = new GitDiscoveryState(),
): T {
  const roots: Record<string, string | undefined> = {};
  const unavailable = new Map<string, unknown>();
  const shared = revisionResolverForDiscovery(home, discovery);

  const step = (i: number): T => {
    if (i >= taps.length) return fn(roots, unavailable);
    const tap = taps[i]!;
    // A path tap has no commits, so a ref cannot narrow it; it keeps its
    // usual root and needs no export.
    if (tap.kind === "path") return step(i + 1);
    // `reached` distinguishes acquisition from callback failure; callback
    // failures and any export-cleanup failure propagate unchanged (§13).
    let reached = false;
    try {
      return withAcquiredTap(
        tap,
        ref,
        home,
        (acquired) => {
          roots[tap.name] = acquired.rootDir;
          reached = true;
          return step(i + 1);
        },
        shared,
      );
    } catch (err) {
      if (reached || (err instanceof Error && hasExportCleanupFailure(err))) throw err;
      // An ordinary unavailable ref permits resolution from the remaining taps.
      unavailable.set(tap.name, err);
      return step(i + 1);
    }
  };

  return step(0);
}
