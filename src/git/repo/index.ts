/**
 * Higher-level git operations crew uses to obtain a repository: clone,
 * fetch, and the `ensureClone` / `ensureRepo` wrappers. Ref resolution
 * and checkout live in `./refs.ts`.
 *
 * Every external operation translates git failures into crew's
 * `source_unreachable` / `ref_not_found` errors with appropriate exit
 * codes, so callers just catch `CrewError` and report.
 *
 * Network policy (§16.4): read-only commands (`crew search`, bare-name
 * `crew install`) call `ensureClone` — clones a missing tap the first
 * time, but never fetches. Only `crew update`, `crew tap update`, and
 * `crew install <git-url>` fetch upstream; they combine `ensureClone`
 * with `fetchAndCheckout` (or use the `ensureRepo` wrapper that bundles
 * both).
 *
 * `fetchRefs` is the variant that updates refs WITHOUT moving the
 * working tree: a ref-pinned acquisition needs the new objects but must
 * leave the shared clone where concurrent readers expect it (§9 step 3).
 */

import { CrewError } from "../../core/errors.ts";
import { displayUrl } from "../../refs/display-url.ts";
import { exists, isDirectory } from "../../util/fs.ts";
import { runGit } from "../exec.ts";
import { type GitHubAuthError, runRemote, shareAuthFailure } from "./operation.ts";

/** Clone a repo into `dest`. Shallow unless `full` is true. */
export function cloneRepo(url: string, dest: string, full: boolean = false): void {
  const args = full ? ["clone", url, dest] : ["clone", "--no-single-branch", url, dest];
  runRemote(args, { url, failure: `couldn't clone \`${displayUrl(url)}\`` });
}

/**
 * Clone `url` into `dest` if the clone doesn't already exist. Otherwise
 * verify the existing directory is a git repo. Never contacts the network
 * when the clone is already present — use `fetchAndCheckout` (or the
 * `ensureRepo` wrapper) to refresh it.
 *
 * Returns true if a clone was newly created, false if the existing
 * clone was reused.
 */
export function ensureClone(
  url: string,
  dest: string,
  cloneAuthFailures?: Map<string, GitHubAuthError>,
): boolean {
  if (!exists(dest)) {
    // A later alias can migrate an old clone, so check the disk before reusing a failure.
    shareAuthFailure(cloneAuthFailures, dest, () => cloneRepo(url, dest));
    return true;
  }
  if (!isDirectory(`${dest}/.git`)) {
    throw new CrewError(
      "source_unreachable",
      `\`${dest}\` exists but isn't a git repository — something clobbered it outside crew's control; remove it and retry`,
      { dest },
    );
  }
  return false;
}

/**
 * Fetch upstream refs into an existing clone at `dest`, then fast-forward
 * the working tree to `origin/HEAD` (detached) so callers that read files
 * (e.g. `crew search`) see upstream additions. Assumes `dest` is already
 * a valid clone — callers pair this with `ensureClone`.
 */
export function fetchAndCheckout(dest: string): void {
  fetchRefs(dest);
  // Fast-forward the working tree to origin/HEAD. Failures here are
  // non-fatal — the fetched refs are still usable by `acquireSource`,
  // which resolves specific SHAs directly.
  const headSha = runGit(["rev-parse", "--verify", "refs/remotes/origin/HEAD^{commit}"], {
    cwd: dest,
    throwOnError: false,
  });
  if (headSha.exitCode === 0) {
    const sha = headSha.stdout.trim();
    if (/^[0-9a-f]{40}$/.test(sha)) {
      runGit(["checkout", "--quiet", "--detach", sha], { cwd: dest, throwOnError: false });
    }
  }
}

/**
 * Fetch upstream refs into `dest` WITHOUT touching its working tree.
 *
 * Ref-pinned acquisition needs this: it reads the requested commit out
 * of the object database, so moving the checkout would serve no purpose
 * and would corrupt the view of any concurrent `crew search` or install
 * reading the same shared clone.
 */
export function fetchRefs(dest: string): void {
  // Fetch uses the first configured URL. Check it before Git's rewrites
  // so a rewrite cannot hide explicit credentials from the retry policy.
  const origin = runGit(["config", "--get-all", "remote.origin.url"], {
    cwd: dest,
    throwOnError: false,
  });
  // --force accepts moved tags. --prune-tags includes deleted tags in --prune (§10.1 step 3b).
  runRemote(["fetch", "--tags", "--force", "--prune", "--prune-tags", "origin"], {
    url: origin.stdout.split("\n", 1)[0]!,
    cwd: dest,
    failure: `git fetch failed for the clone at \`${dest}\``,
  });
}

/** One command can encounter the same clone during refresh and subsequent revision lookup. */
interface RepositoryAuthFailures {
  readonly cloneAuthFailures: Map<string, GitHubAuthError>;
  readonly fetchAuthFailures: Map<string, GitHubAuthError>;
}

/**
 * Clone-if-missing AND fetch-if-present. Used by commands that both
 * materialize a new clone and want it refreshed in one shot: `crew update`
 * (every configured tap), `crew tap update`, and `crew install <git-url>`
 * (ad-hoc git sources, where the user expects the named ref to be fresh).
 */
export function ensureRepo(url: string, dest: string, failures?: RepositoryAuthFailures): boolean {
  const freshlyCloned = ensureClone(url, dest, failures?.cloneAuthFailures);
  if (freshlyCloned) {
    // Just cloned — already has the latest; skip the fetch round-trip.
    return true;
  }
  shareAuthFailure(failures?.fetchAuthFailures, dest, () => fetchAndCheckout(dest));
  return false;
}
