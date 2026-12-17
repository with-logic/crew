/** GitHub authentication state is scoped to synchronous commands (§17.1). */

import { afterEach, expect, test } from "bun:test";
import { CrewError } from "../../src/core/errors.ts";
import { resetGitRunner, setGitRunner } from "../../src/git/exec.ts";
import { cloneRepo } from "../../src/git/repo/index.ts";
import {
  GitHubAuthError,
  shareAuthFailure,
  withGitHubUrlCache,
} from "../../src/git/repo/operation.ts";
import { remoteCommitOf } from "../../src/git/repo/remote.ts";
import { githubUrl } from "../helpers/github-auth.ts";

afterEach(resetGitRunner);

test.each([true, false])("a nested command restores the outer URL cache (throws: %s)", (throws) => {
  let probes = 0;
  setGitRunner((args) => {
    const probe = args[1] === "--get-url";
    if (probe) probes++;
    return { exitCode: 0, stdout: probe ? githubUrl : "", stderr: "" };
  });
  const lookup = () => remoteCommitOf(githubUrl, null);
  withGitHubUrlCache(() => {
    lookup();
    expect(probes).toBe(1);
    const nested = () =>
      withGitHubUrlCache(() => {
        lookup();
        lookup();
        if (throws) throw new Error("nested failure");
      });
    if (throws) expect(nested).toThrow("nested failure");
    else nested();
    expect(probes).toBe(2);
    lookup();
    expect(probes).toBe(2);
  });
  lookup();
  expect(probes).toBe(3);
});

test("only authentication failures are reused, even for the same exit code", () => {
  const failures = new Map<string, GitHubAuthError>();
  const network = new CrewError("source_unreachable", "network unavailable");
  const auth = new GitHubAuthError("missing credentials", {}, "sign in");
  let attempts = 0;
  function attempt(error: CrewError): void {
    shareAuthFailure(failures, "clone", () => {
      attempts++;
      throw error;
    });
  }
  expect(() => attempt(network)).toThrow(network);
  expect(() => attempt(auth)).toThrow(auth);
  expect(() => attempt(network)).toThrow(auth);
  expect(attempts).toBe(2);
});

test("an explicit username gets missing-password guidance without a retry", () => {
  const source = "https://fixture-user@github.com/acme/skills.git";
  let attempts = 0;
  setGitRunner((args, options) => {
    if (args[1] === "--get-url") return { exitCode: 0, stdout: source, stderr: "" };
    attempts++;
    expect(options.env).toEqual({ LC_ALL: "C" });
    return {
      exitCode: 128,
      stdout: "",
      stderr:
        "fatal: could not read Password for 'https://fixture-user@github.com': terminal prompts disabled",
    };
  });
  try {
    remoteCommitOf(source, null);
    throw new Error("expected a GitHub authentication error");
  } catch (err) {
    if (!(err instanceof GitHubAuthError)) throw err;
    expect(err.message).not.toContain("fixture-user");
    expect(err.remedy).toContain("URL or Git rewrite");
    expect(err.remedy).toContain("optional");
  }
  expect(attempts).toBe(1);
});

test("C-INST-28 a successful clone passes explicit credentials through unchanged", () => {
  const source = "https://fixture-user:fixture-pass@github.com/acme/skills.git";
  const attempts: (readonly string[])[] = [];
  setGitRunner((args, options) => {
    if (args[1] === "--get-url") return { exitCode: 0, stdout: source, stderr: "" };
    attempts.push(args);
    expect(options.env).toEqual({ LC_ALL: "C" });
    return { exitCode: 0, stdout: "", stderr: "" };
  });
  cloneRepo(source, "dest", true);
  expect(attempts).toEqual([["clone", source, "dest"]]);
});
