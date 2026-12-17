/** Command-local Git discovery warnings and failed tap clones (§9 step 5, §17.1). */

import type { CrewError } from "../core/errors.ts";

const WARNING =
  "warning: Git skill discovery skipped symlink entries; link targets were not followed.";

/** All scans in one command share their discovery results. */
export class GitDiscoveryWarnings {
  /** A private tap may be scanned once per name and again for ambiguity. */
  readonly cloneFailures = new Map<string, CrewError>();
  private skippedSymlink: boolean;

  constructor() {
    this.skippedSymlink = false;
  }

  recordSkippedSymlink(): void {
    this.skippedSymlink = true;
  }

  warnings(): string[] {
    return this.skippedSymlink ? [WARNING] : [];
  }
}
