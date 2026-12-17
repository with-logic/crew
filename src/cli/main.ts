/**
 * CLI entry point.
 *
 * `runCli` takes raw argv (excluding `node` and program name) and returns
 * the exit code. Wrapping the flow in a pure function makes it trivially
 * testable without spawning subprocesses.
 */

import type { CommandContext } from "../commands/types.ts";
import { CrewError } from "../core/errors.ts";
import { crewHome } from "../core/paths.ts";
import { findHomebrewGh } from "../git/repo/github-helper.ts";
import { withGitHubUrlCache } from "../git/repo/operation.ts";
import { maybeEmitUpdateNotice } from "../self-update/notice.ts";
import { withGistDiscovery } from "../sources/gist.ts";
import { setProgressSink } from "../util/progress.ts";
import { colorEnabled, makeStyler, type Styler, terminalWidth } from "../util/term.ts";
import { nowIso } from "../util/time.ts";
import { canonicalCommand } from "./aliases.ts";
import { parseArgs } from "./args/index.ts";
import { wantsJsonOutput } from "./args/json-output.ts";
import { dispatch } from "./dispatch.ts";
import { defaultStreams, type OutputStreams, writeError, writeSuccess } from "./output.ts";
import {
  type ChoicePromptFn,
  defaultChoicePrompt,
  defaultPrompt,
  type PromptFn,
  realIO,
} from "./prompt.ts";

/** Options for `runCli` (useful to tests). */
export interface RunCliOptions {
  readonly cwd?: string;
  readonly home?: string;
  readonly streams?: OutputStreams;
  /** Locate gh outside PATH for scheduled updates only (§10.2). */
  readonly findHomebrewGh?: () => string | null;
  /** Override the styler (tests use the plain one; default detects TTY). */
  readonly style?: Styler;
  /** Override terminal width (default reads process.stdout.columns). */
  readonly width?: number;
  /** Override the interactive prompt (default reads stdin / returns abort on non-TTY). */
  readonly prompt?: PromptFn;
  /** Override the numbered-menu prompt (default reads stdin / returns abort on non-TTY). */
  readonly promptChoice?: ChoicePromptFn;
  /**
   * Override whether stderr is treated as a TTY for the post-command
   * update notice (§10.4). Default reads `process.stderr.isTTY`. Tests
   * set this to `true` when they want to see the notice, `false` to
   * suppress it. When a `streams` override is in play and the caller
   * doesn't set this, we default to `false` — captured streams are
   * almost never actual terminals.
   */
  readonly stderrIsTty?: boolean;
}

/**
 * Run the CLI with the given argv. Returns an exit code.
 */
export function runCli(argv: readonly string[], options: RunCliOptions = {}): number {
  const streams = options.streams ?? defaultStreams;
  const cwd = options.cwd ?? process.cwd();
  const home = options.home ?? crewHome();
  return runCliWithHome(argv, options, streams, cwd, home);
}

function runCliWithHome(
  argv: readonly string[],
  options: RunCliOptions,
  streams: OutputStreams,
  cwd: string,
  home: string,
): number {
  // When the caller supplied a streams override (tests, pipes), force
  // plain-text output regardless of whether the real stdout is a TTY —
  // color codes in captured buffers are almost never what you want.
  const style = options.style ?? makeStyler(options.streams === undefined && colorEnabled());
  const width = options.width ?? terminalWidth();
  const prompt: PromptFn =
    options.prompt ?? ((message, defaultAnswer) => defaultPrompt(message, realIO, defaultAnswer));
  const promptChoice = options.promptChoice ?? defaultChoicePrompt;
  const stderrIsTty =
    options.stderrIsTty ?? (options.streams === undefined ? Boolean(process.stderr.isTTY) : false);

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs(argv);
  } catch (err) {
    // `parseArgs` only raises `CrewError`. There is no `ParsedArgs` yet, so
    // the requested output mode comes from raw argv — a `--json` caller gets
    // the structured payload even when the failure is the parse itself
    // (§5.2, C-CLI-08c).
    const ce = err as CrewError;
    writeError(ce, wantsJsonOutput(argv), streams, style);
    return ce.exitCode;
  }

  const ctx: CommandContext = {
    positional: parsed.positional,
    flags: parsed.flags,
    cwd,
    home,
    style,
    width,
    prompt,
    promptChoice,
  };

  // §5.2 `--verbose`: progress lines go to stderr, so they never mix
  // with a `--json` stdout payload. Every invocation installs a sink —
  // the writer when verbose, an explicit null otherwise — and restores
  // its predecessor below, so a nested `runCli` (reachable through a
  // `prompt` or stream callback) can neither write into this run's
  // stderr nor silence it on the way out.
  const previousSink = setProgressSink(
    parsed.flags.verbose ? (line) => streams.stderr(`crew: ${line}\n`) : null,
  );

  const canonical = canonicalCommand(parsed.command);
  const scheduledUpdate = canonical === "update" && process.env["CREW_AUTOUPDATE_LOG"] === "1";
  let exitCode: number;
  try {
    const output = withGitHubUrlCache(
      () => withGistDiscovery(() => dispatch(parsed.command, ctx)),
      scheduledUpdate ? (options.findHomebrewGh ?? findHomebrewGh) : undefined,
    );
    writeSuccess(output, parsed.flags.json, parsed.flags.quiet, streams);
    exitCode = output.exitCode;
  } catch (err) {
    if (err instanceof CrewError) {
      writeError(err, parsed.flags.json, streams, style);
      exitCode = err.exitCode;
    } else {
      // Unexpected runtime error — wrap it in a usage error so the user
      // gets a formatted message and exit 4, rather than a raw stack trace.
      const message = (err as Error).message ?? String(err);
      writeError(
        new CrewError(
          "usage_error",
          `crew hit an unexpected error: ${message} — please report this at https://github.com/logic-app/crew/issues with steps to reproduce`,
        ),
        parsed.flags.json,
        streams,
        style,
      );
      exitCode = 4;
    }
  } finally {
    setProgressSink(previousSink);
  }
  // §10.2: scheduled updates append one status line before exit. Keeping
  // this at the CLI boundary covers both normal `update` exits and crashes.
  // Keyed off the canonical command so `crew upgrade` logs identically.
  if (scheduledUpdate) {
    streams.stderr(`crew-autoupdate ${nowIso()} exit=${exitCode}\n`);
  }

  // §10.4 update-available notice. Runs on every command path (success
  // or failure) so users see it regardless of what they just tried.
  // The function has its own suppression rules — we call it
  // unconditionally and let it decide.
  maybeEmitUpdateNotice({
    command: canonical,
    home,
    json: parsed.flags.json,
    quiet: parsed.flags.quiet,
    streams,
    stderrIsTty,
    dryRun: parsed.flags.dryRun,
  });

  return exitCode;
}
