/**
 * Source preview for `crew info <ref>` (§9.1, §9 step 3).
 *
 * Everything here answers "which skills does this reference name, and
 * what do they look like?" for a reference that is NOT already installed.
 *
 * The `@<ref>` rule drives the shape: with a ref, the commit is exported
 * BEFORE resolution, because a skill present at that commit but deleted
 * at the default branch is invisible to an index of the live clone. A
 * three-segment reference names one tap. Bare names and two-segment
 * namespace fallback can search every tap at the requested ref.
 */

import type { Config, SkillMetadata, TapConfig, TapSource } from "../../core/types.ts";
import {
  type NonTapNameCandidate,
  resolveTapRef,
  type TapRootResolution,
} from "../../install/resolve-ref/index.ts";
import { withResolutionRoots } from "../../install/resolve-ref/roots.ts";
import { loadSkillMetadata } from "../../skill/load.ts";
import { withAcquiredTap } from "../../sources/acquire/index.ts";
import { GitDiscoveryState } from "../../sources/discovery.ts";
import { expandSkills } from "../../sources/expand.ts";
import { gistCandidates, isGistTap, noGistSkillsFound } from "../../sources/gist.ts";
import type { SkillInfo } from "./render.ts";

export interface TapPreview {
  readonly tap: TapConfig;
  readonly skills: SkillInfo[];
}

/** Resolve a tap-source reference and preview what it names. */
export function tapCandidate(
  source: TapSource,
  config: Config,
  ref: string | null,
  home: string,
  discovery?: GitDiscoveryState,
): TapPreview {
  if (ref === null) {
    return candidateSkills(resolveTapRef(source, config, home, "non-tap", {}, discovery));
  }

  return withResolutionRoots(
    { ...source, ref },
    config,
    home,
    (atRef, roots) => narrowAtRoots(source, atRef, home, roots, discovery),
    discovery,
  );
}

/** Expand a tap's skills, reading at `ref` when one was requested. */
export function skillsAtRef(
  tap: TapConfig,
  ref: string | null,
  home: string,
  discovery = new GitDiscoveryState(),
): SkillInfo[] {
  return withAcquiredTap(tap, ref, home, (acq) => buildSkillInfos(acq.rootDir, tap, discovery));
}

/**
 * Resolve against already-materialized roots and expand the winning tap
 * at the same root, so both the match and the previewed bytes come from
 * the requested commit.
 */
function narrowAtRoots(
  source: TapSource,
  config: Config,
  home: string,
  roots: TapRootResolution,
  discovery?: GitDiscoveryState,
): TapPreview {
  const candidate = resolveTapRef(source, config, home, "non-tap", roots, discovery);
  return candidateSkills(candidate);
}

/** Preview only the selected locations while their acquisition scope is live. */
function candidateSkills(candidate: NonTapNameCandidate): TapPreview {
  if (candidate.kind === "skill") {
    return {
      tap: candidate.tap,
      skills: buildSkillInfosFromPaths([candidate.location], candidate.tap),
    };
  }
  return { tap: candidate.tap, skills: buildSkillInfosFromPaths(candidate.members, candidate.tap) };
}

function buildSkillInfos(dir: string, tap: TapConfig, discovery: GitDiscoveryState): SkillInfo[] {
  if (isGistTap(tap)) {
    const candidates = gistCandidates(dir);
    if (candidates.length === 0) throw noGistSkillsFound(dir);
    return candidates.map(skillInfoOf);
  }
  const { valid } = expandSkills(dir, {
    recursive: tap.discovery === "recursive",
    followStandardLayoutSymlinks: tap.kind === "path",
    discovery,
  });
  return valid.map(skillInfoOf);
}

function buildSkillInfosFromPaths(
  paths: readonly { readonly path: string }[],
  tap: TapConfig,
): SkillInfo[] {
  return paths.map((source) => skillInfoOf(loadSkillMetadata(source.path, isGistTap(tap))));
}

function skillInfoOf(s: SkillMetadata): SkillInfo {
  return {
    name: s.frontmatter.name,
    description: s.frontmatter.description,
    license: s.frontmatter.license ?? null,
    compatibility: s.frontmatter.compatibility ?? null,
    homepage: s.frontmatter.metadata?.crew?.homepage ?? null,
    dependencies: s.frontmatter.metadata?.crew?.dependencies ?? [],
  };
}
