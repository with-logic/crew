/** Find GitHub CLI for a credential retry, including existing macOS jobs (§10.2, §17.1). */
import { accessSync, constants, lstatSync, realpathSync, type Stats } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { shellQuote } from "../../util/format.ts";

const HOMEBREW_GH_PATHS = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"] as const;
const ROOT_UID = 0;
const MACOS_ADMIN_GID = 80;
const GROUP_WRITE = 0o020;
const OTHER_WRITE = 0o002;

/** Only the user and root may own the path. Homebrew shares some directories with Mac admins. */
export function trustedHomebrewEntry(
  entry: Pick<Stats, "uid" | "gid" | "mode">,
  directory: boolean,
): boolean {
  if (entry.uid !== ROOT_UID && entry.uid !== process.getuid?.()) return false;
  if (entry.mode & OTHER_WRITE) return false;
  return !(entry.mode & GROUP_WRITE) || (directory && entry.gid === MACOS_ADMIN_GID);
}

function resolveHomebrewGh(path: string, root: string): string | null {
  try {
    const target = realpathSync(path);
    // Accept only the direct binary or a Homebrew keg. Never execute the original symlink.
    if (
      !/^(opt\/homebrew|usr\/local)\/(Cellar\/gh\/[\w.+-]+\/)?bin\/gh$/.test(relative(root, target))
    )
      return null;
    for (let dir = dirname(target); dir !== root; dir = dirname(dir)) {
      const parent = lstatSync(dir);
      if (!(parent.isDirectory() && trustedHomebrewEntry(parent, true))) return null;
    }
    const file = lstatSync(target);
    if (!(file.isFile() && trustedHomebrewEntry(file, false))) return null;
    accessSync(target, constants.X_OK);
    return target;
  } catch {
    return null;
  }
}

/** launchd may omit Homebrew from PATH. Keep the job's Git and other tools unchanged. */
export function findHomebrewGh(
  platform: NodeJS.Platform = process.platform,
  root = "/",
): string | null {
  if (platform !== "darwin") return null;
  const base = resolve(root);
  for (const path of HOMEBREW_GH_PATHS) {
    const cli = resolveHomebrewGh(join(base, path), base);
    if (cli) return cli;
  }
  return null;
}

export function githubCredentialHelper(
  locateHomebrewGh?: () => string | null,
  path = process.env["PATH"] ?? "",
): string | null {
  if (Bun.which("gh", { PATH: path })) return "!gh auth git-credential";
  const cli = locateHomebrewGh?.();
  return cli ? `!${shellQuote(cli)} auth git-credential` : null;
}
