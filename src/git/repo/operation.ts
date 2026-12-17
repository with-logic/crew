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

function missingCredentials(result: GitResult): boolean {
  return result.exitCode === 128 && MISSING.test(result.stderr.trimEnd());
}

function authRemedy(url: string): string {
  // Only put plain GitHub names in the example, never arbitrary URL text.
  const slug = url
    .replace(GITHUB_HTTPS, "")
    .replace(/\/?$/, "")
    .replace(/\.git$/, "");
  const repo = /^[\w.-]+\/[\w.-]+$/.test(slug) ? slug : "OWNER/REPO";
  return (
    "Check access with `gh auth status --hostname github.com` and sign in with `gh auth login` if needed. " +
    "To use GitHub CLI for Git, run `gh auth setup-git --hostname github.com`. " +
    `For SSH, use \`git@github.com:${repo}.git\`.`
  );
}

/** Keep the source URL and the operation's existing error details on both attempts. */
export function runRemote(args: readonly string[], op: Operation): GitResult {
  const github = GITHUB_HTTPS.test(op.url);
  const options: GitRunOptions = {
    talksToRemote: true,
    throwOnError: false,
    ...(op.cwd === undefined ? {} : { cwd: op.cwd }),
    // Git localizes its diagnostics. Only these commands need a stable prompt failure.
    ...(github ? { env: { GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" } } : {}),
  };
  let result = runGit(args, options);
  if (
    github &&
    missingCredentials(result) &&
    Bun.which("gh", { PATH: process.env["PATH"] ?? "" })
  ) {
    progress("Git has no HTTPS credentials for github.com. Retrying with GitHub CLI.");
    result = runGit([...GH_HELPER, ...args], options);
  }
  if (result.exitCode === 0) return result;

  const stderr = result.stderr.trim();
  const auth = github && (missingCredentials(result) || REJECTED.test(stderr));
  const reason = auth ? "Git couldn't authenticate to github.com over HTTPS" : displayText(stderr);
  throw new CrewError(
    "source_unreachable",
    `${op.failure} — ${reason}`,
    op.cwd === undefined ? { url: op.url } : { dest: op.cwd },
    auth ? authRemedy(op.url) : undefined,
  );
}
