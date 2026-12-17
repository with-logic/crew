/** Manifest edit output hides credentials without changing the stored line (§8.2, §9.2). */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { resetGitRunner, setGitRunner } from "../../../../src/git/exec.ts";
import { makeCrewHome } from "../../../helpers/env.ts";
import { redirectClaudeCode, restoreClaudeCode } from "../../../helpers/scoped-install.ts";
import { crew, makeProject, makeSkillRepo } from "../helpers.ts";
import { manifestOf } from "./helpers.ts";

let redirected: ReturnType<typeof redirectClaudeCode>;
beforeEach(() => {
  redirected = redirectClaudeCode();
});
afterEach(() => {
  resetGitRunner();
  restoreClaudeCode(redirected.originals);
});

const url = "https://:fixture-password@github.com/acme/skills.git";
const ref = `${url}?token=fixture-query#fixture-fragment`;
const masked = "https://***@github.com/acme/skills.git?token=***";

test.each(["--verbose", "--json"])(
  "C-REF-28 C-RC-51 C-RC-55 install and uninstall --save hide credentials with %s",
  (flag) => {
    const home = makeCrewHome();
    const project = makeProject([]);
    const local = makeSkillRepo(["alpha"]);
    const real = setGitRunner((args, options) =>
      real(
        args.map((arg) => (arg === url ? local : arg)),
        options,
      ),
    );

    const added = crew(home, project, ["install", "--save", ref, flag]);
    expect(added.code).toBe(0);
    expect(manifestOf(project)).toBe(`${ref}\n`);
    const removed = crew(home, project, ["uninstall", "--save", ref, flag]);
    expect(removed.code).toBe(0);
    expect(manifestOf(project)).not.toContain(ref);

    for (const result of [added, removed]) {
      expect(result.stdout + result.stderr).not.toContain("fixture-password");
      expect(result.stdout + result.stderr).not.toContain("fixture-query");
      expect(result.stdout + result.stderr).not.toContain("fixture-fragment");
      expect(result.stdout).toContain(masked);
    }
    if (flag === "--json") {
      expect(JSON.parse(added.stdout).saved).toEqual([masked]);
      expect(JSON.parse(removed.stdout).unsaved).toEqual([masked]);
    }
  },
);

test.each(["https://GitHub.com:443/acme/skills.git", "@acme/skills"])(
  "C-RC-51 preserves the supplied spelling of %s in saved",
  (source) => {
    const local = makeSkillRepo(["alpha"]);
    const real = setGitRunner((args, options) =>
      real(
        args.map((arg) => (arg === "https://github.com/acme/skills.git" ? local : arg)),
        options,
      ),
    );
    const run = crew(makeCrewHome(), makeProject([]), ["install", "--save", source, "--json"]);
    expect(run.code).toBe(0);
    expect(JSON.parse(run.stdout).saved).toEqual([source]);
  },
);
