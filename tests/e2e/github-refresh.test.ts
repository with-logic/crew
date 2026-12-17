/** GitHub auth hints survive shared tap refresh failures (§10.1, §16.3, §17.1). */

import { expect, test } from "bun:test";
import { runCli } from "../../src/cli/main.ts";
import { readConfig, writeConfig } from "../../src/config/load.ts";
import { repoClonePath } from "../../src/core/repo-path.ts";
import { runGit } from "../../src/git/exec.ts";
import { captureStreams, makeCrewHome } from "../helpers/env.ts";
import { makeGitRepo } from "../helpers/fixtures.ts";
import { githubUrl, interceptTransport, useGitHubFixture } from "../helpers/github-auth.ts";
import { tapWithUrl } from "./verbose/helpers.ts";

useGitHubFixture();

function refresh(...args: string[]) {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  const config = readConfig(home);
  const alias = { ...config.taps[0]!, name: "alias", subpath: "another" };
  writeConfig({ ...config, taps: [...config.taps, alias] }, home);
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
  const code = runCli(args, { home, streams: capture.streams });
  return { code, commands, out: capture.stdout(), err: capture.stderr() };
}

test.each(["tap update", "update", "update --dry-run", "outdated"])(
  "C-INST-27 %s gives recovery instructions for both aliases",
  (args) => {
    const { out, commands } = refresh(...args.split(" "));
    expect(commands).toEqual(["fetch"]);
    expect(out.match(/GitHub rejected the HTTPS credentials/g)).toHaveLength(2);
    expect(out.match(/gh auth setup-git/g)).toHaveLength(2);
    expect(out.match(/git@github.com:acme\/skills.git/g)).toHaveLength(2);
  },
);

test("C-INST-27 preserves the hint on quiet named-tap errors and JSON rows", () => {
  const quiet = refresh("update", "--quiet", "creds");
  expect(quiet.code).toBe(1);
  expect(quiet.err).toContain("gh auth setup-git");
  const json = refresh("tap", "update", "--json");
  expect(json.code).toBe(1);
  const rows = JSON.parse(json.out).rows;
  expect(rows[0].error.code).toBe("source_unreachable");
  expect(rows[0].error.remedy).toContain("gh auth setup-git");
  expect(rows[1].error).toEqual(rows[0].error);
});

test("C-INST-27 search gives recovery instructions for uncloned taps", () => {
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
