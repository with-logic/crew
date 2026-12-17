/** GitHub authentication fixtures with isolated Git configuration and no live transport (§17.1). */

import { afterEach, beforeEach } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type GitRunner, resetGitRunner, setGitRunner } from "../../src/git/exec.ts";
import { makeTempDir } from "./fixtures.ts";

export const githubUrl = "https://github.com/acme/skills.git";
export const missingCredentials =
  "fatal: could not read Username for 'https://github.com': terminal prompts disabled";

const originalPath = process.env["PATH"]!;
export const isolatedConfig = {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_COUNT: "0",
};

export function useGitHubFixture(): () => string {
  let bin: string;
  beforeEach(() => {
    bin = makeTempDir();
    writeFileSync(join(bin, "gh"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    process.env["PATH"] = `${bin}:${originalPath}`;
  });
  afterEach(() => {
    resetGitRunner();
    process.env["PATH"] = originalPath;
  });
  return () => bin;
}

// Exercise Git's real URL expansion, independent of the developer's insteadOf rules.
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
