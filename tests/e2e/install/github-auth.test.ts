/** GitHub HTTPS credentials and recovery through the CLI (§13, §17.1, C-INST-27). */

import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../../../src/cli/main.ts";
import { captureStreams, makeCrewHome } from "../../helpers/env.ts";
import { makeSkillsRepo, makeTempDir } from "../../helpers/fixtures.ts";

import {
  interceptTransport,
  missingCredentials as missing,
  githubUrl as url,
  useGitHubFixture,
} from "../../helpers/github-auth.ts";

const bin = useGitHubFixture();

function install(...flags: string[]) {
  return installSource("@acme/skills", ...flags);
}

function installSource(ref: string, ...flags: string[]) {
  const home = makeCrewHome();
  const capture = captureStreams();
  const code = runCli(["install", ref, "--agent", "claude-code", ...flags], {
    home,
    streams: capture.streams,
  });
  return { code, home, out: capture.stdout(), err: capture.stderr() };
}

test("C-INST-27 missing credentials retry the same clone once and keep the HTTPS source", () => {
  const globalConfig = join(bin(), "gitconfig");
  const sentinel = "[user]\n  name = Fixture\n";
  writeFileSync(globalConfig, sentinel);
  const local = makeSkillsRepo(["demo"]);
  const commands: (readonly string[])[] = [];
  const real = interceptTransport((args, options) => {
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
  expect(readFileSync(globalConfig, "utf8")).toBe(sentinel);
  expect(err).toContain("Retrying with GitHub CLI");
});

test("C-INST-29 no gh gives an actionable human error without retrying", () => {
  process.env["PATH"] = makeTempDir();
  let attempts = 0;
  interceptTransport(() => {
    attempts++;
    return { exitCode: 128, stdout: "", stderr: missing };
  });
  const { code, err } = install();
  expect(attempts).toBe(1);
  expect(code).toBe(5);
  expect(err).toContain("source_unreachable");
  expect(err).toContain("Git has no HTTPS credentials for github.com");
  expect(err).toContain("Install GitHub CLI");
  expect(err).toContain("gh auth setup-git --hostname github.com");
  expect(err).toContain("git@github.com:acme/skills.git");
});

test("C-INST-29 a failed retry retains the JSON contract and hides the prompt username", () => {
  let attempts = 0;
  interceptTransport(() => {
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
    message: expect.stringContaining("Git has no HTTPS credentials for github.com"),
    details: { url },
  });
});

test("C-INST-29 a network failure on retry is reported as such", () => {
  let attempts = 0;
  interceptTransport(() => ({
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

test("C-INST-28 password-only URL credentials survive parsing without fallback or disclosure", () => {
  const source = "https://:PRIVATE_FIXTURE@github.com/acme/skills.git";
  let attempts = 0;
  interceptTransport((args, options) => {
    attempts++;
    expect(args).toContain(source);
    expect(options.env).toEqual({ LC_ALL: "C" });
    return { exitCode: 128, stdout: "", stderr: missing };
  });
  const { code, out, err } = installSource(source, "--verbose", "--json");
  expect(code).toBe(5);
  expect(attempts).toBe(1);
  expect(out + err).not.toContain("PRIVATE_FIXTURE");
  expect(JSON.parse(out).error.message).toContain("Git has no HTTPS credentials");
});

test.each([
  [url, "acme/skills"],
  ["https://:fixture-secret@github.com/acme/skills.git", "acme/skills"],
  [`${url}/extra`, "OWNER/REPO"],
])("C-INST-29 rejected credentials get guidance with a safe SSH example for %s", (source, slug) => {
  let attempts = 0;
  interceptTransport(() => {
    attempts++;
    return { exitCode: 128, stdout: "", stderr: `fatal: Authentication failed for '${source}/'` };
  });
  const { code, err } = installSource(source);
  expect(attempts).toBe(1);
  expect(code).toBe(5);
  expect(err).toContain("source_unreachable");
  expect(err).not.toContain("fixture-secret");
  if (source.includes("@")) expect(err).toContain("URL or Git rewrite");
  expect(err).toContain("GitHub rejected the HTTPS credentials");
  expect(err).toContain("gh auth setup-git --hostname github.com");
  expect(err).toContain(`git@github.com:${slug}.git`);
});

test.each(["clone", "ls-remote"])(
  "C-REF-28 %s errors hide shorthand URL fragments",
  (operation) => {
    const home = makeCrewHome();
    const cwd = makeTempDir();
    const source = "gh:acme/skills#access_token=fixture-secret";
    const args = ["install", "--json", "--verbose"];
    if (operation === "ls-remote") {
      writeFileSync(join(cwd, ".crewrc"), `${source}\n`);
      args.push("--latest");
    } else args.push(source);
    interceptTransport((command) => {
      expect(command).toContain(operation);
      expect(command.join(" ")).not.toContain("fixture-secret");
      return {
        exitCode: 128,
        stdout: "",
        stderr:
          "fatal: cannot access 'https://github.com/acme/skills?ref=main#access_token=fixture-secret.git'",
      };
    });
    const capture = captureStreams();
    const code = runCli(args, { home, cwd, streams: capture.streams });
    expect(code).toBe(5);
    expect(JSON.parse(capture.stdout()).error.name).toBe("source_unreachable");
    expect(capture.stdout() + capture.stderr()).not.toContain("fixture-secret");
  },
);
