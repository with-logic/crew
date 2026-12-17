/**
 * Enqueue helpers for the install resolver (§9).
 *
 * `resolveInstallSet` in `./index.ts` orchestrates the dependency
 * walk; tap-reference expansion lives here to keep that orchestration
 * separate from reference resolution details.
 */

import { join } from "node:path";
import type { Config, SkillMetadata, TapConfig } from "../../core/types.ts";
import { type AcquiredTap, withAcquiredTap } from "../../sources/acquire/index.ts";
import { revisionResolverForDiscovery } from "../../sources/acquire/revision.ts";
import type { GitDiscoveryState } from "../../sources/discovery.ts";
import type { SkippedSkill } from "../../sources/expand.ts";
import type { StoredSkill } from "../../sources/store.ts";
import { type KindHint, resolveTapRef } from "../resolve-ref/index.ts";
import { withResolutionRoots } from "../resolve-ref/roots.ts";
import { expandSkillsAsItems } from "./expand-items.ts";

/**
 * Where a candidate's directory or gist file lives in the acquired tree.
 *
 * Without a ref, `resolveTapRef` indexed the live clone and
 * `location.path` is absolute inside it. With a ref, resolution already
 * ran against the scratch export, but rebuilding from the tap-relative
 * path keeps this independent of which root produced the location
 * (§9 step 3).
 */
function memberPath(
  rootDir: string,
  location: { readonly path: string; readonly tapRelativePath: string },
  ref: string | null,
): string {
  if (ref === null) return location.path;
  return location.tapRelativePath.length > 0 ? join(rootDir, location.tapRelativePath) : rootDir;
}

export interface PendingItem {
  readonly loaded: SkillMetadata;
  /** Store entry captured during expansion (see `expandSkillsAsItems`). */
  readonly staged: StoredSkill;
  readonly tap: TapConfig;
  readonly tapRelativePath: string;
  readonly resolvedSha: string | null;
  readonly requestedRef: string | null;
  readonly pinned: boolean;
  readonly explicit: boolean;
  /** See `ResolvedSkill.tracksTap` / `StateEntry.tracks_tap`. */
  readonly tracksTap: boolean;
}

/** Resolve a tap/namespace/skill ref into items. */
export function enqueueTapRef(
  source: { tap: string | null; namespace: string | null; name: string; ref: string | null },
  config: Config,
  home: string,
  explicit: boolean,
  kindHint: KindHint,
  discovery?: GitDiscoveryState,
): { items: PendingItem[]; config: Config; skipped: readonly SkippedSkill[] } {
  // Whole-tap install short-circuit: bare `<name>` that is the name of
  // a configured tap. Cross-tap collisions are handled earlier in the
  // CLI layer via `detectCollision`; reaching this point means the CLI
  // already prompted or `--yes` was in play.
  if (
    source.tap === null &&
    source.namespace === null &&
    (kindHint === "tap" || kindHint === null)
  ) {
    const matched = config.taps.find((c) => c.name === source.name);
    if (matched) {
      const expansion = withAcquiredTap(
        matched,
        source.ref,
        home,
        (acquired) =>
          expandSkillsAsItems(
            acquired.rootDir,
            matched,
            "",
            acquired.resolvedSha,
            source.ref,
            acquired.pinned,
            explicit,
            true,
            home,
            discovery,
          ),
        revisionResolverForDiscovery(home, discovery),
      );
      return { items: expansion.items, config, skipped: expansion.skipped };
    }
  }

  // Export candidate commits before matching, including namespace fallback.
  return withResolutionRoots(
    source,
    config,
    home,
    (atRef, roots, acquired) => {
      const candidate = resolveTapRef(
        {
          type: "tap",
          tap: source.tap,
          namespace: source.namespace,
          name: source.name,
          ref: source.ref,
        },
        atRef,
        home,
        kindHint,
        roots,
        discovery,
      );

      if (candidate.kind === "namespace") {
        const items: PendingItem[] = [];
        const skipped: SkippedSkill[] = [];
        const run = (acq: AcquiredTap): void => {
          for (const member of candidate.members) {
            const expansion = expandSkillsAsItems(
              memberPath(acq.rootDir, member, source.ref),
              candidate.tap,
              member.tapRelativePath,
              acq.resolvedSha,
              source.ref,
              acq.pinned,
              explicit,
              true,
              home,
              discovery,
            );
            items.push(...expansion.items);
            skipped.push(...expansion.skipped);
          }
        };
        if (acquired) run(acquired);
        else withAcquiredTap(candidate.tap, source.ref, home, run);
        return { items, config, skipped };
      }

      const skill = candidate as Extract<typeof candidate, { kind: "skill" }>;
      const expand = (acq: AcquiredTap) =>
        expandSkillsAsItems(
          memberPath(acq.rootDir, skill.location, source.ref),
          skill.tap,
          skill.location.tapRelativePath,
          acq.resolvedSha,
          source.ref,
          acq.pinned,
          explicit,
          false,
          home,
          discovery,
        );
      const expansion = acquired
        ? expand(acquired)
        : withAcquiredTap(skill.tap, source.ref, home, expand);
      return { items: expansion.items, config, skipped: expansion.skipped };
    },
    discovery,
  );
}
