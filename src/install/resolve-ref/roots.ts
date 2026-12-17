/**
 * Commit roots for tap/name resolution (§8.3, §9 step 3).
 * Two-segment references can name a namespace in another tap; every
 * candidate must be indexed at the requested ref before choosing it.
 */
import type { Config, TapSource } from "../../core/types.ts";
import { withTapsAtRef } from "../../sources/acquire/at-ref.ts";
import { type AcquiredTap, withAcquiredTap } from "../../sources/acquire/index.ts";
import { revisionResolverForDiscovery } from "../../sources/acquire/revision.ts";
import type { GitDiscoveryState } from "../../sources/discovery.ts";
import type { TapRootResolution } from "./types.ts";

export function withResolutionRoots<T>(
  source: Pick<TapSource, "tap" | "namespace" | "ref">,
  config: Config,
  home: string,
  fn: (atRef: Config, roots: TapRootResolution, acquired: AcquiredTap | null) => T,
  discovery?: GitDiscoveryState,
): T {
  const ref = source.ref;
  if (ref === null) return fn(config, {}, null);
  const named = config.taps.find((tap) => tap.name === source.tap);
  // Only the three-segment grammar binds one specific tap (§8.3).
  if (source.namespace !== null && named) {
    return withAcquiredTap(
      named,
      ref,
      home,
      (acquired) => fn(config, { paths: { [named.name]: acquired.rootDir } }, acquired),
      revisionResolverForDiscovery(home, discovery),
    );
  }
  return withTapsAtRef(
    config.taps,
    ref,
    home,
    (roots, acquisitionFailures) => {
      const atRef = {
        ...config,
        taps: config.taps.filter((tap) => tap.kind === "path" || roots[tap.name] !== undefined),
      };
      return fn(atRef, { paths: roots, acquisitionFailures }, null);
    },
    discovery,
  );
}
