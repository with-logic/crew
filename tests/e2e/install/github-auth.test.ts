/** GitHub HTTPS credentials and recovery through the CLI (§13, §17.1, C-INST-27). */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../../../src/cli/main.ts";
import { resetGitRunner, setGitRunner } from "../../../src/git/exec.ts";
import { captureStreams, makeCrewHome } from "../../helpers/env.ts";
import { makeSkillsRepo, makeTempDir } from "../../helpers/fixtures.ts";

const url = "https://github.com/acme/skills.git";
const missing =
  "fatal: could not read Username for 'https://github.com': terminal prompts disabled";
const originalPath = process.env["PATH"]!;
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

function install(...flags: string[]) {
  const home = makeCrewHome();
  const capture = captureStreams();
  const code = runCli(["install", "@acme/skills", "--agent", "claude-code", ...flags], {
    home,
    streams: capture.streams,
  });
  return { code, home, out: capture.stdout(), err: capture.stderr() };
}

test("C-INST-27 missing credentials retry the same clone once and keep the HTTPS source", () => {
  const local = makeSkillsRepo(["demo"]);
  const commands: (readonly string[])[] = [];
  const real = setGitRunner((args, options) => {
    if (!(args.includes("clone") && args.includes(url))) return real(args, options);
    commands.push(args);
    expect(options.talksToRemote).toBe(true);
    expect(options.env).toMatchObject({ GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" });
    if (commands.length === 1) {
      return { exitCode: 128, stdout: "", stderr: `Cloning into 'repo'...\n${missing}\n` };
    }
    // Exercise real clone, resolution and installation with a local source.
    const clone = args.slice(args.indexOf("clone"));
    return real(
      clone.map((arg) => (arg === url ? `file://${local}` : arg)),
      options,
    );
  });
  const { code, home, err } = install("--verbose");
  expect(code).toBe(0);
  expect(commands).toHaveLength(2);
  expect(commands[0]![0]).toBe("clone");
  expect(commands[1]).toEqual([
    "-c",
    "credential.https://github.com.helper=",
    "-c",
    "credential.https://github.com.helper=!gh auth git-credential",
    ...commands[0]!,
  ]);
  const config = readFileSync(join(home, "config.yaml"), "utf8");
  expect(config).toContain(url);
  expect(config).not.toContain("git-credential");
  expect(err).toContain("Retrying with GitHub CLI");
});

test("C-INST-27 no gh gives an actionable human error without retrying", () => {
  process.env["PATH"] = makeTempDir();
  let attempts = 0;
  setGitRunner(() => {
    attempts++;
    return { exitCode: 128, stdout: "", stderr: missing };
  });
  const { code, err } = install();
  expect(attempts).toBe(1);
  expect(code).toBe(5);
  expect(err).toContain("source_unreachable");
  expect(err).toContain("authenticate to github.com over HTTPS");
  expect(err).toContain("gh auth setup-git --hostname github.com");
  expect(err).toContain("git@github.com:acme/skills.git");
});

test("C-INST-27 a failed retry retains the JSON contract and hides the prompt username", () => {
  let attempts = 0;
  setGitRunner(() => {
    attempts++;
    return {
      exitCode: 128,
      stdout: "",
      stderr:
        "fatal: could not read Password for 'https://PRIVATE_USER@github.com/acme/skills.git': terminal prompts disabled",
    };
  });
  const { code, out, err } = install("--json", "--verbose");
  expect(code).toBe(5);
  expect(attempts).toBe(2);
  expect(out + err).not.toContain("PRIVATE_USER");
  expect(JSON.parse(out).error).toEqual({
    name: "source_unreachable",
    message: expect.stringContaining("authenticate to github.com over HTTPS"),
    details: { url },
  });
});

test("C-INST-27 a network failure on retry is reported as such", () => {
  let attempts = 0;
  setGitRunner(() => ({
    exitCode: 128,
    stdout: "",
    stderr: ++attempts === 1 ? missing : "fatal: connection refused",
  }));
  const { code, err } = install();
  expect(code).toBe(5);
  expect(attempts).toBe(2);
  expect(err).toContain("connection refused");
  expect(err).not.toContain("gh auth");
});
