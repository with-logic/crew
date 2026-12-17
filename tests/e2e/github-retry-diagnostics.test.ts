/** A retry can fail for reasons unrelated to authentication (§10.1, §16.3, §17.1). */
import { expect, test } from "bun:test";
import { runCli } from "../../src/cli/main.ts";
import { captureStreams, makeCrewHome } from "../helpers/env.ts";
import {
  githubUrl,
  interceptTransport,
  missingCredentials,
  useGitHubFixture,
} from "../helpers/github-auth.ts";
import { tapWithUrl } from "./verbose/helpers.ts";

useGitHubFixture();

test.each(["tap update", "update", "outdated"])(
  "C-INST-31 %s reports a redacted network error after the GitHub retry",
  (command) => {
    const home = makeCrewHome();
    tapWithUrl(home, githubUrl);
    let attempts = 0;
    interceptTransport(() => ({
      exitCode: 128,
      stdout: "",
      stderr:
        ++attempts === 1
          ? missingCredentials
          : "fatal: Could not resolve host: github.com for https://fixture-secret@github.com/acme/skills",
    }));
    const capture = captureStreams();
    const code = runCli(command.split(" "), { home, streams: capture.streams });
    expect(code).toBe(command === "tap update" ? 1 : 0);
    expect(attempts).toBe(2);
    expect(capture.stdout()).toContain("source_unreachable");
    expect(capture.stdout()).toContain("Could not resolve host");
    expect(capture.stdout()).not.toContain("fixture-secret");
    expect(capture.stdout()).not.toContain("gh auth");
  },
);
