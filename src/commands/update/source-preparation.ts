/** Finish update-only transport before target admission, sharing pair outcomes (§10.1, §14). */
import { isManifestOwned } from "../../manifest/index.ts";
import {
  type GitRevision,
  type GitRevisionResolver,
  revisionKey,
  revisionResolverForDiscovery,
} from "../../sources/acquire/revision.ts";
import type { GitDiscoveryState } from "../../sources/discovery.ts";
import { hasUsableProjectRoot } from "../../state/validation.ts";
import type { LockedPlanInput } from "./locked-plan.ts";
import { updateTargetEntries } from "./target-set.ts";

type Outcome =
  | { readonly kind: "ready"; readonly revision: GitRevision }
  | { readonly kind: "failed"; readonly error: unknown };

export function prepareUpdateSources(
  input: LockedPlanInput,
  discovery: GitDiscoveryState,
): GitRevisionResolver {
  const sources = revisionResolverForDiscovery(input.home, discovery);
  const outcomes = new Map<string, Outcome>();
  for (const entry of updateTargetEntries(input)) {
    if (entry.scope === "project" && !hasUsableProjectRoot(entry)) continue;
    const tap = input.config.taps.find((candidate) => candidate.name === entry.source.tap);
    if (!tap || tap.kind === "path") continue;
    // Manifest-owned entries are never updated (§9.2), so no revision is acquired for them.
    if (isManifestOwned(entry)) continue;
    // Exact-SHA ordinary entries skip acquisition; tracked groups still scan to discover new children.
    if (
      entry.pinned &&
      entry.ref !== null &&
      /^[0-9a-f]{40}$/i.test(entry.ref) &&
      !input.ctx.flags.force &&
      !entry.tracks_tap
    )
      continue;
    const key = revisionKey(tap, entry.ref);
    if (outcomes.has(key)) continue;
    try {
      outcomes.set(key, {
        kind: "ready",
        revision: sources.revisionFor(tap, entry.ref),
      });
    } catch (error) {
      outcomes.set(key, { kind: "failed", error });
    }
  }
  return {
    revisionFor(tap, ref) {
      // Every consumer, including added children, belongs to an enumerated pair (§14).
      const outcome = outcomes.get(revisionKey(tap, ref))!;
      if (outcome.kind === "failed") throw outcome.error;
      return outcome.revision;
    },
  };
}
