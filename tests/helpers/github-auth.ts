/** GitHub authentication fixtures with isolated Git configuration and no live transport (§17.1). */

import { afterEach, beforeEach } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type GitRunner, resetGitRunner, setGitRunner } from "../../src/git/exec.ts";
import { makeTempDir } from "./fixtures.ts";

export const githubUrl = "https://github.com/acme/skills.git";
export const missingCredentials =
  "fatal: could not read Username for 'https://github.com': terminal prompts disabled";

const originalGlobal = process.env["GIT_CONFIG_GLOBAL"];
const originalPath = process.env["PATH"]!;
export const isolatedConfig = {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_COUNT: "0",
} as const;

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

/** Install a fake gh and private Git config per test. Return a getter for that test's bin directory. */
export function useGitHubFixture(): () => string {
  let bin: string;
  beforeEach(() => {
    bin = makeTempDir();
    writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    process.env["PATH"] = `${bin}:${originalPath}`;
    process.env["GIT_CONFIG_GLOBAL"] = join(bin, "gitconfig");
  });
  afterEach(() => {
    resetGitRunner();
    restoreEnv("PATH", originalPath);
    restoreEnv("GIT_CONFIG_GLOBAL", originalGlobal);
  });
  return () => bin;
}

/**
 * Stub remote transport until the fixture resets the runner. Return the previous runner
 * for local operations, including real URL probes with isolated rewrite rules.
 */
export function interceptTransport(
  stub: GitRunner,
  rewrite?: { from: string; to: string },
): GitRunner {
  const probeDir = makeTempDir();
  const real = setGitRunner((args, options) => {
    // A fetch names only "origin". Never let a missing deadline flag reach a real remote.
    if (options.talksToRemote || args.includes("fetch")) return stub(args, options);
    if (args[1] !== "--get-url" && args[1] !== "get-url") return real(args, options);
    const env = {
      ...isolatedConfig,
      PATH: originalPath,
      ...(rewrite
        ? {
            GIT_CONFIG_COUNT: "1",
            GIT_CONFIG_KEY_0: `url.${rewrite.to}.insteadOf`,
            GIT_CONFIG_VALUE_0: rewrite.from,
          }
        : {}),
    };
    return real(args, { ...options, cwd: options.cwd ?? probeDir, env });
  });
  return real;
}

/** Fail each remote operation with missing credentials and collect the attempts until reset. */
export function recordMissingCredentials(): string[] {
  const attempts: string[] = [];
  interceptTransport((args) => {
    attempts.push(args[0]!);
    return { exitCode: 128, stdout: "", stderr: missingCredentials };
  });
  return attempts;
}
