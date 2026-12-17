/** GitHub authentication failures during bare-name discovery (§8.3, §17.1, C-INST-27). */

import { expect, test } from "bun:test";
import { runCli } from "../../../src/cli/main.ts";
import { readConfig, writeConfig } from "../../../src/config/load.ts";
import { captureStreams, makeCrewHome } from "../../helpers/env.ts";
import { makeSkill, makeTempDir, skillFrontmatter } from "../../helpers/fixtures.ts";
import {
  githubUrl,
  interceptTransport,
  missingCredentials,
  useGitHubFixture,
} from "../../helpers/github-auth.ts";
import { tapWithUrl } from "../verbose/helpers.ts";

useGitHubFixture();

test("C-INST-27 bare names share an inaccessible clone only within one install", () => {
  const home = makeCrewHome();
  tapWithUrl(home, githubUrl);
  const config = readConfig(home);
  const path = makeTempDir();
  for (const name of ["alpha", "beta"]) makeSkill(path, name, skillFrontmatter({ name }));
  writeConfig(
    {
      ...config,
      taps: [
        ...config.taps,
        { name: "local", kind: "path", registered: true, path, url: "", subpath: "" },
      ],
    },
    home,
  );
  const attempts: string[] = [];
  interceptTransport((args) => {
    attempts.push(args[0]!);
    return { exitCode: 128, stdout: "", stderr: missingCredentials };
  });
  for (let run = 0; run < 2; run++) {
    const capture = captureStreams();
    const code = runCli(["install", "alpha", "beta", "--dry-run"], {
      home,
      streams: capture.streams,
    });
    expect(code).toBe(0);
    expect(capture.stdout()).toContain("alpha");
    expect(capture.stdout()).toContain("beta");
    expect(attempts.splice(0)).toEqual(["clone", "-c"]);
  }
});
