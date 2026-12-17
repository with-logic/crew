/** GitHub HTTPS authentication boundaries for remote git operations (§17.1, C-INST-27). */

import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CrewError } from "../../src/core/errors.ts";
import { type GitRunOptions, runGit } from "../../src/git/exec.ts";
import { cloneRepo, fetchRefs } from "../../src/git/repo/index.ts";
import { remoteCommitOf } from "../../src/git/repo/remote.ts";
import { makeGitRepo, makeTempDir } from "../helpers/fixtures.ts";
import {
  interceptTransport,
  isolatedConfig,
  missingCredentials as missing,
  githubUrl as url,
  useGitHubFixture,
} from "../helpers/github-auth.ts";

const bin = useGitHubFixture();
const unreachable = { code: "source_unreachable", exitCode: 5 };

function failureOf(operation: () => unknown): CrewError {
  try {
    operation();
  } catch (error) {
    if (error instanceof CrewError) return error;
    throw error;
  }
  throw new Error("Expected a CrewError");
}

test("C-INST-27 a public or authenticated repository succeeds on the first attempt", () => {
  let attempts = 0;
  interceptTransport((args, options) => {
    attempts++;
    expect(args).toEqual(["clone", url, bin()]);
    expect(options.env?.["GIT_TERMINAL_PROMPT"]).toBe("0");
    return { exitCode: 0, stdout: "", stderr: "" };
  });
  cloneRepo(url, bin(), true);
  expect(attempts).toBe(1);
});

test.each([
  "git@github.com:acme/skills.git",
  "ssh://git@github.com/acme/skills.git",
  "http://github.com/acme/skills.git",
  "https://other.example/acme/skills.git",
  "https://github.com.example.org/acme/skills.git",
  "https://github.com@other.example/acme/skills.git",
  "https://user@github.com/acme/skills.git",
  "https://user:pass@github.com/acme/skills.git",
  "https://github.com:8443/acme/skills.git",
])("C-INST-28 leaves %s alone even on a matching diagnostic", (remote) => {
  const calls: GitRunOptions[] = [];
  interceptTransport((_, options) => {
    calls.push(options);
    return { exitCode: 128, stdout: "", stderr: missing };
  });
  expect(failureOf(() => remoteCommitOf(remote, null))).toMatchObject(unreachable);
  expect(calls).toHaveLength(1);
  expect(calls[0]!.env).toEqual(/^https:.*@github\.com/.test(remote) ? { LC_ALL: "C" } : undefined);
});

test.each([
  [128, "fatal: Authentication failed for 'https://github.com/acme/skills.git/'"],
  [128, "remote: Repository not found."],
  [128, "fatal: The requested URL returned error: 403"],
  [128, "fatal: Could not resolve host: github.com"],
  [128, missing.replace("github.com", "mirror.example")],
  [128, `remote: ${missing}`],
  [124, missing],
] as const)("C-INST-28 no retry on exit %i with %s", (exitCode, stderr) => {
  let attempts = 0;
  interceptTransport(() => {
    attempts++;
    return { exitCode, stdout: "", stderr };
  });
  expect(failureOf(() => remoteCommitOf(url, null))).toMatchObject(unreachable);
  expect(attempts).toBe(1);
});

test("C-INST-27 fetch uses the cached clone's actual origin and working directory", () => {
  const cwd = makeTempDir();
  makeGitRepo(cwd);
  runGit(["remote", "add", "origin", url], { cwd });
  const attempts: (readonly string[])[] = [];
  interceptTransport((args, options) => {
    expect(args).toContain("fetch");
    attempts.push(args);
    expect(options.cwd).toBe(cwd);
    expect(options.talksToRemote).toBe(true);
    return args.includes("-c")
      ? { exitCode: 0, stdout: "", stderr: "" }
      : { exitCode: 128, stdout: "", stderr: missing };
  });
  fetchRefs(cwd);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]!.slice(4)).toEqual([...attempts[0]!]);
});

// Exercise Git's real credential protocol without any network transport.
test("C-INST-27 remote lookup isolates the GitHub CLI helper from existing storage", () => {
  const events = join(bin(), "events");
  writeFileSync(
    join(bin(), "gh"),
    [
      "#!/bin/sh",
      'echo "$@" >> "$EVENTS"',
      'if [ "$3" = get ]; then printf "username=fixture\\npassword=fixture\\n"; fi',
    ].join("\n"),
  );
  const lookup =
    "printf 'protocol=https\\nhost=github.com\\npath=acme/skills.git\\n\\n' | git credential fill";
  const real = interceptTransport((args, options) => {
    const index = args.indexOf("ls-remote");
    expect(args.slice(index)).toEqual(["ls-remote", "--", url, "HEAD"]);
    const result = real(
      [
        "-c",
        'credential.helper=!f() { echo "original $1" >> "$EVENTS"; }; f',
        "-c",
        "credential.useHttpPath=true",
        ...args.slice(0, index),
        "-c",
        `alias.probe=!creds=$( ${lookup} ) && echo "$creds" | git credential approve`,
        "probe",
      ],
      {
        ...options,
        cwd: bin(),
        env: {
          ...options.env,
          EVENTS: events,
          ...isolatedConfig,
          GIT_ASKPASS: "/usr/bin/false",
        },
      },
    );
    return { ...result, stdout: `${"a".repeat(40)}\tHEAD\n` };
  });
  expect(remoteCommitOf(url, null)).toBe("a".repeat(40));
  expect(readFileSync(events, "utf8").trim().split("\n")).toEqual([
    "original get",
    "auth git-credential get",
    "auth git-credential store",
  ]);
});

const github = "https://github.com/";
test.each([
  [github, "https://mirror.example/"],
  [github, "https://ci-bot@github.com/"],
  [github, "git@github.com:"],
  ["https://ci-bot@mirror.example/", github],
] as const)("C-INST-28 respects the Git URL rewrite from %s to %s", (from, to) => {
  const source = url.replace(github, from);
  const cwd = makeTempDir();
  makeGitRepo(cwd);
  runGit(["remote", "add", "origin", source], { cwd });
  const calls: string[] = [];
  interceptTransport(
    (args, options) => {
      calls.push(args[0]!);
      expect(options.env).toEqual(to.endsWith("github.com/") ? { LC_ALL: "C" } : undefined);
      return { exitCode: 128, stdout: "", stderr: missing };
    },
    { from, to },
  );
  expect(failureOf(() => cloneRepo(source, bin()))).toMatchObject(unreachable);
  expect(failureOf(() => remoteCommitOf(source, null))).toMatchObject(unreachable);
  expect(failureOf(() => fetchRefs(cwd))).toMatchObject(unreachable);
  expect(calls).toEqual(["clone", "ls-remote", "fetch"]);
});

test.each([
  ["https://mirror.example/skills.git", missing],
  ["https://github.com:443/acme/skills.git", missing.replace("github.com", "github.com:443")],
] as const)("C-INST-28 %s retries clone, lookup and fetch", (source, stderr) => {
  const cwd = makeTempDir();
  makeGitRepo(cwd);
  runGit(["remote", "add", "origin", source], { cwd });
  const calls: string[] = [];
  interceptTransport(
    (args, options) => {
      expect(options.env?.["GIT_TERMINAL_PROMPT"]).toBe("0");
      expect(args).toContain(args.includes("fetch") ? "origin" : source);
      calls.push(args[0]!);
      return { exitCode: 128, stdout: "", stderr };
    },
    { from: "https://mirror.example/", to: "https://github.com/acme/" },
  );
  const clone = failureOf(() => cloneRepo(source, bin()));
  expect(clone).toMatchObject(unreachable);
  expect(clone.remedy).toContain("git@github.com:acme/skills.git");
  expect(failureOf(() => remoteCommitOf(source, null))).toMatchObject(unreachable);
  expect(failureOf(() => fetchRefs(cwd))).toMatchObject(unreachable);
  expect(calls).toEqual(["clone", "-c", "ls-remote", "-c", "fetch", "-c"]);
});
