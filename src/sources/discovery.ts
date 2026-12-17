/** Command-local Git discovery warnings and authentication failures (§9 step 5, §17.1). */

import type { GitHubAuthError } from "../git/repo/operation.ts";

const WARNING =
  "warning: Git skill discovery skipped symlink entries; link targets were not followed.";

/** Scans sharing this state reuse authentication failures and report a single symlink warning. */
export class GitDiscoveryState {
  /** A private tap may be scanned once per name and again for ambiguity. */
  readonly cloneAuthFailures = new Map<string, GitHubAuthError>();
  readonly fetchAuthFailures = new Map<string, GitHubAuthError>();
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
