/** GitHub auth hints survive shared tap refresh failures (§10.1, §16.3, §17.1). */

import { expect, test } from "bun:test";
import { join } from "node:path";
import { runCli } from "../../src/cli/main.ts";
import { readConfig, writeConfig } from "../../src/config/load.ts";
import { legacyTapPath } from "../../src/core/paths.ts";
import { repoClonePath } from "../../src/core/repo-path.ts";
import { runGit } from "../../src/git/exec.ts";
import { captureStreams, makeCrewHome } from "../helpers/env.ts";
import { makeGitRepo, makeSkill, makeTempDir, skillFrontmatter } from "../helpers/fixtures.ts";
import {
  githubUrl,
  interceptTransport,
  missingCredentials,
  recordMissingCredentials,
  useGitHubFixture,
} from "../helpers/github-auth.ts";
import { pathTap } from "./invalid-tap-manifests/references/helpers.ts";
import { tapWithUrl } from "./verbose/helpers.ts";

useGitHubFixture();

const rejection = "GitHub rejected the HTTPS credentials for github.com";

function configureAliases(home: string) {
  tapWithUrl(home, githubUrl);
  const config = readConfig(home);
  const alias = { ...config.taps[0]!, name: "alias", subpath: "another" };
  writeConfig({ ...config, taps: [...config.taps, alias] }, home);
}

function refresh(args: string, home = makeCrewHome()) {
  configureAliases(home);
  const cwd = repoClonePath(githubUrl, home);
  makeGitRepo(cwd);
  runGit(["remote", "add", "origin", githubUrl], { cwd });
  const commands: string[] = [];
  interceptTransport((command) => {
    commands.push(command[0]!);
    return {
      exitCode: 128,
      stdout: "",
      stderr: `fatal: Authentication failed for '${githubUrl}/'`,
    };
  });
  const capture = captureStreams();
  const code = runCli(args.split(" "), { home, streams: capture.streams });
  return { code, commands, out: capture.stdout(), err: capture.stderr() };
}

test.each(["tap update", "update", "update --dry-run", "outdated"])(
  "C-INST-31 %s gives recovery instructions for both aliases",
  (args) => {
    const { out, commands } = refresh(args);
    expect(commands).toEqual(["fetch"]);
    expect(out.match(/GitHub rejected the HTTPS credentials/g)).toHaveLength(2);
    expect(out.match(/gh auth setup-git/g)).toHaveLength(2);
    expect(out.match(/git@github.com:acme\/skills.git/g)).toHaveLength(2);
  },
);

test("C-CLI-06 C-INST-31 quiet tap update reports both failed taps on stderr", () => {
  const quiet = refresh("tap update --quiet", makeTempDir("crew?token=fixture-secret-"));
  expect(quiet.code).toBe(1);
  expect(quiet.out).toBe("");
  expect(quiet.err).toContain("tap creds: failed (source_unreachable)");
  expect(quiet.err).toContain("tap alias: failed (source_unreachable)");
  expect(quiet.err).not.toContain("fixture-secret");
  expect(quiet.err.match(/GitHub rejected the HTTPS credentials for github.com/g)).toHaveLength(2);
  expect(quiet.err.match(/gh auth setup-git/g)).toHaveLength(2);
});

test("C-INST-31 preserves the hint on quiet named-tap errors and JSON rows", () => {
  const quiet = refresh("update --quiet creds");
  expect(quiet.code).toBe(1);
  expect(quiet.err).toContain(rejection);
  expect(quiet.err).toContain("gh auth setup-git");
  const json = refresh("tap update --json", makeTempDir("crew?token=fixture-secret-"));
  expect(json.code).toBe(1);
  expect(json.out).not.toContain("fixture-secret");
  const rows = JSON.parse(json.out).rows;
  expect(rows[0].error.code).toBe("source_unreachable");
  expect(rows[0].error.message).toContain(rejection);
  expect(rows[0].error.remedy).toContain("gh auth setup-git");
  expect(rows[1].error).toEqual(rows[0].error);
});

test("C-INST-31 search gives recovery instructions for uncloned taps", () => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  interceptTransport(() => ({
    exitCode: 128,
    stdout: "",
    stderr: `fatal: Authentication failed for '${githubUrl}/'`,
  }));
  const capture = captureStreams();
  expect(runCli(["search", "--tap", "creds"], { home, streams: capture.streams })).toBe(0);
  expect(capture.stderr()).toContain("GitHub rejected the HTTPS credentials");
  expect(capture.stderr()).toContain("gh auth setup-git");
  expect(capture.stderr()).not.toContain("back online");
});

test("C-INST-32 search shares one missing clone retry, with a warning for each tap", () => {
  const home = makeCrewHome();
  configureAliases(home);
  const commands = recordMissingCredentials();
  const capture = captureStreams();
  expect(runCli(["search", "--json"], { home, streams: capture.streams })).toBe(0);
  expect(commands).toEqual(["clone", "-c"]);
  const warnings = JSON.parse(capture.stdout()).warnings;
  expect(warnings).toHaveLength(2);
  expect(warnings[0]).toContain("tap `creds`");
  expect(warnings[1]).toContain("tap `alias`");
  for (const warning of warnings) expect(warning).toContain("gh auth setup-git");
});

test.each([
  [Object.assign(new Error("permission denied"), { code: "EACCES" }), "EACCES"],
  [new Error("spawn failed"), "source_unreachable"],
] as const)("tap refresh maps %s to %s without inventing a remedy", (error, code) => {
  const home = makeCrewHome();
  configureAliases(home);
  interceptTransport(() => {
    throw error;
  });
  const capture = captureStreams();
  expect(runCli(["tap", "update", "--json"], { home, streams: capture.streams })).toBe(1);
  const rows = JSON.parse(capture.stdout()).rows;
  expect(rows[0].error).toEqual({ code, message: error.message });
  expect(rows[1].error).toEqual(rows[0].error);
});

test("C-TAP-29 search still reads an alias whose legacy clone becomes available", () => {
  const home = makeCrewHome();
  configureAliases(home);
  const legacy = legacyTapPath("alias", home);
  makeSkill(legacy, "another", skillFrontmatter({ name: "local-skill" }));
  makeGitRepo(legacy);
  const commands = recordMissingCredentials();
  const capture = captureStreams();
  expect(runCli(["search", "--json"], { home, streams: capture.streams })).toBe(0);
  expect(commands).toEqual(["clone", "-c"]);
  const { hits, warnings } = JSON.parse(capture.stdout());
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("tap `creds`");
  expect(hits).toMatchObject([{ tap: "alias", name: "local-skill" }]);
});

test.each([
  [missingCredentials, "Git has no HTTPS credentials", "gh auth setup-git"],
  ["fatal: Could not resolve host: github.com", "does not match", "@creds/demo"],
] as const)("C-INST-32 a named tap miss retains guidance for %s", (stderr, message, remedy) => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  interceptTransport(() => ({ exitCode: 128, stdout: "", stderr }));
  const capture = captureStreams();
  const code = runCli(["install", "creds/demo", "--dry-run"], { home, streams: capture.streams });
  expect(code).toBe(4);
  expect(capture.stderr()).toContain("invalid_ref");
  expect(capture.stderr()).toContain(message);
  expect(capture.stderr()).toContain(remedy);
});

test("C-INST-32 an unreadable named tap still permits a matching namespace", () => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  const config = readConfig(home);
  const path = makeTempDir();
  makeSkill(join(path, "skills", "creds"), "demo", skillFrontmatter({ name: "demo" }));
  writeConfig({ ...config, taps: [...config.taps, pathTap(path)] }, home);
  interceptTransport(() => ({ exitCode: 128, stdout: "", stderr: missingCredentials }));
  const capture = captureStreams();
  const code = runCli(["install", "creds/demo", "--dry-run"], { home, streams: capture.streams });
  expect(code).toBe(0);
  expect(capture.stdout()).toContain("demo");
});

test.each(["it's", "my skills", "repo?ref=two words"])(
  "C-REF-28 quiet refresh hides a fragment in %s",
  (name) => {
    const home = makeCrewHome();
    const url = `https://github.com/acme/${name}#access_token=fixture-secret`;
    tapWithUrl(home, url);
    interceptTransport(() => ({
      exitCode: 128,
      stdout: "",
      stderr: `fatal: cannot access '${url}'`,
    }));
    const capture = captureStreams();
    expect(runCli(["tap", "update", "--quiet"], { home, streams: capture.streams })).toBe(1);
    expect(capture.stderr()).toContain("source_unreachable");
    expect(capture.stderr()).not.toContain("fixture-secret");
  },
);
