/** Scheduled macOS updates use a bounded fallback for Homebrew's gh (§10.2, §17.1). */
import { expect, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { githubCredentialHelper, usableHomebrewCli } from "../../src/git/repo/github-helper.ts";
import { makeTempDir } from "../helpers/fixtures.ts";

test("a gh on PATH wins without probing any other location", () => {
  const bin = makeTempDir();
  writeFileSync(join(bin, "gh"), "#!/bin/sh\n", { mode: 0o700 });
  expect(
    githubCredentialHelper(true, "darwin", bin, () => {
      throw new Error("unexpected probe");
    }),
  ).toBe("!gh auth git-credential");
});

test("C-AUTO-12 only a scheduled macOS update tries the fixed Homebrew locations", () => {
  const bin = makeTempDir();
  const probes: string[] = [];
  const intel = (path: string) => {
    probes.push(path);
    return path === "/usr/local/bin/gh";
  };
  expect(githubCredentialHelper(false, "darwin", bin, intel)).toBeNull();
  expect(githubCredentialHelper(true, "linux", bin, intel)).toBeNull();
  expect(probes).toEqual([]);
  expect(githubCredentialHelper(true, "darwin", bin, intel)).toBe(
    "!/usr/local/bin/gh auth git-credential",
  );
  expect(probes).toEqual(["/opt/homebrew/bin/gh", "/usr/local/bin/gh"]);
  expect(githubCredentialHelper(true, "darwin", bin, () => true)).toBe(
    "!/opt/homebrew/bin/gh auth git-credential",
  );
  expect(githubCredentialHelper(true, "darwin", bin, () => false)).toBeNull();
});

test("C-AUTO-12 the Homebrew fallback skips missing, non-executable and group-writable files", () => {
  const dir = makeTempDir();
  const cli = join(dir, "gh");
  expect(usableHomebrewCli(dir)).toBe(false);
  expect(usableHomebrewCli(cli)).toBe(false);
  writeFileSync(cli, "#!/bin/sh\n", { mode: 0o600 });
  expect(usableHomebrewCli(cli)).toBe(false);
  chmodSync(cli, 0o775);
  expect(usableHomebrewCli(cli)).toBe(false);
  chmodSync(cli, 0o755);
  expect(usableHomebrewCli(cli)).toBe(true);
});
