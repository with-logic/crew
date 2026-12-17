/** Find GitHub CLI for a credential retry, including existing macOS jobs (§10.2, §17.1). */
import { accessSync, constants, statSync } from "node:fs";

const HOMEBREW_CLI = ["/opt/homebrew/bin/gh", "/usr/local/bin/gh"] as const;

/** Check the executable behind Homebrew's symlink before using a path outside PATH. */
export function usableHomebrewCli(path: string): boolean {
  try {
    const file = statSync(path);
    if (!file.isFile() || (file.mode & 0o022) !== 0) return false;
    if (file.uid !== process.getuid?.() && file.uid !== 0) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * launchd may omit Homebrew from PATH. Keep the job's Git and other
 * tools unchanged and use only fixed command names in Git's shell helper.
 */
export function githubCredentialHelper(
  scheduledUpdate: boolean,
  platform: NodeJS.Platform = process.platform,
  path = process.env["PATH"] ?? "",
  usable = usableHomebrewCli,
): string | null {
  if (Bun.which("gh", { PATH: path })) return "!gh auth git-credential";
  if (!scheduledUpdate || platform !== "darwin") return null;
  const cli = HOMEBREW_CLI.find(usable);
  return cli ? `!${cli} auth git-credential` : null;
}
