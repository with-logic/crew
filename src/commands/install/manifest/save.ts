/**
 * `crew install --save <ref>...` (§9.2): add references to the project's
 * manifest, then install from it. `./unsave.ts` is the reverse, built from
 * the pieces exported here.
 *
 * The edit is validated before the file is written, and the file is put
 * back as it was if the install that follows does not succeed, so a failed
 * `--save` leaves `.crewrc` unchanged.
 */

import { rmSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { CrewError } from "../../../core/errors.ts";
import {
  addManifestLines,
  LOCK_FILENAME,
  loadManifestFor,
  MANIFEST_FILENAME,
  type ManifestEdit,
  parseManifest,
  readFileAt,
} from "../../../manifest/index.ts";
import { displayManifestRef } from "../../../refs/display-url.ts";
import { toPosix, writeText } from "../../../util/fs.ts";
import { safePath } from "../../../util/redact.ts";
import type { CommandContext, CommandOutput } from "../../types.ts";
import { normalizeFromGit } from "../from-git.ts";

export function wantsSave(ctx: CommandContext): boolean {
  return Boolean(ctx.flags.extras["save"]);
}

/** The manifest a `--save` edits: the one governing `cwd`, or a new one in `cwd`. */
export function manifestToEdit(cwd: string): { file: string; before: string | null } {
  // Parsing it here refuses to edit a manifest that is already invalid.
  const governing = loadManifestFor(cwd);
  if (governing === null) return { file: join(cwd, MANIFEST_FILENAME), before: null };
  return { file: governing.file, before: governing.text };
}

/**
 * The line to write for a reference given on the command line. A path
 * spelled relative to where the command ran (`./`, `../`) is written
 * relative to the manifest's directory, which is what a manifest line
 * means. Every other spelling, an absolute path included, is written as
 * given, so the manifest's own rules accept or refuse it.
 */
export function manifestLineFor(at: {
  readonly ref: string;
  readonly cwd: string;
  readonly projectRoot: string;
}): string {
  const { ref, cwd, projectRoot } = at;
  if (!(ref.startsWith("./") || ref.startsWith("../"))) return ref;
  const fromRoot = toPosix(relative(projectRoot, resolve(cwd, ref)));
  return fromRoot.startsWith("../") ? fromRoot : `./${fromRoot}`;
}

/** `--save` writes the manifest and installs at project scope; refuse what contradicts that. */
export function rejectUnsavableFlags(ctx: CommandContext): void {
  if (ctx.flags.dryRun) {
    throw new CrewError(
      "usage_error",
      "`--save` writes `.crewrc`, so it cannot be combined with `--dry-run`",
    );
  }
  if (ctx.flags.extras["latest"]) {
    throw new CrewError(
      "usage_error",
      "`--latest` takes no references and `--save` needs one — run `crew install --save <ref>`, then `crew install --latest`",
    );
  }
  if (ctx.flags.scopeGiven && ctx.flags.scope === "user") {
    throw new CrewError(
      "usage_error",
      `\`--save\` edits \`${MANIFEST_FILENAME}\`, whose skills are installed at project scope — drop \`--scope user\``,
    );
  }
}

/** A manifest edit ready to apply: the file, its text before, and its text after. */
interface PendingEdit {
  readonly file: string;
  /** The file's text before the edit; null when the edit creates it. */
  readonly before: string | null;
  readonly edit: ManifestEdit;
  /** Command-scoped flags to hand to the bare install. */
  readonly extras: CommandContext["flags"]["extras"];
}

/** The text of the regular file at `path`, or null when there is none to read. */
function textAt(path: string): string | null {
  const found = readFileAt(path);
  return found.kind === "file" ? found.text : null;
}

/** Make `path` hold `text` again, or not exist when `text` is null. */
function putBack(path: string, text: string | null): void {
  if (text === null) rmSync(path, { force: true });
  else writeText(path, text);
}

/**
 * Write the edited manifest and run `install`, a bare install, from its
 * directory. If that raises or exits non-zero, the manifest and its
 * lockfile are put back exactly as they were, or removed if this run
 * created them. Returns the
 * install's output and whether it succeeded.
 */
export function installFromEditedManifest(
  ctx: CommandContext,
  pending: PendingEdit,
  install: (bare: CommandContext) => CommandOutput,
): { output: CommandOutput; succeeded: boolean } {
  const { file, before, edit, extras } = pending;
  // Checked before anything is written: an invalid line never reaches the file.
  parseManifest({ text: edit.text, file });
  const wrote = edit.changedRefs.length > 0;
  // The install may rewrite the lockfile for the edited manifest before it
  // fails, so the lockfile is put back together with the manifest.
  const lockFile = join(dirname(file), LOCK_FILENAME);
  const lockBefore = textAt(lockFile);
  if (wrote) writeText(file, edit.text);
  // The lockfile is put back even when the manifest needed no edit: the
  // install that failed may still have rewritten it.
  const restore = (): void => {
    if (wrote) putBack(file, before);
    if (textAt(lockFile) !== lockBefore) putBack(lockFile, lockBefore);
  };
  const bare: CommandContext = {
    ...ctx,
    positional: [],
    cwd: dirname(file),
    flags: { ...ctx.flags, extras },
  };
  const note = `${safePath(file)} was left as it was, because the install did not succeed.`;
  let output: CommandOutput;
  try {
    output = install(bare);
  } catch (err) {
    restore();
    // The error is the only output of a run that raises, so it carries the note.
    if (!(err instanceof CrewError)) throw err;
    throw new CrewError(err.code, `${err.message} (${note})`, err.details, err.remedy);
  }
  if (output.exitCode === 0) return { output, succeeded: true };
  restore();
  return { output: { ...output, stderr: [...(output.stderr ?? []), note] }, succeeded: false };
}

/**
 * `crew install --save`: add the command line's references to the manifest
 * and install from it.
 */
export function saveThenInstall(
  ctx: CommandContext,
  install: (bare: CommandContext) => CommandOutput,
): CommandOutput {
  rejectUnsavableFlags(ctx);
  const { "from-git": fromGit, save: _save, ...extras } = ctx.flags.extras;
  const refsToSave = [...ctx.positional];
  if (typeof fromGit === "string") refsToSave.push(normalizeFromGit(fromGit, ctx.cwd));
  if (refsToSave.length === 0) {
    throw new CrewError(
      "usage_error",
      "`crew install --save` needs at least one skill reference to add to `.crewrc`",
    );
  }
  const { file, before } = manifestToEdit(ctx.cwd);
  const projectRoot = dirname(file);
  const lines = refsToSave.map((ref) => manifestLineFor({ ref, cwd: ctx.cwd, projectRoot }));
  const edit = addManifestLines(before ?? "", lines);
  const { output, succeeded } = installFromEditedManifest(
    ctx,
    { file, before, edit, extras },
    install,
  );
  // stderr is not printed under `--json`, where an empty `saved` says the same.
  if (!succeeded) return { ...output, json: { ...(output.json as object), saved: [] } };
  const added = edit.changedRefs.map(displayManifestRef);
  const alreadyListed = refsToSave.length === 1 ? "that reference" : "those references";
  const summary =
    added.length > 0
      ? `Added to ${safePath(file)}: ${added.join(", ")}`
      : `${safePath(file)} already lists ${alreadyListed}.`;
  return {
    ...output,
    human: [summary, "", ...(output.human ?? [])],
    json: { ...(output.json as object), saved: added },
  };
}
