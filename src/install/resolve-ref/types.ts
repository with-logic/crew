/**
 * Shared types for tap-reference resolution (§8.3).
 *
 * Split out so bare-name resolution (`./index.ts`) and qualified
 * resolution (`./qualified.ts`) can both reach them without either
 * importing the other.
 */

import type { NameCandidate } from "../attribute-bare-name.ts";

/** Force-one-kind hint from a `--tap` / `--bundle` / `--skill` flag. */
export type SpecificKindHint = "tap" | "namespace" | "skill";
export type KindHint = SpecificKindHint | "non-tap" | null;

/**
 * Exported roots and acquisition failures by tap for one requested revision.
 * Only the exported roots describe that revision (§9 step 3). A missing
 * root can still explain a final miss after the other taps are searched.
 */
export interface TapRootResolution {
  readonly paths?: Readonly<Record<string, string | undefined>>;
  readonly acquisitionFailures?: ReadonlyMap<string, unknown>;
}

export type NonTapNameCandidate = Exclude<NameCandidate, { readonly kind: "tap" }>;
