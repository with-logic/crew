/** Clone, fetch and ref lookup share a deadline and GitHub credential policy (§13, §17.1). */

import { CrewError } from "../../core/errors.ts";
import { displayText } from "../../refs/display-url.ts";
import { progress } from "../../util/progress.ts";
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
const GITHUB_HTTPS = /^https:\/\/github\.com(?::443)?\//i;
// Match Git's final diagnostic, including credential.useHttpPath and a
// configured username. A refusal from the server is a different failure.
const MISSING =
  /(?:^|\n)fatal: could not read (?:Username|Password) for 'https:\/\/(?:[^/'\n]+@)?github\.com(?::443)?(?:\/[^'\n]*)?': terminal prompts disabled$/i;
const REJECTED =
  /(?:^|\n)fatal: Authentication failed for 'https:\/\/github\.com(?::443)?\/[^'\n]*'$/i;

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

function authRemedy(url: string): string {
  // Only put plain GitHub names in the example, never arbitrary URL text.
  const slug = url
    .replace(GITHUB_HTTPS, "")
    .replace(/\/?$/, "")
    .replace(/\.git$/, "");
  const repo = /^[\w.-]+\/[\w.-]+$/.test(slug) ? slug : "OWNER/REPO";
  return (
    "Install GitHub CLI (`gh`) if needed. Check your login with `gh auth status --hostname github.com`. " +
    "Sign in with `gh auth login`. To use it for Git, run `gh auth setup-git --hostname github.com`. " +
    `For SSH, use \`git@github.com:${repo}.git\`.`
  );
}

/** Resolve HTTPS aliases locally before deciding which host will receive credentials. */
function githubHttpsUrl(op: Operation): string | undefined {
  if (!HTTPS_WITHOUT_USERINFO.test(op.url)) return undefined;
  const effective =
    op.cwd === undefined
      ? runGit(["ls-remote", "--get-url", "--", op.url], { throwOnError: false })
      : runGit(["remote", "get-url", "origin"], { cwd: op.cwd, throwOnError: false });
  return effective.exitCode === 0 && GITHUB_HTTPS.test(effective.stdout)
    ? effective.stdout.trimEnd()
    : undefined;
}

/** Keep the source URL and the operation's existing error details on both attempts. */
export function runRemote(args: readonly string[], op: Operation): GitResult {
  const githubUrl = githubHttpsUrl(op);
  const options: GitRunOptions = {
    talksToRemote: true,
    throwOnError: false,
    ...(op.cwd === undefined ? {} : { cwd: op.cwd }),
    // Git localizes its diagnostics. Only these commands need a stable prompt failure.
    ...(githubUrl ? { env: { GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } } : {}),
  };
  let result = runGit(args, options);
  if (
    githubUrl &&
    missingCredentials(result) &&
    Bun.which("gh", { PATH: process.env["PATH"] ?? "" })
  ) {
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
  throw new CrewError(
    "source_unreachable",
    `${op.failure} — ${authFailure ?? displayText(stderr)}`,
    op.cwd === undefined ? { url: op.url } : { dest: op.cwd },
    authFailure && githubUrl ? authRemedy(githubUrl) : undefined,
  );
}
