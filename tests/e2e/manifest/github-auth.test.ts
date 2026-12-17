/** One manifest shares its remote lookup and GitHub retry across subpaths (§9.2, §17.1). */

import { expect, test } from "bun:test";
import { makeCrewHome } from "../../helpers/env.ts";
import {
  githubUrl,
  interceptTransport,
  missingCredentials,
  useGitHubFixture,
} from "../../helpers/github-auth.ts";
import { crew, makeProject, makeSkillRepo } from "./helpers.ts";

useGitHubFixture();

test("C-INST-27 --latest retries a shared ref once in a single project", () => {
  const project = makeProject(["@acme/skills//alpha", "@acme/skills//beta"]);
  const local = makeSkillRepo(["alpha", "beta"]);
  const attempts: string[] = [];
  const real = interceptTransport((args, options) => {
    let command = args;
    if (args.includes("ls-remote")) {
      attempts.push(args[0]!);
      if (args[0] !== "-c") return { exitCode: 128, stdout: "", stderr: missingCredentials };
      command = args.slice(args.indexOf("ls-remote"));
    }
    return real(
      command.map((arg) => (arg === githubUrl ? local : arg)),
      options,
    );
  });
  const result = crew(makeCrewHome(), project, ["install", "--latest", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(attempts).toEqual(["ls-remote", "-c"]);
});
