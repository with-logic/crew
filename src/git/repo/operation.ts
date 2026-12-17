/** Clone, fetch and ref lookup share a deadline and GitHub credential policy (§13, §17.1). */

import { CrewError } from "../../core/errors.ts";
import { displayText } from "../../refs/display-url.ts";
import { progress } from "../../util/progress.ts";
import type { NotAPromise } from "../../util/synchronous.ts";
import { type GitResult, type GitRunOptions, runGit } from "../exec.ts";

// Reset the helper list for this host on the retry only. Appending gh would
// also send its credential to the original helpers for storage on success.
const GH_HELPER = [
  "-c",
  "credential.https://github.com.helper=",
  "-c",
  "credential.https://github.com.helper=!gh auth git-credential",
];

const HTTPS_WITHOUT_USERINFO = /^https:\/\/[^/\s@]+\//i;
const GITHUB_HTTPS = /^https:\/\/(?:[^/\s?#]*@)?github\.com(?::443)?\//i;
// Match Git's final diagnostic, including credential.useHttpPath and a
// configured username. A refusal from the server is a different failure.
const MISSING =
  /(?:^|\n)fatal: could not read (?:Username|Password) for 'https:\/\/(?:[^/'\n]+@)?github\.com(?::443)?(?:\/[^'\n]*)?': terminal prompts disabled$/i;
const REJECTED =
  /(?:^|\n)fatal: Authentication failed for 'https:\/\/(?:[^/'\n]*@)?github\.com(?::443)?\/[^'\n]*'$/i;

/** A ref lookup and clone can share Git's URL expansion within a synchronous command. */
let githubUrlCache: Map<string, string | null> | undefined;

/** Nested CLI invocations get their own URL rewrites and restore the caller's cache. */
export function withGitHubUrlCache<T>(work: () => NotAPromise<T>): T {
  const outer = githubUrlCache;
  githubUrlCache = new Map();
  try {
    return work();
  } finally {
    githubUrlCache = outer;
  }
}

/** Identify authentication failures so discovery can share them and retain guidance on a miss. */
export class GitHubAuthError extends CrewError {
  constructor(message: string, details: Record<string, unknown>, remedy: string) {
    super("source_unreachable", message, details, remedy);
  }
}

/** Share only authentication failures, after callers have checked local availability. */
export function shareAuthFailure<T>(
  failures: Map<string, GitHubAuthError> | undefined,
  key: string,
  attempt: () => NotAPromise<T>,
): void {
  const previous = failures?.get(key);
  if (previous) throw previous;
  try {
    attempt();
  } catch (err) {
    if (err instanceof GitHubAuthError) failures?.set(key, err);
    throw err;
  }
}

interface Operation {
  readonly url: string;
  readonly cwd?: string;
  readonly failure: string;
}

// Require Git's fatal status as well as the diagnostic. A timeout can leave the same stderr.
const GIT_FATAL_EXIT_CODE = 128;

function missingCredentials(result: GitResult): boolean {
  return result.exitCode === GIT_FATAL_EXIT_CODE && MISSING.test(result.stderr.trimEnd());
}

function authRemedy(url: string, explicitCredentials: boolean): string {
  // Only put plain GitHub names in the example, never arbitrary URL text.
  const slug = url
    .replace(GITHUB_HTTPS, "")
    .replace(/\/?$/, "")
    .replace(/\.git$/, "");
  const repo = /^[\w.-]+\/[\w.-]+$/.test(slug) ? slug : "OWNER/REPO";
  const credentials = explicitCredentials
    ? "Remove or correct the credentials in your URL or Git rewrite before using GitHub CLI. "
    : "";
  return (
    credentials +
    "Install GitHub CLI if needed, then sign in with `gh auth login` and retry. " +
    "For other Git commands, `gh auth setup-git --hostname github.com` is optional. " +
    `For SSH, use \`git@github.com:${repo}.git\`.`
  );
}

/** Resolve HTTPS aliases locally before deciding which host will receive credentials. */
function githubHttpsUrl(op: Operation): string | null {
  if (!/^https:\/\//i.test(op.url)) return null;
  // Fetch uses a clone-specific origin and config. Resolve it in that clone every time.
  const cache = op.cwd === undefined ? githubUrlCache : undefined;
  const cached = cache?.get(op.url);
  if (cached !== undefined) return cached;
  const effective =
    op.cwd === undefined
      ? runGit(["ls-remote", "--get-url", "--", op.url], { throwOnError: false })
      : runGit(["remote", "get-url", "origin"], { cwd: op.cwd, throwOnError: false });
  const url =
    effective.exitCode === 0 && GITHUB_HTTPS.test(effective.stdout)
      ? effective.stdout.trimEnd()
      : null;
  cache?.set(op.url, url);
  return url;
}

/** Keep the source URL and the operation's existing error details on both attempts. */
export function runRemote(args: readonly string[], op: Operation): GitResult {
  const githubUrl = githubHttpsUrl(op);
  // An account in either URL takes precedence over the GitHub CLI account.
  const sourceAllowsFallback = HTTPS_WITHOUT_USERINFO.test(op.url);
  const destinationAllowsFallback = githubUrl !== null && HTTPS_WITHOUT_USERINFO.test(githubUrl);
  const eligible = sourceAllowsFallback && destinationAllowsFallback;
  const options: GitRunOptions = {
    talksToRemote: true,
    throwOnError: false,
    ...(op.cwd === undefined ? {} : { cwd: op.cwd }),
    // Recognize authentication errors without changing the prompt policy for explicit accounts.
    ...(githubUrl
      ? { env: { LC_ALL: "C", ...(eligible ? { GIT_TERMINAL_PROMPT: "0" } : {}) } }
      : {}),
  };
  let result = runGit(args, options);
  const shouldRetryWithGh =
    eligible &&
    missingCredentials(result) &&
    Bun.which("gh", { PATH: process.env["PATH"] ?? "" }) !== null;
  if (shouldRetryWithGh) {
    progress("Git has no HTTPS credentials for github.com. Retrying with GitHub CLI.");
    result = runGit([...GH_HELPER, ...args], options);
  }
  if (result.exitCode === 0) return result;

  const stderr = result.stderr.trim();
  let authFailure: string | undefined;
  if (githubUrl && missingCredentials(result))
    authFailure = "Git has no HTTPS credentials for github.com";
  if (githubUrl && REJECTED.test(stderr))
    authFailure = "GitHub rejected the HTTPS credentials for github.com";
  const details = op.cwd === undefined ? { url: op.url } : { dest: op.cwd };
  if (authFailure && githubUrl) {
    throw new GitHubAuthError(
      `${op.failure} — ${authFailure}`,
      details,
      authRemedy(githubUrl, !eligible),
    );
  }
  throw new CrewError("source_unreachable", `${op.failure} — ${displayText(stderr)}`, details);
}
