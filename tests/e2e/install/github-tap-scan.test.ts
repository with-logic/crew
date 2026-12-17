/** GitHub authentication failures during bare-name discovery (§8.3, §17.1, C-INST-32). */

import { expect, test } from "bun:test";
import { chmodSync } from "node:fs";
import { runCli } from "../../../src/cli/main.ts";
import { readConfig, writeConfig } from "../../../src/config/load.ts";
import { repoClonePath } from "../../../src/core/repo-path.ts";
import { runGit } from "../../../src/git/exec.ts";
import { captureStreams, makeCrewHome } from "../../helpers/env.ts";
import { makeGitRepo, makeSkill, makeTempDir, skillFrontmatter } from "../../helpers/fixtures.ts";
import {
  githubUrl,
  recordMissingCredentials,
  useGitHubFixture,
} from "../../helpers/github-auth.ts";
import { pathTap } from "../invalid-tap-manifests/references/helpers.ts";
import { tapWithUrl } from "../verbose/helpers.ts";

useGitHubFixture();

test.each([
  ["", "", "clone"],
  ["@v1", "@v1", "clone"],
  ["@v1", "@v2", "clone"],
  ["@v1", "@v1", "fetch"],
  ["@v1", "@v2", "fetch"],
] as const)(
  "C-INST-32 %s and %s share failed clones by destination and fetches by revision (%s)",
  (ref, otherRef, operation) => {
    const home = makeCrewHome();
    tapWithUrl(home, githubUrl);
    if (operation === "fetch") {
      const cwd = repoClonePath(githubUrl, home);
      makeGitRepo(cwd);
      runGit(["remote", "add", "origin", githubUrl], { cwd });
    }
    const config = readConfig(home);
    const path = makeTempDir();
    for (const name of ["alpha", "beta"]) makeSkill(path, name, skillFrontmatter({ name }));
    writeConfig(
      {
        ...config,
        taps: [...config.taps, pathTap(path)],
      },
      home,
    );
    const attempts = recordMissingCredentials();
    for (let run = 0; run < 2; run++) {
      const capture = captureStreams();
      const code = runCli(["install", `alpha${ref}`, `beta${otherRef}`, "--dry-run"], {
        home,
        streams: capture.streams,
      });
      expect(code).toBe(0);
      expect(capture.stdout()).toContain("alpha");
      expect(capture.stdout()).toContain("beta");
      expect(attempts.splice(0)).toEqual(
        operation === "clone" || ref === otherRef
          ? [operation, "-c"]
          : [operation, "-c", operation, "-c"],
      );
    }
  },
);

test("C-INST-32 a bare-name miss reports the inaccessible private tap", () => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  recordMissingCredentials();
  const capture = captureStreams();
  expect(runCli(["install", "demo", "--dry-run"], { home, streams: capture.streams })).toBe(4);
  expect(capture.stderr()).toContain("invalid_ref");
  expect(capture.stderr()).toContain("creds");
  expect(capture.stderr()).toContain("Git has no HTTPS credentials");
  expect(capture.stderr()).toContain("gh auth setup-git");
});

for (const command of ["install", "info"]) {
  test.each(["demo@v1", "creds/demo@v1", "tools/demo", "tools/demo@v1"])(
    `C-INST-32 ${command} %s keeps private-tap guidance on a final miss`,
    (source) => {
      const home = makeCrewHome();
      tapWithUrl(home, githubUrl);
      const config = readConfig(home);
      const alias = { ...config.taps[0]!, name: "another", subpath: "other" };
      writeConfig({ ...config, taps: [...config.taps, alias] }, home);
      const attempts = recordMissingCredentials();
      const capture = captureStreams();
      const code = runCli([command, source], { home, streams: capture.streams });
      expect(attempts).toEqual(["clone", "-c"]);
      expect(code).toBe(4);
      expect(capture.stderr()).toContain("invalid_ref");
      expect(capture.stderr()).toContain(source);
      expect(capture.stderr()).not.toContain(`@${source}`);
      expect(capture.stderr()).toContain("creds");
      expect(capture.stderr()).toContain("another");
      expect(capture.stderr()).toContain("gh auth setup-git");
    },
  );
}

test("C-INST-32 a scoped miss avoids suggesting a different flag after an incomplete scan", () => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  recordMissingCredentials();
  const capture = captureStreams();
  const code = runCli(["install", "--skill", "demo"], { home, streams: capture.streams });
  expect(code).toBe(4);
  expect(capture.stderr()).not.toContain("rerun without");
  expect(capture.stderr()).toContain("gh auth setup-git");
});

test("C-INST-32 whole-tap installation reuses the failed discovery clone", () => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  const attempts = recordMissingCredentials();
  const capture = captureStreams();
  const code = runCli(["install", "creds", "--dry-run"], { home, streams: capture.streams });
  expect(code).toBe(5);
  expect(attempts).toEqual(["clone", "-c"]);
  expect(capture.stderr()).toContain("gh auth setup-git");
});

test("C-INST-32 a local permission error keeps ordinary final-miss guidance", () => {
  const home = makeCrewHome();
  const path = makeTempDir();
  writeConfig(
    {
      ...readConfig(home),
      taps: [pathTap(path)],
    },
    home,
  );
  makeSkill(path, "demo", skillFrontmatter({ name: "demo" }));
  chmodSync(path, 0);
  try {
    const capture = captureStreams();
    const code = runCli(["install", "local/demo", "--dry-run"], { home, streams: capture.streams });
    expect(code).toBe(4);
    expect(capture.stderr()).toContain("@local/demo");
    expect(capture.stderr()).not.toContain("gh auth");
    expect(capture.stderr()).not.toContain("EACCES");
  } finally {
    chmodSync(path, 0o700);
  }
});

test("C-TAP-08e a requested revision keeps validation failures alongside inaccessible taps", () => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  const config = readConfig(home);
  const path = makeTempDir();
  makeSkill(path, "broken", "name: BAD_NAME\ndescription: Invalid name");
  writeConfig({ ...config, taps: [...config.taps, pathTap(path)] }, home);
  recordMissingCredentials();
  const capture = captureStreams();
  expect(runCli(["install", "demo@v1"], { home, streams: capture.streams })).toBe(4);
  expect(capture.stderr()).toContain("gh auth setup-git");
  expect(capture.stderr()).toContain("broken");
  expect(capture.stderr()).toContain("invalid_skill");
});

test("C-INST-32 an unknown --tap name at a revision needs no login advice", () => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  recordMissingCredentials();
  const capture = captureStreams();
  expect(runCli(["install", "--tap", "unknown@v1"], { home, streams: capture.streams })).toBe(4);
  expect(capture.stderr()).not.toContain("gh auth");
});

test.each([
  ["pinned dependency", "creds/tools/demo@v1"],
  ["Git dependency", "@acme/skills//demo"],
  ["Git root", null],
] as const)("C-INST-32 a %s reuses a failed discovery clone", (_, dep) => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  const config = readConfig(home);
  const path = makeTempDir();
  makeSkill(
    path,
    "alpha",
    skillFrontmatter({ name: "alpha", dependencies: dep ? [JSON.stringify(dep)] : [] }),
  );
  writeConfig({ ...config, taps: [...config.taps, pathTap(path)] }, home);
  const attempts = recordMissingCredentials();
  const capture = captureStreams();
  const args = ["install", "alpha", "--dry-run"];
  if (!dep) args.push("@acme/skills//demo");
  const code = runCli(args, { home, streams: capture.streams });
  expect(code).toBe(5);
  expect(attempts).toEqual(["clone", "-c"]);
});
