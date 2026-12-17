/** Scheduled macOS updates use a bounded fallback for Homebrew's gh (§10.2, §17.1). */
import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, realpathSync, rmdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  findHomebrewGh,
  githubCredentialHelper,
  trustedHomebrewEntry,
} from "../../src/git/repo/github-helper.ts";
import { makeTempDir } from "../helpers/fixtures.ts";

test("a gh on PATH wins without probing any other location", () => {
  const bin = makeTempDir();
  writeFileSync(join(bin, "gh"), "#!/bin/sh\n", { mode: 0o700 });
  expect(
    githubCredentialHelper(() => {
      throw new Error("unexpected probe");
    }, bin),
  ).toBe("!gh auth git-credential");
});

function executable(root: string, path: string): string {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true, mode: 0o755 });
  writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
  return file;
}

test("C-AUTO-12 only macOS probes Homebrew, preferring Apple Silicon then Intel", () => {
  const root = realpathSync(makeTempDir());
  const find = () => findHomebrewGh("darwin", root);
  expect(githubCredentialHelper(undefined, root)).toBeNull();
  expect(githubCredentialHelper(find, root)).toBeNull();
  mkdirSync(join(root, "usr/local/bin/gh"), { recursive: true, mode: 0o755 });
  expect(find()).toBeNull();
  rmdirSync(join(root, "usr/local/bin/gh"));
  const intel = executable(root, "usr/local/bin/gh");
  expect(find()).toBe(intel);
  const arm = executable(root, "opt/homebrew/bin/gh");
  expect(findHomebrewGh("linux", root)).toBeNull();
  expect(find()).toBe(arm);
  for (const mode of [0o600, 0o775, 0o757]) {
    chmodSync(arm, mode);
    expect(find()).toBe(intel);
  }
});

test("C-AUTO-12 execute the checked keg path and reject a writable parent", () => {
  const root = realpathSync(makeTempDir());
  const target = executable(root, "opt/homebrew/Cellar/gh/2.107.0/bin/gh");
  const bin = join(root, "opt/homebrew/bin");
  mkdirSync(bin);
  symlinkSync(target, join(bin, "gh"));
  const find = () => findHomebrewGh("darwin", root);
  expect(find()).toBe(target);
  chmodSync(join(root, "opt/homebrew/Cellar/gh"), 0o757);
  expect(find()).toBeNull();
});

test("C-AUTO-12 a symlink cannot supply an unrelated executable", () => {
  const root = realpathSync(makeTempDir());
  const bin = join(root, "usr/local/bin");
  mkdirSync(bin, { recursive: true });
  symlinkSync(executable(root, "other/bin/gh"), join(bin, "gh"));
  expect(findHomebrewGh("darwin", root)).toBeNull();
});

test("C-AUTO-12 only trusted owners and admin-shared directories are accepted", () => {
  const root = { uid: 0, gid: 80, mode: 0o755 };
  expect(trustedHomebrewEntry(root, false)).toBe(true);
  expect(trustedHomebrewEntry({ ...root, uid: process.getuid!() + 1 }, false)).toBe(false);
  const shared = { ...root, mode: 0o775 };
  expect(trustedHomebrewEntry(shared, true)).toBe(true);
  expect(trustedHomebrewEntry(shared, false)).toBe(false);
  expect(trustedHomebrewEntry({ ...shared, gid: 20 }, true)).toBe(false);
  expect(trustedHomebrewEntry({ ...shared, mode: 0o777 }, true)).toBe(false);
});
