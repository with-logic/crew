/**
 * Resolve a parsed `TapSource` into a concrete `NameCandidate` that
 * the install flow can act on (§8.3).
 *
 * Inputs:
 *   - the structured ref from `parseRef`
 *   - the current config (to know the tap set)
 *   - the CREW_HOME (to materialize each tap's on-disk layout)
 *
 * Output: exactly one `NameCandidate`. Throws `invalid_ref` if
 * nothing matches, or `ambiguous_reference` if more than one
 * interpretation is possible (and no force flag resolved the tie).
 *
 * Callers in an interactive path should inspect the error's
 * `candidates` detail and present a prompt; the CLI install command
 * does that before calling this module.
 *
 * This file owns dispatch and bare-name resolution. Qualified forms
 * live in `./qualified.ts` and the shared index access in
 * `./tap-index-lookup.ts`.
 */

import { CrewError } from "../../core/errors.ts";
import type { Config, TapSource } from "../../core/types.ts";
import type { GitDiscoveryState } from "../../sources/discovery.ts";
import type { NameCandidate } from "../attribute-bare-name.ts";
import { scanNameCandidates } from "../attribute-bare-name.ts";
import { withRejectedManifests, withTapAuthFailures } from "./diagnostics.ts";
import { ambiguityError, flagFor } from "./errors.ts";
import { resolveThreeSegment, resolveTwoSegment } from "./qualified.ts";
import type { KindHint, NonTapNameCandidate, TapRootResolution } from "./types.ts";

export type {
  KindHint,
  NonTapNameCandidate,
  SpecificKindHint,
  TapRootResolution,
} from "./types.ts";

/**
 * Resolve a `TapSource` to the single candidate it refers to. See the
 * disambiguation rules in PRD §8.3.
 */
export function resolveTapRef(
  source: TapSource,
  config: Config,
  home: string,
  kindHint: "non-tap",
  roots?: TapRootResolution,
  discovery?: GitDiscoveryState,
): NonTapNameCandidate;
export function resolveTapRef(
  source: TapSource,
  config: Config,
  home: string,
  kindHint?: KindHint,
  roots?: TapRootResolution,
  discovery?: GitDiscoveryState,
): NameCandidate;
export function resolveTapRef(
  source: TapSource,
  config: Config,
  home: string,
  kindHint: KindHint = null,
  roots: TapRootResolution = {},
  discovery?: GitDiscoveryState,
): NameCandidate {
  // 3-segment: <tap>/<namespace>/<skill> — always unambiguous.
  if (source.tap !== null && source.namespace !== null) {
    return resolveThreeSegment(source, config, home, roots, discovery);
  }

  // 2-segment: <first>/<second>. Try tap-first, then namespace-first.
  if (source.tap !== null && source.namespace === null) {
    return resolveTwoSegment(source, config, home, roots, discovery);
  }

  // Bare name.
  return resolveBare(source, config, home, kindHint, roots, discovery);
}

function resolveBare(
  source: TapSource,
  config: Config,
  home: string,
  kindHint: KindHint,
  roots: TapRootResolution,
  discovery?: GitDiscoveryState,
): NameCandidate {
  const { name, ref } = source;
  const {
    candidates: all,
    rejected,
    tapAuthFailures,
  } = scanNameCandidates(name, config, home, roots, discovery);
  const scopedRejections =
    kindHint === "tap"
      ? []
      : kindHint === "namespace"
        ? rejected.filter((skill) => skill.namespace === name)
        : rejected;

  // Tap names come from config, so inaccessible contents cannot explain a --tap miss.
  function miss(error: CrewError): CrewError {
    const label = ref === null ? name : `${name}@${ref}`;
    const reason =
      kindHint === "tap"
        ? error
        : withTapAuthFailures(error, label, roots.acquisitionFailures ?? tapAuthFailures);
    return withRejectedManifests(reason, scopedRejections);
  }

  if (kindHint === "non-tap") {
    const filtered = all.filter((c): c is NonTapNameCandidate => c.kind !== "tap");
    if (filtered.length === 0) {
      const tapNames = config.taps.map((t) => t.name).join(", ");
      throw miss(
        new CrewError(
          "invalid_ref",
          `\`${name}\` isn't a skill or namespace in any configured tap (searched: ${tapNames || "<none>"})`,
          { name },
        ),
      );
    }
    if (filtered.length === 1) return filtered[0]!;
    throw ambiguityError(name, filtered);
  }

  if (kindHint !== null) {
    const filtered = all.filter((c) => c.kind === kindHint);
    if (filtered.length === 0) {
      throw miss(
        new CrewError(
          "invalid_ref",
          `\`${name}\` is not a ${kindHint}; rerun without \`--${flagFor(kindHint)}\` or pick a different value`,
          { name, kind: kindHint },
        ),
      );
    }
    if (filtered.length === 1) return filtered[0]!;
    throw ambiguityError(name, filtered);
  }

  if (all.length === 0) {
    const tapNames = config.taps.map((t) => t.name).join(", ");
    throw miss(
      new CrewError(
        "invalid_ref",
        `\`${name}\` was not found in any configured tap.`,
        { name },
        `Searched: ${tapNames || "<none>"}.`,
      ),
    );
  }
  if (all.length === 1) return all[0]!;
  throw ambiguityError(name, all);
}
