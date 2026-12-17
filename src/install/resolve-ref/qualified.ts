/**
 * Resolution for qualified tap references — `<tap>/<skill>` and
 * `<tap>/<namespace>/<skill>` (§8.3).
 *
 * A three-segment reference names exactly one tap, namespace, and
 * skill, so it either matches or is `invalid_ref`. A two-segment
 * reference is genuinely ambiguous: the first segment can be a tap
 * name or a namespace in some other tap, and §8.3 resolves that
 * tap-first, leaving the three-segment form as the way to force the
 * namespaced reading.
 *
 * Bare-name resolution lives in `./index.ts`; these two share the tap
 * index helpers in `./tap-index-lookup.ts`.
 */

import { CrewError } from "../../core/errors.ts";
import type { Config, TapSource } from "../../core/types.ts";
import { GitHubAuthError } from "../../git/repo/operation.ts";
import type { GitDiscoveryState } from "../../sources/discovery.ts";
import { type RejectedReferenceSkill, withRejectedManifests } from "./diagnostics.ts";
import { ambiguityError, twoSegmentMissError } from "./errors.ts";
import { indexTapAt, lookupInIndex, safeIndex } from "./tap-index-lookup.ts";
import type { NonTapNameCandidate, TapRootResolution } from "./types.ts";

/** `<tap>/<namespace>/<skill>` — unambiguous, so it matches or throws. */
export function resolveThreeSegment(
  source: TapSource,
  config: Config,
  home: string,
  roots: TapRootResolution,
  discovery?: GitDiscoveryState,
): NonTapNameCandidate {
  const tap = config.taps.find((t) => t.name === source.tap);
  if (!tap) {
    throw new CrewError(
      "invalid_ref",
      `\`${source.tap}\` was not found in your list of taps.`,
      { tap: source.tap },
      "View your configured taps with `crew tap list`.",
    );
  }
  const index = indexTapAt(tap, home, roots, discovery);
  const locs = index.skills.get(source.name) ?? [];
  const match = locs.find((l) => l.namespace === source.namespace);
  if (!match) {
    const rejected: RejectedReferenceSkill[] = [];
    for (const skill of index.skipped) {
      if (skill.namespace === source.namespace) rejected.push({ ...skill, tap: tap.name });
    }
    throw withRejectedManifests(
      new CrewError(
        "invalid_ref",
        `\`${source.tap}/${source.namespace}/${source.name}\` doesn't exist — no skill \`${source.name}\` found in namespace \`${source.namespace}\` of tap \`${source.tap}\``,
        { tap: source.tap, namespace: source.namespace, name: source.name },
      ),
      rejected,
    );
  }
  return { kind: "skill", tap, location: match };
}

/** `<tap>/<skill>` or `<namespace>/<skill>` — tap-first per §8.3. */
export function resolveTwoSegment(
  source: TapSource,
  config: Config,
  home: string,
  roots: TapRootResolution,
  discovery?: GitDiscoveryState,
): NonTapNameCandidate {
  const first = source.tap!;
  const second = source.name;
  const tap = config.taps.find((t) => t.name === first);
  const named = tap ? safeIndex(tap, home, roots, discovery) : null;
  const failures = new Map(roots.acquisitionFailures);
  if (named?.failure) failures.set(first, named.failure);
  const tapIndex = named?.index;
  const asTapSkill = tap && tapIndex ? lookupInIndex(tap, tapIndex, second) : null;
  const rejected: RejectedReferenceSkill[] = [];
  if (tap && tapIndex) {
    for (const skill of tapIndex.skipped) rejected.push({ ...skill, tap: tap.name });
  }

  // Collect namespace candidates: `<first>` is a namespace in some tap
  // that holds a skill named `<second>`.
  const nsCandidates: NonTapNameCandidate[] = [];
  for (const t of config.taps) {
    if (t === tap) continue;
    const { index: idx, failure } = safeIndex(t, home, roots, discovery);
    if (failure) failures.set(t.name, failure);
    if (!idx) continue;
    for (const skill of idx.skipped) {
      if (skill.namespace === first) rejected.push({ ...skill, tap: t.name });
    }
    const nsMembers = idx.namespaces.get(first);
    if (!nsMembers) continue;
    const loc = nsMembers.find((m) => m.name === second);
    if (loc) nsCandidates.push({ kind: "skill", tap: t, location: loc });
  }

  if (asTapSkill && nsCandidates.length === 0) return asTapSkill;
  if (!asTapSkill && nsCandidates.length === 1) return nsCandidates[0]!;
  if (asTapSkill && nsCandidates.length >= 1) {
    // Tap-first wins when both interpretations exist. The user can
    // force the namespaced form with a 3-segment ref.
    return asTapSkill;
  }
  if (nsCandidates.length > 1) {
    throw ambiguityError(
      second,
      nsCandidates,
      `\`${first}/${second}\` is a namespaced skill in multiple taps`,
    );
  }
  // A missing revision in the named tap still wins when no namespace matched.
  const namedFailure = failures.get(first);
  if (namedFailure !== undefined && !(namedFailure instanceof GitHubAuthError)) throw namedFailure;
  throw withRejectedManifests(twoSegmentMissError(first, second, source.ref, failures), rejected);
}
