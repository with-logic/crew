/** Manifest edit output hides credentials without changing the stored line (§8.2, §9.2). */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { resetGitRunner, setGitRunner } from "../../../../src/git/exec.ts";
import { parseRef } from "../../../../src/refs/parse.ts";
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

const repo = "github.com/acme/skills.git";
const https = `https://${repo}`;

function serveLocally(url: string): void {
  const local = makeSkillRepo(["alpha"]);
  const real = setGitRunner((args, options) =>
    real(
      args.map((arg) => (arg === url ? local : arg)),
      options,
    ),
  );
}

for (const flag of ["--verbose", "--json"]) {
  test.each([
    [`https://:fixture-secret@${repo}`, `https://***@${repo}`],
    [`https://fixture-secret@${repo}`, `https://***@${repo}`],
    [`${https}?token=fixture-secret`, `${https}?token=***`],
    [`${https}#access_token=fixture-secret`, https],
    [`${repo}#access_token=fixture-secret`, repo],
    ["gh:acme/skills#access_token=fixture-secret", "gh:acme/skills"],
    ["gl:acme/skills#access_token=fixture-secret", "gl:acme/skills"],
    ["bb:acme/skills#access_token=fixture-secret", "bb:acme/skills"],
    ["@acme/skills#access_token=fixture-secret", "@acme/skills"],
  ] as const)(
    `C-REF-28 C-RC-51 C-RC-55 install and uninstall --save ${flag} mask %s`,
    (ref, masked) => {
      const home = makeCrewHome();
      const project = makeProject([]);
      const source = parseRef(ref, project);
      if (source.type !== "git") throw new Error("Expected a Git source");
      serveLocally(source.url);

      const added = crew(home, project, ["install", "--save", ref, flag]);
      expect(added.code).toBe(0);
      expect(manifestOf(project)).toBe(`${ref}\n`);
      const removed = crew(home, project, ["uninstall", "--save", ref, flag]);
      expect(removed.code).toBe(0);
      expect(manifestOf(project)).not.toContain(ref);

      for (const result of [added, removed]) {
        expect(result.stdout + result.stderr).not.toContain("fixture-secret");
        expect(result.stdout).toContain(masked);
      }
      if (flag === "--json") {
        expect(JSON.parse(added.stdout).saved).toEqual([masked]);
        expect(JSON.parse(removed.stdout).unsaved).toEqual([masked]);
      }
    },
  );
}

test.each(["https://GitHub.com:443/acme/skills.git", "@acme/skills"])(
  "C-RC-51 preserves the supplied spelling of %s in saved",
  (source) => {
    serveLocally(https);
    const run = crew(makeCrewHome(), makeProject([]), ["install", "--save", source, "--json"]);
    expect(run.code).toBe(0);
    expect(JSON.parse(run.stdout).saved).toEqual([source]);
  },
);
