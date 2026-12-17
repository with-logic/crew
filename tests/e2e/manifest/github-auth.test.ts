/** One manifest shares its remote lookup and GitHub retry across subpaths (§9.2, §17.1). */

import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setGitRunner } from "../../../src/git/exec.ts";
import { serializeLock } from "../../../src/manifest/index.ts";
import { makeCrewHome } from "../../helpers/env.ts";
import { commitAll, tagRepo } from "../../helpers/fixtures.ts";
import {
  githubUrl,
  interceptTransport,
  missingCredentials,
  recordMissingCredentials,
  useGitHubFixture,
} from "../../helpers/github-auth.ts";
import { redirectClaudeCode, restoreClaudeCode } from "../../helpers/scoped-install.ts";
import { crew, makeProject, makeSkillRepo } from "./helpers.ts";
import { dirOf, headSha, lockFile } from "./lockfile/helpers.ts";

useGitHubFixture();

test("C-INST-30 --latest retries a shared ref once in a single project", () => {
  const refs = ["@acme/skills//alpha", "@acme/skills//beta"];
  const project = makeProject(refs);
  const local = makeSkillRepo(["alpha", "beta"]);
  const attempts: (readonly string[])[] = [];
  const real = interceptTransport((args, options) => {
    let command = args;
    if (args.includes("ls-remote")) {
      expect(options.talksToRemote).toBe(true);
      attempts.push(args);
      if (args[0] !== "-c") return { exitCode: 128, stdout: "", stderr: missingCredentials };
      command = args.slice(args.indexOf("ls-remote"));
    }
    return real(
      command.map((arg) => (arg === githubUrl ? local : arg)),
      options,
    );
  });
  const home = makeCrewHome();
  const redirected = redirectClaudeCode();
  try {
    expect(crew(home, project, ["install"]).code).toBe(0);
    const before = readFileSync(lockFile(project), "utf8");
    for (const ref of refs) expect(before).toContain(`${headSha(local)} ${ref}`);
    writeFileSync(join(dirOf(local), "alpha", "notes.md"), "v2\n");
    const latest = commitAll(dirOf(local), "publish v2");
    attempts.length = 0;
    expect(crew(home, project, ["install", "--latest"]).code).toBe(0);
    expect(attempts).toHaveLength(2);
    expect(attempts[0]![0]).toBe("ls-remote");
    expect(attempts[1]![0]).toBe("-c");
    expect(attempts[1]!.slice(4)).toEqual([...attempts[0]!]);
    const after = readFileSync(lockFile(project), "utf8");
    for (const ref of refs) expect(after).toContain(`${latest} ${ref}`);
  } finally {
    restoreClaudeCode(redirected.originals);
  }
});

test("C-INST-30 different refs share one URL probe but get independent remote lookups", () => {
  const project = makeProject(["@acme/skills@one//alpha", "@acme/skills@two//beta"]);
  const local = makeSkillRepo(["alpha", "beta"]);
  const dir = dirOf(local);
  tagRepo(dir, "one");
  tagRepo(dir, "two");
  const real = interceptTransport((args, options) =>
    real(
      args.map((arg) => (arg === githubUrl ? local : arg)),
      options,
    ),
  );
  const commands: string[] = [];
  const isolated = setGitRunner((args, options) => {
    if (args[0] === "ls-remote") commands.push(args[1]!);
    return isolated(args, options);
  });
  const result = crew(makeCrewHome(), project, ["install", "--latest", "--dry-run"]);
  expect(result.code).toBe(0);
  expect(commands).toEqual(["--get-url", "--", "--"]);
});

test.each([
  "gh:acme/skills@release#1",
  "@acme/skills@release#123//skills/pdf",
  "gh:acme/skills?key=secret//skills/pdf",
  "gh:acme/skills//docs with spaces#access_token=secret//path",
  `@acme/skills@${"a".repeat(40)}//#team/python`,
  `@acme/skills@${"a".repeat(40)}//team/#python`,
])("C-RC-09 rejects an ambiguous shorthand %s before installation", (ref) => {
  const project = makeProject([ref]);
  const lock = serializeLock(new Map(ref.includes("a".repeat(40)) ? [] : [[ref, "a".repeat(40)]]));
  writeFileSync(lockFile(project), lock);
  const attempts = recordMissingCredentials();
  const result = crew(makeCrewHome(), project, ["install", "--json", "--latest"]);
  expect(result.code).toBe(4);
  expect(JSON.parse(result.stdout).error.name).toBe("manifest_invalid");
  expect(result.stdout).toContain("locked commit");
  expect(result.stdout).not.toContain("secret");
  expect(attempts).toEqual([]);
  expect(readFileSync(lockFile(project), "utf8")).toBe(lock);
});
