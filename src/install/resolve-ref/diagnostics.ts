/** Rejected-directory context for final reference misses (§8.3, §9, §13). */

import { CrewError } from "../../core/errors.ts";
import { GitHubAuthError } from "../../git/repo/operation.ts";
import { displayText } from "../../refs/display-url.ts";
import { sanitizeLine } from "../../util/redact.ts";
import type { RejectedTapSkill } from "../tap-index.ts";

export interface RejectedReferenceSkill extends RejectedTapSkill {
  readonly tap: string;
  readonly namespace: string | null;
}

/** Preserve the existing miss contract, adding only safe diagnostic text. */
export function withRejectedManifests(
  error: CrewError,
  rejected: readonly RejectedReferenceSkill[],
): CrewError {
  if (rejected.length === 0) return error;
  const diagnostics = rejected.map((skill) =>
    sanitizeLine(
      displayText(
        `tap \`${skill.tap}\`, location \`${skill.path}\` (${skill.code}): ${skill.message}`,
      ),
    ),
  );
  return new CrewError(
    error.code,
    `${error.message} Rejected directory manifests: ${diagnostics.join("; ")}`,
    error.details,
    error.remedy,
  );
}

/** Only explain GitHub authentication failures on a final miss, after trying every eligible candidate. */
export function withTapAuthFailures(
  miss: CrewError,
  referenceLabel: string,
  unavailable: ReadonlyMap<string, unknown>,
): CrewError {
  const messages: string[] = [];
  const remedies = new Set<string>();
  for (const [tap, failure] of unavailable) {
    if (!(failure instanceof GitHubAuthError && failure.remedy)) continue;
    messages.push(displayText(`Could not check tap \`${tap}\` — ${failure.message}`));
    remedies.add(failure.remedy);
  }
  if (messages.length === 0) return miss;
  return new CrewError(
    miss.code,
    `Couldn't find \`${referenceLabel}\` in the taps Homecrew could read. ${messages.join(" ")}`,
    miss.details,
    [...remedies].join(" "),
  );
}
