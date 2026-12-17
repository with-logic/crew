/**
 * Bare-name resolution for `crew install <name>`.
 *
 * A bare name can be:
 *   - a tap (install the whole tap),
 *   - a skill in one or more taps,
 *   - a namespace in one or more taps (install every skill in the
 *     namespace),
 *   - none of the above (invalid).
 *
 * This module scans every interpretation and lets the caller
 * prompt or error on ambiguity (§8.3), retaining final-miss diagnostics.
 */

import type { Config, TapConfig } from "../core/types.ts";
import type { GitHubAuthError } from "../git/repo/operation.ts";
import type { GitDiscoveryState } from "../sources/discovery.ts";
import type { RejectedReferenceSkill } from "./resolve-ref/diagnostics.ts";
import { safeIndex } from "./resolve-ref/tap-index-lookup.ts";
import type { TapRootResolution } from "./resolve-ref/types.ts";
import type { SkillLocation } from "./tap-index.ts";

/** One concrete interpretation of a bare name. */
export type NameCandidate =
  | { readonly kind: "tap"; readonly tap: TapConfig }
  | {
      readonly kind: "skill";
      readonly tap: TapConfig;
      readonly location: SkillLocation;
    }
  | {
      readonly kind: "namespace";
      readonly tap: TapConfig;
      readonly namespace: string;
      readonly members: readonly SkillLocation[];
    };

/**
 * Walk every configured tap and collect candidates for `name`.
 *
 * `roots` supplies already-materialized directories per tap name, so a
 * ref-carrying reference resolves against the requested commit instead
 * of the shared clone's checked-out revision (§9 step 3).
 */
export function scanNameCandidates(
  name: string,
  config: Config,
  home: string,
  roots: TapRootResolution = {},
  discovery?: GitDiscoveryState,
): {
  readonly candidates: readonly NameCandidate[];
  readonly rejected: readonly RejectedReferenceSkill[];
  readonly tapAuthFailures: ReadonlyMap<string, GitHubAuthError>;
} {
  const out: NameCandidate[] = [];
  const rejected: RejectedReferenceSkill[] = [];
  const tapAuthFailures = new Map<string, GitHubAuthError>();
  for (const tap of config.taps) {
    if (tap.name === name) {
      out.push({ kind: "tap", tap });
    }
    const { index, failure } = safeIndex(tap, home, roots, discovery);
    if (failure) tapAuthFailures.set(tap.name, failure);
    if (!index) continue;
    for (const skill of index.skipped) rejected.push({ ...skill, tap: tap.name });
    const skillLocs = index.skills.get(name);
    if (skillLocs) {
      for (const loc of skillLocs) {
        out.push({ kind: "skill", tap, location: loc });
      }
    }
    const nsMembers = index.namespaces.get(name);
    if (nsMembers) {
      out.push({ kind: "namespace", tap, namespace: name, members: nsMembers });
    }
  }
  return { candidates: out, rejected, tapAuthFailures };
}
