/** Scheduled updates can retry with Homebrew's gh without changing the job's PATH (§10.2, §17.1). */
import { expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runCli } from "../../src/cli/main.ts";
import { resetGitRunner, setGitRunner } from "../../src/git/exec.ts";
import { findHomebrewGh } from "../../src/git/repo/github-helper.ts";
import { shellQuote } from "../../src/util/format.ts";
import { captureStreams, makeCrewHome } from "../helpers/env.ts";
import { makeTempDir } from "../helpers/fixtures.ts";
import { githubUrl, missingCredentials } from "../helpers/github-auth.ts";
import { tapWithUrl } from "./verbose/helpers.ts";

test("C-AUTO-12 only a scheduled update retries with Homebrew's gh outside PATH", () => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  const root = realpathSync(makeTempDir());
  const bin = join(root, "opt/homebrew/bin");
  mkdirSync(bin, { recursive: true, mode: 0o755 });
  const gh = join(bin, "gh");
  writeFileSync(gh, "#!/bin/sh\n", { mode: 0o755 });

  const path = process.env["PATH"]!;
  const log = process.env["CREW_AUTOUPDATE_LOG"];
  const attempts: (readonly string[])[] = [];
  const paths: (string | undefined)[] = [];
  setGitRunner((args, options) => {
    if (args[1] === "--get-url") return { exitCode: 0, stdout: githubUrl, stderr: "" };
    attempts.push(args);
    paths.push(options.env?.["PATH"] ?? process.env["PATH"]);
    return { exitCode: 128, stdout: "", stderr: missingCredentials };
  });
  try {
    process.env["PATH"] = root;
    const options = {
      home,
      streams: captureStreams().streams,
      findHomebrewGh: () => findHomebrewGh("darwin", root),
    };
    delete process.env["CREW_AUTOUPDATE_LOG"];
    runCli(["update", "--quiet"], options);
    expect(attempts.splice(0)).toHaveLength(1);
    process.env["CREW_AUTOUPDATE_LOG"] = "1";
    runCli(["tap", "update", "--quiet"], options);
    expect(attempts.splice(0)).toHaveLength(1);
    runCli(["update", "--quiet"], options);
    expect(attempts).toHaveLength(2);
    expect(attempts[0]![0]).toBe("clone");
    expect(attempts[1]).toContain(
      `credential.https://github.com.helper=!${shellQuote(gh)} auth git-credential`,
    );
    expect(paths).toEqual([root, root, root, root]);
    expect(process.env["PATH"]).toBe(root);
  } finally {
    resetGitRunner();
    process.env["PATH"] = path;
    if (log === undefined) delete process.env["CREW_AUTOUPDATE_LOG"];
    else process.env["CREW_AUTOUPDATE_LOG"] = log;
  }
});
