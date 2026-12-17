/** Update refresh and source preparation share authentication failures (§6, §10.1, §17.1). */

import { expect, test } from "bun:test";
import { runCli } from "../../src/cli/main.ts";
import { repoClonePath } from "../../src/core/repo-path.ts";
import type { StateEntry } from "../../src/core/types.ts";
import { runGit } from "../../src/git/exec.ts";
import type { UpdateRow } from "../../src/install/update/types.ts";
import { writeState } from "../../src/state/load.ts";
import { captureStreams, makeCrewHome } from "../helpers/env.ts";
import { makeGitRepo, makeSkill, skillFrontmatter } from "../helpers/fixtures.ts";
import { githubUrl, recordMissingCredentials, useGitHubFixture } from "../helpers/github-auth.ts";
import { tapWithUrl } from "./verbose/helpers.ts";

useGitHubFixture();

function entry(name: string, ref: string): StateEntry {
  return {
    name,
    source: { tap: "creds", path: name },
    ref,
    resolved_sha: "a".repeat(40),
    content_hash: "sha256:abc",
    scope: "user",
    installed_at: "2026-01-01T00:00:00Z",
    agents: ["claude-code"],
    pinned: false,
    explicit: true,
    required_by: [],
  };
}

test.each(["clone", "fetch"])(
  "C-TAP-28c update and outdated reuse a failed %s across refs but still read local revisions",
  (operation) => {
    const home = makeCrewHome();
    tapWithUrl(home, githubUrl);
    const installations = [entry("alpha", "v1"), entry("beta", "v2")];
    if (operation === "fetch") {
      const cwd = repoClonePath(githubUrl, home);
      makeSkill(cwd, "local", skillFrontmatter({ name: "local" }));
      makeGitRepo(cwd);
      runGit(["remote", "add", "origin", githubUrl], { cwd });
      installations.push(entry("local", "main"));
    }
    writeState({ schema_version: 1, installations }, home);
    const attempts = recordMissingCredentials();
    for (const command of ["update", "outdated"]) {
      const capture = captureStreams();
      const code = runCli([command, "--json"], { home, streams: capture.streams });
      expect(code).toBe(1);
      expect(attempts.splice(0)).toEqual([operation, "-c"]);
      const { rows }: { rows: UpdateRow[] } = JSON.parse(capture.stdout());
      const outcome = (name: string) => rows.find((row) => row.name === name)?.outcome;
      for (const name of ["alpha", "beta"]) {
        expect(outcome(name)).toMatchObject({
          kind: "failed",
          error: { code: "source_unreachable", remedy: expect.stringContaining("gh auth login") },
        });
      }
      if (operation === "fetch") {
        expect(outcome("local")?.kind).toBe(command === "update" ? "updated" : "up_to_date");
      }
    }
  },
);
