# Homecrew — Specification

**A package manager for Agent Skills.**

Version: 0.14.0
Status: Specification, ready for implementation
Platform: macOS (Apple Silicon and Intel), Linux (x86_64 and ARM64)

This document specifies the behavior of Homecrew, a command-line tool whose executable is named `crew`, in enough detail that two independent implementations should produce interchangeable executables. Anything an end user can observe — commands, outputs, exit codes, file layouts, algorithms, error conditions — is defined here. Internal implementation choices (language, argument parser, hash library, HTTP client, how files are copied) are deliberately left to the implementer; see §17 "Implementation latitude" for the full list.

---

## 1. Overview

Homecrew manages Agent Skills — the standardized, markdown-based skill format specified at [agentskills.io](https://agentskills.io/specification) — across every supported agent coder on a macOS or Linux machine (Claude Code, Codex CLI, Gemini CLI, and others).

The value proposition is one command: `crew install python-testing` installs a skill into every agent tool on the machine, keeps it up to date, and lets users discover new skills from a shared registry or directly from any git repo.

Homecrew installs skills by copying files into each agent tool's expected directory. It never symlinks, never executes user-supplied scripts, and never modifies files it did not itself create.

## 2. Goals and non-goals

**Goals**

- One command installs an Agent Skill into every agent coder on the machine.
- Native support for the Agent Skills specification, with no proprietary manifest format.
- Discovery via a default registry and user-added git-based registries ("taps").
- Direct install from any reachable git repository, with no registry setup required.
- Install every skill found under a directory or git repo in one command.
- Keep skills current manually (`crew update`) or via a background job (`crew autoupdate`).
- Ship as a single native executable invokable as `crew` on `PATH`.

**Non-goals**

- Windows support. Windows is future work.
- Symlinks. Homecrew always copies files.
- Skill authoring tooling (creating and linting new skills) beyond minimal validation.
- Executing skills. Homecrew installs files; agents run them.
- A hosted registry service. The default registry is a plain git repo.
- Code execution at install time. Homecrew only copies files.

## 3. Terminology

**Skill.** A directory conforming to the Agent Skills specification, containing at minimum a `SKILL.md` file with YAML frontmatter.

**Source.** The location a skill is fetched from. Three kinds: local path, git source, tap source (see §8).

**Tap.** A git repository that functions as a registry of skills. Homecrew clones each configured tap locally and searches within it. A tap may contain many skills organized as subdirectories.

**Agent.** An agent coder that Homecrew installs skills into (Claude Code, Codex CLI, Gemini CLI, etc.). Each agent has an adapter (§7) that knows where that tool stores skills.

**Scope.** Either `user` (global to the user) or `project` (local to the current working directory). Affects which directory the adapter writes into.

**Skill reference.** A string identifying where to find a skill. Accepted forms are specified in §8.

**Store.** Homecrew's internal content-addressed cache of skill contents at `~/.crew/store/`. Agents are populated by copying from the store.

**State.** The ledger at `~/.crew/state.json` recording every installed skill.

**Manifest.** A file named `.crewrc` at a project root listing the skills that project expects, one reference per line (§9.2).

**Lockfile.** A file named `.crewrc.lock` beside a manifest, recording the commit each of its git lines resolved to (§9.3).

**Marker.** A file named `.crew.json` written inside each installed skill directory (at the agent location), recording what Homecrew installed there.

## 4. Skill format

Homecrew installs any directory meeting the Agent Skills specification. The specification's `SKILL.md` frontmatter is the manifest; Homecrew does not define a separate manifest file.

**Homecrew-specific frontmatter fields** live under `metadata.crew` so that skills remain fully spec-compliant. All fields are optional.

```yaml
---
name: python-testing
description: Conventions for pytest-based tests. Use when writing or reviewing Python tests.
license: MIT
metadata:
  crew:
    homepage: https://github.com/jane/python-testing
    dependencies:
      - general-python-style
      - gh:acme/skills//python-docs@v1.2.0
---
```

**`metadata.crew.homepage`** (string, optional). A URL shown in `crew info`.

**`metadata.crew.dependencies`** (list of strings, optional). Other skills to install before this one. Each entry is a skill reference in any of the forms `crew install` accepts (§8). Bare names (`general-python-style`) resolve in the precedence order defined in §9.

**Versions are git commit SHAs.** Homecrew does not define a version field. Every installed skill is identified by the SHA of the commit it was resolved from. Tags and branches resolve to SHAs at install time. Users pin with `@<sha>` or `@<tag>`; `@<branch>` selects a branch to follow, and `crew update` advances it as that branch moves (§11.1).

**Multi-skill directories.** A directory containing more than one skill has no special designation. When `crew install` is pointed at a source, Homecrew looks for a `SKILL.md` at the root. If present, one skill is installed. If not, Homecrew walks the standard tap layouts (§9 step 5). Trusted non-standard repositories can opt into bounded recursive fallback discovery. A skill's install name always comes from the `name` field in its `SKILL.md`; the source directory name is only a filesystem location and need not match.

**Meta-skills** (a skill whose purpose is pulling in a set of others) are ordinary skills with `dependencies` and an optional descriptive body. They require no special frontmatter.

## 5. Command surface

### 5.1 Commands

Every command below is mandatory. Exit codes are defined in §15.

```
crew install <ref> [<ref>...]     Install one or more skills.
crew install                       Install the skills listed in the project manifest (§9.2).
crew install --latest              The same, moving unpinned lines to their latest commit (§9.3).
crew install --save <ref> [<ref>...] Add references to the project manifest, then install from it (§9.2).
crew uninstall <selector> [<selector>...] Remove installed skills from every agent.
crew remove <selector> [<selector>...]    Alias for `crew uninstall`.
crew rm <selector> [<selector>...]        Alias for `crew uninstall`.
crew uninstall --all              Remove every installed skill at the target scope.
crew uninstall --save <ref> [<ref>...] Remove references from the project manifest, then install from it (§9.2).
crew update [<selector>...]       Update all installed skills, or only those selected.
crew upgrade [<selector>...]      Alias for `crew update`.
crew outdated [<selector>...]     Preview what `crew update` would change, without changing it.
crew list                         List installed skills.
crew skills                       Alias for `crew list`.
crew ls                           Alias for `crew list`.
crew search [--tap <name>] [<query>]
                                   Search across configured taps (or one tap).
crew info <ref-or-selector>       Show details for an installed or searchable skill.

crew tap add [--recursive] <url-or-path> [<name>]
                                   Add a registry (name defaults to repo/path name).
crew tap <url-or-path> [<name>]   Shorthand for `crew tap add`.
crew tap remove <name>            Remove a registry.
crew tap list                     List configured registries.
crew taps                         Alias for `crew tap list`.
crew untap <name>                 Alias for `crew tap remove <name>`.

crew agents                      List detected agents and their status.
crew agents enable <name>        Force-enable an otherwise-undetected agent.
crew agents disable <name>       Skip this agent on all install/update operations.

crew autoupdate enable [--interval <dur>]   Install the platform scheduler (default 4h).
crew autoupdate disable                      Remove the platform scheduler.
crew autoupdate status                       Show whether active, last run, next run.

crew self-update [--check] [--version <v>]  Upgrade the `crew` binary itself to the latest release.

crew doctor [--verify] [--repair]  Check integrity; optionally fix recoverable state issues.
crew cache clean                   Remove ephemeral caches and unreferenced store entries.

crew help [<command>]              Show help.
crew version                       Print version and exit.
```

**Installed skill selectors.** Commands that operate on already-installed
skills (`crew info`, `crew update`, and `crew uninstall`) accept either the
stored skill name (`pdf`) or a tap-qualified selector (`<tap>/<skill>` or
`<tap>/<namespace>/<skill>`) that identifies the installed state entry by
`state.source.tap`, optional namespace path, and `state.name`.
User-facing help may describe these values as skill names rather than
selectors; the distinction is spec terminology, not product language.

**Alias flags.** An alias accepts exactly the flags its resolved command
accepts, so `crew untap --uninstall <name>` is `crew tap remove
--uninstall <name>`. Where an alias resolves to a specific subcommand,
that subcommand's flags are the ones accepted: `crew untap` is `crew tap
remove`, which ignores `--recursive`, so `crew untap --recursive` is a
`usage_error` even though `crew tap add --recursive` is valid.

**`crew list` scope filter.** With no `--scope`, `crew list` shows every
installation at both scopes, grouping a skill's project-scope rows under a
single identity row for that skill — the user-scope installation when one
exists, and otherwise a neutral row carrying the skill's name and source, so
a skill installed only in projects still groups correctly. With `--scope user`
it shows only user-scope installations; with `--scope project` it shows only
project-scope installations, one row per project root. `--json` filters `installations` the same way and reports the
filter in a `scope` field (`"user"`, `"project"`, or `null` when unfiltered).
When the filter leaves nothing, the human output says so for that scope
rather than printing the first-run getting-started hint.

**`crew list` agent and tap filters.** `--agent <name>` (repeatable) keeps
only installations recorded against at least one of the named agents; an
unknown agent name is a `usage_error` that lists the known agents. `--tap
<name>` keeps only installations attributed to that configured tap
(`state.source.tap`); an unknown tap name is a `usage_error` pointing at
`crew tap list`. Filters compose with each other and with `--scope`. Rows
that survive a filter still render their full agent list — the filter
selects rows, it does not hide data. `--json` reports the filters in
`agent` (array, empty when unfiltered) and `tap` (name or `null`). When
the combined filters leave nothing and a `--agent` or `--tap` filter was
given, the human output says no skills match those filters.

Repeating `--tap` (or any other single-value flag) is a `usage_error`
under the general flag-uniqueness rule in §5.2, not a silent fall back to
unfiltered output. A bare command alias (`crew skills`) accepts exactly
the flags its canonical command accepts; an alias that resolves to a
subcommand (`crew taps` → `crew tap list`) accepts only that
subcommand's flags.

**Source labels.** `state.source.tap` names a tap. A registered tap
(§16.3) has a *configured* name — supplied by the user or derived from the
source when `crew tap add` is called without one — and human output shows
it as-is, because it is the name every tap subcommand takes. An auto tap
(§16.5) carries a name crew derived from the URL without the user ever
seeing it, so showing it as the source tells the user nothing about where
the skill came from. Human output for an auto tap SHOULD therefore render
the source as a reference: an explicit clone URL, shortened to `@owner/repo`
(GitHub), `gl:`/`bb:` (the other shorthand hosts) only when that shorthand
resolves back to exactly the recorded URL, followed by `//<location>` where
the location is the tap's subpath joined with the skill's path inside the
tap. A path-kind auto tap shows the directory. Derived auto-tap names remain
*visible* where they are actionable — `crew info` shows the name `crew tap
remove` would take — but they are not the source label. The label is a
display concern only: `--json` continues to report `source.tap` and
`source.path` unchanged. An entry whose tap is no longer in `config.yaml`
falls back to `<tap>/<path>`. A label is a display string, not a clone
URL: for a URL carrying a scheme, the whole userinfo component is
replaced with `***` (a token is commonly the username with no password,
so masking only the password would not be enough); query strings and
fragments are dropped; and control characters — C0, DEL, and C1, since a
terminal in 8-bit mode reads C1 as an escape sequence — are rendered as
`\xNN` escapes. An SCP-style remote (`git@host:owner/repo`) keeps its
user, which names the protocol account rather than a secret (§13).

Human-readable skill metadata follows the same C0, DEL, and C1
control-character escaping rule before wrapping or styling. This includes
descriptions, license, compatibility, homepage, and dependencies. Skill
references in search results, including namespace-qualified names and
suggested install references, follow the same rule before measuring column
widths or laying out rows. Known-tap search suggestions quote the full
terminal-sanitized install reference as one POSIX shell argument; references
containing only shell-safe characters remain unquoted. JSON values and
installed skill bytes are unchanged.

### 5.2 Global flags

Accepted on any command where they apply:

- `--scope {user,project}` — default `user`.
- `--agent <name>` (repeatable) — restrict the operation to the named agents.
- `--dry-run` — describe what would happen without changing any installed state: no skill, marker, store entry, config, or `state.json` is written. A command MAY still refresh its own read caches where that is how it learns what would change (`crew update --dry-run` fetches tap clones — §10.1.1); any such exception MUST be stated in that command's section.
- `--json` — emit machine-readable output. Required on `list`, `search`, `info`, `agents`, `autoupdate status`. Optional on all other commands; when provided, humans-readable output is suppressed and a structured result is emitted.
- `--quiet` — suppress non-error output. Error output still goes to stderr.
- `--verbose` — emit progress details to stderr: every `git` (and scheduler) subprocess invocation, tap clone/fetch, store staging, and per-agent install/uninstall step, one line each. Lines go to stderr only, so `--verbose --json` still leaves a clean JSON payload on stdout. Without the flag, none of these lines are emitted. Credentials MUST NOT appear in this output: a URL's password, an `https://<token>@host/…` userinfo token, and the value of a sensitive query parameter (`token`, `access_token`, `private_token`, `api_key`, `apikey`, `password`) are each replaced with `***`. SSH userinfo (`git@host`) is a username, not a secret, and is preserved. Control characters in any echoed value are escaped so crafted input cannot forge or reposition output — including a newline, which would otherwise open its own line and forge what reads as a second message; only line breaks an implementation composes itself as layout are preserved. The same redaction applies wherever a source URL can appear in a user-visible error, through every channel: the rendered message, any diagnostic quoted from `git` (which repeats the remote verbatim), and the `details` object of a `--json` error payload. Error `details` keys remain stable per §13; only their values are redacted. Unstructured diagnostics follow §13's fail-closed ambiguity policy; preserving trailing prose never takes precedence over credential confidentiality.
- `--yes` — answer "yes" to any confirmation prompt.
- `--force` — override safety checks as defined in §7 and §10. Never overrides spec validation failures or two-skills-same-name conflicts.

Only flags documented as repeatable (`--agent`) may appear more than once. Passing any other flag twice is a `usage_error` naming the flag. This covers boolean flags (`--json --json`) as well as value flags (`--scope user --scope project`): a repeated boolean is indistinguishable from a single one once parsed, so an implementation MUST detect the repetition from the raw arguments. An implementation MUST NOT silently keep one occurrence or discard the value.

### 5.3 Install-time flags

- `--from-git <url>[@<ref>][//<subpath>]` — explicit git source. The value is always parsed as a git source (§8.2), never as a tap reference or path. Any git URL or shorthand form from §8.2 is accepted, and a bare `<owner>/<repo>` value — which as a positional would be read as a tap reference — is treated as GitHub, exactly as if the user had written `@<owner>/<repo>`. The resulting source is installed alongside any positional references on the same command. The bare form accepts the same `@<ref>` and `//<subpath>` tails as every other git reference (`acme/skills@v1.2.0//tools/demo`). A value that cannot be parsed as a git source is `invalid_ref`. The flag is only accepted by `crew install`; on any other command it is an unknown flag (`usage_error`). Like every flag that takes a single value, passing it more than once is a `usage_error` (§5.2).
- `--latest` — on a bare install only (§9.2), look up each unpinned git line of the manifest on its remote, install it at the commit found there, and record that commit in the lockfile (§9.3). With any reference on the command line it is a `usage_error`.
- `--save` — add the given references to the project manifest and install from it (§9.2, "Saving to the manifest"). Cannot be combined with `--dry-run` or `--scope user`.
- `--recursive` — for direct git/path installs only, fall back to bounded recursive discovery when standard layouts find no skill candidates. Tap-name installs use the tap's configured discovery mode; combining `--recursive` with a tap-name ref is a `usage_error`. Dependencies declared by a skill installed with `--recursive` do not inherit the flag; each dependency resolves with its own standard discovery unless its source is already a recursive tap.

### 5.3.1 Uninstall-time flags

- `--prune` — after removing the selected skills, recursively uninstall any
  remaining skill that was only installed as a transitive dependency
  (§7.4 step 5) and is no longer required by anything. Equivalent to
  running `crew uninstall` followed by an autoremove pass.
- `--all` — remove every skill installed at the target scope. Takes no
  positional selectors; combining the two is a `usage_error`. Tap and
  namespace selectors (§7.4) also remove many skills at once, but each
  names the collection it will empty; `--all` names nothing and is bounded
  only by the scope, so it alone requires confirmation:
  `--yes`, or an interactive `[y/N]` prompt. When stdin is not a TTY and
  `--yes` was not given, the command aborts with a `usage_error` naming
  `--yes` rather than removing anything. With nothing installed at the
  target scope it reports `not_installed_here`.

  The confirmation happens *before* the state lock (§14) is taken, so a
  prompt waiting on a human never blocks other crew processes. State is
  re-read under the lock afterwards, so the removal acts on the installs
  as they are when it runs rather than as they were at the prompt.

### 5.4 Duplicate installs

`crew install <name>` on a skill already installed at the same scope:

- If the source and resolved SHA match, report the skill as already installed and exit 0. In human mode, implementations SHOULD surface the installed ref and/or short SHA so the user sees which version is on their machine (e.g. `foo: already installed (v1.2.0 @ a1b2c3d4)`). The literal wording is implementation choice; the JSON payload is specified in §15.
- If the source matches but the ref differs, treat as an update (§10).
- If the source differs, fail with a name-conflict error (§13). `--force` does **not** override this (§13, C-INST-14): uninstall the skill first, then install it from the new source.

**What "the source" means.** Two installs share a source when they name
the same **canonical location**: the same repository (or the same local
directory) and the same path inside it. The canonical location is the
tap's repo URL (or path) joined with the tap's `subpath` and the entry's
tap-relative path. Repo URLs compare after normalizing the spellings
crew itself produces: a trailing `.git`, a trailing `/`, and host casing
are ignored, so `gh:acme/skills`, `@acme/skills`, and
`https://github.com/acme/skills` are one repository.

Only the **host** is case-folded. Userinfo and the path after it are
compared as written, because both can be significant on the server:
`ssh://Alice@host/acme/skills` and `ssh://alice@host/acme/skills` may be
different accounts, and `acme/Skills` a different repository from
`acme/skills`. Folding them would let one install silently overwrite a
genuinely different source instead of raising `name_conflict`.

Path taps follow the same rule with the directory in place of the repo:
`crew install /src/skills/docx` and `crew install /src` reach the same
directory, so the second is a duplicate rather than a conflict, exactly
as for the git case above.

The tap a skill is attributed to is NOT part of its source identity. One
repository can back several taps: `crew install @acme/skills//skills/docx`
records a tap with `subpath: skills/docx` and an entry path of `""`,
while `crew install @acme/skills` records a tap with no subpath and an
entry path of `skills/docx`. Both reach the same directory in the same
repo at the same commit, so the second install is a duplicate, not a
name conflict.

**Re-attribution.** When the two installs agree on canonical location
but the existing entry is attributed to an **auto** tap (§16.5) while the
incoming install comes through a tap that also covers that location, the
entry is re-attributed: `state.source` and the install-site markers are
rewritten to the incoming tap, and the installed bytes are left alone.
Implementations SHOULD say so in human output. An entry attributed to a
**registered** tap is never re-attributed — the user named that tap
deliberately — and is simply reported as already installed.

### 5.5 Help output

Help is part of the product, not a footnote. Two independent
implementations of this spec should feel like the same tool when a
user runs `crew` or `crew help <command>`. This section defines the
shape of help output; wording is left to each implementation.

**Goals.**

- A new user who types `crew` (no arguments) should, within five
  seconds of reading, understand what Homecrew is and know three commands
  they can try.
- Someone who remembers Homecrew roughly but forgot a flag should be able
  to run `crew help <command>` and see a realistic example of the
  invocation they want.
- Help is shown on stdout with exit code 0. It is not an error.

**Invocation surface.**

- `crew` with no arguments MUST print the overview and exit 0.
- `crew help` MUST print the overview and exit 0.
- `crew help <command>` MUST print per-command help and exit 0.
- `crew help <unknown>` MUST fall back to the overview and exit 0.
- `crew --json help` and `crew help <command> --json` MUST emit
  machine-readable structured help.
- `--help` or `-h` anywhere on the command line MUST behave as
  `crew help <command>`, where `<command>` is the first POSITIONAL
  argument as the parser resolves it — not merely the first token that
  does not begin with `-`, since a flag's value is also such a token
  (`crew --scope project install --help` selects `install`, not
  `project`). Resolving it MUST account for command-scoped flag arity
  even when such a flag precedes its command, so `crew --prune uninstall
  --help` selects `uninstall`. A LEADING `help` is skipped, so `crew help
  help --help` still resolves to `crew help help`; with no positional it
  is `crew help`.
  Other flags and positionals are ignored, except `--json`, which still
  selects structured help. `crew tap remove --help` shows the `tap`
  page — subcommand words are not separate help pages.
- `--version`, `-v`, or `-V` as the FIRST token MUST behave as
  `crew version` (honoring `--json`). After a command name (`crew
  install -v`) these remain unknown flags — `usage_error`, exit 4 — so
  `-v` stays free for a future `--verbose` short form.
- When both a help flag and a first-token version flag appear, `--help`
  MUST win, regardless of their order: `crew --version --help` and
  `crew --help --version` both print the overview.
- The `--json` carried through either rewrite MUST be the flag's
  effective parsed value, not the presence of a bare `--json` token.
  Every spelling the parser accepts (`--json`, `--json=true`,
  `--json=false`) MUST apply identically to the rewritten and canonical
  forms, so `crew --help --json=true` matches `crew help --json=true`.
  A repeated `--json` is a `usage_error` under §5.2; the rewrite MUST
  NOT launder it, so `crew --help --json --json=false` fails exactly as
  `crew help --json --json=false` does.

**Overview MUST contain:**

1. A one-sentence description of what Homecrew is.
2. A "getting started" section with at least three example invocations
   representative of common first tasks (e.g. search, install, list).
3. A grouped command list. Every command from §5.1 MUST appear in
   exactly one group with a one-line description. Groups are
   implementation choice, but a reasonable grouping is:
   "Managing skills" (install, uninstall, update, list, info),
   "Discovery" (search, tap), "Agents & automation" (agents,
   autoupdate), "Housekeeping" (doctor, cache), "Meta" (help,
   version).
4. A pointer to per-command help (e.g. "Run `crew help <command>`").

**Per-command help MUST contain:**

1. A `USAGE` line showing the synopsis (command + positional
   placeholders).
2. A one-to-three sentence description of what the command does and
   when to reach for it.
3. A `FLAGS` section listing every flag meaningful for this command,
   with a one-line description each, if the command accepts any.
4. An `EXAMPLES` section with at least one realistic invocation and a
   one-line gloss, unless the command is so trivial that examples add
   no information (e.g. `crew version`).

Sections beyond these (related commands, environment variables,
platform notes) are optional.

**Worked example — overview (§18.4 normative).**

```
Homecrew 0.3.0 — a package manager for Agent Skills.

One command installs a skill into every agent coder on your machine
(Claude Code, Codex CLI, Gemini CLI) and keeps it up to date.

GETTING STARTED
  crew search <query>           Find a skill.
  crew install <skill>          Install it everywhere.
  crew list                     See what's installed.
  crew help <command>           See flags and examples for any command.

COMMANDS
  Managing skills
    install      Install skills into every detected agent.
    uninstall    Remove installed skills.
    update       Update skills to their latest revision.
    list         Show installed skills.
    info         Show details for a skill (installed or not).
  ...

Run `crew help <command>` for details and examples.
```

**Worked example — per-command help:**

```
crew install — Install one or more skills into every detected agent coder.

USAGE
  crew install <ref> [<ref>...]

DESCRIPTION
  A <ref> is a local path, a git URL, or a skill name from a
  configured tap.

FLAGS
  --scope {user,project}   Install globally (default) or under cwd.
  --agent <name>          Restrict to named agent(s). Repeatable.
  --dry-run                Show what would be installed.
  --force                  Overwrite a customized destination.
  --recursive              Fall back to bounded recursive discovery.

EXAMPLES
  $ crew install python-testing
      Install a skill from a configured tap.
  $ crew install ./my-skill
      Install a skill from a local directory.
  $ crew install gh:acme/skills@v1.2.0//python/testing
      Install from a tagged GitHub repo at a subpath.
```

The exact labels (`USAGE` vs `Usage:`), the column alignment, and the
prose are all implementation choice; the sections and their contents
are what conformance requires.

**Tone and usefulness.** Help should read like a peer showing another
peer how to use the tool — direct, specific, and example-first, not
reference-manual dry. Examples are the most valuable part of per-command
help: they show the shape of a real invocation, not just the grammar.
An implementation that lists every flag with a one-word description
and no examples technically satisfies the schema above but fails the
spirit of this section — `crew help` should actually help. Optional
sections like `NOTES` (gotchas, platform caveats, pointers to the spec)
or `SEE ALSO` are encouraged when they save the user a second lookup.

**JSON help output.**

With `--json`, help MUST emit a structured payload:

- Overview: `{ "version": "<crew-version>", "commands": [ { "name",
  "synopsis", "summary" } ] }`.
- Per-command: `{ "name", "synopsis", "summary" (array of strings),
  "flags" (array of `{flag, description}` or omitted), "examples"
  (array of `{command, description}` or omitted), "seeAlso" (array of
  strings or omitted) }`.

## 6. On-disk layout

```
~/.crew/
├── config.yaml          # user configuration (see §6.1)
├── state.json           # installed-skills ledger (see §11.1)
├── state.json.lock      # file lock for state mutations (see §14)
├── repos/               # cloned tap repositories, one per repository
│   └── <readable-prefix>-<sha256>/
├── cache/               # ephemeral git clones of ad-hoc git sources
│   └── git/<host>/<owner>/<repo>@<ref>/
├── locks/               # maintenance and per-repository clone locks (see §14)
│   └── tap-<hash>

├── store/               # content-addressed canonical skill copies
│   └── <skill-name>@<short-sha>/
├── logs/
│   └── autoupdate.log
└── Homecrew.app/        # macOS attribution bundle used by autoupdate (see §10.2)
    └── Contents/
        └── Info.plist
```

All paths inside `~/.crew/` are owned by Homecrew. External tools should not write here. Homecrew may delete anything under `cache/` when no command is using its source exports (§14); `store/` is garbage-collected by `crew update` and `crew cache clean`; `repos/`, `state.json`, `config.yaml`, and `logs/` are durable. `locks/` holds coordination lockfiles and MUST NOT live under `cache/`: cleaning the cache must not remove an active lock. `crew cache clean --dry-run` reports the bytes and unreferenced store entries a clean would remove and deletes nothing; `--json` output carries `dry_run: true`.

**Shared install-target coordination.** Each physical adapter skill-base may
contain the reserved hidden sentinel `.crew-target`, its persistent
`.crew-target.lock.owner` ownership record, and a transient
`.crew-target.lock` directory (§14). These coordination entries live outside
valid skill-name children and survive child replacement and removal. They are
shared across independent `CREW_HOME` roots; they MUST NOT live in a
home-local registry, cache, store, or installed skill directory.

**One clone per repository.** A tap row is identified by its
`(url, subpath)` pair, so several taps can point into one repository —
`@acme/skills//docs` and `@acme/skills//tools` are two taps over the same
repo. Clone directories are keyed by the repository's canonical URL, not
by tap name, so that repository is cloned once and every tap row over it
reads from the same working tree. Two URLs address the same repository
when they match after dropping a trailing `.git`, dropping trailing
slashes, and lowercasing the scheme and host. The directory name carries
a readable `<host>-<owner>-<repo>` prefix for humans, truncated to 160
ASCII characters, plus the full 64-character lowercase hexadecimal SHA-256
digest of the canonical URL. The full digest distinguishes repository
identities; a shortened digest MUST NOT be used. Userinfo and path case are preserved; the readable prefix MUST exclude userinfo, query strings, and fragments.

Consequences an implementation MUST honor:

- Fetching for one tap refreshes every tap row over the same repository.
  A single command MUST NOT fetch one repository more than once, however
  many of its tap rows are in scope.
- Deleting a tap row MUST NOT delete the clone while another configured
  tap row still points at that repository (§16.3, §16.5).
- Renaming a tap (auto-tap promotion, §16.5) does not move any clone,
  since the name is not part of the clone's location.

**Migration.** Implementations that previously stored clones per tap
name (Homecrew before 0.11 used `taps/<tap-name>/`) MUST relocate them
on first use rather than re-cloning: move the old directory to the
repository's shared location when that location is free, and discard the
old directory when the shared clone already exists. Migration holds the same shared-clone lock as acquisition and refresh, and only relocates or deletes paths contained in crew-owned clone roots. The step is
idempotent and leaves no `taps/` entries for configured git taps.

### 6.1 `config.yaml` schema

```yaml
# Default tap is always present unless explicitly removed.
taps:
  - name: core
    kind: git
    registered: true
    url: https://github.com/with-logic/crew-skills.git
  - name: acme
    kind: git
    registered: true
    url: https://github.com/acme/crew-skills.git
  # `subpath` is optional on git-kind taps. When present, the tap
  # points at that directory inside the repo instead of the repo root
  # — useful for monorepos where skills live in e.g. `skills/`.
  - name: backend-skills
    kind: git
    registered: true
    url: https://github.com/with-logic/backend.git
    subpath: skills
  # `discovery` may be omitted or set to `standard` for standard layouts.
  # `discovery: recursive` keeps standard discovery first, but if the
  # standard tap layouts find no skill candidates, Homecrew searches
  # recursively with bounded depth and skip rules.
  - name: acme-monorepo
    kind: git
    registered: true
    url: https://github.com/acme/monorepo.git
    discovery: recursive
  # Auto-taps are created implicitly when the user runs `crew install`
  # against a source crew hasn't seen before. They behave like
  # registered taps for update/search purposes, but are garbage-
  # collected when their last skill is uninstalled. Marked by
  # `registered: false`.
  - name: some-team-skills
    kind: git
    registered: false
    url: https://github.com/some-team/skills.git
  # Path-kind taps are local directories. No fetching; `tap update`
  # skips them. Usually auto; can be registered via `crew tap add`
  # pointing at a local path.
  - name: my-local-skills
    kind: path
    registered: false
    path: /Users/alice/code/my-skills

# Agents the user has force-disabled. Any agent not listed here is auto-detected.
disabled_agents: []

# Agents the user has force-enabled even if auto-detection fails.
forced_agents: []

# Autoupdate configuration. Managed by `crew autoupdate` subcommands but user-editable.
autoupdate:
  enabled: false
  interval_seconds: 14400
```

Missing fields take their defaults. An unparseable `config.yaml` causes Homecrew to fail with exit code 4 on any command that reads it.

## 7. Agent adapters

Each supported agent is handled by a **agent adapter**. An adapter is identified by a short stable name (lowercase, hyphen-separated) and exposes the operations in §7.1. Implementations ship one adapter per agent; adding a new agent means adding one adapter and registering it.

### 7.1 Adapter operations

Every adapter must provide:

- `detect() → bool` — returns true if the agent is installed on this machine.
- `user_path() → absolute path` — directory where skills live at user scope.
- `project_path(cwd) → absolute path` — directory where skills live at project scope.
- `install(source_dir, skill_name, scope) → void` — copies the staged skill into the agent and writes the marker.
- `uninstall(skill_name, scope) → void` — removes the skill directory from the agent (leaves peer directories alone).
- `list_installed(scope) → list of marker records` — reads every `.crew.json` marker under the agent's path and returns them.

### 7.2 Agents in v1

Every adapter listed at [agentskills.io/clients](https://agentskills.io/clients) that (a) is installable on a supported platform as a local app or CLI and (b) reads skills from a filesystem location ships as a crew adapter. The full set:

| Adapter | User-scope skills dir | Project-scope skills dir | Detection |
|---|---|---|---|
| `agent-skills` | `~/.agents/skills/` | `<project>/.agents/skills/` | `~/.agents/` exists |
| `amp` | `~/.config/amp/skills/` | `<project>/.agents/skills/` | `amp` on PATH or `~/.config/amp/` exists |
| `antigravity-cli` | `~/.gemini/antigravity-cli/skills/` | `<project>/.agents/skills/` | `antigravity` on PATH or `~/.gemini/antigravity-cli/` exists |
| `autohand` | `~/.autohand/skills/` | `<project>/.autohand/skills/` | `autohand` on PATH or `~/.autohand/` exists |
| `claude-code` | `~/.claude/skills/` | `<project>/.claude/skills/` | `claude` on PATH or `~/.claude/` exists |
| `codex` | `~/.agents/skills/` | `<project>/.agents/skills/` | `codex` on PATH or `~/.codex/` exists |
| `command-code` | `~/.agents/skills/` | `<project>/.agents/skills/` | `command-code` or `cmd` on PATH or `~/.commandcode/` exists |
| `cursor` | `~/.agents/skills/` | `<project>/.agents/skills/` | `cursor-agent` on PATH or `~/.cursor/` exists or `/Applications/Cursor.app` exists |
| `factory` | `~/.factory/skills/` | `<project>/.factory/skills/` | `droid` on PATH or `~/.factory/` exists |
| `gemini-cli` | `~/.agents/skills/` | `<project>/.agents/skills/` | `gemini` on PATH or `~/.gemini/` exists |
| `github-copilot` | `~/.agents/skills/` | `<project>/.agents/skills/` | `copilot` on PATH or `~/.copilot/` exists |
| `goose` | `~/.agents/skills/` | `<project>/.agents/skills/` | `goose` on PATH or `~/.config/goose/` exists |
| `junie` | `~/.junie/skills/` | `<project>/.junie/skills/` | `~/.junie/` exists (JetBrains IDE plugin, no PATH bin) |
| `kiro` | `~/.kiro/skills/` | `<project>/.kiro/skills/` | `kiro` on PATH or `~/.kiro/` exists |
| `mistral-vibe` | `~/.vibe/skills/` | `<project>/.vibe/skills/` | `vibe` on PATH or `~/.vibe/` exists |
| `nanobot` | `~/.nanobot/workspace/skills/` | — (project scope not supported) | `nanobot` on PATH or `~/.nanobot/` exists |
| `opencode` | `~/.agents/skills/` | `<project>/.agents/skills/` | `opencode` on PATH or `~/.config/opencode/` exists |
| `pi` | `~/.agents/skills/` | `<project>/.agents/skills/` | `pi` on PATH or `~/.pi/` exists |
| `roo-code` | `~/.roo/skills/` | `<project>/.roo/skills/` | `~/.roo/` exists (VS Code extension, no PATH bin) |

Clients that exist on [agentskills.io/clients](https://agentskills.io/clients) but are intentionally excluded from v1:

- **Cloud-only products** (no local filesystem to install into): Claude (claude.ai web), Mux, Qodo, OpenHands, Letta, Ona, Databricks Genie Code, Snowflake Cortex Code, Agentman, Google AI Edge Gallery, Spring AI, TRAE, Workshop (cloud).
- **Platform-specific**: Firebender (Android IDE).
- **Reused-path clients**: Piebald reads `~/.claude/skills/`, so the `claude-code` adapter already covers it. VT Code reads only `~/.agents/skills/`, so the `codex` adapter (same path) already covers it.
- **Re-fanout tools that would create a write-loop**: Laravel Boost installs INTO other agents' skill dirs; adding it as a Homecrew agent would mean Homecrew writes into the Boost output dir and Boost then fans it out again.
- **Docs-unverified at implementation time**: Emdash (docs JS-rendered, paths unconfirmed).

Adding a new adapter later requires updating this table, adding a file under `src/agents/`, registering it in `src/agents/registry.ts`, and adding tests.

**`agent-skills` adapter.** The `agent-skills` row covers any spec-compliant agent Homecrew doesn't ship a dedicated adapter for. It detects as soon as `~/.agents/` is present on the filesystem — any spec-compliant tool's install creates that directory, which is enough signal to know a tool that reads `~/.agents/skills/` is on the machine. When `agent-skills` is active alongside known adapters that share the same path (Codex, Cursor, Gemini CLI, etc.), path-sharing (below) deduplicates the write — only one physical copy exists, and the marker lists every active adapter that owns it.

**Detection.** Each adapter uses a best-effort signal: the tool's CLI binary on `PATH`, or the tool's user-scope configuration directory (`~/.<tool>/` or `~/.config/<tool>/`). Either signal makes the adapter "detected." A user may force-enable or force-disable any adapter through `forced_agents` / `disabled_agents` in `config.yaml`. `crew agents enable|disable <name> --dry-run` validates the name and reports the change it would make without writing `config.yaml`; `--json` output carries `dry_run: true`.

**Install path shape.** Each agent has a base directory for skills (user scope and project scope). A skill named `python-testing` is installed by writing its files under `<base>/python-testing/`. The install directory name equals the skill's declared `name`, which is lowercase alphanumerics and hyphens and may begin with a letter or digit.

**Path sharing.** Most adapters resolve to the same filesystem path: `~/.agents/skills/` (user) and `<project>/.agents/skills/` (project) is the emerging cross-tool convention, read by Codex, Cursor, Command Code, Gemini CLI, GitHub Copilot, Goose, OpenCode, pi, and `agent-skills`. Homecrew writes bytes there once and reports the install to the user under each detected adapter's name, even though only one physical copy exists. The rule: **when a tool reads `~/.agents/skills/`, Homecrew's adapter points there** — one install serves every such tool at once. Adapters whose tools don't support the cross-tool path (Amp user-scope, Antigravity CLI user-scope, Autohand, Claude Code, Factory, Junie, Kiro, Mistral Vibe, Nanobot, Roo Code) keep their tool-specific paths.

The install algorithm (§7.3) dedupes writes by resolved path; the marker (§7.5) records which adapters own the install.

If a user runs `crew uninstall --agent <name>` against an adapter that shares its path with another active adapter, only the adapter name is removed from the marker and state — the bytes stay until the last adapter leaves.

A project-scope install for an adapter whose table entry is `—` (currently only `nanobot`) is a silent per-agent no-op.

### 7.3 Install algorithm

Install takes a staged skill directory in the store, a skill name, a scope, and the full set of active adapters for the operation. Because two or more adapters may resolve to the same filesystem path (§7.2, path sharing), the algorithm is path-centric: it runs once per **distinct** `dest`, and the marker it writes records every adapter that owns that path.

1. For each active adapter `a`, let `a.base` = `a.user_path()` if scope is user, else `a.project_path(cwd)`. Adapters whose project-scope path is unsupported are dropped at this step with a per-agent "not applicable" outcome.
2. Group adapters by `dest = a.base/<skill-name>/`. Each group is one physical install.
3. For each group `(dest, adapters)`:
   a. Ensure `dirname(dest)` exists (create with `0755` if missing).
   b. **Pre-flight safety checks on `dest`:**
      i. If `dest` does not exist, proceed.
      ii. If `dest` exists and contains a `.crew.json` marker (§7.5) whose `name` matches the skill being installed: compute the on-disk content hash of `dest` excluding `.crew.json`, per §12.1. If it matches the marker's `content_hash`, proceed. If it differs, abort with error `customized` (§13) unless `--force` is given.
      iii. If `dest` exists and contains a `.crew.json` marker whose `name` does not match the skill being installed: this should not happen in normal use; abort with error `inconsistent_marker` (§13) unless `--force` is given.
      iv. If `dest` exists and contains no `.crew.json` marker: abort with error `untracked_directory` (§13) unless `--force` is given.
   c. **Stage and copy:**
      i. Create a temporary staging directory as a sibling of `dest` with a name that cannot collide with a valid skill name (e.g. beginning with a `.` or containing a dot — the exact name is unspecified, but it MUST be atomically rename-able into `dest`).
      ii. Copy every file from the source into the staging directory, preserving relative paths. Do not copy any `.crew.json` from the source (only Homecrew writes markers).
      iii. Compute the content hash of the staging directory per §12.1.
      iv. Write a `.crew.json` marker into the staging directory per §7.5. The marker's `agents` field is the **union** of (a) any `agents` list present in a prior marker at `dest`, and (b) the agent names in this group. This preserves ownership by agents that installed into the same path on an earlier run and aren't part of the current operation.
      v. If `dest` exists, remove it.
      vi. Rename the staging directory to `dest`.
4. **Never modify files outside `dest`**, except the sibling staging/rollback directories required by installation and the reserved target-coordination entries in the adapter skill-base (§6, §14). Adapters must not edit shared configuration files the agent tool may use (such as global `AGENTS.md`, settings JSON, etc.). If an agent tool's documented convention requires modifying a shared file, that is out of scope for v1.

**Per-agent reporting.** Even when N adapters share one `dest`, the user-facing summary lists all N adapter names as installed (or up-to-date, or failed). The install summary returned to callers is keyed by adapter name, not by `dest`.

### 7.4 Uninstall algorithm

`crew uninstall` arguments are installed-skill selectors. A selector can be the
stored skill name (`pdf`) or a tap-qualified skill reference
(`<tap>/<skill>` or `<tap>/<namespace>/<skill>`) that identifies an installed
state entry by `state.source.tap`, optional namespace path, and `state.name`.
Tap-qualified selectors are accepted even though `state.json` stores the skill
under its unqualified name. If no installed state entry matches the selector,
the command reports `not_installed_here` for the selector the user typed.

**Collection selectors.** Mirroring `crew install <tap>` (§16.4), a selector
may also name a collection of installed skills. Resolution order per argument:

1. An installed skill (bare name or tap-qualified) — today's meaning, and it
   always wins when a skill of that name is installed.
2. Otherwise, a configured tap name (registered or auto) → every state entry
   attributed to that tap at the targeted scope. A configured tap with nothing
   installed from it is not an error: the command reports that and exits 0.
3. Otherwise, a namespace: `<tap>/<namespace>` selects the installed entries
   whose tap-relative path is `skills/<namespace>/<skill>` in that tap; a bare
   `<namespace>` selects the same set when exactly one tap has installed
   entries under that namespace. A bare word that is both a tap name and a
   namespace with installed entries in another tap, or a namespace with
   installed entries in more than one tap, is `ambiguous_reference` naming
   each qualified form.
4. Otherwise `not_installed_here`, as for any unmatched selector.

Collection membership — and therefore the ambiguity decision in step 3 — is
evaluated only among entries at the targeted scope, using the same narrowing
(including the lone-project fallback) that a skill selector gets. A namespace
present in two taps at different scopes is unambiguous when only one of them is
in scope.

A collection expands to one removal per distinct skill name, each following
the normal uninstall algorithm below; `--agent` and `--prune` compose with the
expansion unchanged. `--json` records carry `collection: { kind, name }` on
each record that came from a collection selector.

Selectors in one run may overlap — `crew uninstall <tap> <skill-in-that-tap>`
is legal. Each installed entry is removed at most once; a later selector that
covers an already-removed entry contributes nothing rather than failing on the
missing install directory.

**Scope.** `--scope` (§5.2) selects which installed entry a selector
refers to; it never widens to every scope. Without `--scope`, or with
`--scope user`, only the user-scope entry is a candidate. With
`--scope project`, the candidate is the project-scope entry whose
`project_root` is the current working directory; if no entry matches
the cwd but exactly one project-scope entry exists for that name, that
entry is the candidate (so the command can be run from any directory,
e.g. by a scheduler). When the selector matches entries only at other
scopes or other project roots, the command reports `not_installed_here`
and the human remedy names where the skill *is* installed together with
the command that would remove it; `--force` turns this into a no-op as
usual. In `--json` mode that error's `details` carry
`installed_locations`: an array of `{ scope, project_root }` objects,
one per entry the selector matched, with `project_root` null at user
scope. The field is deliberately not named `installed_at`, which means
an ISO 8601 timestamp everywhere else in the state (§11.1) and marker
(§7.5) contracts.

Before removing any bytes, resolve and scope-check every selector. A missing
selector without `--force`, or an unusable selected project root, aborts the
command without removing any of the requested installs. A project root must
be a nonempty absolute path; an unusable root produces `usage_error` even
with `--force`, because the install location cannot be safely determined.

**Agent set.** The default is to remove the skill from every agent
it's recorded against in state. `--agent <name>` (repeatable,
§5.2) restricts removal to the named agents only — other agents
keep the install. A `--agent` that names an agent the skill isn't in
at the current scope is a silent per-agent no-op; it never aborts the
run.

Like install, uninstall is path-centric: group the agent set by `dest` (§7.3 step 2), then run the loop once per distinct path.

For each `(dest, agents_in_group)`:

1. Read the marker at `dest/.crew.json`. If absent, abort with error `not_installed_here` unless `--force`.
2. If present, verify the marker's `name` matches the skill being uninstalled. Mismatch → `inconsistent_marker` error unless `--force`.
3. Remove `agents_in_group` from the marker's `agents` field. If the resulting set is empty, remove `dest` and its contents. Otherwise, rewrite the marker with the reduced `agents` list — the bytes stay because another agent still owns them.

**Then update `state.json` (§11.1):**

4. Remove the just-removed agent names from the entry's `agents`
   array. If the array is now empty, remove the entry entirely, AND
   for every other entry **at the same install location** whose
   `required_by` listed this skill, remove the name from that list.
   "Same install location" means the same `(scope, project_root)` — the
   identity §11.1 assigns an entry. Dependency edges are per-location, so
   removing `foo` in one project MUST NOT scrub `foo` from a `required_by`
   in another project or at user scope, where `foo` is still installed.
   If the array still has agents, the entry survives with a reduced agent
   list and its `required_by` is left alone (the skill isn't truly gone —
   it's still installed elsewhere).
   An agent whose removal aborts on a safety check (`untracked_directory`,
   `customized`, `inconsistent_marker`) keeps its bytes on disk and
   therefore keeps its entry in `state.json`: state must not claim a skill
   is gone while the install site still holds it.
5. **If `--prune` was passed AND the entry was fully removed in step 4**,
   walk the remaining state entries **at the same install location** —
   the same `(scope, project_root)` the removal freed, not the scope at
   large. Any entry with `explicit: false` AND an empty `required_by` is
   an orphan; recursively uninstall it (steps 1–4), which may produce
   further orphans. Continue until a full pass finds none. Orphans that
   abort on a safety check (`customized`, `untracked_directory`) are
   skipped and reported, not forced; the user can rerun with
   `--force --prune` to override. Any reported removal failure, including a
   skipped orphan, makes the command exit with code 1. A skipped orphan keeps its state entry
   per step 4, so an implementation MUST NOT rely on the entry
   disappearing to terminate this walk: track the entries already
   attempted in this run and never revisit one.
   Pruning is a consequence of a CONFIRMED physical removal. A removal
   that aborted on a safety check frees nothing, so it seeds no sweep —
   its location's dependencies are still required by the bytes that
   remain on disk. Likewise a partial `--agent` removal that leaves the
   entry alive does NOT trigger pruning, and a run that removed nothing
   at all (a forced miss) prunes nothing.

Without `--prune`, transitive dependencies are never auto-removed — a
skill pulled in only as a dependency stays on disk until the user
names it directly or asks for a prune. This matches `apt-get remove` /
`brew uninstall` defaults, not `apt-get autoremove`.

**`--dry-run`.** With `--dry-run` (§5.2), `crew uninstall` runs the
selector resolution, agent grouping, and every safety check above
(`not_installed_here`, `untracked_directory`, `inconsistent_marker`
still abort exactly as they would for a real run), but writes nothing:
no install directory is removed, no marker is rewritten, `state.json`
is neither written nor created, no auto tap is garbage-collected, and
the state lock (§14) is not taken — acquiring it would itself create
`state.json`.

The output is tagged as a dry run and reports three things separately:

- the skills and agents that **would be removed**, including any
  orphans a `--prune` pass would then remove;
- the agents that **would be retained** — each named, not merely
  counted, so the user can see where the skill still lives; `--json`
  reports them in `remainingAgents`. A real run reports the same
  agents the same way, so a preview can never disagree with it.
  Retention is determined by OUTCOME, not by what the user asked for:
  an agent excluded by an `--agent` filter is retained, and so is one
  whose removal aborts on a safety check, because its bytes remain on
  disk either way;
- any safety check that **would abort**, with the same error as a real
  run.

`--json` carries `dry_run: true`.

### 7.5 Marker format (`.crew.json`)

Written into every Homecrew-installed skill directory. JSON, UTF-8, trailing newline. The marker is Homecrew's authoritative record at the install site; `state.json` is a convenience index but can be rebuilt from markers (§13, `crew doctor --repair`).

```json
{
  "schema_version": 1,
  "name": "python-testing",
  "agents": ["codex", "gemini-cli"],
  "tap_name": "core",
  "tap_kind": "git",
  "tap_url": "https://github.com/with-logic/crew-skills.git",
  "tap_subpath": "",
  "tap_path": "",
  "path": "python-testing",
  "ref": "main",
  "resolved_sha": "a1b2c3d4e5f6789abcdef0123456789abcdef012",
  "content_hash": "sha256:9f8e7d6c5b4a39281706f5e4d3c2b1a0f9e8d7c6b5a4938271605f4e3d2c1b0a",
  "scope": "user",
  "installed_at": "2026-04-18T12:00:00Z",
  "installed_by": "crew/<implementation-version>"
}
```

**Field contract:**

- `schema_version` — integer, currently `1`. Bumped when the marker schema changes incompatibly. Optional additive fields that older implementations can ignore do not require a bump.
- `name` — the skill's `name` from `SKILL.md` frontmatter.
- `agents` — the list of agent names (§7.2) that own this install. Most installs are owned by a single agent, but when N agents resolve to the same `dest` (path-sharing, §7.2) all N are recorded here. Always non-empty; alphabetically sorted.
- `tap_name` — the configured tap that owns this skill at install time. May not exist in `config.yaml` later (user removed it manually); doctor uses the rest of the marker to rebuild a tap entry.
- `tap_kind` — `git` or `path`. Determines how `doctor --repair` reconstructs the tap.
- `tap_url` — for `tap_kind: git`, the clone URL. Empty string for `tap_kind: path`.
- `tap_subpath` — for `tap_kind: git`, an optional directory inside the repo (empty string when none). Empty string for `tap_kind: path`.
- `tap_path` — for `tap_kind: path`, the absolute filesystem path to the tap. Empty string for `tap_kind: git`.
- `tap_discovery` — optional. When `"recursive"`, `doctor --repair` reconstructs the tap with recursive fallback discovery. Absent means standard discovery.
- `path` — the skill's source location relative to the tap's root (after subpath is applied for git taps). Empty string when the tap itself is one skill (root SKILL.md). This path need not end in the skill's declared `name`. It MUST be a POSIX relative path without a leading slash, NUL, or complete `..` component. Empty root paths and literal filename characters, including backslashes, remain valid; validation does not rewrite the recorded spelling.
- `ref` — the ref the user asked for (`main`, `v1.2.0`, a SHA, or `null` if the default branch was used and no ref was specified).
- `resolved_sha` — the full 40-char commit SHA the install came from, or `null` for path-kind taps.
- `content_hash` — the hash per §12.1, prefixed `sha256:`.
- `scope` — `user` or `project`.
- `installed_at` — RFC 3339 UTC timestamp.
- `installed_by` — free-form string identifying the implementation. Informational only.

The marker is intentionally self-describing: `state.json` references taps by name only, but the marker carries the full source description so `doctor --repair` can rebuild a missing tap from scratch.

Agents ignore unknown files in skill directories per the spec, so `.crew.json` is invisible to them.

## 8. Install sources

The argument to `crew install` (and every entry in `metadata.crew.dependencies`) is a **skill reference**. Three kinds are accepted.

### 8.1 Local path

A filesystem path to a directory on the local machine. Detected when the argument starts with `./`, `../`, `/`, or `~`.

```
crew install ./my-skill
crew install ~/code/team-skills/python-testing
```

Tilde is expanded. Relative paths are resolved against `cwd`.

### 8.2 Git source

Any reachable git URL. A tap is **not** required.

Accepted forms:

```
https://<host>/<owner>/<repo>[.git]
git@<host>:<owner>/<repo>[.git]
gh:<owner>/<repo>             # shorthand for https://github.com/<owner>/<repo>.git
gl:<owner>/<repo>             # shorthand for https://gitlab.com/<owner>/<repo>.git
bb:<owner>/<repo>             # shorthand for https://bitbucket.org/<owner>/<repo>.git
@<owner>/<repo>               # shorthand for https://github.com/<owner>/<repo>.git (GitHub)
<host>/<owner>/<repo>[...]    # scheme-less; treated as https://<host>/<owner>/<repo>[...]
```

**Scheme-less hosts.** An argument whose first `/`-separated segment is
a bare `<host>[:<port>]` containing a `.` (`github.com/acme/skills`,
`www.gitlab.com/acme/skills`, `git.example.com:8443/acme/skills`) and
that has at least three segments is a git source: Homecrew prepends
`https://` and parses the result exactly as it would the full URL,
including the browser-URL rules below
(`github.com/acme/skills/tree/main/skills/foo` works). A tap name can
never contain a `.` (§8.4), so the rule is unambiguous. Two-segment
arguments (`github.com/acme`) do not qualify — a clone URL needs an
owner and a repo.

Because this form synthesizes a URL from user input, the first segment
MUST be a bare authority: dot-separated alphanumeric/hyphen DNS labels
with an optional all-digit port. Userinfo (`@`), query (`?`), fragment
(`#`), a non-numeric port, and empty or hyphen-edged labels all
disqualify the argument, which then falls through to tap parsing and
fails as `invalid_ref`. This is a security requirement, not a
convenience: `github.com@evil.example/acme/skills` would otherwise be
parsed with `github.com` as userinfo and `evil.example` as the host, so
a reference that reads as GitHub would clone from an unrelated server.
Implementations MUST NOT emit a native URL-parsing error for these
inputs; the stable name is `invalid_ref` (§13).

The leading-`@` form is an ergonomic alias for `gh:` — GitHub is the
overwhelming common case, and the `@` prefix matches how users already
speak and type GitHub org names (`@with-logic/skills`). `gh:` remains
available and is preferred when a tool needs to be explicit. Leading
`@` always means GitHub; users on other forges use `gl:` / `bb:` or a
full URL.

A ref may be appended with `@`:

```
gh:owner/repo@v1.2.0          # tag
gh:owner/repo@main            # branch
gh:owner/repo@a1b2c3d          # commit SHA (short or full)
```

A subpath may be appended with `//`:

```
gh:owner/repo//skills/python
gh:owner/repo@v1.2.0//skills/python
```

A ref and a subpath may combine, in either order. These two forms are
equivalent:

```
gh:owner/repo@v1.2.0//skills/python    # ref first
gh:owner/repo//skills/python@v1.2.0    # ref last
```

In the ref-last form the ref is everything after the last `@` in the
final segment of the subpath, subject to the slash-free `trailing-ref` rule
(non-empty, no `/`, `:`, or whitespace).

A ref spelled before the subpath takes precedence and suppresses the
ref-last scan entirely, so the two positions can never disagree. That
also makes the ref-first form the escape hatch for a subpath whose final
directory name legitimately contains `@`:

```
gh:owner/repo@main//skills/foo@bar     # ref `main`, subpath `skills/foo@bar`
gh:owner/repo//skills/foo@bar          # ref `bar`,  subpath `skills/foo`
```

**Browser URLs.** A URL copied from a forge's web UI is accepted anywhere
a git source is accepted (`crew install`, `crew info`, `crew tap add`,
dependency lists). Homecrew rewrites it to the canonical
`https://<host>/<owner>/<repo>.git[@<ref>][//<subpath>]` form before
anything else looks at it, so a pasted link "just works":

```
https://github.com/<o>/<r>/tree/<ref>[/<path>]          → @<ref>//<path>
https://github.com/<o>/<r>/blob/<ref>/<path>/SKILL.md    → @<ref>//<path>
https://github.com/<o>/<r>/commit/<sha>                  → @<sha>
https://github.com/<o>/<r>/releases/tag/<tag>            → @<tag>
https://gitlab.com/<group>[/<sub>...]/<r>/-/tree/<ref>[/<path>]
https://gitlab.com/<group>[/<sub>...]/<r>/-/blob/<ref>/<path>/SKILL.md
https://gitlab.com/<group>[/<sub>...]/<r>/-/commit/<sha>
https://gitlab.com/<group>[/<sub>...]/<r>/-/tags/<tag>
https://bitbucket.org/<o>/<r>/src/<ref>[/<path>]
https://bitbucket.org/<o>/<r>/commits/<sha>
```

Rules:

- The GitLab shapes are recognised on any host whose path contains a
  `/-/` segment (self-hosted GitLab included); GitHub and Bitbucket
  shapes are recognised on `github.com` and `bitbucket.org` only.
- A `?query`, `#fragment`, or trailing `/` is dropped from every
  `http(s)` URL, and a leading `www.` is dropped from the host. The
  same query and fragment rules apply to `gh:`, `gl:`, `bb:` and
  `@owner/repo` shorthands. Discard them **before** reading an
  `@<ref>` or `//<subpath>` tail. For shorthands only, reject a line
  containing both a query or fragment and a revision or subpath
  delimiter in either order. Earlier versions could read the suffix
  as part of the revision or path. Never silently select a different
  branch or install a wider directory.
- Userinfo (`https://<user>[:<token>]@host/...`) is preserved: an
  authenticated HTTPS URL must still clone. Credentials MUST NOT
  appear in any human message or `--json` payload; implementations
  redact them wherever a reference is echoed back (§13), including
  fragments in shorthand URLs echoed by git.
- A GitHub or GitLab `blob` link must end in `SKILL.md`; the skill
  directory is the reference. A `blob` link to any other file is
  `invalid_ref` — a reference must be a directory that contains
  `SKILL.md`. A `blob` link naming a ref but no path at all is also
  `invalid_ref`.
- Bitbucket serves directories and files alike under `src/`, with
  nothing in the URL to distinguish them. A trailing `SKILL.md` is
  therefore stripped and **any other leaf is taken as a directory**,
  rather than rejected as GitHub/GitLab `blob` links are. A `src/`
  link to a non-skill file resolves to a location with no `SKILL.md`
  and fails later with `no_skills_found`.
- The first path segment after `tree/`, `blob/`, or `src/` is the ref,
  so a branch name containing `/` is mis-split by a pasted browser
  URL. Use the explicit `<url>@<branch>//<subpath>` form for those —
  an explicit `@<ref>` may contain `/`, because the `//<subpath>`
  delimiter is what ends it.
- If an explicit `@<ref>` or `//<subpath>` tail is also appended to a
  browser URL, the explicit tail wins and the browser-derived value
  for that part is discarded.
- A repo-only URL (`https://github.com/<o>/<r>`) is unchanged; it is
  already a valid git source.
- An `http(s)` URL too malformed to parse is `invalid_ref` (§13), not
  an unexpected internal error.

The resolved location inside the repo is either the repo root or the subpath. Behavior at the resolved location matches §9 step 5 (single skill if `SKILL.md` present, walk one level otherwise).

When a ref is given, the skill's **content is read at that commit** — not
at the repo's default branch. The bytes installed, the content hash, and
the `resolved_sha` recorded in state and markers all come from the
commit the ref resolves to (§9 step 3). A ref that does not exist in the
repo is `ref_not_found` (§13).

Git sources are ad-hoc. They are never promoted to taps and do not appear in `crew search` results.

### 8.3 Tap source

A skill, namespace, or tap known to a configured tap. Reference forms:

```
python-testing                    # bare name; searched across taps and namespaces
core/python-testing               # 2-segment: tap/skill OR namespace/skill
acme/python-testing@v1.0.0        # qualified and pinned to a tag
core/marketing/copy-review        # 3-segment: tap/namespace/skill (always unambiguous)
```

A **namespace** is a directory directly under a tap's `skills/` root that contains no `SKILL.md` of its own but contains child directories that do. Namespaces group related skills (`skills/marketing/email-outreach`, `skills/marketing/social-posts`, …). A skill's `name` in its frontmatter is the install/search name; it need not match the leaf directory name. The namespace is NOT part of the skill name.

A bare name `foo` may match any of:
- a **tap** named `foo` (install the entire tap),
- a **skill** named `foo` (install that skill),
- a **namespace** named `foo` in exactly one configured tap (install every skill in the namespace).

If more than one interpretation is possible, crew prompts the user interactively (TTY) or aborts with `ambiguous_reference` (non-TTY). The error names every possible resolution and gives a copy-pasteable command for each.

A 2-segment reference `foo/bar` is resolved with tap-first precedence: if `foo` is a configured tap, it means the skill `bar` inside tap `foo` (searching at the tap root and across namespaces). If `foo` is not a tap name but is a namespace in exactly one configured tap, it means the skill `bar` inside that namespace. If neither holds, `invalid_ref`. If both hold, `ambiguous_reference` with suggestions.

A 3-segment reference `tap/namespace/skill` is always unambiguous.

**Rejected directory manifests on a final miss.** If no interpretation of a
reference resolves, the existing `invalid_ref` message also reports rejected
directory manifests encountered in the searched scope: each diagnostic names
the configured tap, candidate path, `invalid_skill`, and validation reason.
These are rejected locations, not inferred matches for the requested skill
name. The original error message prefix, details, remedy, and exit 4 remain;
JSON carries the diagnostics in `error.message` without adding fields.
Successful resolution and ambiguity do not add these diagnostics. Bare-name
and `--skill` misses report all rejections in searched taps; `--bundle` reports
only the requested namespace, and `--tap` misses remain unchanged. A
2-segment miss reports all rejections in its named-tap interpretation plus
only matching-namespace rejections in other searched taps. A 3-segment miss
reports only the named tap and namespace. Requested refs use the same
captured commit tree as resolution (§9 step 3). Invalid gist files remain
ignored (§9 step 5); diagnostics are escaped and redacted per §13.

**Disambiguation flags.** The user may force an interpretation on `crew install`. These are presence flags; the name comes from the positional argument.
- `--tap` — force every bare-name positional to be resolved as a tap name (install the whole tap). Errors if the positional is not a configured tap.
- `--bundle` — force every bare-name positional to be resolved as a namespace name (install every skill in the namespace). Errors if the positional is not a namespace in exactly one configured tap.
- `--skill` — force every bare-name positional to be resolved as a single-skill name. Errors if the positional is only a namespace.

These flags are mutually exclusive and, when given, short-circuit the ambiguity prompt.

### 8.4 Reference grammar

Informally:

```
ref         := path | git-source | tap-source
path        := "./..." | "../..." | "/..." | "~..."
git-source  := git-url "@" git-ref [ "//" subpath ]      (ref first; subpath kept verbatim)
             | git-url [ "//" subpath [ "@" trailing-ref ] ]  (ref last, or no ref)
git-url     := "https://..." | "git@...:..." | shorthand-host ":" owner "/" repo
             | "@" owner "/" repo
             | bare-authority "/" owner "/" repo        (scheme-less, §8.2)
shorthand-host := "gh" | "gl" | "bb"
bare-authority := dns-label 1*("." dns-label) [ ":" port ]
               (at least one "." is required, so a bare-authority can never
                collide with a tap-name; userinfo, query, and fragment are
                NOT permitted — see the note below)
port        := 1*DIGIT, numeric value 1-65535
               (a digit run outside that range is not a port: the value is
                not a bare-authority and falls through to tap parsing, so
                it reports `invalid_ref` rather than surfacing whatever
                URL parsing throws for an unrepresentable port)
dns-label   := [a-z0-9] [ [a-z0-9-]* [a-z0-9] ]         (case-insensitive)
tap-source  := [ tap-name "/" ] [ namespace-name "/" ] skill-name [ "@" tap-ref ]
             | tap-name [ "@" tap-ref ]                   (whole-tap install)
tap-name    := [a-z0-9][a-z0-9-]*
namespace-name := [a-z0-9][a-z0-9-]*
skill-name  := [a-z0-9][a-z0-9-]*  (matches the Agent Skills spec's name rules)
git-ref     := any non-empty string not containing ":" or whitespace; may contain "/"
               (a "//" ends the ref and starts the subpath, so `@feature/foo//python` is
                ref `feature/foo` + subpath `python`); must not start with "//"
trailing-ref := any non-empty string not containing "/", ":" or whitespace

               The ref-last form deliberately admits LESS than `git-ref`: its ref
               may not contain "/". The two positions are asymmetric because only
               the ref-first form is unambiguous. A subpath may itself contain "@",
               so in `//a@b/c` nothing distinguishes a slash-containing ref from a
               directory literally named `a@b`; accepting both readings would make
               the grammar ambiguous rather than merely restrictive. A slash-
               containing ref is therefore written ref-first —
               `gh:o/r@feature/foo//skills` — which exists for exactly this case.
               `gh:o/r//skills@feature/foo` is consequently subpath
               `skills@feature/foo` with no ref, and NOT an error: that is a legal
               subpath, and refusing it would reject a directory a user may have.
tap-ref     := any non-empty string not containing "/" or whitespace
subpath     := any POSIX relative path not starting with "/"
```

A subpath resolves inside the repository it accompanies. Implementations
MUST reject a subpath that starts with `/`, contains a `..` component, or
contains a backslash, with `invalid_ref` naming the offending value; `.`
components and repeated `/` separators are collapsed. Without this rule a
reference such as `gh:acme/skills//../../../etc` would resolve outside the
clone once joined to it.

That check is lexical, and a lexically valid subpath can still leave the
repository: a source may commit a symlink at the named path, or at any
directory above it. Before reading a resolved subpath, implementations
MUST verify that no path segment between the source root and the resolved
location is a symlink, and reject with `invalid_ref` naming the offending
segment. Otherwise `gh:acme/skills//outside`, where `outside` is a
committed symlink, would install content that was never in the source.

Both checks belong where a subpath becomes a real location, not only
where a reference is parsed. A tap's `subpath` is persisted in
`config.yaml` and read back without passing through the reference
grammar, so a hand-edited entry, a row written by an older version, or a
directory that became a symlink after `crew tap add` reaches discovery
having never been validated. Implementations MUST therefore re-verify
containment — lexical and symlink — each time a stored subpath is
resolved against its clone. Commands that treat an unusable tap as a
warning rather than a failure (§16.6) MUST still distinguish a
containment refusal from an unreachable source: advising the user to
retry when back online never resolves a subpath that escapes its clone.
`bare-authority` is deliberately narrow, and an implementation MUST NOT widen
it to "everything before the first `/`". The scheme-less form is resolved by
prepending `https://`, so any authority syntax a URL parser would reinterpret
must be rejected before that happens. In particular userinfo is forbidden:
`github.com@evil.example/o/r` would otherwise parse as host `evil.example`
with `github.com` demoted to a username, so a reference a human reads as
GitHub would clone from somewhere else. Query and fragment delimiters and
non-numeric ports are rejected for the same reason. An argument whose first
segment is not a `bare-authority` is not a git source at all; it falls through
to tap-source parsing and fails as `invalid_ref` (C-REF-32a).

Tap-source identifiers are matched case-insensitively and canonicalized to
lowercase before lookup. For example, `crew install Core/Python-Testing`
resolves identically to `crew install core/python-testing`. This
case-insensitivity applies only to tap-source identifiers (`tap-name`,
`namespace-name`, and `skill-name`); path sources and git URLs keep their
normal filesystem/source semantics.

### 8.5 Disambiguation precedence

When the argument could match multiple forms, crew applies these rules in order:

1. If the argument starts with `./`, `../`, `/`, or `~` → path.
2. If the argument matches `https://`, `http://`, `git@`, or `<shorthand>:` → git source.
3. If the argument starts with `@` followed by `<owner>/<repo>` → git source (GitHub shorthand).
4. If the first `/`-separated segment is a `bare-authority` (§8.4) and the argument has at least three segments → git source (scheme-less host; `https://` is prepended). A `bare-authority` is dot-separated DNS labels with an optional port in 1–65535: no userinfo, no query, no fragment, no non-numeric or out-of-range port. Anything else falls through to rule 5. The restriction is load-bearing rather than cosmetic — `https://` is prepended before parsing, so a permitted `@` would make `github.com@evil.example/o/r` resolve to host `evil.example` with `github.com` demoted to userinfo, and a reference that reads as GitHub would clone from elsewhere.
5. If the argument contains `//` → git source (subpath syntax is git-only).
6. Otherwise → tap source.

Between `@` forms, rule 2's `git@host:...` takes precedence over rule 3
because rule 2 runs first. A bare `@` with nothing after it, or `@name`
with no `/`, is not a valid git source — rule 3 does not match, and
rule 6 sends it to tap-source parsing, which rejects it as `invalid_ref`
because tap names cannot start with `@`.

**Two-segment misses.** A tap-source argument of the form `foo/bar`
that names neither a configured tap nor a namespace (§8.3) is
`invalid_ref`. After a complete search, the human-mode error MUST
suggest the `@foo/bar` form for a GitHub repository. If authentication
prevented a complete search, explain how to restore access instead (§17.1).
If the known-tap registry (§16.2.1) contains a tap whose URL is
`https://github.com/foo/bar` (with or without `.git`), the error also
names that tap and gives its `crew tap add` command, per §9 step 2.
`crew tap add foo/bar` gives the same `@foo/bar` suggestion (§16.3).

When the argument carried an `@ref` tail (`foo/bar@v1`), every
suggested command MUST preserve it (`@foo/bar@v1`, `crew install
<tap>@v1`), and the echoed reference MUST show the tail the user
typed. A suggestion that silently drops the ref would install a
different revision than the one requested.

Infix `@` inside git and tap sources (`gh:owner/repo@v1.0`,
`core/python-testing@v1.0`) continues to denote a ref and does not
shift which form applies.

## 9. Resolution and install flow

Given one or more skill references on the command line, `crew install` proceeds as follows. Every step is mandatory.

1. **Parse each reference** per §8 into a structured source.
   Tap-source names are canonicalized to lowercase during parsing.
2. **Acquire the source contents** by attributing the install to a tap (§16):
   - Bare-name reference (`foo`) or qualified reference (`<tap>/foo`): use the named (or matching) registered/auto tap. Clone its repo if absent; never fetches per the network policy in §16.6.
   - Tap-name reference (`<tap-name>` with no slash) where `<tap-name>` matches a configured tap: install the entire tap (every skill it currently exposes).
   - Git URL or shorthand (`@org/repo`, `gh:org/repo`, etc.): if any configured tap already points at the same URL+subpath, use it; otherwise create an auto tap (§16.5) and use it. The new tap is cloned and refreshed.
   - Path reference (`./foo`, `/abs/foo`): if any configured tap already points at the same path, use it; otherwise create a path-kind auto tap and use it.
   In all cases, the resolved `state.installations[i].source` is `{ tap: <tap-name>, path: <skill-relative-path-inside-tap> }`. The URL/path of the tap itself lives in `config.yaml`. Acquiring a recorded skill location repeats the §7.5 relative-path check before reading source content; an invalid spelling fails with `invalid_skill`. Git-kind locations must also be reached without traversing descendant symlinks, including without an explicit ref. Source-root aliases remain valid. Explicitly local path-kind sources retain their trusted standard-layout links.
   - If a tap-source reference cannot be resolved from configured taps, Homecrew consults the known-tap registry (§16.2.1) before returning `invalid_ref`. Exact known-tap matches are suggestions only: Homecrew MUST NOT clone, fetch, add a tap to config, or install anything from a known tap until the user explicitly runs the suggested `crew tap add <source-ref> <name>` command (or a future interactive flow confirms that same action). The error MUST include the tap-add command and the follow-up `crew install <tap>/<skill>` or `crew install <tap>` command. A two-segment reference `<owner>/<repo>` also matches a known tap whose URL is `https://github.com/<owner>/<repo>` — the user typed the repository, not a tap name — and the error suggests that tap the same way (§8.5 "Two-segment misses").
3. **Resolve refs to SHAs.** For git sources and tap sources, the ref (tag, branch, or `HEAD`) is resolved to a full commit SHA. This SHA is what's recorded in state and markers, even if the user specified a tag or branch. If the ref is not present in the local clone, crew fetches once and re-resolves; a ref that is still unknown is `ref_not_found` (§13, exit 5).

   Every subsequent step — validation (step 4), expansion (step 5), and staging (step 8) — reads the source **as of the resolved SHA**, so an `@<tag|branch|sha>` reference installs that commit's bytes. Implementations MUST NOT let a requested ref fall back to whatever revision the local clone happens to have checked out. Because a tap's clone is shared by `crew search`, tap re-expansion, and other installs, an implementation that materializes the commit MUST do so without leaving the shared clone on a different revision — including when a missing ref prompts a fetch, which MUST NOT move the shared checkout.

   **Resolution reads the same commit.** Deciding *which* skill or namespace a reference names is itself a read of the source, so it too happens as of the resolved SHA. A skill present at `@<ref>` but deleted at the default branch MUST still resolve, install, and preview.

   **A fetch reflects upstream deletions.** Refreshing a clone MUST bring local tags into line with upstream, deletions included. A tag removed upstream MUST stop resolving locally, so an entry pinned to it reports `ref_not_found` rather than appearing up to date against a ref the source no longer has.

   **Failing to materialize is not the same as finding nothing.** When the commit resolves and its tree is readable but the reference's subpath is absent at that commit, the result is `no_skills_found` — a reference the user can correct. When the source cannot be materialized at all (an unreadable object, an unreadable repository, a scratch location that cannot be written), the result is `source_unreachable`: nothing was read, so nothing can be concluded about what the source contains.

   **Dependencies inherit their parent's commit.** A dependency resolved as a sibling of a skill installed at `@<ref>` is read from that same commit, and its state entry records the same ref and pinning. Recording the parent's SHA over content read from another revision would make state describe a provenance the bytes do not have.

   **The materialized tree is a boundary.** The resolved location MUST be reached without traversing a symlink. A repository can commit a symlink at the very path a reference names; following it would read content from outside the requested commit — potentially from anywhere on the host filesystem.
4. **Validate each candidate skill** against the Agent Skills specification:
   - `SKILL.md` exists at the expected location and is not a symbolic link. Reject a symbolic-link manifest with `invalid_skill` before reading its contents, including when the link points inside the skill directory. Name-only indexing uses the same rule.
   - Frontmatter parses as YAML.
   - `name` matches `[a-z0-9][a-z0-9-]*`, length 1–64, no leading/trailing hyphen, and no consecutive hyphens. It MAY begin with a digit and need not match the parent directory name.
   - `description` is present, non-empty, length ≤ 1024 characters.
   - If `compatibility` is present, length ≤ 500 characters.
   - Every other spec rule from the Agent Skills specification.

   A skill that fails validation is recorded as a failed skill with its message and path; the run continues. No validation failure aborts the whole command. See the exit-code rules in step 9.

   Directory-tap name-only indexing retains a rejected candidate's source
   path and validation reason separately from valid declared-name matches.
   A rejected candidate MUST NOT be assigned an inferred skill name.
   Configured search reports these diagnostics as described in §16.6.
   The gist file-layout exception in step 5 still ignores invalid files.
5. **Expand directories.** Three cases, checked in order:
   1. If the resolved source location has a `SKILL.md` at its root, it is one skill.
   2. Else, if the resolved source location has a `skills/` subdirectory, crew walks under `skills/` and collects skills:
      - Every immediate child of `skills/` that contains a `SKILL.md` is a skill (as before).
      - Every immediate child of `skills/` that contains no `SKILL.md` but contains child directories that do is a **namespace**. Each namespace child containing a `SKILL.md` is a skill; that skill's `source.path` includes the namespace directory (e.g. `skills/marketing/email-outreach`).
      - Exactly one level of namespace nesting is recognized. Deeper nesting is ignored.
      - The source root itself is NOT walked in this case — `skills/` is the authoritative index.
   3. Else, crew walks **exactly one directory level deep** under the resolved location and adds every subdirectory containing a `SKILL.md` to the install set. Deeper nesting is ignored.
   4. If, and only if, the standard cases above find zero skill candidates and the owning tap has `discovery: recursive` (or the user supplied `--recursive` for a direct git/path install), crew performs bounded recursive fallback discovery. It searches descendant directories up to depth 5 for `SKILL.md`, skips hidden directories and common non-source/vendor directories (`.git`, `.hg`, `.svn`, `.crew`, `node_modules`, `vendor`, `dist`, `build`, `coverage`, `.next`), never descends inside a directory once it has found that directory's `SKILL.md`, and records each discovered skill with its POSIX path relative to the tap root. Recursive fallback never runs when a standard layout produced any valid or invalid skill candidate; invalid standard candidates are surfaced as validation failures instead of being bypassed by deeper search.

   **Excluded Git discovery links.** When Git-kind directory discovery
   excludes one or more symbolic-link entries at positions inspected for
   skill directories, the returned command result MUST include exactly one
   aggregate warning:
   `warning: Git skill discovery skipped symlink entries; link targets were not followed.`
   This includes the `skills/` probe, its inspected children and namespace
   children, flat-layout children, and entries encountered by recursive
   fallback when it actually runs. Only the chosen layout contributes:
   root-skill assets, unvisited layouts, pruned skill descendants, and
   recursive hidden/vendor/depth exclusions do not trigger this warning.
   Discovery MUST NOT follow links, read their targets, infer target kinds,
   or list or count entries or targets. Explicit linked roots/subpaths retain
   their existing refusal semantics. Path-kind discovery and ignored gist
   files do not gain this warning; symbolic-link manifests retain step 4's
   validation semantics.

   Aggregate actual discovery evidence across all scans in one command,
   including collision checks, reference and dependency resolution, and
   update groups. Append the fixed warning after existing diagnostics in
   human stderr, including under `--quiet`, and in top-level JSON `warnings`
   on stdout with empty stderr. Search retains its existing `warnings` array;
   install, source-preview info, update, and outdated omit the optional
   array when empty. The warning applies to returned results, including
   partial success; fatal `CrewError` output is unchanged. It changes no
   candidate, validation outcome, exit code, state, or locking behavior and
   requires no extra discovery pass.

   **GitHub gist file layout.** For git-kind sources whose host is exactly
   `gist.github.com`, this layout takes precedence over the directory cases
   above. Every top-level regular file whose complete frontmatter passes the
   existing skill validator is a skill, regardless of filename or extension
   (including `SKILL.md`, `skills`, and `.crew.json`). Directories, symlinks,
   files without valid frontmatter, and malformed manifests are ignored.
   The gist candidate file itself is the manifest passed to step 4
   validation; it does not need to be named `SKILL.md` at its source.
   A whole-source install includes every valid file; duplicate declared names
   produce `conflicting_dependencies`. Selected files are copied byte for byte
   into the store as `SKILL.md`, without other gist files. State `source.path`
   and marker `path` retain the original filename. Gists remain git-kind taps:
   search, info, qualified references, ref pinning, updates, and whole-tap
   additions/removals use the same commands and git SHA semantics. Updating a
   tracked file rereads that file; a replacement directory or symlink is never
   interpreted as a directory skill. Existing gist entries with an empty
   source path represent former root `SKILL.md` installs: updates read that
   literal file and record `SKILL.md` after a successful reinstall.
   Bare dependencies on another valid gist
   file resolve at the parent's captured commit, including without an explicit
   ref. The existing marker/state schemas and directory hash algorithm stay
   unchanged. The owner's HTTPS gist page URL uses existing git acquisition;
   no API client or file-selection syntax is introduced.

   A location that produces zero valid skills through the applicable case aborts with `no_skills_found`.
   - Multi-skill expansions are how the user gets every skill in a tap installed at once. Each child becomes an independent state entry attributed to the same tap (`source.tap`); upstream additions to that tap are picked up automatically by `crew update` (§10.1.1).
6. **Resolve dependencies.** For each skill in the install set, read `metadata.crew.dependencies` and add each to the install set. Continue recursively until no new dependencies appear. Cycles are allowed and terminate naturally (a skill already in the set is not re-added).
   - **Install order:** the install set is ordered topologically — every dependency is installed before the skills that depend on it. Ordering uses the *resolved* name of each dependency (the `name` its `SKILL.md` declares), not the tail of the reference that selected it: a dependency referenced as `./dep-directory` but declaring `name: dep` is still ordered before its dependent. When a cycle makes a strict ordering impossible, any order that respects the acyclic part is valid; the resulting installs are identical either way.
   - **Bare-name resolution precedence:** (1) a sibling directory at the same source and ref (for sources where "sibling" is meaningful — git sources with a parent directory and path sources in a parent directory); (2) the tap the parent skill was installed from, if any; (3) search across all configured taps. An unqualified name matching multiple taps aborts with `ambiguous_dependency` naming the candidates.
   - **Conflict detection:** if two skills in the install set have the same `name` but come from different tap-relative source paths, or resolve to different SHAs, abort with `conflicting_dependencies` listing the conflict.
7. **Determine agent set.** Start with every agent whose `detect()` returns true or that appears in `forced_agents`. Remove any listed in `disabled_agents`. Apply `--agent` restrictions if given. If this produces the empty set, abort with `no_agents`.
8. **Stage into the store.** For each skill in the install set, create `~/.crew/store/<name>@<short-sha>/` (where `<short-sha>` is the first 8 chars of `resolved_sha`) and copy the skill's files into it. If the store entry already exists and its content hash matches, reuse it.

   If staging or publication fails after allocating a private staging directory, remove only that attempt's staging directory and preserve the original failure. If removal also fails, append a diagnostic identifying the retained staging path and cleanup error while preserving the original error's name, exit code, details, and remedy. Escape control characters and redact credentials in the appended diagnostic (§5.2). This cleanup MUST NOT remove source paths, peer staging directories, reused store entries, or published canonical bytes.
9. **Install into each agent.** For each skill × each agent in the agent set × the scope, run the install algorithm from §7.3. Record per-agent results (success, skipped-customized, skipped-untracked, failed). A failure in one (skill, agent) pair does not stop others.

   **Skill outcome.** After per-agent installs complete, each attempted skill has one of two outcomes:
   - **succeeded** — the skill validated AND at least one agent install succeeded (`anySuccess` in the per-skill record).
   - **failed** — the skill failed validation, OR every agent install failed, OR the skill was otherwise prevented from landing anywhere.

   **Exit code.** `crew install` computes its exit code from the set of attempted skills:
   - `0` — every attempted skill succeeded, or no work was needed because everything named was already installed (§5.4). "Nothing to do" is success, not a distinct exit code.
   - `1` — at least one skill succeeded AND at least one skill failed (partial success). This is the rule for mixed outcomes across several root-listed skills: in a run where at least one root succeeded, any root with zero successful agents makes the run exit 1. When *no* root succeeded, the rows below apply instead — a validation failure among them exits 4, not 1.
   - `4` — zero skills succeeded AND at least one skill failed validation. The error name is `invalid_skill` (§13).
   - `1` — zero skills succeeded AND no validation failures occurred (purely operational failures — agent errors, source unreachable, etc.).

   The human output always renders a per-skill line noting whether each attempted skill succeeded or failed, with the failure reason for each failed skill. `--json` emits a `results` array with the same per-skill outcomes.
10. **Update state.** For each successfully installed (skill, agent) pair, add or replace the entry in `state.json` per §11.1. Do this under the state lock (§14).
    - Skills named directly on the command line (the "roots") are
      recorded with `explicit: true`. Skills pulled in only via
      `metadata.crew.dependencies` are recorded with `explicit: false`.
      If a dependency is also a root on the same command, the root
      wins and the entry is `explicit: true`.
    - A skill whose existing state entry had `explicit: false` is
      promoted to `explicit: true` if the user names it directly on
      this install; the reverse demotion does not happen (once a user
      explicitly wants a skill, we keep remembering).
    - `required_by` for each skill is recomputed from the direct
      dependency graph built during steps 1–6: entry `X.required_by`
      contains every installed `Y` at the same install location (`(scope, project_root)`) whose
      `metadata.crew.dependencies` directly names `X`. Transitive
      relationships are not stored — they are derivable by walking the
      graph. `required_by` is symmetric to `dependencies` at one hop.
    - Install-driven recursive-discovery marker rewrites follow the retained-root warning rules in §11.1.
11. **Print summary.** Human-readable: one line per skill reporting which agents it succeeded, was skipped, or failed in. `--json` mode emits the structured equivalent (§15).

    `--quiet` suppresses that summary, so the failures in it are reported on stderr instead (§5.2): one line for each skill that failed validation, naming its path, and one for each agent a skill could not be installed into, naming the skill and the agent. Each line carries the error code and the full message, with controls escaped. A quiet install in which nothing failed prints none of these lines. Exit codes, JSON output, and normal human output are unchanged.

The exit code is defined by step 9 above. Every other exit code an install can produce (invalid reference, unreachable source, locked state, …) is per §15.

### 9.1 `crew info`

`crew info` accepts any install reference and, for installed skills, the same
installed-skill selectors defined in §5.1. It reads `state.json` without taking
the state lock. If the argument matches one or more installed state entries,
`crew info` renders the installed view first: source, resolved version, installed
agents, and local description when available. A tap-qualified selector such as
`<tap>/<skill>` or `<tap>/<namespace>/<skill>` narrows the installed entries by
`state.source.tap`, optional namespace path, and `state.name`.

The source is rendered with the same human label rule as `crew list` (§5.1).
Because the label replaces an auto tap's derived name, and that name is what
`crew tap remove` takes, the installed view SHOULD also show the tap name
beside the label for auto taps. `--json` adds the rendered label as
`source_label` alongside the unchanged `installed` entry.

If the argument does not match installed state, `crew info` resolves it as an
install reference and previews the valid skills available at that source. An
`@ref` tail is not part of the installed-skill selector grammar; arguments such
as `<tap>/<skill>@<ref>` therefore follow the reference-preview path rather than
matching installed state.

Source previews include the aggregate Git discovery warning from §9 step 5
when applicable. Installed-state info performs no discovery and adds no warning.

### 9.2 Project manifest (`.crewrc`)

A project manifest is a file named `.crewrc` that lists the skills a project
expects. It is meant to be checked in, so its contents MUST mean the same thing
on every machine that reads it.

**Format.** The file is UTF-8 text read line by line:

- Leading and trailing whitespace on a line is ignored, including the carriage
  return of a CRLF line ending. A byte-order mark at the start of the file is
  ignored.
- A line that is empty after trimming is ignored.
- A line whose first character after trimming is `#` is a comment and is
  ignored. A `#` anywhere else is part of the reference.
- Every other line is exactly one skill reference in the grammar of §8.4, as
  it would be written on the `crew install` command line.

There are no other keys, sections, or settings. A manifest with no reference
lines is valid and declares no skills.

**Accepted references.** A manifest line MUST be one of:

- A git source (§8.2), in any form §8.4 accepts. A git source names its
  repository by URL, so it is only as portable as that URL: a `file://` URL or
  other machine-local address is accepted but resolves only where that
  location exists.
- A path source (§8.1) written relative to the manifest, starting with `./` or
  `../`, that resolves to the manifest's directory or a location beneath it.
  The path is resolved against the directory containing the manifest, never
  against the working directory.

**Rejected references.** Each of the following makes the manifest invalid:

- A tap source (§8.3) — a bare skill name, a tap-qualified name, or a tap
  name. Its meaning depends on the taps each machine has configured.
- An absolute path, or a path starting with `~`.
- A relative path that resolves outside the manifest's directory. The check
  is physical as well as lexical: a path that names a location inside the
  directory but reaches outside it through a symbolic link is rejected. A
  path that does not exist cannot be checked this way and is left for the
  install flow to report as a missing source.
- A line that is not a valid reference under §8.4.
- An ambiguous repository shorthand (§8.2). Reject the line before
  installing, even with a full commit pin or `--latest`. Explain how
  to retain the intended path using the pinned or locked commit.
- A line identical, after trimming, to an earlier reference line.

An invalid manifest fails with `manifest_invalid` (§13). The message MUST name
the manifest file and the 1-based line number, and the `--json` `details`
object MUST carry `file` (the manifest's absolute path), `line`, and `ref`
(the line as written, trimmed, with credentials masked and shorthand
queries and fragments omitted per §8.2). A manifest is valid or invalid as a whole: an
implementation MUST NOT act on the valid lines of an invalid manifest.

**Locating the manifest.** The manifest that governs a directory is found by
starting at that directory and moving up one directory at a time. The first
directory containing a regular file named `.crewrc` supplies the manifest, and
that directory is the manifest's **project root**. The search stops, without a
result, after checking a directory that contains a `.git` entry — a repository
root, whether `.git` is a directory or a file — or the filesystem root. A
manifest above a repository root therefore never governs that repository.

A directory named `.crewrc` is not a manifest. A symbolic link named `.crewrc`
is not a manifest and MUST NOT be followed or read: a checkout could otherwise
point it at any readable file and have that file's contents echoed in a
`manifest_invalid` diagnostic. The decision that `.crewrc` is a regular file
and the read of its contents MUST apply to the same opened file, so replacing
it with a link between the two cannot defeat the rule. In both cases the
search continues upward as if the entry were absent.

A `.crewrc` that exists but cannot be opened for any other reason (for
example, it is not readable) fails with `source_unreachable` (§13). It is not
skipped, because skipping it would let a manifest further up govern the
project instead.

**Bare `crew install`.** `crew install` with no positional reference and no
`--from-git` installs the skills a project manifest declares:

1. **Find the manifest** that governs the working directory, as described
   under "Locating the manifest" above. With no manifest, and none beneath
   the working directory either ("Several manifests in one repository"
   below), the command is a `usage_error` whose message mentions `.crewrc`.
2. **Validate it** as above. An invalid manifest is `manifest_invalid` and
   nothing is installed.
3. **Install every declared reference** through the install flow of §9, at
   project scope, with the manifest's directory as the working directory. That
   directory is therefore the recorded `project_root` (§11.1) and the base
   against which relative path lines resolve, wherever beneath it the command
   was run.

The existing rules apply to each reference unchanged: a skill already
installed at the declared source and commit is reported as already installed
(§5.4), so a repeat run with nothing new exits 0 and writes nothing. A manifest
that declares no skills installs nothing; that is decided before agents are
selected, so it needs no active agent. It still removes what the manifest
used to own, and exits 0 unless one of those removals aborts.

A bare install is always project scope. `--scope user` with no references is a
`usage_error`; `--scope project` is accepted and redundant. Flags that change
how a reference is interpreted (`--recursive`, `--tap`, `--bundle`, `--skill`)
are a `usage_error` on a bare install, because a manifest must mean the same thing however it is invoked.
`--agent`, `--dry-run`, `--force`, `--json`, `--quiet`, and `--verbose` behave
as on any install. `--latest` is accepted only on a bare install (§9.3). The `--json` result carries a `manifest_path` field holding
the manifest's absolute path.

When any reference is given on the command line, no manifest is read, unless
`--save` is given.

**Saving to the manifest (`--save`).** `crew install --save <ref>...` adds
each reference to the project manifest as a line and then runs a bare install
from it, so the skill is installed, owned by the manifest, and locked exactly
as if the line had been typed by hand.

- **Which file.** The manifest governing the current directory (found as
  above) is edited. If there is none, a `.crewrc` is created in the current
  directory. A manifest that is already invalid is not edited; the command
  fails with its `manifest_invalid` error.
- **What is written.** One line per reference, appended after the existing
  lines. Every existing line, comment, and blank line is left as it was. A
  reference the manifest already lists is not added again, and a reference
  given twice is added once. A git reference is written as given
  (`--from-git <value>` as the git reference it names, §5.3). A path
  spelled `./…` or `../…` is taken relative to the current directory and
  written relative to the manifest's directory. Any other spelling,
  including an absolute path that happens to point inside the project, is
  written as given and so refused by the next rule.
- **Validated first.** The edited text must be a valid manifest (above)
  before anything is written: a skill name from a tap, a path outside the
  project, or an absolute path fails with `manifest_invalid` and leaves the
  file untouched, or uncreated.
- **All or nothing.** If the install that follows raises an error or exits
  non-zero, the manifest and its lockfile are put back exactly as they were
  (or removed, if this run created them), the lockfile even when the
  manifest itself needed no edit, and the run says so: in the message of the error it
  raises, or otherwise in a line on stderr, with `saved` empty in the
  `--json` result. Skills that install had already put in place are not
  rolled back.
- **Flags.** `--save` with no reference, with `--dry-run`, with
  `--scope user`, or with a flag that reinterprets references (`--recursive`,
  `--tap`, `--bundle`, `--skill`) is a `usage_error`, and the manifest is left
  as it was. `--latest` takes no references (§9.3), so the two cannot be
  combined.
- **Output.** Human output begins with a line naming the manifest and the
  references added, or saying they were already listed. The `--json` result
  is that of the bare install plus `saved`: the array of references added,
  empty when all were already listed. Both formats mask credentials in
  the references (§8.2). For additions and removals, omit URL fragments
  from displayed git references, including host shorthands. The manifest
  keeps the references as written.

**Removing from the manifest (`crew uninstall --save`).**
`crew uninstall --save <ref>...` (and its alias `crew remove --save`) is the
reverse: it deletes each reference's line from the manifest governing the
current directory and then runs a bare install from it, which removes the
skills those lines brought in under the rules of "Removing dropped skills".
It does not take skill names or the other selectors of §7.4; a `<ref>` here
is a manifest line.

- **Matching.** A reference matches a line when it is the same text, after
  trimming. So a git reference is given exactly as the manifest writes it. A path is given relative to the current directory and matched in
  the form the manifest writes it, relative to the manifest's directory.
  Different spellings of one source (`@acme/skills`, `gh:acme/skills`) are
  different lines.
- **All named lines must exist.** If any reference is not a line of the
  manifest, the command is a `usage_error` whose `details.refs` lists the
  ones not found, and nothing is changed. With no manifest governing the
  current directory it is a `usage_error` too; none is created.
- **All or nothing.** As for `crew install --save`: if the install that
  follows raises an error or exits non-zero, including because a removal
  aborted (exit 1), the manifest and its lockfile are put back exactly as
  they were and the run says so: in the message of the error it raises, or,
  when it returns a result, in a line on stderr with `unsaved` empty in the
  `--json` result.
- **Flags.** `--save` with no reference, with `--dry-run`, `--scope user`,
  `--all`, `--prune`, or `--agent` is a `usage_error`.
- **Output.** That of the bare install, with human output beginning with a
  line naming the manifest and the references removed, and `--json` carrying
  `unsaved`: the array of references removed. The skills removed are in
  `removed`, as for any bare install. Both formats mask credentials in
  the references (§8.2).

**Several manifests in one repository.** A repository may hold more than
one project, each with its own `.crewrc` in its own directory. A bare install
applies the manifest governing the current directory and then every manifest
in a directory beneath that manifest's directory. When no manifest governs
the current directory, it applies every manifest in a directory beneath the
current directory; with none there either, it is the `usage_error` above.

- **Which manifests.** The directories are found by asking git for the
  `.crewrc` files it tracks or would track: those in the index and untracked
  ones that no ignore rule excludes. A manifest that `.gitignore` excludes
  (under `node_modules`, say) or that lies inside another repository nested
  in this one is not applied. Outside a git work tree no directory beneath is
  searched: only the governing manifest is applied. Only git reporting that
  the directory is not in a repository counts as being outside one; if git
  fails for any other reason the command fails with that error, because
  manifests it could not look for must not be silently skipped.
- **Each must be a project in its own right.** Before any project is
  installed, every directory git lists is checked, each directory on the way
  down from the root without following links. One that no longer exists in
  the work tree is passed over, and so is one inside a directory that has
  become a repository of its own (it holds a `.git`) while this repository's
  index still lists the file. One that is reached through a symbolic link,
  wherever the link points and whether or not its target holds a `.crewrc`,
  or whose `.crewrc` is not a regular file, fails the command with
  `manifest_invalid` naming that file; nothing is installed. The same check
  is made again for each project immediately before it is installed, since
  earlier projects have been installed in the meantime, and that install
  must find exactly the manifest that was checked: if the project has gone,
  become a link, or is now governed by a different manifest, the command
  fails with `manifest_invalid` there. Projects installed before that point
  stay installed. These checks describe the filesystem at the moment they
  run; like any command that acts on a path, they cannot rule out a change
  in the instant after.
- **Each is its own project.** The manifests are found once, and each is
  then applied on its own, exactly once, with no further searching beneath
  it: skills install under its directory, its lockfile sits beside it, and
  ownership, reconciling, and removal are per manifest. Manifests do not merge, and a skill two of them
  declare is installed once under each.
- **Order and failure.** The governing manifest is applied first, then the
  others in ascending order of directory path. When one exits non-zero the
  rest are still applied, and the command exits with the first non-zero
  code. When one raises an error (`source_unreachable` or `manifest_invalid`,
  for example; any raised error counts),
  the command fails with that error and the manifests after it are not
  applied; what earlier ones did stands.
- **Flags** apply to every manifest in the run, `--latest` and `--dry-run`
  included. Under `--latest`, lines naming the same repository and ref
  share one lookup per command, including within a single manifest.
  A separate command always gets its own lookups. All
  such lines move to the same commit. Spellings of one repository that §5.4 treats as the same are
  one source here; different refs of it are looked up separately. `--save` is the exception: it edits one manifest and installs
  that one project only.
- **Output.** When the governing manifest is the only one applied, output is
  as described above. In every other case, including a run with no governing
  manifest that applies a single manifest beneath the current directory,
  human output reports each project in order under a line
  giving its manifest's path, and the `--json` result is the governing
  manifest's result plus `nested`: an array of the other manifests' results
  in the order applied, each with its own `manifest_path`. With no governing
  manifest the top level carries empty `records`, `already_installed`,
  `skipped`, and `removed`, no `manifest_path`, and every result is in
  `nested`.

**Ownership.** A manifest owns the skills in its **resolved install set**:
every skill its lines expand to, plus every dependency resolved with them (§9
step 6). Ownership is recorded as `manifest_owned: true` on the state entry (§11.1).

After a bare install in which every declared skill succeeded, every
project-scope entry at the manifest's directory whose name is in the resolved
install set is marked `manifest_owned: true`, under the state lock. This includes a
skill that was already installed there by hand: once a manifest accounts for a
skill, the manifest owns it. State is written only when some entry changes, so
a repeat install with nothing new to claim does not rewrite `state.json`.

Nothing is claimed when any declared skill failed to install, when the
manifest is invalid, or on a `--dry-run`. A skill installed in the project by
hand that is not in the resolved install set is never claimed, and entries at
user scope or under another project root are never touched.

**Reconciling.** Removal, described below, and claiming happen together
under a single hold of the state lock, and only while the manifest on disk
still lists exactly the references this run read. That is checked before
anything is removed, again immediately before each deletion, and a final
time once the removals are done. That one confirmation covers both writes
that follow: the lockfile (§9.3), then the claims. Writing the lockfile reads
`.crewrc.lock` again (§9.3), but the run does not look at `.crewrc`
between or after those two writes, so a run that reports a changed manifest
has written neither. A change made after the final confirmation is not seen
by this run; the next bare install reconciles against it. `state.json` is
written for the removals, if there were any, before the lockfile, and again
for the claims, if any entry's ownership changed. A `--dry-run` takes no lock
and previews from the state it reads. If `.crewrc` has changed — or can no longer
be read or parsed — the run stops reconciling at that point: it removes
nothing if it had not started and nothing further if it had, claims nothing,
and leaves the lockfile as it was. Removals already done stand. The run
reports a warning on stderr and in the `warnings` array of the `--json`
result, and leaves its exit code unchanged. The next bare install reconciles
against the current manifest. A run must not act on a manifest that is no
longer the one on disk: two overlapping bare installs that read different
versions could otherwise each remove what the other had just installed.

**Removing dropped skills.** A manifest-owned skill that has left the
resolved install set — its line was deleted, or it stopped being a dependency
of anything declared — is uninstalled by the next bare install in which every
declared skill succeeded. Every entry at the manifest's install location that
carries `manifest_owned: true` and whose name is not in the resolved install
set is a *dropped* entry, and each is uninstalled through the uninstall
algorithm of §7.4, including its safety checks. If that leaves an auto tap
with no entries, the tap is garbage-collected (§16.5).

Three kinds of dropped entry are kept. Each keeps its `manifest_owned` flag,
so a later bare install removes it once the reason is gone:

- **Still needed.** A dropped entry is *needed* while its own `required_by`
  (§11.1: the skills that depend on it) names a skill that is staying at
  that install location: a skill that is not dropped, a dropped entry that
  is itself being kept, or another needed entry. A needed entry is not
  uninstalled. Among the rest, dependents are
  removed before the skills they depend on. Dependency cycles are legal
  (C-DEP-08): a dropped cycle is removed whole when nothing kept needs it,
  and kept whole otherwise.
- **Aborted.** Every dropped entry is checked against the §7.4 safety checks
  before any entry is removed. One that would abort keeps its files and its
  state entry, is reported, and makes the command exit 1. Under `--quiet`,
  where the human report is suppressed, each such failure is written to
  stderr (§5.2), one line each, naming the skill, the agent, the error code,
  and the same reason the human report gives for that code. The line does
  not repeat the error's own message, which can carry text read from the
  install site (§13). Deciding this first
  is what keeps the rule above sound: no skill is removed on the strength of
  another removal that then does not happen. `--force` overrides those checks
  here as it does for `crew uninstall`.
- **Not verifiably the project's own directory.** An entry is uninstalled
  only if all of the following hold; if any does not, it is kept, gets no
  removal record, and is named in a warning on stderr and in `warnings` of
  the `--json` result. `--force` does not override these.
  - The entry's name is a valid skill name (§4): one path segment.
  - The entry records at least one agent, and every agent it records is a
    supported adapter (§7.2) that has a project-scope skills directory.
  - Each directory the entry is installed into lies physically inside the
    project root, at the same relative path it has by name: it is reached
    from the project root without crossing a symbolic link. A project skills
    directory that is a link may be the user-scope directory, another
    project's, or one recorded under another crew home. This is required of
    the skills directory itself even when the skill's own directory is
    absent from it.
  - That directory is not the same directory on disk as any agent's
    user-scope directory for the skill, judged by device and inode rather
    than by path.

  These checks are made before any entry is removed and again immediately
  before each one is. They describe the filesystem at the moment they run:
  they protect against a checkout that arrives with hostile links or state,
  not against another process rewriting the project's directories at the
  same instant, which no command that deletes by path can rule out.

A skill installed in the project by hand and never claimed is never removed,
and entries at user scope or under another project root are never touched. If
any declared skill failed to install, or the manifest is invalid, nothing is
removed: a manifest that cannot be fully satisfied MUST NOT cost the project a
skill it already has.

`--dry-run` reports the entries that would be removed and writes nothing. The
`--json` result of a bare install carries `removed`: an array with one
uninstall record (§7.4) per entry removed or attempted — a record may describe
a completed removal, a preview, or an aborted attempt — empty when there are
none. Human output lists them under a heading that names `.crewrc`.

**Updates.** `crew update` and autoupdate never change a manifest-owned
entry. Each one is reported as `skipped` with the reason `managed by .crewrc`
(§10.1), with or without `--force`, and no revision is acquired on its
behalf; the run's general tap refresh (§10.1 step 1) is unaffected. Tap
re-expansion (§10.1.1) skips a group that contains a manifest-owned entry, so
no sibling is added to it, including to hand-installed members of that group.
`crew update` and autoupdate therefore cannot move a project off the version
its manifest gave it. A project takes new versions with
`crew install --latest` (§9.3). An explicit `crew install <ref>` is a deliberate act
and follows §5.4 as for any other entry.
An entry installed by hand from the same source elsewhere is updated as usual.

**As a project setup step.** A project may run bare `crew install` from its
own setup (an npm `postinstall` script, a Makefile target), so it runs on every
machine and every time. Three properties make that safe:

- **No active agent.** When no `--agent` was given and the agent set of §9
  step 7 would be empty, a bare install exits 0, reports that no agent is
  active, and MUST NOT acquire, clone, or fetch any source. A CI
  runner with no agent and no access to a private skill repository therefore
  succeeds. Nothing is claimed or removed on such a run. The `--json` result carries
  `no_agents: true` and empty `records`, `already_installed`, `skipped`, and `removed`. With `--agent`, an empty agent
  set remains `no_agents` (§13): the user asked for a specific agent. All of
  this is about a manifest that declares at least one skill. A manifest that
  declares none never reaches agent selection, with or without `--agent`: it
  installs nothing, and it does remove what the manifest used to own (see
  "Removing dropped skills"), which needs no active agent.
- **Nothing to do.** When every declared skill is already installed at its
  declared source, a bare install contacts no git remote. A git reference is
  resolved from its tap's existing local clone, under the network policy of
  §16.6; a path reference is read from its directory in the project. The
  command therefore succeeds offline and when a remote has since become
  unreachable, as long as that local clone is present.
- **All or nothing.** When any declared reference cannot be acquired, the
  command fails with that reference's error (`source_unreachable`, exit 5, for
  an unreachable source) and installs none of the manifest's other skills. A
  project is never left with part of its manifest.

### 9.3 Project lockfile (`.crewrc.lock`)

A project lockfile is a file named `.crewrc.lock` in the same directory as a
project manifest (§9.2). It records the commit each git line of the manifest
resolved to, so that every checkout of the project installs the same bytes
even for a line that names a branch, a tag, or no ref at all. Homecrew writes
it. It is meant to be checked in and is not meant to be edited by hand.

**Format.** UTF-8 text, one entry per line, LF line endings, ending with a
newline:

- The first line is exactly
  ``# crew lockfile v1 — written by `crew install`; do not edit by hand.``
  It identifies the format and its version. A file whose first line is
  anything else is not a lockfile this version understands.
- Any later line that is empty or starts with `#` is ignored.
- Every other line is `<commit> <reference>`: a full 40-character lowercase
  hexadecimal commit SHA, one space, and a manifest reference exactly as it is
  written in `.crewrc` after trimming. The reference runs to the end of the
  line and may contain spaces.
- A reference appears at most once.

Homecrew writes the entries sorted by reference in code-unit order, so that
two branches which each add a manifest line produce lockfiles that merge
without conflict.

**Which lines are locked.** A manifest line has a lock entry if it is a git
source whose ref is not already a full 40-character commit SHA, in either
case (§12.2). A line pinned
to a full commit is its own lock, and a path line has no commit to record.

**Pinned form.** The reference that installs a locked line at its recorded
commit is the line's clone URL, `@`, the commit, and then `//` and the line's
subpath if it has one (the ref-first form of §8.4). It names the same
repository and subpath as the line, with the commit in place of whatever ref
the line carried.

**Reading during a bare install.** A bare `crew install` (§9.2) reads the
lockfile beside the manifest it found, if there is one. Whatever is at that
path must be a regular file or nothing: a symbolic link, a directory, or
anything else there fails with `manifest_invalid` before any skill is
installed, as does a lockfile that breaks the format, including when the
manifest declares no skills. Homecrew does not read a lockfile through a
link.

- A manifest line that has a lock entry is installed in its pinned form, so
  it installs the recorded commit whatever its branch or tag has moved to
  since, including on a machine that has never installed it.
- A line without an entry is installed as written.
- An entry that does not apply is ignored: one for a reference the manifest
  does not contain, and one for a line that is already pinned to a full
  commit.
- Because the pinned form names a different commit than the one installed,
  an entry whose commit has changed — after pulling a commit that updated the
  lockfile, say — moves the installed skill to the new commit under §5.4.

**Writing during a bare install.** After a bare install in which every
declared skill succeeded, the lockfile is brought in line with the manifest:

- It is rewritten to hold exactly: the existing entry of each line that still
  needs one, and a new entry for each line that needs one and had none,
  recording the commit that line resolved to at that line's own ref. Two
  lines may name one repository at different refs; each records its own
  commit. Two lines that reach the same skill at the same commit both get an
  entry.
- Entries for lines no longer in the manifest are dropped, including when the
  manifest now declares nothing.
- The file is written only if its contents would change. No file is created
  when no line needs an entry; an existing one may be rewritten down to its
  header line.
- **An entry already there is kept.** The lockfile is read again immediately
  before it is written, and an entry it holds for a line is kept in
  preference to this run's own resolution. This is not a lock. Homecrew does
  not serialize overlapping installs of one checkout, which may run under
  different crew homes: if two both find no entry for a line, each writes its
  own and the later write stands. What settles a project's versions is the
  lockfile that is committed; a checkout that installed a different commit
  moves to the committed one on its next bare install. The one exception is
  `--latest`, below, whose purpose is to replace entries.
- **Nothing is written** on `--dry-run`, when a declared skill failed to
  install, when the lockfile or manifest is invalid, or when `.crewrc` is no
  longer the manifest the run read. That last condition is the final
  confirmation of §9.2, "Reconciling", made immediately before the write and
  reported with the warning described there.

**Moving to the latest commit (`--latest`).** A locked line never moves on
its own, and an install does not refresh a clone it already has (§16.6).
`crew install --latest` is how a project takes new versions:

- For each manifest line that takes a lock entry (a git line not pinned to a
  full commit), Homecrew asks the line's remote which commit the line's ref
  names now: its branch or tag, or the default branch when the line names no
  ref. A tag wins over a branch of the same name, and an annotated tag gives
  the commit it points at, as in local resolution (§9 step 3). Nothing is
  cloned or fetched to find this out.
- Each such line is then installed at that commit, exactly as if the lockfile
  had held it, and after a successful install the lockfile records it,
  replacing the line's previous entry. The rest of the bare install is
  unchanged: reconciling, removing dropped skills, and the conditions under
  which nothing is written all apply.
- A line whose ref the remote lists as neither a branch nor a tag, such as an
  abbreviated commit, keeps the entry it has. A line pinned to a full commit
  and a path line take no entry and are not looked up.
- When nothing has moved, the run installs nothing and rewrites neither the
  lockfile nor `state.json`.
- `--latest` contacts every such line's remote, so it does not have the
  offline guarantee of §9.2, "Nothing to do". If any remote cannot be reached
  the command fails with `source_unreachable` before anything is installed,
  and the installed skills and the lockfile are left as they were.
- With no active agent and no `--agent`, the run exits 0 without contacting
  any remote, as any bare install does (§9.2).
- `--dry-run` looks the commits up, reports what would be installed, and
  writes nothing.
- With a reference on the command line, including `--from-git`, `--latest` is
  a `usage_error`.

`crew update` neither reads nor writes the lockfile; it leaves manifest-owned
skills alone (§9.2, "Updates").

**Invalid lockfiles.** A lockfile that breaks any rule above fails with
`manifest_invalid` (§13). The message names the lockfile and the 1-based line
number, and `details` carries `file` and `line`. For an unrecognized first
line the suggested remedy is to upgrade Homecrew, since a newer version may
have written the file; deleting it is a last resort, because every line not
pinned to a commit would then be free to move.

## 10. Update and autoupdate

### 10.1 `crew update`

With no arguments, updates every installed skill. With arguments, updates only
the selected installed skills. A selector can be the stored skill name (`pdf`)
or a tap-qualified installed skill reference (`<tap>/<skill>` or
`<tap>/<namespace>/<skill>`), using the same installed-skill selector rules as
`crew uninstall` (§7.4).

**Collection selectors.** Mirroring `crew install <tap>` (§16.4), a selector
may also name a collection of installed skills. Resolution order per argument:

1. An installed skill (bare name or tap-qualified) — today's meaning, and it
   always wins when a skill of that name is installed.
2. Otherwise, a configured tap name (registered or auto) → every state entry
   attributed to that tap, at every scope. A tap with zero installed entries is
   not an error: the tap is still fetched (step 1) and the summary reports that
   nothing is installed from it (exit 0).
3. Otherwise, a namespace: `<tap>/<namespace>` selects the installed entries
   whose tap-relative path is `skills/<namespace>/<skill>` in that tap; a bare
   `<namespace>` selects the same set when exactly one tap has installed entries
   under that namespace. A bare word that is both a tap name and a namespace
   with installed entries in another tap, or a namespace with installed entries
   in more than one tap, is `ambiguous_reference` naming each qualified form.
4. Otherwise `unknown_skill`, whose message says the argument isn't an
   installed skill, a tap, or a namespace.

The dependency closure of step 2 and the tap re-expansion of step 2b apply to
the entries a collection selector expands to, exactly as if each had been named
individually. `--json` output carries `selectors: [{ raw, kind, name }]` where
`kind` is `skill`, `tap`, or `namespace`.

**A namespace selector bounds which additions are installed.** Re-expansion
groups are keyed by `(tap, scope, project_root)`, so the group behind
`<tap>/<namespace>` spans the whole tap — but the user asked about one part of
it. When every selector in a run is a namespace, step 2b MUST install only
newly-added children that live under one of the named namespaces
(`skills/<namespace>/<skill>`); children added elsewhere in the tap are left
alone. Naming the tap itself asks for the whole tap and imposes no such bound.
A skill selector imposes none either: it says nothing about which namespaces
are in scope, so a run mixing a skill selector with a namespace selector is
unbounded.

**Selector identity is fixed at resolution.** A selector resolves to exactly one
kind before any fetching or re-expansion happens, and keeps it for the rest of
the run. Two consequences are normative, because a run mutates `state.json`
between resolution and targeting:

- Selecting an installed skill named `foo` MUST NOT fetch or re-expand a tap
  that merely happens to be named `foo`. Skill names and tap names are matched
  against their own kind, never pooled into one namespace of strings.
- A selector resolved as a tap MUST still select every member of that tap after
  re-expansion, even when re-expansion installs a new child whose declared name
  equals the tap's name. Re-resolving the raw argument after re-expansion would
  demote the selector to a skill (rule 1 wins) and silently drop the tap's other
  members.
- A selector MUST stay bound to the state entries it resolved to, identified by
  their full identity — tap, name, scope, and `project_root` (§11.1) — not by
  name alone. Re-expansion installs new entries mid-run, so a run that re-reads
  its selection by name can adopt a same-named skill from a different tap, or
  the same skill at a different scope, that the user never selected. The same
  rule governs which `(tap, scope, project_root)` groups step 2b re-expands: a
  group is re-expanded only when the selection contains one of *its* entries,
  or the user named its tap as a tap.

  The entry's tap-relative source path is deliberately NOT part of this
  identity. A skill relocated upstream — moved between namespaces, or into or
  out of `skills/` — is still the same install, and step 2b rewrites its
  recorded path in the same run that reads the selection back. Including the
  path would make a relocated entry fail to match itself, silently dropping it
  from the selection and leaving stale bytes installed.

1. Fetch upstream for the git-kind taps this run will actually touch. With no args, that is every configured git-kind tap. With `<selector>...`, it is the subset of taps that host the selected entries — plus any taps hosting entries pulled in by step 2's dependency closure. Path-kind taps are skipped silently. Per-tap failures produce a warning but do not abort the run: other taps and every per-skill update still process. A tap the user named *as a tap selector* is the exception — the run did not do what was asked, so its refresh failure is a hard failure (exit 1) in addition to the warning, even when nothing is installed from that tap. A tap that merely happens to be configured, or that backs a selected entry without having been named, stays a warning.
2. Build the list of skills to consider:
   - `crew update` with no args → every entry in `state.json`.
   - `crew update <selector>...` → the selected entries (a collection selector contributes every entry it expands to), **plus their transitive dependency closure**. Concretely: for each selected entry, take its direct deps (from its SKILL.md `metadata.crew.dependencies`, resolved against `required_by` in state), then their deps, and so on. A dep that isn't in state — one that was never installed — is not added; Homecrew does not install new skills during update. Entries pulled in this way appear in the results alongside the selected entries, marked `transitively_required_by: [<name>...]` in JSON output so callers can tell them apart. An unknown top-level selector (no matching state entry, tap, or namespace) is an error per argument.
2b. **Re-expand taps** per §10.1.1. For every git-kind tap with at
   least one state entry attributed to it (filtered by the same selector
   rule as step 2 — `crew update <selector>` only touches taps that
   host a selected entry or one of its transitive deps), walk the tap one
   level deep. Any newly-added child skill is added to the list of
   skills to consider as a fresh install; any child skill that has
   disappeared from the tap upstream is reported with `source_gone`
   (per the upstream-deletion rule above) and left in place.
3. For each skill:
   a. Skip if the skill is pinned to an exact SHA, unless `--force`.
   b. If pinned to a tag, re-resolve the tag: if the tag moved and `--force` is given, proceed with the tag's new commit — the content installed is that commit's, not the default branch's; otherwise skip.
   c. Otherwise (tap source, branch, or default branch), re-resolve the ref to a SHA. The entry's own recorded `ref` is what gets re-resolved: an entry installed from `@<branch>` follows that branch, not the tap's default branch. An entry with no ref follows the tap's default branch as before.
   d. If the new SHA equals the installed `resolved_sha`, the skill is up-to-date; record as such and continue.
   e. Otherwise, validate the source skill, then check the recorded agent targets. If none names a recognized agent with a nonempty install base for the recorded scope and location, report the soft outcome `skipped` with reason `no applicable agent targets`, preserving the complete state entry and installed copies without staging into the store. This check does not replace source resolution or validation, infer targets from detection, or repair recorded agents. Otherwise, stage the new commit into the store and run the install algorithm (§7.3) for every applicable (agent, scope) pair this skill is recorded against. Pre-flight safety checks apply as always: a customized install is skipped (not overwritten) unless `--force`.
   f. Advance the recorded revision, content hash, and installation time only when at least one target installed or was already current and no target had a hard failure. With zero completed targets, preserve the complete input state entry so a later update can retry. All-safety-skipped results retain their per-target diagnostics and remain soft. A mix of completed and safety-skipped targets may advance state; any hard target failure preserves the input entry even when another target completed.
4. Garbage-collect the store: any `store/<name>@<short-sha>/` entry no longer referenced by any `state.json` entry or marker is deleted.
5. Print summary (human or JSON).

**Error isolation.** Every skill is processed independently. A failure — network error, fetch error, spec validation error on a newly pulled version, customized install detected, dependency resolution failure, target install failure — is recorded against that skill and does not stop processing of the rest. Exit code is 0 if all skills were either up-to-date, updated successfully, or cleanly skipped as customized. Exit code is 1 if any skill encountered a hard failure (network, fetch, validation).

**Aggregate diagnostic message boundaries.** Ordinary per-skill `failed`
and group or child `tap_error` primary `error.message` values MUST redact
credentials and escape controls in both human and JSON results (§5.2,
§13). Normalize each primary diagnostic field before combining it with
trusted labels and remedies so its contents cannot consume adjacent text.
JSON names, tap names, scopes, recorded project roots, error codes and
outcome classifications remain unchanged.

**Human existing-entry failures.** An ordinary per-skill `failed` outcome
MUST show its error code and primary message in normal human output for
`crew update` and `crew outdated`, including any retained recovery path
already present in that message. Redact credentials throughout the displayed
diagnostic and escape control characters. Preserve JSON error codes and
raw identity fields, state/retry behavior, and exit codes; primary JSON
diagnostic messages follow the boundary rule above.

**Explicit remedy hints in aggregate results.** An ordinary per-skill
`failed` outcome and a group or child `tap_error` result MUST preserve an
explicit nonempty string remedy from the originating error as optional
`error.remedy: string`. Omit the field for an undefined, null, or empty
hint; do not substitute the error code's generic default remedy. Render
that hint beside the existing diagnostic in normal and quiet human output
for update, update previews, and outdated. Redact credentials and escape
controls in the hint in both human and JSON results (§5.2, §13). Preserve
the code and primary message content subject to the diagnostic boundary
rule above, raw identity fields, outcome classification,
quiet failure policy, exit code, state, and retry behavior. Without an
explicit hint, error-object shapes and diagnostic text remain unchanged.

**Quiet failure diagnostics.** When `crew update` (including `--dry-run`)
or `crew outdated` has a hard failure, `--quiet` suppresses the human
summary but MUST report diagnostics on stderr for ordinary failed entries,
failed per-target results, tap re-expansion errors, and refresh failures of
explicitly selected taps. Include the affected skill, agent or tap, error
code, and full primary message, preserving rollback and retained recovery
paths already present. Redact credentials and escape controls throughout.
Successful and soft-only quiet runs remain silent except for the aggregate
Git discovery warning (§9 step 5), including soft `tap_error` outcomes
(`no_skills_found` or `invalid_ref` without a cleanup failure). A hard-failed run may include its existing soft `tap_error` rows
among its diagnostics without changing their classification. Normal human
output, JSON shapes and identity fields, failure isolation, exit codes,
state, and retries are unchanged; primary JSON diagnostic messages follow
the boundary rule above. JSON mode still emits its payload without human stderr.

**Human per-target results.** When an existing skill's `updated` JSON
outcome contains failed or safety-skipped targets, human output MUST name
each affected agent and its error code/message or skip reason. Escape
control characters in these diagnostics. The human row says `partially
updated` if at least one target was installed or already current and at
least one target failed or skipped. With no completed target, it says
`failed` if any target failed, otherwise `skipped`; it MUST NOT claim an
update succeeded. Totals count partial rows separately from fully updated
rows, count all-skipped rows as skips, and count each row with a hard
target failure as one failure, including partial rows. Clean safety skips
remain soft. These presentation rules do not change JSON outcomes, exit
codes, or the state/retry rules.

**Upstream deletion does not remove local installs.** If an installed
skill's source still resolves (the repo or tap is reachable) but the
specific skill is no longer present — the directory was deleted
upstream, or the tap dropped it — crew records a per-skill `source_gone`
outcome and leaves the local install, its marker, and its state entry
untouched. The skill keeps working at its last-resolved SHA. This is a
soft outcome: exit code stays 0 for an update run whose only
abnormalities are `source_gone`. Removal of an unwanted local skill is
always explicit (`crew uninstall <selector>`).

**Human source-absence results.** A `source_gone` row and its summary
MUST describe the source as no longer available without assuming that
it is remote or was deliberately removed upstream. The row MUST also
say that the installed copy is kept. This presentation applies equally
to Git and local path sources and does not change the machine outcome,
its JSON shape, the soft exit code, or install/state preservation.

**Local source changes during inspection.** For a path-kind tap, a skill
root can disappear or become a file or looping symlink after its
availability check succeeds. If hashing or manifest loading then fails
because a source path is missing, is not a directory, or loops through
symlinks, crew MUST recheck that same recorded skill root. Report
`source_gone` only if it no longer resolves to a directory; preserve the
installed bytes, marker, and logical state entry and continue other
selected skills. This applies to normal updates and previews, with exit
0 when it is the only abnormality. A missing or invalid `SKILL.md` in a
still-resolvable root remains a validation failure. Permission failures
such as `EACCES`, parser/validation errors, and other operational failures
remain hard even if the root disappears later. This rule covers source
hashing/loading before staging or target writes; it does not promise a
consistent snapshot of a concurrently edited local source or retry it.

When a whole remote source becomes unresolvable — a tap's clone URL
404s, or a git repo is gone — those produce
`source_unreachable` (hard failure, exit 1) per-skill as before —
`source_gone` is reserved for "source resolved, skill inside it did
not." The distinction matters because a transient network failure
should not be confused with a deliberate upstream deletion.

**A deconfigured tap does not break update either.** If an installed
skill's `source.tap` names a tap that is no longer in `config.yaml` —
the user ran `crew tap remove --force`, or edited the config by hand —
crew records a per-skill `tap_missing` outcome and leaves the local
install, its marker, and its state entry untouched. Like `source_gone`
this is soft: exit code stays 0 for a run whose only abnormalities are
`tap_missing`, so one deconfigured tap never blocks updating everything
else. The remedy is to re-add the tap (`crew tap add <url>`) or to
rebuild it from markers with `crew doctor --repair`; the human output
says so. `tap_missing` is distinct from `source_unreachable`: nothing
was unreachable, crew simply has no source configured to check.

### 10.1.1 Tap re-expansion

Actual discovery during update, update previews, and outdated contributes
the aggregate Git discovery warning from §9 step 5 once per command result,
including when several tap revisions or install groups are surveyed. The
update-preview and outdated JSON payloads remain identical.

Homecrew picks up new skills added to a tap automatically — but only for
**whole-tap** installs. If the user asked for the whole tap (`crew
install <tap-url>` or `crew install <tap-name>`), their state entries
are flagged `tracks_tap: true` and new siblings appear on the next
`crew update`. If the user installed an individual skill (`crew install
<tap>/<skill>` or a bare name that matched one skill), new siblings are
**not** pulled in — the user asked for one thing, not the whole tap.

On every `crew update` run, for each group of state entries sharing
(tap, scope, project_root, `ref`) where **at least one member** has
`tracks_tap: true`, crew:

1. Expands the tap **at the group's `ref`** using the tap's configured
   discovery mode (§9 step 5) and builds the current child set. The
   group's own `ref` is what gets materialized, exactly as in §9 step 3:
   a whole-tap install at `@<tag|branch|sha>` MUST be re-expanded
   against that revision, not the tap's default branch. Otherwise
   re-expansion would discover children that do not exist at the
   revision the group tracks.

   `ref` is part of the grouping key for the same reason: two groups of
   the same tap at different refs see different child sets and MUST be
   re-expanded independently.

   A child added by this step inherits the group's `ref` and its
   `pinned` value (§11.1) — it was read from that revision, so recording
   it as an unpinned no-ref install would misattribute its bytes.

   Directory candidates rejected during name-only indexing (§9 step 4)
   remain part of this survey. Report each rejected location in scope
   as a `tap_error` carrying its validation code, tap-relative path,
   and reason; use the tap name as the row's subject when no valid
   declared skill name is available. Never infer a skill name from its
   directory. Namespace-only selectors bound these diagnostics to the
   named namespaces, just as they bound additions (§10.1). Healthy
   children and other groups continue; both real and `--dry-run` runs
   exit 1. Invalid gist files remain ignored (§9 step 5).

   If the current
   child set contains the same declared `name` at more than one
   tap-relative source path, re-expansion records
   `conflicting_dependencies` for that name, leaves existing state
   entries pointed at their previous source path, and the update run
   exits 1.
2. For each child that is **not** already in state (a skill the
   maintainer added upstream since the user's last update): validates
   it against §9 step 4 and then runs the install algorithm (§7.3) for
   every agent in the current agent set, at the scope of the
   originating install, with `explicit: true`, `tracks_tap: true`, and
   `source.tap` pointing at this tap. This is how `crew install
   @with-logic/skills` + autoupdate picks up new skills as the team
   adds them, with no follow-up `crew install`.
   Before copying or reporting `would_add`, enforce §5.4 against state
   at the same scope/project root and markers at every intended physical
   target. A different canonical source produces a per-child
   `name_conflict`, including with `--force`; preserve its bytes, marker,
   and state, and continue other children. A missing state tap or a
   present marker whose source metadata cannot be read or validated
   cannot establish shared ownership and also produces `name_conflict`.
   For a new child without a same-source state identity, full §9 step 4
   validation precedes ownership checks: invalid frontmatter produces
   `invalid_skill` even when a conflicting owner exists.
   Same-source tap aliases remain duplicates, but cannot hide another
   conflicting owner at that location. A directory without a marker
   retains the existing `untracked_directory`/`--force` rules (§13).
   Child discovery reads only the declared `name`, so validation here
   is mandatory: a child whose frontmatter is invalid (missing
   `description`, over-long fields, …) MUST be reported as a per-child
   failure carrying `invalid_skill` and MUST NOT be installed, in both
   real and `--dry-run` runs. The run exits 1.
   If installation fails for any applicable target group, attempt the
   remaining groups, report a per-child `tap_error` naming each failed
   target and its reason, and exit 1. Preserve a recognized error code; otherwise use
   `usage_error` for an unclassified local failure. Do not
   record a state entry for that child unless every applicable target
   group succeeds, so the next non-dry-run update that re-expands the
   affected tap group retries it. Other children and existing skills
   continue processing. Roll back this child’s completed
   replacements only when the ownership check observes the current target as
   belonging to this attempt:
   remove newly created copies and restore replaced copies, including their
   markers and symlinks. Before destructive rollback, observe the published
   directory identity and require a regular marker file with matching exact
   bytes. Targets detected as changed by another writer are preserved. Leave
   targets whose install outcome was `up_to_date` and for which no replacement
   was published, and targets observed as removed or unreadable, alone;
   report lost ownership and retain any prior copy at the reported recovery
   path. These observations do not serialize writes across different state
   homes. A failed publication with no current destination may restore its
   prior copy; a completed installation subsequently removed must stay absent.
   If restoration fails, report the failure and retain any prior copy at the
   reported recovery path. If cleanup of an
   owned rollback directory fails, report its leftover path without changing
   the install outcome: append the diagnostic to a failed child’s error, or
   include it in an optional `warnings` array on the successful `added`
   re-expansion row in JSON and display it in human output. Omit `warnings`
   when cleanup succeeds.
3. For each skill in state attributed to this tap whose directory is
   **no longer present** under the resolved root: reports `source_gone`
   and leaves the local install untouched (per the upstream-deletion
   rule in §10.1). Removal is always explicit.
4. For each skill in state attributed to this tap whose directory is
   still present: proceeds with the normal per-skill update logic
   (step 3 of §10.1) — stage, re-resolve, reinstall if SHA moved.
   A rejected candidate at its recorded source path establishes
   presence even though its declared name could not be indexed. It
   MUST NOT become `source_gone`: normal per-skill validation reports
   the invalid version while preserving its previous install and state.

Groups whose members are all individual-skill installs (no
`tracks_tap`) skip re-expansion entirely. Their per-skill updates
still run in step 4 — the skill itself updates, just not its siblings.

The behavior is the same regardless of whether the tap was registered
manually (`crew tap add`) or created automatically by a multi-skill
install — they're stored identically in `config.yaml` and re-expanded
identically here.

**Project identity in re-expansion results.** Each `tap_reexpand_rows`
record carries `name`, `scope`, `tap`, and `kind` (`added`, `would_add`,
`source_gone`, or `tap_error`), with the existing optional `error` and
added-only `warnings` fields. A string `project_root` MUST be present iff
`scope` is `project`, copied from the originating install group's recorded
project root. User-scope rows MUST omit it. This applies to successful and
preview additions, validation and rejected-location diagnostics, conflicting
names, vanished sources, and group acquisition or read failures.

Human update and outdated output identifies each project location using
`(in <path>)`, shortening the home directory to `~`. Addition summaries
group by `(tap, scope, project_root)` in encounter order so independent
projects remain distinguishable. Project addition warnings and re-expansion
errors, including quiet error diagnostics, carry the same location. Escape
controls in displayed paths; quiet diagnostics retain their whole-message
redaction. User-scope row shape and rendering remain unchanged. This result
contract applies equally to real update, update previews, and outdated;
source identity, state, markers, retries, classification, and exit codes
remain unchanged.

**Autoupdate.** The background scheduler (§10.2) runs `crew update`, so
tap re-expansion is automatic. The expected flow: a user runs
`crew install @with-logic/skills` once (creating an auto-tap) and
enables autoupdate; as the team adds skills, they appear in the
user's agents on the next autoupdate tick without further action.

**`--dry-run` on update.** `crew update --dry-run` is a preview of
what a real run would do. Step 1 of §10.1 (tap fetch) still runs —
refreshing local tap clones is how crew learns what changed upstream,
and clones are not user-visible install state. Everything after that
is read-only:

- A per-skill row whose SHA (or, for path-kind taps, content hash) has
  moved is reported with outcome `would_update` carrying the `new_sha`
  a real run would install. The skill is still validated, so a broken
  upstream version still surfaces as `failed`. After validation, an entry
  with no applicable recorded agent targets instead reports the same soft
  `skipped` outcome as a real run (§10.1 step 3e). Preview does not execute
  per-target installation safety checks.
- A newly-added tap child is reported with kind `would_add` instead of
  being installed.
- `up_to_date`, `skipped`, `source_gone`, `missing_project_root`, and
  `failed` rows are reported exactly as a real run would.
- Nothing is staged into the store, no agent directory is written, no
  marker is touched, `state.json` is not written, and the store is not
  garbage-collected.
- The state lock (§14) is NOT acquired. Acquiring it creates
  `state.json` when absent, which would itself be a write; §14 reserves
  the lock for commands that modify state.
- Per-tap clone locks (§14) ARE acquired, because a dry run still
  fetches and so still mutates a shared clone.

A dry run writes exactly two things: the refreshed tap clones under
`repos/`, and the transient lockfiles under `locks/` that guard them for
the duration of the run. It writes no `state.json`, no store entry, and
no installed skill or marker. User-facing descriptions of the flag MUST
NOT claim it writes nothing at all; they state that collections still
refresh while nothing installed changes.

Human output tags the header with `(dry run)` and renders the pending
rows as "would update" / "would add". `--json` output includes
`dry_run: true` and uses the `would_update` / `would_add` kinds so
scripts can tell a preview from a real run. `--force --dry-run`
previews pinned skills as `would_update` instead of `skipped`.

**`crew outdated`.** `crew outdated [<selector>...]` is the
discoverable name for that preview (compare `brew outdated`). It runs
exactly `crew update --dry-run` with the same selectors and flags
(`--force`, `--json`) and the same exit-code rule, and its `--json`
payload is identical to `crew update --dry-run --json` (including
`dry_run: true`). Only the human rendering differs: it is trimmed to
the rows that answer "what would change" — `would_update`, `would_add`,
`source_gone`, and failures — and omits `up_to_date` and `skipped`
rows. Source-absence rows use the same neutral wording and kept-copy
notice as `crew update` (§10.1), including in `--dry-run` output.
When nothing would change it prints a single line saying so.

### 10.2 `crew autoupdate`

`crew autoupdate enable [--interval <duration>]` installs a per-user background scheduler that runs `crew update --quiet` on the given interval. Default interval is 4 hours. Accepted duration units: `s`, `m`, `h`, `d`. The interval quantity MUST be a positive integer; `0` with any unit is rejected with `usage_error`.

`crew autoupdate enable --dry-run` and `crew autoupdate disable --dry-run` report the scheduler files that would be written and loaded (or unloaded and removed) and, for enable, the interval — without invoking the platform scheduler or writing config or scheduler files. `--json` output carries `dry_run: true` and an `artifacts` array of the file paths. An unsupported platform still fails with `autoupdate_failure` on a dry run.

The scheduler backend is platform-specific:

- macOS uses `launchd`.
- Linux uses a `systemd --user` timer. If `systemctl --user` is unavailable
  or cannot load user units, `crew autoupdate enable` fails with
  `autoupdate_failure`.

Both backends MUST set `CREW_HOME` to the effective crew home used when
`crew autoupdate enable` was run and MUST set `CREW_AUTOUPDATE_LOG=1`.
This keeps scheduled updates pointing at the same state/config directory
even when the user enabled autoupdate with a non-default `CREW_HOME`.

When `CREW_AUTOUPDATE_LOG=1` is present, `crew update` MUST append one
line to the autoupdate log before exiting:

```text
crew-autoupdate <ISO-8601 timestamp> exit=<integer exit code>
```

This line is the authoritative source for `crew autoupdate status`'s
last-run timestamp and exit status. Backend stdout/stderr may also be
appended to the same log when the platform scheduler supports it.

#### macOS launchd backend

On macOS, scheduled updates can also find GitHub CLI at the standard
Homebrew locations when it is absent from launchd's PATH (§17.1).
This applies to existing agents without rewriting their plist.

**The launchd plist MUST be written to `~/Library/LaunchAgents/sh.crew.autoupdate.plist`** with the following minimum shape:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>sh.crew.autoupdate</string>
  <key>AssociatedBundleIdentifiers</key>
  <array>
    <string>sh.crew.autoupdater</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>CREW_HOME</key><string><!-- effective crew home at enable time --></string>
    <key>CREW_AUTOUPDATE_LOG</key><string>1</string>
  </dict>
  <key>ProgramArguments</key>
  <array>
    <string><!-- absolute path to the crew executable --></string>
    <string>update</string>
    <string>--quiet</string>
  </array>
  <key>StartInterval</key><integer><!-- interval in seconds --></integer>
  <key>StandardOutPath</key><string><!-- absolute path to ~/.crew/logs/autoupdate.log --></string>
  <key>StandardErrorPath</key><string><!-- same --></string>
  <key>RunAtLoad</key><false/>
</dict>
</plist>
```

**Attribution bundle.** On macOS Ventura and later, Login Items labels a
launchd agent by the code-signing team of the executable unless the
plist carries `AssociatedBundleIdentifiers` pointing at a resolvable
bundle. To avoid Login Items showing the `crew` binary's signer, Homecrew
writes a minimal attribution bundle at `~/.crew/Homecrew.app/` containing
`Contents/Info.plist` with `CFBundleIdentifier = sh.crew.autoupdater`
and `CFBundleDisplayName = "Homecrew Skill Autoupdate"`. The bundle has no
executable; it exists solely as metadata for Login Items. The plist's
`AssociatedBundleIdentifiers` references `sh.crew.autoupdater` so macOS
attributes the agent to this bundle.

After writing the bundle and the plist, crew loads the agent via
`launchctl bootstrap gui/<uid> <plist-path>` (or `launchctl load` on
older macOS versions where `bootstrap` is unavailable). `config.yaml`'s
`autoupdate.enabled` is set to `true` and `autoupdate.interval_seconds`
to the chosen interval.

`crew autoupdate disable` unloads the agent (`launchctl bootout gui/<uid>/sh.crew.autoupdate` or `launchctl unload`), removes the plist, and sets `autoupdate.enabled` to `false`.

#### Linux systemd user backend

The systemd service MUST be written to
`~/.config/systemd/user/sh.crew.autoupdate.service` with the following
minimum shape:

```ini
[Unit]
Description=Homecrew Skill Autoupdate

[Service]
Type=oneshot
Environment=CREW_HOME=<!-- effective crew home at enable time -->
Environment=CREW_AUTOUPDATE_LOG=1
ExecStart=<!-- absolute path to crew executable --> update --quiet
StandardOutput=append:<!-- absolute path to ~/.crew/logs/autoupdate.log -->
StandardError=append:<!-- same -->
```

The systemd timer MUST be written to
`~/.config/systemd/user/sh.crew.autoupdate.timer` with the following
minimum shape:

```ini
[Unit]
Description=Run Homecrew Skill Autoupdate

[Timer]
OnBootSec=<!-- interval in seconds -->s
OnUnitActiveSec=<!-- interval in seconds -->s
Unit=sh.crew.autoupdate.service
Persistent=true

[Install]
WantedBy=timers.target
```

After writing the service and timer, crew runs `systemctl --user
daemon-reload` and then `systemctl --user enable --now
sh.crew.autoupdate.timer`. `config.yaml`'s `autoupdate.enabled` is set
to `true` and `autoupdate.interval_seconds` to the chosen interval.

`crew autoupdate disable` runs `systemctl --user disable --now
sh.crew.autoupdate.timer`, removes both unit files, runs `systemctl
--user daemon-reload`, and sets `autoupdate.enabled` to `false`.

`crew autoupdate status` reports: whether the platform scheduler is loaded, the configured interval, the timestamp of the last run (from the log), and the exit status of the last run. JSON output MUST include `scheduler_loaded`; `agent_loaded` MAY also be emitted as a deprecated compatibility alias for one release.

### 10.3 `crew self-update`

`crew self-update` upgrades the `crew` binary itself to the latest published release. It is distinct from `crew update`, which updates installed skills.

**Release channel.** Two endpoints:

- **Latest release** — `https://crew.logic.inc/latest-version.json`, a
  static file served from the project's website (edge-cached, fast).
  Updated by the release script on every publish. This is the endpoint
  the update-available notice (§10.4) hits every 24h.
- **Specific tag** — GitHub's `https://api.github.com/repos/with-logic/crew/releases/tags/<tag>`.
  Only used when the user passes `--version <tag>`.

Both endpoints emit the same JSON shape:

```json
{
  "tag_name": "v0.4.0",
  "assets": [
    { "name": "crew-macos-arm64", "browser_download_url": "https://github.com/with-logic/crew/releases/download/v0.4.0/crew-macos-arm64" },
    { "name": "crew-macos-x64",   "browser_download_url": "https://github.com/with-logic/crew/releases/download/v0.4.0/crew-macos-x64" },
    { "name": "crew-linux-arm64", "browser_download_url": "https://github.com/with-logic/crew/releases/download/v0.4.0/crew-linux-arm64" },
    { "name": "crew-linux-x64",   "browser_download_url": "https://github.com/with-logic/crew/releases/download/v0.4.0/crew-linux-x64" },
    { "name": "SHA256SUMS",       "browser_download_url": "https://github.com/with-logic/crew/releases/download/v0.4.0/SHA256SUMS" },
    { "name": "SHA256SUMS.sig",   "browser_download_url": "https://github.com/with-logic/crew/releases/download/v0.4.0/SHA256SUMS.sig" }
  ]
}
```

The shape matches GitHub's native release response so implementations
don't need to branch on which endpoint returned the data. The static
file's asset URLs point at GitHub release downloads (GitHub hosts the
binaries, the site just advertises the pointer).

Every release starting with `v0.7.1` MUST publish both:

- `SHA256SUMS` — SHA-256 hashes for `crew-macos-arm64`,
  `crew-macos-x64`, `crew-linux-arm64`, and `crew-linux-x64`.
- `SHA256SUMS.sig` — an RSA/SHA-256 signature over the exact
  `SHA256SUMS` bytes, verifiable with Homecrew's pinned release-signing
  public key.

The hosted installer (`https://crew.logic.inc/install.sh`) and
`crew self-update` MUST download these files from the same release as the
selected binary, verify the checksum-file signature, and then verify the
chosen asset against the authenticated checksum file before installing it. A
signature mismatch, checksum mismatch, missing checksum, or missing signature
is a failed install/update. `v0.7.0` is the only legacy release that may fall
back to checksum-only verification because it was published before signatures.

Implementations MAY accept `CREW_SELF_UPDATE_RELEASES_URL` to override
the latest-release URL (used by tests and private forks).

**Flow.** `crew self-update` runs the following algorithm:

1. Resolve the target release:
   - If `--version <tag>` was given, fetch that tag from GitHub.
   - Otherwise fetch the latest-release URL.
2. If the resolved tag matches the running `CREW_VERSION` and `--force`
   is not set, print "already on the latest version" and exit 0.
3. Resolve the asset matching the current platform and CPU architecture:
   macOS `arm64` → `crew-macos-arm64`; macOS `x86_64` →
   `crew-macos-x64`; Linux `arm64` → `crew-linux-arm64`; Linux
   `x86_64` → `crew-linux-x64`.
4. Download the `SHA256SUMS` asset, the `SHA256SUMS.sig` asset (except for
   legacy `v0.7.0`), and the selected binary asset from the resolved release.
5. Verify `SHA256SUMS.sig` against `SHA256SUMS` using Homecrew's pinned
   release-signing public key.
6. Verify that the downloaded binary's SHA-256 digest matches the entry for
   its asset name in the authenticated `SHA256SUMS`. If the checksum file or
   signature file is missing, unreachable, malformed for the selected asset,
   lacks the selected asset, fails signature verification, or the digest does
   not match, fail with `self_update_unavailable`.
7. Mark the downloaded file executable. On macOS, clear the
   `com.apple.quarantine` extended attribute.
8. Atomically rename the downloaded file over `process.execPath`. The
   running process keeps executing on the old inode; subsequent
   invocations run the new binary.
9. Record the new version in the version-check file (§10.4) so the
   update notice doesn't nag the user about a version they already
   installed.

After consuming the downloaded binary, remove its temporary directory,
including when verification, replacement, or version recording fails.
A cleanup failure MUST preserve the completed update or original failure.
On success, report a non-fatal warning identifying the retained directory
and cleanup error on stderr (including with `--quiet`), or in an optional
`cleanup_warning` field with `--json`; omit that field when cleanup succeeds.
On failure, append the secondary cleanup diagnostic to the original error
message while preserving its name, exit code, and details. Escape control
characters in the diagnostic (§5.2).

**Flags.**

- `--check` — query the release feed and print whether an update is
  available; perform no download or replacement. Exit 0 either way.
- `--version <tag>` — install the named release (e.g. `v0.4.0`) instead
  of the latest. Useful for pinning or downgrading.
- `--force` — reinstall even when the resolved version matches the
  running version. Does NOT override `self_update_unavailable` (the
  release couldn't be fetched) or `self_update_failed` (the replacement
  failed mid-flight).

**Errors.**

- `self_update_unavailable` (exit 5) — the release feed, checksum asset,
  or binary asset couldn't be reached; the release doesn't have an asset
  for the current arch; the release doesn't have a `SHA256SUMS` asset; the
  release requires but doesn't have a `SHA256SUMS.sig` asset; the checksum
  signature is invalid; the checksum file doesn't contain a valid entry for
  the selected asset; the downloaded binary doesn't match its checksum; or
  the named `--version` doesn't exist.
- `self_update_failed` (exit 8) — the replacement step failed (e.g. the
  binary path isn't writable). The old binary is left in place.

**Unsupported platforms.** `crew self-update` on an unsupported host
produces `self_update_unavailable` with a message indicating Homecrew
ships binaries for macOS and Linux only. No release feed request is
made.

### 10.4 Update-available notice

Every human invocation of `crew` SHOULD emit a short informational
notice on stderr when a newer release of `crew` itself is available,
so users don't have to remember to check. The notice is advisory and
never affects the exit code, stdout, or the operation in progress.

**Check cadence.** The implementation tracks the last time it queried
the release feed in `~/.crew/version-check.json`:

```json
{
  "checked_at": "2026-04-20T12:00:00Z",
  "latest_tag": "v0.4.0"
}
```

At most once every 24 hours, when the cadence has elapsed, the
implementation performs a synchronous HTTP GET against the
latest-release URL (§10.3), with a tight 2-second timeout, and writes
the result back to `version-check.json`. On timeout or any other
fetch failure, the existing record is left unchanged — the user's
command is never blocked for more than 2 seconds and the next
invocation won't retry until another 24 hours have passed.

**Notice rendering.** If `version-check.json` shows `latest_tag !=
CREW_VERSION`, the implementation emits a single stderr line like:

```text
A new version of Homecrew is available (v0.3.1 → v0.4.0). Run `crew self-update` to upgrade.
```

**Suppression.** The notice MUST be suppressed — and the 24h fetch
skipped entirely — when any of the following hold:

- `stderr` is not a TTY.
- `--json` was passed.
- `--quiet` was passed.
- `CREW_NO_UPDATE_CHECK=1` is set.
- `CI` is set (standard GitHub Actions / generic CI convention).
- `CREW_AUTOUPDATE_LOG=1` is set (the command is running under the
  platform scheduler).
- The command itself is `self-update` or `version`.
- `--dry-run` was passed. The 24h check writes `version-check.json`, so
  leaving it enabled would make every preview write to `~/.crew/` no
  matter how carefully the command itself avoids writing — breaking the
  "a dry run changes nothing" guarantee from outside that command's own
  code.

## 11. State

### 11.1 `state.json` schema

UTF-8 JSON with a trailing newline. Single top-level object.

```json
{
  "schema_version": 1,
  "installations": [
    {
      "name": "python-testing",
      "source": { "tap": "core", "path": "python-testing" },
      "ref": "main",
      "resolved_sha": "a1b2c3d4e5f6789abcdef0123456789abcdef012",
      "content_hash": "sha256:9f8e7d...",
      "scope": "user",
      "installed_at": "2026-04-18T12:00:00Z",
      "agents": ["claude-code", "codex", "gemini-cli"],
      "pinned": false,
      "explicit": true,
      "required_by": []
    },
    {
      "name": "team-conventions",
      "source": { "tap": "acme-team", "path": "team-conventions" },
      "ref": null,
      "resolved_sha": "b2c3d4e5f6789abcdef0123456789abcdef01234",
      "content_hash": "sha256:...",
      "scope": "project",
      "project_root": "/Users/alice/work/product-x",
      "installed_at": "2026-04-19T10:15:00Z",
      "agents": ["claude-code"],
      "pinned": false,
      "explicit": true,
      "required_by": []
    }
  ]
}
```

Every entry's `source` is `{ tap, path }`: the name of a configured tap (registered or auto, see §16) and the skill's directory path inside that tap. The URL or filesystem location is held in `config.yaml` on the tap row, not duplicated here, so renaming a tap or changing its URL doesn't require rewriting state.

One entry per (skill, scope, project_root) triple: the same skill can be installed at user scope, at project scope under `~/work/product-x`, and at project scope under `~/work/product-y` — that's three independent entries. `agents` is the list of agent names this skill is currently installed into.

**`project_root`** (string). Present iff `scope === "project"`. The
absolute path to the directory the skill was installed from (the
user's working directory at install time). Every subsequent command —
`crew update`, `crew uninstall`, `crew doctor` — uses this path when
resolving the adapter's project-scope base directory, NOT the user's
current working directory. That way, `crew update` run from any
directory (or by the autoupdate background scheduler from its
scheduler-assigned cwd) still updates each project-scope install at its
original location.

A missing, empty, relative, or otherwise malformed `project_root` is retained
in state, reported by doctor as `missing_project_root`, and never used as an
install location. Repair preserves these entries until the user corrects the
recorded path; it must not guess the location from the current directory.

When a tap-name or recursive-discovery metadata rewrite is requested (§9,
§16.3), a retained project entry attributed to the old tap name with a missing,
non-string, empty, or relative `project_root` causes one aggregate human stderr
warning per command: `warning: Some recorded project roots are unusable for tap metadata updates. Run crew doctor to inspect them.`
Attribution is checked before any tap rename. Usable roots from every tap remain
in the marker inventory; markers are authoritative. Rejected roots are never
used to locate installs, and their entries remain retained (including the
existing source-name change on rename). This warning remains visible with
`--quiet`, is suppressed with `--json` without changing its payload or exit
code, and adds no per-skill result. Dry-runs, metadata rewrite no-ops and
unrelated unusable roots are silent. A promotion requesting recursive metadata
still requests a rewrite even when the tap is already recursive.

A stale `project_root` (directory no longer exists, was moved,
permissions changed) is reported by `crew doctor` as a
`missing_project_root` finding and is a clean skip on `crew update` —
the local install is preserved and the user is informed they can
`crew uninstall` to drop the entry if the project directory is truly
gone.

**`explicit`** (boolean). True if the user asked for this skill by name
on a `crew install` command, either directly (`crew install foo`) or
as a member of a multi-skill source the user named — including
`crew install <tap-name>` (which installs every skill in the tap;
each is `explicit: true`) and `crew install <git-url>` against a
multi-skill repo (same outcome via an auto-tap, see §16). False only
when the skill was pulled in solely as a transitive dependency of
another install. A skill first installed as a dependency and later
named directly is promoted to `explicit: true` on that later install.

**`required_by`** (array of strings). Names of other installed skills
**at the same install location** — the same `(scope, project_root)` —
whose `dependencies` include this skill. Maintained by crew on every
install and uninstall. Because edges are per-location, the same skill
installed in two projects has two independent `required_by` lists, and
an uninstall in one project never rewrites the other's. A skill with
`explicit: false` and empty `required_by` is an autoremovable orphan —
`crew uninstall --prune` removes it.

**`manifest_owned`** (boolean, optional; absent means false). True when a project
manifest at this entry's `project_root` accounts for the skill: it is in that
manifest's resolved install set, dependencies included, not necessarily named
on a line of its own (§9.2). Set by bare `crew install`. Only project-scope
entries carry it. It survives a reinstall of the skill, and `crew update`
skips an entry that carries it (§9.2). It is
recorded in state only, not in the install-site marker: if state is rebuilt
from markers (`crew doctor --repair`) the flag is lost, and the next bare
install re-claims every skill the manifest still resolves to.

**`tracks_tap`** (boolean, optional; absent means false). True when
this entry came from a whole-tap install (`crew install <tap-url>` or
`crew install <tap-name>`). Drives tap re-expansion (§10.1.1): on
`crew update`, the group of entries sharing `(source.tap, scope,
project_root)` is re-walked and new siblings are installed iff any
member has `tracks_tap: true`. A user who installed just one skill
from a tap (`crew install <tap>/<skill>` or a bare skill name)
doesn't opt into this; `tracks_tap` is absent on those entries, and
the tap's later additions don't pull into their setup. Like
`explicit`, `tracks_tap` never demotes: once a user installed the
whole tap, a later `crew install <tap>/<one-skill>` doesn't flip it
off.

**Invariants:**

- Every entry in `state.json` should correspond to a `.crew.json` marker in every listed agent. `crew doctor` detects and reports drift.
- Every entry's `source.tap` MUST name a tap currently configured in `config.yaml`. `crew doctor --repair` recovers a missing tap by recreating it as an auto-tap from marker contents.
- `pinned` is true if the ref was an exact SHA or a tag. Otherwise false.
- Every name appearing in any entry's `required_by` is itself an installed skill at the same install location (`(scope, project_root)`). `crew doctor` detects and reports dangling `required_by` names.
- `project_root` is present iff `scope === "project"`. User-scope entries MUST NOT carry a `project_root`; project-scope entries MUST.

### 11.2 `crew doctor`

`crew doctor` performs these checks and reports each finding:

1. Every `state.json` entry has a matching `.crew.json` marker in every listed agent.
2. Every `.crew.json` marker on disk corresponds to a `state.json` entry.
3. For each marker, the on-disk content hash matches the marker's `content_hash`. A mismatch means the user customized a crew-managed skill.
4. Every agent listed in state still passes `detect()` (or is in `forced_agents`).
5. No `store/` entry is orphaned (not referenced by any state entry).
6. `config.yaml` parses.
7. If autoupdate is enabled in config, the platform scheduler is actually loaded.
8. For every project-scope entry, `project_root` exists on disk and a `.crew.json` marker lives under `<project_root>/<adapter-base>/<name>/`. A `project_root` that no longer exists produces a `missing_project_root` finding (warn, not error — the user may have simply moved the project, and the right fix is a `crew uninstall` from their new location).

Markers must be readable JSON objects with the required §7.5 field types, schema version, scope and nonempty agent list. Every owner must name a supported adapter (§7.2); one unsupported owner invalidates the whole marker before adapter membership filtering. The content hash must be exactly `sha256:` followed by 64 lowercase hexadecimal characters (§12.1). Git-kind markers must have a resolved SHA of exactly 40 hexadecimal characters, accepting either case; path-kind markers must have a null resolved SHA. These semantic violations are `marker_invalid` even without `--verify`; digest recomputation remains exclusive to `--verify`. Their recorded skill paths must satisfy the relative-path rule in §7.5; invalid paths are `marker_invalid` and block repair. Their tap metadata must pass the same validation as a config tap (§6.1). A missing marker is absent; an unreadable marker produces an error-level `marker_unreadable` finding, and malformed JSON or invalid marker fields produce an error-level `marker_invalid` finding. A symbolic link at an install-directory leaf or its `.crew.json` entry is also `marker_invalid`: doctor inspects these entries without following links, whether the link target exists, is missing or loops. This restriction does not apply to project-root or adapter-base aliases. A well-typed marker whose declared scope disagrees with the inventoried adapter base is also `marker_invalid`, unless another base for the declared scope, belonging to an adapter listed in the marker’s agents, resolves to the same physical directory. For genuine same-path or symlink aliases, the marker’s declared scope remains authoritative and the install is indexed once; shared paths between adapters remain valid (§7.2). Findings identify the marker path. An operational failure to inspect or search a project root, adapter base or install directory, or to list an adapter base, also produces `marker_unreadable`, identifying the affected directory. Missing paths and ordinary non-directory entries remain absent inventory, not read failures. Either marker finding prevents reconstruction or deletion: it causes `--repair` to apply no repairs, preserving state, config, the store and the scheduler, and exit 1. Repair previews count zero findings as addressable until these inventory problems are corrected.

`--verify` includes check 3 (hash recomputation); without it, check 3 is skipped for speed.

`--repair` attempts to fix:

- Orphaned state entries (no corresponding marker and agent missing): remove from state.
- Orphaned markers (marker present, no state entry): re-add to state. The re-added entry does not carry `manifest_owned`, which markers do not record (§11.1); the next bare `crew install` in that project sets it again on every skill the manifest still resolves to. `crew help doctor` says so.
- Orphan store entries: delete them.
- Autoupdate drift (config says enabled but the platform scheduler is not loaded, or vice versa): reconcile to the config's value. Config enabled + scheduler not loaded → write and load the platform scheduler with the configured `interval_seconds`, exactly as `crew autoupdate enable` would. Config disabled + scheduler loaded → unload and remove it, exactly as `crew autoupdate disable` would. Each attempt produces a **repair result** (distinct from a check finding): `autoupdate_loaded` or `autoupdate_unloaded` on success, `autoupdate_repair_failed` on failure, the latter carrying the platform error in its message. A failed repair does not abort the others; the run then exits 1. `--json` lists these under `repairs`, a field present on any `--repair` response that applies repairs — including one where an unparseable config meant none could be applied, which reports an empty array so that "the repair ran and fixed nothing" stays distinguishable from "this was not a repair run". A plain or `--dry-run` run applies nothing and omits the field entirely. A repair counts as successful only if the scheduler's actual loaded state afterwards matches the config, checked in **both** directions — a backend reporting success while the job is still loaded, or still absent, is an `autoupdate_repair_failed`. The confirming query is itself three-valued: if it cannot run (the platform scheduler is unreachable, there is no user session bus), it reports nothing about the job and the repair is an `autoupdate_repair_failed` carrying that platform error. An unanswerable query MUST NOT be read as a confirmed "not loaded", since that would let a disable claim success without ever verifying its postcondition. The state rebuild and the scheduler reconciliation run under a single state lock, and the config is re-read inside it, so a concurrent `crew autoupdate enable`/`disable` cannot be overwritten by a scheduler change made against a stale read.

`--repair` never overwrites user-customized skills. Its filesystem changes are confined to `~/.crew/`, the agent skill directories it already manages, and Crew’s own platform scheduler files (§10.2), including the macOS attribution bundle.

Findings outside that list are **not repairable** and MUST NOT be counted as addressed by any `--repair` run or preview. `customized`, `agent_missing`, and `config_invalid` need a human decision; `missing_project_root` is a heads-up whose remedy (per check 8) is the user's own `crew uninstall`, not a repair. Autoupdate drift (check 7) IS repairable — see the reconciliation bullet above — but only counts as addressed when its repair result reports success; a failed reconciliation leaves the finding standing.

A `--repair` run MUST NOT delete a state entry solely because its `project_root` is missing. Check 8 defines a vanished project root as the user's to resolve, so the entry is preserved for them to act on; deleting it would discard the only record of the install.

When `config.yaml` cannot be parsed, `--repair` reports the `config_invalid` finding and applies no repair, rather than failing with a bare error. Repair reconstructs taps in `config.yaml` from markers, which is unsafe against a file it could not read. A `--repair` run reports how many findings it addressed and, when any remain, says so rather than implying everything was fixed. An unrepairable **error**-level finding keeps the exit code non-zero after `--repair`, so a repair never reports success while a real problem stands.

`--repair --dry-run` runs the same checks, reports the findings a repair would address, and applies nothing. Because nothing was fixed, the exit code follows the plain `crew doctor` rule (non-zero if any error-level finding remains); `--json` output carries `dry_run: true`.

## 12. Hashing

### 12.1 Content hash

Deterministic SHA-256 over file contents and relative paths. Used for detecting user customization.

Algorithm:

1. Walk the directory. Exclude `.crew.json` at the root of the walk. Do not follow symlinks out of the directory.
2. Collect every regular file as a tuple `(relative_path, sha256(file_bytes))`. Relative paths use POSIX separators (`/`) regardless of platform.
3. Sort the tuples by `relative_path` using byte-wise comparison.
4. Initialize a SHA-256 accumulator. For each tuple in sorted order, feed it: `relative_path` as UTF-8 bytes, then `0x00`, then the lowercase hex of the file SHA, then `0x0A`.
5. The final digest in lowercase hex, prefixed with `sha256:`, is the content hash.

**Empty directory:** with no tuples the accumulator sees no input, so the hash is `sha256:` followed by the SHA-256 of the empty byte string (`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`).

**Explicitly excluded:** file mode bits, mtime/ctime/atime, ownership, xattrs, empty directories. A `chmod +x` on a script file changes no hash. A file rename changes the hash (the path is part of the input).

**Symlinks inside the directory:** hashed as `sha256(link_target_bytes)` with the link's path recorded. The target is not followed.

### 12.2 Skill SHA

The 40-char hex commit SHA the skill was resolved from, accepting either case. Short SHA for store keys is the first 8 characters converted to lowercase, matching Git-resolved store entries. Marker and state SHA spelling is preserved; deriving a store key does not rewrite metadata.

## 13. Error conditions

Every error below has a stable machine-readable name (for `--json` output) and a human-readable message. Implementations may phrase the human messages however they like but must use these identifiers in `--json`.

Two entries in this table — `source_gone` and `tap_missing` — are **soft outcomes**, not failures. They carry exit 0, they never abort a run, and an implementation does not raise them the way it raises the rest: they surface as a per-skill outcome on `crew update` (§10.1) while the local install, marker, and state entry are all preserved. They are listed here so a `--json` consumer has one stable name and one declared exit code per observable outcome, whether or not the implementation models it as a thrown error internally.

| Name | Exit | When |
|---|---|---|
| `invalid_ref` | 4 | The skill reference failed to parse (§8.4). |
| `invalid_skill` | 4 | A skill directory failed spec validation. Message names the failing field. |
| `no_skills_found` | 4 | A directory source expanded to zero valid skills. |
| `source_unreachable` | 5 | Network or git failure acquiring a source, or filesystem failure reading source files. |
| `ref_not_found` | 5 | Ref doesn't exist in the repo. |
| `source_gone` | 0 | On update, the skill is no longer present in a resolved Git source, or its recorded local path root is unavailable under the rules in §10.1. Soft outcome; local install is preserved. Never causes a non-zero exit. |
| `tap_missing` | 0 | On update, the installed skill's tap is no longer in `config.yaml` (e.g. after `crew tap remove --force`). Soft outcome; local install is preserved. Never causes a non-zero exit. |
| `ambiguous_reference` | 4 | A reference has more than one valid resolution across taps, skills, and namespaces, and the user is non-interactive or the prompt was aborted. |
| `ambiguous_dependency` | 4 | A dependency's bare name is ambiguous across taps. |
| `conflicting_dependencies` | 4 | Two skills in one install set have the same name but different source paths or resolved SHAs; also emitted by `crew update` when tap re-expansion finds multiple current children declaring the same `name`. |
| `name_conflict` | 4 | Trying to install a skill whose name is already held by a different source, with or without `--force`. "Different source" means a different canonical location per §5.4 — the same repo reached through a different tap is NOT a conflict. |
| `untracked_directory` | 6 | Destination exists without a crew marker. |
| `customized` | 6 | Destination has a marker but content hash differs. |
| `inconsistent_marker` | 6 | Marker exists with an unexpected `name`. |
| `not_installed_here` | 6 | Uninstall agent has no marker. |
| `no_agents` | 4 | No agent tools detected or all disabled. |
| `config_invalid` | 4 | `config.yaml` did not parse, or a tap name is not a single directory component (contains `/`, `\`, or is `.`/`..`). |
| `manifest_invalid` | 4 | A project manifest (`.crewrc`) contains a line that is not an accepted reference, or repeats a line (§9.2); or a project lockfile (`.crewrc.lock`) is not in the expected format (§9.3). |
| `state_locked` | 7 | Could not acquire a coordination lock within the timeout — the state lock (`state.json.lock`), maintenance lock, per-repository clone lock, or shared physical-target lock (§14). |
| `autoupdate_failure` | 8 | Autoupdate enable/disable couldn't load/unload the platform scheduler. |
| `self_update_unavailable` | 5 | `crew self-update` couldn't reach the release feed, the asset is missing for the current arch, or the named `--version` doesn't exist. |
| `self_update_failed` | 8 | `crew self-update` fetched a new binary but couldn't replace the running one (e.g. the install prefix isn't writable). |

The `--force` flag overrides `customized`, `untracked_directory`, `inconsistent_marker`, and `not_installed_here`. It does **not** override `invalid_skill`, `name_conflict`, `conflicting_dependencies`, or any other error.

JSON error payloads remain the stable machine contract:
`{ "error": { "name": string, "message": string, "details": object } }`.
Human-mode remedy hints are not part of that top-level thrown-error
payload. The optional aggregate-result `error.remedy` field in §10.1 is
part of a command result and does not change this thrown-error contract.

**Credentials never reach error output.** A git URL may legitimately
carry userinfo or a credential-bearing query parameter, and an error
message often echoes the reference that failed. Redaction is therefore
applied at the output boundary every error passes through, not left to
each message: the secret must not appear on stdout or stderr in either
mode, while `details` keys survive so the machine contract above holds.
Implementations SHOULD also render a safe form at construction sites
that compose a URL into a sentence, because a redacted URL reads better
there than a scrub of the finished text.

**Ambiguous diagnostic boundaries.** A whole URL supplied as a separate
value has a known boundary; its non-sensitive transport parameters
(`service`, `ref`, `version`, case-insensitive) remain readable. Free-text
diagnostics, including bare query tails echoed by git and filesystem
paths, have no trusted interpolation boundaries. Once a query parameter
outside that allowlist reaches `=`, replace its value and the entire
remaining diagnostic input with `***`. Quotes, markup, whitespace
(including literal spaces and raw or escaped controls), suffix punctuation,
later parameters, and trailing prose MUST NOT be restored from that suffix.
Decode parameter names as URL query keys before applying the allowlist.

An unstructured URL authority containing quote/markup, whitespace,
controls, or backslashes is ambiguous too: replace from its scheme start
through end-of-input with `***`, rather than treating those characters as
trusted credential terminators. Authority boundaries follow URL grammar
(`/`, `?`, `#`, or actual end-of-input). A URL renderer MUST NOT consume an
adjacent scheme opener as part of another URL, including when controls
between them were already escaped; suppress the ambiguous suffix from the
first involved scheme. Ordinary prose and multiline layout without these
credential ambiguities remain readable. This intentionally permits loss
of untrusted trailing git prose; separately composed operation prefixes
and remedy blocks remain available. Redaction MUST scan monotonically
without repeated suffix searches or an arbitrary input-length cutoff.

Malformed HTTP(S) openers are also credential ambiguities. Recognize
`http` and `https` case-insensitively as complete scheme names with an
ASCII colon, including raw C0, DEL, C1, or their visible `\xNN` control
escapes between scheme letters or around the colon. Ordinary spaces may
surround the colon but MUST NOT join separated scheme letters. A slash
or backslash opening run with missing, mixed, whitespace-separated, or
control-separated separators suppresses the diagnostic from its scheme
through end-of-input. Existing uninterrupted `://` and extra-forward-slash
normalization remain unchanged. With no opening separators, an `@` before
the first `/`, `?`, or `#` authority boundary makes the same suffix
ambiguous; whitespace, quotes, markup, and raw or escaped controls MUST
NOT terminate userinfo. Thus `HTTP: contact user@host` may be concealed,
while `HTTP: request denied` remains readable. Larger scheme names,
percent-encoded or Unicode-lookalike colons, and ordinary split words
are outside this recognition rule. Whole-token progress values use the
same malformed-opener guard; a well-formed structured URL retains its
existing safe rendering without interpreting its path as another URL.
These are display rules only: accepted source-reference grammar, SSH
and SCP behavior, recorded identities, and error names/codes do not change.

**Human-mode error quality.** In human mode, an error message should
name the offending thing (path, skill, ref, URL) and — whenever a
reasonable next step exists — point the user at what to try. The stable
error name and exit code are the only machine contract (they're what
`--json` and conformance tests consume), but the human-readable output
is part of the product. Implementations SHOULD follow these guidelines:

- **Name the thing.** "`python-testing` isn't in any configured tap"
  beats "skill not found."
- **Point at a remedy.** Errors with an obvious next step should carry
  a short hint — the command to run, the flag that overrides, the file
  to edit. In human output, render the primary message and the next
  step as separate, skimmable blocks instead of cramming everything
  into one line.
- **Speak as a peer.** "run `crew list` to see what's installed" lands
  better than "the requested skill is not present in the state file."
- **Guess the spelling.** When an argument is one character away from
  a form that would have worked (`acme/skills` vs `@acme/skills`), say
  so and show the corrected command (§8.5 "Two-segment misses").
- **Respect `--force` semantics.** If the error is one `--force`
  overrides (§13 list), say so. If it's one `--force` won't override,
  also say so — it saves a second attempt.

These are SHOULD-level recommendations, not MUST. Conformance tests
assert the machine contract (name + exit code), not the wording. But
two conformant implementations should feel like the same tool; the
bar here is craft, not compliance.

## 14. Concurrency

Homecrew mutates state from multiple entry points (interactive commands, autoupdate). To prevent races:

1. Every command that writes `state.json` or installs into an agent acquires an advisory lock on `~/.crew/state.json.lock` (using `flock(2)` or an equivalent platform file-lock primitive) before making changes. Read-only commands do not take the lock.
2. Lock timeout: 30 seconds. If not acquired, exit with `state_locked` (§13).
3. The lock is held for the full duration of file-modifying operations and released on exit, including crashes (OS-level file locks release on fd close).
4. A tap's clone is shared mutable state: fetching fast-forwards its working tree while other work resolves SHAs from it and copies bytes out of it. Every command that reads or refreshes tap clones therefore holds a **per-repository advisory lock** (keyed by the physical shared clone, never the tap name) for the whole span in which it depends on that clone's contents — from refresh through source read and staging. Without this, one run can check out a different commit in the window between another run resolving a SHA and reading that SHA's bytes, so state would record one commit for another's content.
   - Locks are acquired in a deterministic order (sorted physical clone path) so two runs touching the same taps cannot deadlock, and use the same 30 s timeout and `state_locked` failure as the state lock.
   - This applies to read-only previews too: `crew update --dry-run` does not take the state lock (§10.1.1) but DOES take clone locks, because it still fetches.
   - The state lock and clone locks are separate. A command that takes both acquires the state lock first.
5. Commands using ephemeral source exports or the store hold a separate **maintenance advisory lock** at `locks/maintenance.lock` for their whole command handler, including source resolution, staging, installation, and collection. This covers `install`, `update` (including `--dry-run`), `outdated`, `info`, `search`, `doctor` (including read-only checks), `cache clean` (including `--dry-run`), and tap acquisition/refresh (`tap add`, shorthand add, and `tap update`). Tap operations acquire it after argument validation and retain it through acquisition/refresh; source-free tap `--dry-run` previews and rejected tap arguments do not acquire it. Consequently, no collector can remove another command's in-flight store entry or export. Acquire maintenance before any state or clone lock; release it on success or failure, using the same 30 s timeout and `state_locked` failure. Its lockfiles live outside `cache/` and `store/`. Nested synchronous source consumers in the same process may share the maintenance lock; a nested collector must still wait for the outer source consumer to finish. Read-only commands still never acquire the state lock. Commands that do not use these trees, including `list`, `tap list`, `help`, and `version`, do not acquire the maintenance lock.

6. Every command that mutates an installed skill directory or its marker
   holds a **shared physical-target advisory lock**, independent of
   `CREW_HOME`. The lock covers the entire physical adapter skill-base, so
   unrelated child skills in that base intentionally serialize. Acquire it
   using the reserved `.crew-target` sentinel inside that base (§6); replacing
   or removing a child never removes its coordination entries. This covers
   install/reinstall, new-child source ownership preflight, publication,
   rollback and owned cleanup, uninstall/prune/tap removal, owner detach,
   tap promotion/discovery marker rewrites, and source reattribution even
   when the skill's bytes are already installed.
   - The sentinel must be a regular file and its `.lock` entry, when present,
     a real directory. Reject other reserved entry types with `usage_error`
     without following their links; trusted aliases of the base itself remain
     supported. Publish the unchanged PID/directory-identity owner record by
     atomic replacement, never by writing through a pre-existing owner link
     or hardlink. A temporary owner file inside the acquired lock directory
     is removed on failure or stale reclamation without removing other contents.
     Liveness reads never follow owner links or read special-file streams:
     use a non-following, nonblocking descriptor and a bounded regular-record
     read sufficient for the PID/directory-identity format. Unsupported,
     oversized or malformed records provide no liveness protection; ordinary
     filesystem read failures still propagate.
   - Resolve trusted adapter-base ancestors physically. Deduplicate aliases
     by the base directory's filesystem device/inode identity and acquire the
     complete required set in ascending numeric `(device, inode)` order;
     release in reverse order on success or failure. Do not lowercase paths,
     derive lock placement from markers/sources/taps, or resolve the final
     skill child to decide base identity. Adapter sharing and user/project or
     symlink aliases of the same base take one lock. A missing install base
     may be created before locking; marker-only and removal scans skip absent
     bases and do not create them. An existing ordinary non-directory base
     cannot host skill children and retains its per-agent failure behavior.
     Bases unavailable during preparation remain unavailable to this batch
     even if they appear later: removal uses its ordinary missing-install
     outcome and metadata scans omit them before reading markers. An install
     base preparation failure is consumed at its ordinary target attempt,
     preventing a later newly real directory from being written unlocked.
     If creating an absent install base fails, recheck whether another
     process established a real directory and lock it if so. Otherwise retain
     the creation failure for that base's ordinary target-attempt position,
     preventing any later unlocked write even if the directory appears.
     Source validation/staging and other targets retain their existing
     precedence, partial-success and rollback behavior. For an install-only
     base, an initial sentinel-open or lock-directory-mkdir failure with
     `EACCES`, `EPERM`, or `EROFS` is likewise retained for its ordinary
     target attempt. Every lexical alias of that physical base receives the
     original failure; no target ownership/marker reads or writes may occur
     there during the batch, even if permissions later change. These failed
     existing bases are distinct from absent bases skipped by metadata scans.
     A metadata or removal request makes its physical base strict, including
     when another request installs there through the same path or an alias:
     its admission failures abort the batch rather than omit required work.
     Base inspection, owner inspection/publication, reserved-entry type errors,
     and all other acquisition failures remain fatal.
   - Determine every required base for one mutation/rollback batch up front.
     Acquire the entire set before target safety/source/marker reads used to
     decide mutations, and retain it through publication, rollback and owned
     cleanup. Re-read marker inventories under exclusion; never replay an
     unlocked marker snapshot. Do not dynamically extend or nest held target
     sets. If admission fails fatally, release earlier locks and mutate no
     targets in that batch. Retained install-only permission failures exclude
     those bases from every target-dependent read/write; acquire the entire
     remaining set before processing ordinary target attempts. Each attempted
     lock has the existing 30 s timeout;
     contention produces `state_locked`, exit 7, outside per-target failure
     isolation. Existing stale/live-owner handling and host dependencies apply.
   - Where locks coexist, the order is maintenance → state → clone → target.
     Install source resolution finishes before its target batch. Update
     refreshes sources once under clone locks before determining or acquiring
     targets, so source-only fetch/clone work holds no target locks. A recorded
     project root recreated by that refresh participates in target preparation.
     After refresh, complete clone/ref-fetch fallback decisions before target
     admission, retaining one coherent revision outcome per configured tap/ref
     for the command. Consumers share its clone/SHA/pin result or original
     isolated failure rather than retrying transport inside target exclusion;
     healthy entries continue with unchanged row/error shapes. Initial refresh
     and one pre-lock fallback attempt per pair may both contact the source.
     Roots still absent after complete source preparation, when the target batch is determined,
     retain the ordinary missing-project skip through per-entry updates and
     tap re-expansion for the entire batch, even if they appear later. Do not
     create a missing project root to prepare targets or admit it dynamically.
     Acquire targets before child preflight.
     Release targets before any later auto-tap collection or clone deletion;
     never acquire a lower-order lock while holding target locks.
   - Read-only commands and dry runs take no target locks and create no target
     coordination entries; their existing maintenance/clone locks still
     apply. Doctor repair currently writes home-local state/config/store and
     scheduler artifacts, not installed skills, so it takes no target lock.
     This protocol coordinates cooperating Homecrew writers; it does not
     exclude external filesystem mutations, promise a snapshot-consistent
     read-only inventory, or replace rollback publication-ownership checks.

## 15. Exit codes

| Code | Meaning |
|---|---|
| 0 | Success, or partial success where every attempted skill — every root named on the command line plus every dependency pulled in with it — succeeded in at least one agent. |
| 1 | General failure; used when `crew update` has any skill hard-fail. |
| 2 | Reserved. Not emitted by any command today. (Earlier drafts assigned it to "nothing was attempted"; those cases are exit 0 when everything was already installed — §5.4, §9 step 9 — and exit 4 `no_skills_found` when a source expands to nothing.) |
| 4 | User error: invalid arguments, invalid skill, unresolvable references, no agents available, config invalid, manifest invalid. |
| 5 | Network / source failure: could not reach git, ref does not exist, release feed unreachable. |
| 6 | Safety-check abort: untracked directory, customized skill, bad marker. |
| 7 | Could not acquire a coordination lock (§14). |
| 8 | Platform integration failure: autoupdate scheduler could not be loaded/unloaded, or self-update couldn't replace the binary. |

## 16. Taps

### 16.1 What a tap is

A **tap** is any directory that exposes skills through the standard layouts in §9 step 5. It can be a git-managed directory (a clone of a git repo, optionally rooted at a subdirectory via `subpath`) or a local filesystem directory. Every tap has a unique short name in `config.yaml`. Every installed skill belongs to exactly one tap, recorded as `state.installations[i].source.tap`.

Taps come in two flavors that differ only in lifecycle, not in structure or behavior:

- **Registered taps** are added by the user (`crew tap add`) and persist until explicitly removed. They appear in `crew tap list` with `kind: registered`. The default `core` tap is registered.
- **Auto taps** are created implicitly when `crew install` resolves a source crew hasn't seen before (e.g. `crew install @with-logic/skills`). They behave identically to registered taps for `crew update`, `crew search`, and `crew install` — but they are garbage-collected when their last skill is uninstalled. They appear in `crew tap list` with `kind: auto`.

A user can promote an auto tap to registered by running `crew tap add` against the same URL: it idempotently re-points the existing entry, flips `registered: true`, and applies any `<name>` the user supplies.

Both kinds can be either git-backed or path-backed. Path-backed taps don't fetch (there's no upstream); `crew tap update` skips them.

A tap directory may contain non-skill files and subdirectories — Homecrew recognizes the standard root, `skills/`, namespace, and immediate-child layouts from §9 step 5. Example tap:

```
acme-skills/
├── README.md            # optional, informational
├── python-testing/
│   └── SKILL.md
├── python-linting/
│   └── SKILL.md
└── docs/
    └── contributing.md  # not a skill, ignored
```

### 16.2 Default tap

Homecrew ships with a registered default tap named `core` at a URL specified by the implementation's build. The default tap is always listed first in `crew tap list` and cannot be removed via `crew tap remove core` unless `--force` is used.

### 16.2.1 Known tap registry

Homecrew MAY ship a bundled registry of known-but-untapped skill taps. This
registry is a local discovery artifact, not a configured tap list: entries do
not appear in `crew tap list`, are not cloned automatically, and do not affect
install/search behavior unless a command section explicitly says it consults the
known-tap registry.

The registry exists to solve the blank-canvas problem without cloning many repos
on first run. Implementations SHOULD build it ahead of release by indexing a
curated set of trusted taps, then ship the resulting compact snapshot in the
binary/site assets. Release builds SHOULD verify that the shipped snapshot was
generated from the curated source manifest. Source manifests SHOULD pin each tap
to a reviewed commit SHA for deterministic release artifacts; a tracking branch
or tag may be recorded only as refresh metadata. These build-time pins do not
pin the user's eventual tap: once the user runs `crew tap add`, Homecrew clones
and updates that tap using the normal tap rules. A client MUST NOT clone or fetch
every known tap merely to populate the registry.

Each known tap entry has:

- `name` — the tap name crew would use if the user chooses to add it.
- `url` — git clone URL. All known taps are git taps; path-kind taps are local
  user state and are never shipped in the known-tap registry.
- `subpath` — POSIX path inside the repo that forms the tap root; empty for repo
  root, represented as the empty string `""`.
- `description` — short human-readable tap description.
- `trust` — either `official` (published by the owner of the tool/service the tap
  represents) or `curated` (reviewed and selected by the Homecrew maintainers).
- `skills` — precomputed skill summaries. Each skill summary has `name`,
  `namespace` (`string | null`), `description`, and `path` (POSIX path relative
  to the tap root).

When Homecrew renders a `crew tap add` command for a known-tap suggestion, it
SHOULD use the shortest equivalent source reference that still resolves through
the normal tap rules: omit a GitHub HTTPS `.git` suffix, and omit `//skills`
when the tap root can be represented by the repo root because Homecrew indexes a
top-level `skills/` directory by default. The registry build MUST reject this
shortcut if the repo root also has a `SKILL.md`, because that would make the
repo-root reference resolve differently from `//skills`. Non-`skills` subpaths
MUST still render with `//<subpath>`.

Example registry sliver:

```json
[
  {
    "name": "supabase",
    "url": "https://github.com/example/supabase-skills.git",
    "subpath": "skills",
    "description": "Supabase database, auth, storage, and edge function workflows.",
    "trust": "curated",
    "skills": [
      {
        "name": "schema-review",
        "namespace": "database",
        "description": "Review SQL migrations and RLS policies for correctness.",
        "path": "database/schema-review"
      },
      {
        "name": "auth-policy-audit",
        "namespace": null,
        "description": "Audit auth flows and access-control assumptions.",
        "path": "auth-policy-audit"
      }
    ]
  }
]
```

When a command searches the known-tap registry, matching is case-insensitive. If
the query matches a tap's `name` or `description`, every skill in that tap is
included in the result set; if it matches only skill metadata, only matching
skills are included.

Known-tap registry data is a hint. Before installing anything from a known tap,
Homecrew still adds/clones the tap and resolves the skill from the cloned tap
contents using the normal tap rules. If the upstream repo changed or disappeared
since the registry was built, the normal tap-add or install error applies.

### 16.3 Tap management

- `crew tap add <url-or-path> [<name>]` registers a tap.
  - `<url-or-path>` is either a git URL (with optional `//<subpath>` tail using the same syntax as §8.2 git refs — e.g. `crew tap add @with-logic/backend//skills`) or a filesystem path. Browser URLs (§8.2) are accepted; `crew tap add https://github.com/acme/skills/tree/main/skills` registers a tap at subpath `skills`.
  - Taps track the default branch and cannot be pinned. A `@<ref>` tail — explicit, or derived from a browser URL — is a `usage_error`, with one exception: a ref of `main` or `master` is taken to name the default branch and is silently dropped, so a pasted `/tree/main/...` link works without editing.
  - If `<name>` is omitted, it is derived: for root git taps, the final URL path component (minus `.git`); for subpath git taps, `<last-repo-segment>-<last-subpath-segment>` (so `@with-logic/backend//skills` → `backend-skills`); for path taps, the basename of the directory.
  - For git taps, the initial clone runs **before** the tap is written to config. If the clone fails (bad URL, typo, network failure, no access), the tap is not added — neither `crew tap list` nor `config.yaml` shows it, and any partially-materialized clone directory is removed.
  - If the named tap already exists with a matching URL/path/subpath, the call is an idempotent no-op (exit 0). If an existing tap of the same name has a different URL/path/subpath, the call is a `usage_error` — the user must pick a different name.
  - If the URL/path matches an existing **auto** tap, `crew tap add` promotes it: `registered` flips to `true`, and the `<name>` argument (if supplied) renames the tap. No re-clone.
  - `--dry-run` runs the same parsing, name validation, and same-name/same-target checks (producing the same `usage_error`s), then reports which outcome would apply — add, no-op, promote, or recursive-discovery upgrade — without cloning, writing `config.yaml`, or rewriting any marker. `--json` output carries `dry_run: true`.
- `crew tap add --recursive <url-or-path> [<name>]` registers or promotes the tap with `discovery: recursive`. Re-running it against an existing registered tap with the same target upgrades that tap to recursive discovery. Promoting an existing auto tap preserves any recursive discovery mode already recorded for that tap; adding `--recursive` during promotion upgrades it at the same time. This is an explicit trust signal for non-standard repository layouts: standard discovery still runs first, and recursive discovery is only the fallback described in §9 step 5.4. There is no command-level downgrade flag. Editing `config.yaml` to remove `discovery` makes live tap resolution use standard discovery, but existing installed markers retain the discovery mode used at install time; `doctor --repair` can therefore reconstruct recursive discovery from those markers until the affected skills are reinstalled or markers are rewritten by a future command.
- Promotion/rename and recursive-discovery marker rewrites follow the retained-root warning rules in §11.1.
- `crew tap <url-or-path> [<name>]` is a shorthand for `crew tap add <url-or-path> [<name>]` when the first positional parses as a git source per §8.2 or as a path. Bare `crew tap` (no positional at all) prints the command's help page (same as `crew help tap`) with exit 0. Any other input — an unknown subcommand, or a word that doesn't parse as a source — is a `usage_error` whose message names the offending input and points at `crew help tap`. When the rejected argument to `crew tap add` is a two-segment tap reference (`acme/skills`), the error's remedy suggests `crew tap add @acme/skills`, since that is almost always what was meant. Other commands that take subcommands (`crew cache`, `crew autoupdate`) behave the same way; `crew agents` lists agents when bare and errors on an unknown subcommand.
- Once a tap is configured, users reference skills inside it by bare name (`python-testing`) or qualified name (`<tap-name>/python-testing`). The subpath, URL, or path is entirely internal — it never appears in skill references.
- `crew tap remove <name>` removes the tap from config and deletes the local clone, unless another configured tap still points at the same repository (§6) — clones are shared per repository, so the bytes go only with the last tap referencing them. Auto taps are also removed automatically when their last associated state entry is uninstalled (see §16.5). With `--dry-run`, the same lookup and default-tap guard run, but nothing is written or deleted; the command reports what would be removed and `--json` carries `dry_run: true`.
  - **Attached-skill guard.** If any `state.json` entry, at any scope, is attributed to the tap (`state.source.tap == <name>`), the bare command is a `usage_error` (exit 4). Removing the tap would leave those entries pointing at a tap that no longer exists. The error lists each attached skill with its scope and names the two ways forward: `crew tap remove --uninstall <name>` (remove the skills, then the tap) and `crew tap remove --force <name>` (drop the tap and keep the skills installed). A tap with no attached entries removes without a prompt, as before.
  - `--uninstall` uninstalls every attached entry, at every scope, through the uninstall algorithm of §7.4, and then removes the tap. Only entries attributed to this tap are removed: a skill of the same name installed from a different tap, or the same skill in a different project root, keeps its install and its state entry. Human output renders the per-skill removal blocks followed by the tap-removed line; `--json` emits `{ name, uninstalled: [<uninstall records>], dry_run }`. Combined with `--dry-run`, both the skill removals and the tap removal are previewed and nothing is written. A per-agent safety abort (`customized`, `untracked_directory`) is reported per skill and leaves the tap in place, exit 1 — the user can retry with `--force`. An aborted agent keeps its ownership in `state.json`, matching the bytes it still owns, so the attached-skill guard continues to see the install rather than letting a later forced retry orphan it.
  - `--force` removes the tap and keeps the attached skills installed. They keep working at their installed version; the command warns and names them. Their state entries survive with a `source.tap` that no longer resolves, and `crew update` reports each as `tap_missing` (§10.1) rather than failing. `crew doctor --repair` reconstructs the tap from markers, which is the way back.
  - `--uninstall` and `--force` together: `--uninstall` wins, because nothing is left to keep.
  - The default-tap guard (§16.2) composes with this one and is evaluated first: `crew tap remove core` still needs `--force` regardless of attached skills.
- `crew tap list` prints each tap's name, kind (`registered` / `auto`), discovery mode when non-standard, source (URL`//subpath` or path), and last-fetched timestamp (for git-kind taps only). `--json` emits the structured shape.
- `crew tap update [<name>...]` fetches upstream for every git-kind tap (or only the named ones) and fast-forwards each tap's working tree. Path-kind taps are skipped silently. Per-tap failures are reported per-row and do not abort the run; exit code is 1 if any tap failed, 0 otherwise. It does **not** touch installed skills — contrast with `crew update`, which refreshes taps and updates installed skills. With `--dry-run`, no fetch happens: each git-kind tap that would be fetched is reported with a `pending` row, path-kind taps are still reported as skipped, and `--json` carries `dry_run: true`.

### 16.4 `crew install <tap-name>`

When the positional argument to `crew install` matches a configured tap name (registered or auto), Homecrew installs every skill the tap currently exposes — the same outcome as if the user had typed the tap's underlying URL/path. State entries are recorded with `source.tap = <tap-name>` and `explicit = true`.

When a positional matches **both** a configured tap name AND an installable skill in one or more other taps, crew prompts the user interactively. Two prompt shapes, depending on how many other taps hold the same-named skill:

**Exactly one other tap** — binary prompt. Tap wins on enter (`Y`).

```
`python-testing` matches both a tap and a skill (from other-tap).
  [Y] install tap `python-testing` (3 skills)
  [n] install skill `other-tap/python-testing`
Choice [Y/n]:
```

**Two or more other taps** — numbered menu. Choice 1 (the tap) is the default; empty input selects it.

```
`python-testing` matches a tap and skills in 2 other taps.
  [1] install tap `python-testing` (3 skills)
  [2] install skill `other-a/python-testing`
  [3] install skill `other-b/python-testing`
Choice [1-3, default 1]:
```

The user can pass `--yes` to skip the prompt (always installs the tap). When stdin is not a TTY (scripts, CI), the prompt is suppressed and crew aborts with a `usage_error` instructing the user to pass `--yes` or to qualify the skill as `<tap>/<name>` — and in the multi-tap case lists every qualified candidate. This avoids silently installing a whole tap when a script just wanted a skill, while still letting the interactive case stay one-keystroke fast.

When a positional matches a tap name but no other tap holds a same-named skill, no prompt — the tap installs silently.

### 16.5 Auto-tap creation and lifecycle

When `crew install` is given a reference that resolves to a source not currently backed by any configured tap (e.g. a brand-new git URL like `crew install @with-logic/skills`), crew:

1. Derives a name with the same algorithm as `crew tap add`.
2. If the derived name is already in use by a tap with a different URL/path/subpath, suffixes the name with `-2`, `-3`, etc. until unique. (Registered-tap-add never silently suffixes — only auto-tap creation does.)
3. Writes a new tap row with `registered: false` and the appropriate `kind`/`url`/`path`/`subpath` fields. If the install used `--recursive`, the auto tap also records `discovery: recursive`.
4. Acquires the source under the new tap name and proceeds with the install.

Auto taps are functionally indistinguishable from registered taps for `crew update`, `crew tap update`, `crew search`, and `crew install <tap-name>` purposes. The only differences are:

- They appear with `kind: auto` in `crew tap list`.
- They are garbage-collected when their last associated state entry goes away, through uninstall or re-attribution to a broader tap (§5.4): the tap row is dropped from `config.yaml` and the local clone is deleted, unless another configured tap still points at the same repository (§6). (Registered taps are not garbage-collected.)
- A user can convert an auto tap to registered by running `crew tap add <url-or-path>` against the same source — this idempotent promotion preserves the existing clone and installed skills.

Because auto-tap names are crew's bookkeeping rather than something the
user chose, re-attributing an entry away from one is not user-visible
state loss: the skill, its bytes, and its install sites are unchanged.

### 16.6 Search and network policy

`crew search <query>` matches `query` (case-insensitive substring) against the `name` and `description` of every skill in every configured git-kind tap (registered or auto). Path-kind taps are searched too if their root is reachable. Output is grouped by tap: a count header, then one section per tap with its matching skills listed below, name column left-aligned, description truncated to fit the terminal width. Namespaced skills render as `<namespace>/<name>` in the name column. Each row is prefixed by `✓` only when local state contains the same skill name from the same tap name and same tap-relative path (installed at user or project scope). A same-name skill installed from another tap or path MUST NOT be marked with `✓`; implementations SHOULD make that distinction visible in human output so users are not told the displayed tap skill is installed when only a conflicting same-name skill is installed elsewhere. `--json` emits a structured `{ tap, hits, known_hits, warnings }` object, where `tap` is the `--tap <name>` filter's tap name and is `null` whenever the flag was not given; each configured-tap hit has fields `{ tap, name, namespace, description, installed, same_name_installed }` where `namespace` is `string | null`, `installed` is `boolean`, and `same_name_installed` is `true` only when another state entry has the same skill name but the displayed tap/path is not installed.

For non-empty `<query>` values, `crew search` also consults the known-tap registry (§16.2.1) without cloning, fetching, or mutating config. Human output lists configured-tap matches first, then presents matching known-but-untapped entries in a separate "Trusted taps you can add" section with a `crew tap add <source-ref> <name>` command for each matching tap, where `<source-ref>` follows the display rule in §16.2.1. These rows are suggestions only: they do not appear in `crew tap list`, are not marked installed, and are not installable by bare skill name until the user adds the tap. If a known tap is already configured by matching name or matching `(url, subpath)`, it is omitted from the known-tap suggestions; tap names and URLs compare case-insensitively, while subpaths compare exactly. JSON output includes suggestions in `known_hits`; each known hit has fields `{ tap, url, subpath, trust, name, namespace, description }`.

For example, if `core` is configured and the bundled registry knows about an
untapped `supabase` tap, `crew search auth` might render:

```text
1 match for "auth"

  core
    auth-check  Check application authentication flows.

Install any of these with `crew install <name>`.

Trusted taps you can add (1 match)

  supabase (curated)
    auth-policy-audit  Audit auth flows and access-control assumptions. (crew install supabase/auth-policy-audit)
    Add tap: crew tap add https://github.com/example/supabase-skills supabase

Add a tap first, then install a suggested skill by qualified name.
```

`crew search` (no query) lists every skill in every configured tap — the exhaustive catalog. It does not list the known-tap registry. Output and JSON shape are identical to the query form; the installed marker appears the same way and `known_hits` is empty.

Invalid directory manifests are omitted from search hits and reported as
warnings naming the tap, source path, `invalid_skill`, and validation reason.
This includes candidates rejected during name-only indexing and during full
metadata loading. Warnings appear on human stderr and in JSON `warnings`,
regardless of query, since invalid metadata cannot be reliably matched.
Healthy siblings remain searchable and validation warnings alone leave the
search exit code at 0. Gist files excluded by §9's file-layout discovery
remain ignored without validation warnings.

If a directory skill's declared name was indexed successfully but its later
full-manifest read fails operationally, search MUST warn once for that failed
skill, naming the tap, indexed skill name, source path, `source_unreachable`,
and OS reason. The warning MUST redact credentials and escape terminal controls
as one safe line. Only that skill is skipped; healthy hits continue, warnings
appear on human stderr and in JSON `warnings` regardless of query, and the
search exits 0. The invalid-manifest warning policy above is unchanged.

Configured-tap source-read warnings MUST append an explicit nonempty
error remedy to the same warning string beside the existing code and
primary message. Undefined, null, and empty hints add no text; generic
default remedies are not substituted. Redact credentials and escape
controls throughout the composed diagnostic (§5.2, §13). Human stderr and
JSON `warnings` contain the same strings; `warnings` remains `string[]`
with the same cardinality, healthy hits, and soft exit behavior. No-hint
warning text remains unchanged.

Git directory discovery also appends the aggregate warning from §9 step 5
once after existing warnings, regardless of query. Only taps actually
searched contribute; candidate hits and exit codes remain unchanged.

**`--tap <name>`.** `crew search --tap <name> [<query>]` scopes the search
(or the no-query catalog) to the single configured tap `<name>`. Only that
tap is walked; every other configured tap is skipped, and known-tap registry
suggestions are omitted because the user asked about one tap they already
have. `<name>` must match a configured tap (registered or auto); anything
else is a `usage_error` that names the value and points at `crew tap list`.
The JSON payload gains a top-level `tap` field: the tap name when `--tap`
was given, `null` otherwise.

**Network policy.** Read-only commands (`crew search`, `crew info`, `crew list`, `crew install <bare-name>` and `<tap>/<skill>` forms, tap re-expansion during `crew update` for unrelated taps) MUST NOT contact the network. They read from local tap clones as-of the last `crew update` / `crew tap update`. A tap that has never been cloned is materialized on demand on first use; if that initial clone fails (offline, bad URL), the command warns on stderr and skips that tap — it does not fail the whole run.

The only commands that actively fetch from upstream are:

- `crew update` (§10.1 step 1). Without args: every configured git-kind tap. With `<selector>...`: only the taps that back the selected entries (after the dependency closure of §10.1 step 2 expands them). Taps hosting only unrelated skills are not touched.
- `crew tap update` — every git-kind tap, or the named subset.
- `crew tap add` — initial clone of the freshly-added git tap.
- `crew install <git-url>` and `crew install <tap-name>` against an out-of-date tap — fetches that tap's URL.

## 17. Implementation latitude

The following are deliberately **not** specified. Implementations may choose freely:

- **Language and runtime.** Any language that can produce single-file native executables for the supported platforms.
- **Argument parser.** Any library or hand-rolled.
- **YAML parser.** Any that handles the subset the Agent Skills spec uses.
- **JSON serialization style.** Indented or compact, as long as output is valid JSON.
- **Git invocation.** Shell out to `git` or use a library; either is fine. The `git` CLI MUST be available on `PATH` at runtime (document this as a requirement).
- **HTTP client.** If any is needed (e.g. for shorthand-URL expansion).
- **File copy implementation.** Direct byte copy, `cp -R`, `fcopyfile`, clonefile — any correct mechanism. Atomicity within a single `crew` invocation is what matters.
- **Content-hash library.** Any SHA-256 implementation.
- **Internal data structures, module layout, test strategy, release tooling, installer (Homebrew tap, curl-pipe-sh, pkg), and binary distribution mechanism.**

### 17.1 Required external dependencies

- `git` on `PATH` at runtime.

  **Deadline.** A `git` command that talks to a remote (cloning a
  repository, fetching into a clone, asking a remote about a ref) and has
  not finished within 600 seconds is stopped and treated like any other
  failure of that command: `source_unreachable` wherever such a failure is
  reported (an unreachable tap is still skipped per §16.6), with a message
  saying git did not finish within the limit. This bounds a remote that accepts a connection and then
  stalls. Git commands that only touch local files have no deadline.
  `CREW_GIT_TIMEOUT_SECONDS` set to a positive number of seconds replaces
  the limit; any other value leaves the default.

  **GitHub authentication.** For HTTPS remotes, check the destination
  after git applies any URL rewrite. If it is HTTPS on `github.com` at
  the default port and neither URL includes userinfo, Homecrew lets git
  use its configured credentials with terminal credential prompts disabled.
  This covers cloning, fetching and remote ref lookups, including the
  `@owner/repo` and `gh:owner/repo` shorthands. If git reports it could
  not prompt for missing GitHub credentials and GitHub CLI (`gh`) is
  available, retry the same operation once. Look for `gh` on PATH first.
  For scheduled macOS updates only, also check `/opt/homebrew/bin/gh`
  and `/usr/local/bin/gh` in that order. Run the resolved executable
  only if it is in a standard Homebrew bin or gh Cellar directory.
  The file and its parent directories must belong to the current user
  or root. Reject group or other write access, except that the macOS
  admin group may write to directories.
  Leave PATH unchanged. Use only `gh auth git-credential`
  as the git credential helper for HTTPS on github.com for that attempt.
  Each git invocation has the deadline above. Never obtain a token in
  Homecrew, change persistent git settings or change the source URL.

  GitHub CLI is optional. Rejected credentials, permission errors, network
  failures and timeouts do not trigger a retry. Preserve the final failure
  and the existing error contract (§13). For missing or rejected GitHub
  HTTPS credentials, identify the authentication problem and offer GitHub
  CLI and SSH guidance in the human error's Next step (§13). Tap refresh
  failures carry explicit remedies as in §10.1, including repeated rows
  for the same repository. Human tap update, update and outdated
  diagnostics show the redacted failure message even without a remedy.
  Append the remedy when present. With `crew tap update --quiet`,
  report each failed tap on stderr with its code, message and any remedy.
  Explicit URL credentials, SSH and other hosts keep their existing git behavior.
  If explicit credentials are incomplete or rejected, explain how to
  correct the URL or rewrite. Configuring Git to use GitHub CLI is optional.
  Search warnings for uncloned taps include the diagnosis and remedy.
  Within a command, share a failed authentication for the same missing
  clone. If a clone exists, check each requested revision locally first.
  A fetch covers the repository, so reuse its authentication failure
  across missing revisions, including after an update or outdated refresh.
  Search still warns for each affected tap.
  When authentication prevents reading a configured tap, still try
  the other taps and namespaces (§8.3). On a final bare-name or
  two-segment miss, keep `invalid_ref`, name the taps that could not
  be searched and explain how to restore access. Requested revisions
  follow the same rule, while a missing revision in the named tap
  keeps its original error.
- `launchctl` on macOS (present on all supported macOS hosts).
- `systemctl` with user-service support on Linux, only for `crew autoupdate`.

### 17.2 Performance expectations

Not strict requirements, but reasonable targets:

- `crew install <single-skill>` from a cached tap: under 500ms on a warm cache.
- `crew list`: under 100ms with a typical state of ~50 skills.
- `crew update` with 50 skills against warm taps: under 30 seconds.

## 18. Conformance

This section defines what it means for an implementation of this specification to be conformant. Conformance is observable from the outside — every criterion below can be checked without reading an implementation's source code.

### 18.1 Conformance

An implementation is either conformant or it is not. Every criterion in §18.3 is mandatory. An implementation that fails any criterion is non-conformant and MUST NOT describe itself as an implementation of this specification.

### 18.2 Criteria structure

Each criterion has:

- **ID.** Stable identifier of the form `C-{AREA}-{NN}`. IDs never change once assigned; deprecated criteria are marked `(obsolete)` but keep their IDs.
- **Assertion.** One or two sentences describing the observable behavior that must hold.
- **Reference.** Section(s) of this spec that the criterion derives from.

Implementations and test suites refer to criteria by ID.

### 18.3 Criteria

#### C-REF: Reference parsing (§8)

| ID | Reference | Assertion |
|---|---|---|
| C-REF-01 | §8.5 | `./skill-dir` is parsed as a path source. |
| C-REF-02 | §8.5 | `/abs/path` is parsed as a path source. |
| C-REF-03 | §8.5 | `~/x` expands `~` to the user home directory and parses as a path source. |
| C-REF-04 | §8.2 | `https://host/owner/repo` is parsed as a git source with no ref and no subpath. |
| C-REF-05 | §8.2 | `https://host/owner/repo.git` is accepted and treated identically to the `.git`-less form. |
| C-REF-06 | §8.2 | `git@host:owner/repo.git` is parsed as a git source. |
| C-REF-07 | §8.2 | `gh:owner/repo` is parsed as a git source and expanded to `https://github.com/owner/repo.git`. |
| C-REF-08 | §8.2 | `gl:owner/repo` expands to `https://gitlab.com/owner/repo.git`. |
| C-REF-09 | §8.2 | `bb:owner/repo` expands to `https://bitbucket.org/owner/repo.git`. |
| C-REF-10 | §8.2 | `gh:owner/repo@v1.2.0` is parsed as a git source with ref `v1.2.0`. |
| C-REF-11 | §8.2 | `gh:owner/repo@a1b2c3d` is parsed as a git source with ref `a1b2c3d`. |
| C-REF-12 | §8.2 | `gh:owner/repo//skills/python` is parsed as a git source with subpath `skills/python`. |
| C-REF-13 | §8.2 | `gh:owner/repo@main//skills/python` is parsed with ref `main` and subpath `skills/python`. |
| C-REF-14 | §8.3 | `python-testing` with no `/` and no `@` is parsed as a tap source with bare name. |
| C-REF-15 | §8.3 | `core/python-testing` is parsed as a tap source qualified to tap `core`. |
| C-REF-16 | §8.3 | `core/python-testing@v1.0` is parsed as a qualified tap source with ref `v1.0`. |
| C-REF-17 | §8.4 | Invalid references (empty string, whitespace-only, unparseable grammar) produce exit code 4 with error name `invalid_ref`. |
| C-REF-18 | §8.2 | `@owner/repo` is parsed as a git source and expanded to `https://github.com/owner/repo.git` (identical handling to `gh:owner/repo`). |
| C-REF-19 | §8.2 | `@owner/repo@v1.0.0` is parsed as a git source with ref `v1.0.0` (leading `@` is the shorthand, infix `@` is the ref separator). |
| C-REF-20 | §8.2 | `@owner/repo//sub/path` is parsed as a git source with subpath `sub/path`. |
| C-REF-21 | §8.4 | Tap-source identifiers are case-insensitive and canonicalized to lowercase before lookup; path sources and git URLs are not case-normalized. |
| C-REF-22 | §8.4 | A tap-source skill identifier may begin with a digit, e.g. `3-statement-model`. |
| C-REF-22a | §8.4 | A git subpath containing a `..` component, starting with `/`, or containing a backslash is `invalid_ref` (exit 4) at every entry point that accepts a git reference — positional install, `--from-git`, `crew tap add`, and `crew info`. |
| C-REF-22b | §8.4 | A git subpath's `.` components and repeated `/` separators are collapsed, so `//./a//b` resolves to `a/b`. |
| C-REF-22c | §8.4 | A subpath that is lexically valid but resolves through a committed symlink — at the named path or any directory above it — is `invalid_ref` (exit 4), and nothing from the symlink's target is installed. |
| C-REF-22d | §8.4 | Containment is re-checked when a stored tap subpath is resolved, not only when a reference is parsed: a `subpath` in `config.yaml` that escapes its clone (via `..` or a symlink) is refused wherever the tap is indexed. Read-only commands that treat an unusable tap as a warning (§16.6) report the containment failure for what it is rather than as an unreachable source. |
| C-REF-23 | §8.2 | `https://github.com/o/r/tree/<ref>/<path>` is parsed as a git source with url `https://github.com/o/r.git`, ref `<ref>`, and subpath `<path>`; `/tree/<ref>` alone yields ref only; `/commit/<sha>` and `/releases/tag/<tag>` yield ref only. |
| C-REF-24 | §8.2 | `https://github.com/o/r/blob/<ref>/<path>/SKILL.md` is parsed with subpath `<path>` (the `SKILL.md` leaf is dropped); a `blob` link to any other file produces `invalid_ref` (exit 4). |
| C-REF-25 | §8.2 | GitLab `/-/tree/`, `/-/blob/`, `/-/commit/`, and `/-/tags/` URLs (including nested groups and self-hosted hosts) are parsed by the same rules as C-REF-23/24. Bitbucket `/commits/` yields ref only; Bitbucket `/src/` strips a trailing `SKILL.md` and otherwise treats the leaf as a directory (it does not reject non-`SKILL.md` files the way C-REF-24 does, because `src/` is used for both). |
| C-REF-26 | §8.2 | A `?query`, `#fragment`, or trailing `/` is dropped from any `http(s)` git URL and a leading `www.` is dropped from the host; an explicit `@<ref>` or `//<subpath>` tail appended to a browser URL overrides the browser-derived value. |
| C-REF-27 | §16.3 | `crew tap add` accepts a browser URL; a derived or explicit ref of `main`/`master` is dropped, any other ref is a `usage_error`. |
| C-REF-28 | §8.2, §13 | A reference echoed back in an error message or `--json` payload has its URL userinfo and credential-bearing query values redacted. Omit fragments from repository shorthands, including those echoed by git. No secret appears on stdout or stderr. |
| C-REF-29 | §8.2 | URL userinfo is preserved in the resolved clone URL (`https://user:token@host/o/r/tree/main/py` keeps its credentials), and is not mistaken for an `@<ref>` delimiter. |
| C-REF-30 | §8.2, §13 | `?query` and `#fragment` text is discarded before grammar parsing, so it cannot supply an `@<ref>` or `//<subpath>`. Reject shorthands combining either suffix with a revision or subpath delimiter in either order. An explicit `@<ref>` may contain `/` (`@feature/foo//python`). An `http(s)` URL too malformed to parse is `invalid_ref` (exit 4). |
| C-REF-31 | §8.2, §8.5 | `github.com/o/r`, `www.github.com/o/r`, `gitlab.com/o/r`, `git.example.com:8443/o/r`, and `github.com/o/r/tree/main/path` are parsed as git sources exactly as their `https://`-prefixed forms would be. |
| C-REF-32 | §8.2, §8.5 | `core/python-testing` remains a tap source; `a.b` and `a.b/c` are not scheme-less hosts and produce `invalid_ref`. |
| C-REF-32a | §8.2 | A scheme-less argument whose first segment is not a bare `<host>[:<port>]` is not a git source: `github.com@evil.example/o/r`, `github.com:443@evil.example/o/r`, and `github.com:abc/o/r` all produce `invalid_ref` (exit 4) and MUST NOT clone from the trailing host or surface a native URL-parsing error. |
| C-REF-32b | §8.2 | A scheme-less argument whose port is outside 1–65535 (`github.com:99999/o/r`, `github.com:0/o/r`) produces `invalid_ref` (exit 4), not a native URL-parsing error. A port inside the range still parses as a git source. |
| C-REF-32c | §8.2 / §13 | A malformed scheme-less argument carrying a credential in a query (`github.com?token=<secret>/o/r`) is echoed back redacted in both the human message and the JSON `details`. |
| C-REF-34 | §8.2 | For a slash-free ref, `<git-url>//<subpath>@<ref>` parses identically to `<git-url>@<ref>//<subpath>` for every git-shaped form (https, ssh, `gh:`/`gl:`/`bb:`, `@owner/repo`, `file://`); the ref is the text after the last `@` in the subpath's final segment, and an `@` in an earlier segment is part of the path. |
| C-REF-35 | §8.2 | A ref spelled before the subpath suppresses the trailing scan, so a final path segment containing a literal `@` is preserved: `gh:o/r@main//skills/foo@bar` resolves to ref `main` and subpath `skills/foo@bar`. |
| C-REF-36 | §8.2, §8.4 | The ref-last form takes `trailing-ref`, which excludes `/`, so the two positions are not interchangeable for a slash-containing ref: `gh:o/r//skills@feature/foo` is subpath `skills@feature/foo` with NO ref (a legal subpath, not an error), while the ref-first `gh:o/r@feature/foo//skills` is ref `feature/foo` + subpath `skills`. Ref-first is the documented spelling for a slash-containing ref. |

#### C-SPEC: Skill spec validation (§9 step 4)

| ID | Reference | Assertion |
|---|---|---|
| C-SPEC-01 | §9 | A skill directory without `SKILL.md` fails validation with `invalid_skill`. |
| C-SPEC-02 | §9 | `SKILL.md` with unparseable YAML frontmatter fails validation with `invalid_skill`. |
| C-SPEC-03 | §9 | Missing `name` field in frontmatter fails validation. |
| C-SPEC-04 | §9 | Missing or empty `description` field fails validation. |
| C-SPEC-05 | §9 | `name` containing uppercase letters fails validation. |
| C-SPEC-06 | §9 | `name` starting or ending with `-` fails validation. |
| C-SPEC-07 | §9 | `name` containing `--` (consecutive hyphens) fails validation. |
| C-SPEC-08 | §9 | `name` longer than 64 characters fails validation. |
| C-SPEC-09 | §9 | `description` longer than 1024 characters fails validation. |
| C-SPEC-10 | §9 | The skill's source directory name need not match `name`. A skill with `name: foo` in a directory `foo-source/` is valid. |
| C-SPEC-11 | §9 | `compatibility`, if present and longer than 500 characters, fails validation. |
| C-SPEC-12 | §9 | Validation errors name the offending field in the human-readable message. |
| C-SPEC-13 | §9 | No file is written to any agent when validation fails. |
| C-SPEC-14 | §9 | A skill whose `name` begins with a digit passes validation if the rest of the name is otherwise valid. |
| C-SPEC-15 | §9 | A symbolic-link `SKILL.md` is rejected with `invalid_skill` before full or name-only metadata loading; no files are installed into an agent. Absolute, relative, and internal links are all rejected. |

#### C-INST: Install (§9)

| ID | Reference | Assertion |
|---|---|---|
| C-INST-01 | §9 | `crew install ./local-skill` installs from a local path into every detected agent. |
| C-INST-02 | §9 | `crew install gh:owner/repo` installs from a GitHub URL with no prior `crew tap add`. |
| C-INST-02b | §5.3 | `crew install --from-git <value>` installs from `<value>` parsed as a git source. A bare `owner/repo` value resolves to `https://github.com/owner/repo.git`, including when it carries an `@<ref>` and/or `//<subpath>` tail. A value that does not parse as a git source is `invalid_ref`, exit 4. Combining `--from-git` with positional references installs both. `--from-git` on any command other than `install` is `usage_error`. |
| C-INST-03 | §9, §7.3 | After install, `SKILL.md` and every other file in the source appear under `{base}/<name>/`, preserving relative paths. |
| C-INST-04 | §7.5 | A `.crew.json` marker is written into the installed skill directory with the fields listed in §7.5. |
| C-INST-05 | §9 | `crew install gh:owner/repo//sub/path` installs only the skill at that subpath. |
| C-INST-05b | §8.2, §9 step 3 | `crew install <url>@<tag>` installs the bytes as of the tag's commit, not the default branch's, and records that commit as `resolved_sha`. The same holds for `@<sha>` and for a tap-source `<tap>/<skill>@<tag>`. |
| C-INST-05c | §9 step 3 | A reference whose `@<ref>` does not exist in the repo fails with `ref_not_found`, exit 5. |
| C-INST-05d | §9 step 3 | Installing at a ref leaves the tap's shared clone on its previous revision and leaves no scratch directories behind. |
| C-INST-05e | §9 step 3 | Reference resolution reads the requested commit: `crew install <tap>/<skill>@<ref>` and `crew info <tap>/<skill>@<ref>` succeed for a skill present at that commit even when it has been deleted at the default branch. |
| C-INST-05f | §9 step 3, §9 step 6 | A dependency resolved as a sibling of a skill installed at `@<ref>` is read from that same commit, and its state entry records that ref. |
| C-INST-05g | §9 step 3 | A reference whose resolved location is reached through a symlink is rejected; content outside the requested commit is never read or installed. |
| C-INST-05h | §9 step 3, §13 | A subpath absent at an otherwise-readable commit is `no_skills_found`; a commit that cannot be materialized at all (unreadable object or repository, unwritable scratch location) is `source_unreachable`. |
| C-GIST-01 | §9 steps 5, 8 | A gist installs every valid top-level file with exact original bytes as SKILL.md and original marker/state paths; unrelated and invalid files are ignored. |
| C-GIST-02 | §9 step 5 | Filename and extension do not affect gist eligibility, including SKILL.md, skills, and .crew.json; directories and symlinks are ignored; empty valid sets produce no_skills_found and duplicate names conflicting_dependencies. |
| C-GIST-03 | §9.1, §16.6 | Gist taps support search, info, qualified install, previews, and existing ref pinning. |
| C-GIST-04 | §10.1 | Gist updates reread tracked files, add whole-tap children, and report source_gone for deleted files while preserving installed copies. |
| C-GIST-05 | §9 step 6 | Bare gist dependencies use the parent's captured SHA and ref, even if another root advances the shared clone. |
| C-INST-06 | §9 | `crew install gh:owner/repo` pointed at a repo with a root `SKILL.md` installs one skill. |
| C-INST-07 | §9 step 5 | `crew install gh:owner/repo` pointed at a repo with no root `SKILL.md` but skill subdirectories installs every valid child one level deep. |
| C-INST-08 | §9 step 5 | Nested skills more than one level deep are NOT installed by directory expansion. |
| C-INST-08b | §9 step 5 | `crew install gh:owner/repo` pointed at a repo with no root `SKILL.md` but a `skills/` directory containing skill subdirectories installs every valid child of `skills/`. The source root itself is not walked. |
| C-INST-08c | §9 step 5 | `crew install --recursive gh:owner/repo` pointed at a trusted repo whose standard layouts expose no skill candidates finds valid nested skills up to the bounded recursive depth and records their tap-relative paths. Without `--recursive`, the same source produces `no_skills_found`. |
| C-INST-09 | §9 | A directory source that expands to zero valid skills produces error `no_skills_found`, exit 4. |
| C-INST-10 | §9 | `resolved_sha` in state and in the marker is always a 40-character hex commit SHA for git and tap sources. |
| C-INST-11 | §9 | Installing an already-installed skill at the same SHA prints "already installed" and exits 0. |
| C-INST-12 | §5.4 | Installing an already-installed skill from the same source at a different ref performs an update. |
| C-INST-13 | §5.4 | Installing a skill with the same `name` from a different source produces `name_conflict`, exit 4, without `--force`. |
| C-INST-13a | §5.4 | Installing a repo subpath (`<url>//skills/foo`) and then the whole repo (`<url>`) does NOT produce `name_conflict`: both reach the same canonical location, so `foo` is reported as already installed. |
| C-INST-13b | §5.4, §16.5 | In that case the entry is re-attributed to the broader tap — `state.source` and the markers name it — and the emptied auto tap is garbage-collected; its clone is deleted only when no remaining configured tap references that repository. |
| C-INST-13c | §5.4 | An entry attributed to a **registered** tap is not re-attributed; the install reports it as already installed and leaves `state.source` alone. |
| C-INST-13d | §5.4 | Canonical URL comparison ignores a trailing `.git`, a trailing `/`, and host casing, so those spellings of one repo are the same source. |
| C-INST-13e | §10.1.1, §5.4 | Tap re-expansion does not "add" a child that is already installed at the same scope from the same canonical location through another tap. |
| C-INST-13f | §5.4, §16.5 | A re-attribution in one project rewrites only that project's marker; a sibling project's install of the same skill is left alone. |
| C-INST-13g | §5.4, §11.1 | Re-attribution writes the destination tap's discovery mode into the marker rather than inheriting the old tap's, so a marker-only rebuild lands on the destination. |
| C-INST-13h | §5.4, §10.1.1 | An entry subscribed to a whole tap is NOT re-attributed onto a tap rooted strictly deeper in the same source, which would lose the sibling subscription. |
| C-INST-13i | §5.4 | Canonical URL comparison folds host case only. Userinfo and the path are compared as written, so `ssh://Alice@host/a/B` and `ssh://alice@host/a/b` are different sources. |
| C-INST-13j | §5.4 | Path taps use the same rule with the directory in place of the repo: installing `/src/skills/foo` and then `/src` reaches one canonical location, so the second install is a duplicate, not a `name_conflict`. |
| C-INST-13k | §10.1.1, §5.4 | When two tap rows cover one source, a child installed while re-expanding the first is not installed again by the second in the same run. |
| C-INST-14 | §5.4 | `--force` on a `name_conflict` is NOT honored (the spec forbids `--force` overriding name conflicts). |
| C-INST-15 | §9 | `--dry-run` on install produces a summary of what would happen and writes no files. |
| C-INST-15a | §5.2, §9 step 8 | `crew install --dry-run` leaves `store/` unchanged for git and path sources, including dependencies and a run that fails partway: no entry is added and existing entries are byte-identical before and after. |
| C-INST-16 | §9 | `--agent <skill>` restricts the operation to the named agent(s). |
| C-INST-17 | §9 | `--scope project` writes to the agent's project-scope path instead of the user-scope path. |
| C-INST-18 | §11.1 | A project-scope install records `project_root` in the state entry equal to the user's working directory at install time. User-scope installs do NOT have a `project_root`. |
| C-INST-19 | §9 | `state.json` may contain multiple project-scope entries for the same skill name, each with a different `project_root` — they're independent installs, not duplicates. |
| C-INST-20 | §9 step 9 | A validation failure on any skill is recorded as a failed skill; the run continues through the remaining skills. It does not abort the command. |
| C-INST-21 | §9 step 9 | Exit codes: `0` if every attempted skill succeeded; `1` if some succeeded and some failed; `4` with error `invalid_skill` if zero succeeded and ≥1 failed validation; `1` if zero succeeded and all failures were operational (non-validation). |
| C-INST-21a | §9 step 9 | Two directly-named roots where one succeeds in ≥1 agent and the other fails in every selected agent: the run exits 1 and both roots appear in the output. |
| C-INST-22 | §9 step 9 | Every attempted skill appears in the human output with a per-skill success/failure line. `--json` includes a `results` array with the same per-skill outcomes. |
| C-INST-23 | §9 step 8 | A staging or store publication failure releases only that attempt's private staging directory. If cleanup also fails, the original failure retains its name, exit code, details, and remedy, and reports the retained staging path and cleanup error with §5.2 escaping/redaction. Source paths, peer staging directories, reused entries, and published canonical bytes remain unchanged. |
| C-INST-24 | §5.2, §9 | Human `crew install` output escapes C0, DEL, and C1 control characters as `\xNN` in every echoed filesystem path — the project directory shown for a project-scope install and each per-agent install path, for both fresh and already-installed skills — so a crafted directory name cannot forge or reposition terminal output. `--json` values are unchanged. |
| C-INST-25 | §5.2, §9 step 11 | `crew install --quiet` that exits non-zero reports on stderr each skill that failed validation (its path, error code, and message) and each agent a skill could not be installed into (skill, agent, error code, and message), and prints no human output on stdout (`--quiet --json` still prints its JSON). A quiet install in which nothing failed adds no such line, and without `--quiet` stderr carries none. |
| C-INST-26 | §17.1, §13 | A `git` command that talks to a remote (clone, fetch, or asking a remote about a ref) and is still running at the deadline (600 seconds, or `CREW_GIT_TIMEOUT_SECONDS` seconds when that is a positive number) is stopped. `crew install` of a git source whose clone stalls past the deadline fails with `source_unreachable`, exit 5, with a message saying git did not finish within the limit, and installs nothing. |
| C-INST-27 | §17.1 | An eligible GitHub HTTPS clone, fetch or remote lookup first uses git without terminal credential prompts. Only missing credentials with `gh` available trigger one retry using only the GitHub CLI helper, without changing Git settings or source identity. |
| C-INST-28 | §17.1 | Determine the HTTPS destination after git URL rewrites. Explicit credentials, SSH, other hosts, nondefault GitHub ports and unrelated failures get no fallback. |
| C-INST-29 | §17.1, §13 | Missing and rejected GitHub HTTPS credentials have distinct diagnostics with GitHub CLI and SSH guidance, including incomplete or rejected explicit credentials. Keep the final failure and redact secrets. |
| C-INST-30 | §9.2, §17.1 | Under `--latest`, lines naming the same repository and ref share the lookup and any retry within one command. |
| C-INST-31 | §16.3, §16.6, §17.1 | Tap refresh failures and search warnings retain authentication guidance for each affected tap. Human refresh output shows the redacted error even when no remedy is available. |
| C-INST-32 | §8.3, §17.1 | Within one command, share authentication failures for a missing clone or a failed fetch of the same repository, checking each revision locally first. An inaccessible tap does not hide a healthy match, and a final bare-name or two-segment miss reports the access problem. |

#### C-NS: Namespaces (§8.3, §9 step 5)

| ID | Reference | Assertion |
|---|---|---|
| C-NS-01 | §9 step 5 | A directory under `skills/` containing child directories with `SKILL.md` (and no root `SKILL.md` of its own) is treated as a namespace; each child is installed as a skill. |
| C-NS-02 | §9 step 5 | `crew install <namespace>` installs every skill in the namespace when that namespace name exists in exactly one configured tap. |
| C-NS-03 | §8.3 | `crew install <tap>/<namespace>/<skill>` installs that specific skill unambiguously. |
| C-NS-04 | §8.3 | `crew install <namespace>/<skill>` installs the skill when the namespace exists in exactly one configured tap; 2-segment refs are tap-first. |
| C-NS-05 | §8.3 | A bare name matching both a skill and a namespace (or a tap, or multiple namespaces) triggers an interactive menu on a TTY; otherwise aborts with `ambiguous_reference`. |
| C-NS-06 | §8.3 | `--tap` forces tap-install interpretation of every bare-name positional; errors if the name is not a configured tap. |
| C-NS-07 | §8.3 | `--bundle` forces namespace-install interpretation of every bare-name positional; errors if the name is not a namespace in exactly one tap. |
| C-NS-08 | §8.3 | `--skill` forces single-skill interpretation of every bare-name positional; errors if the name is only a namespace. |
| C-NS-09 | §13 | `ambiguous_reference` output names every candidate and includes a copy-pasteable install command for each. |
| C-NS-10 | §9 step 5 | Namespace nesting deeper than one level is ignored. |

#### C-DEP: Dependencies (§9 step 6)

| ID | Reference | Assertion |
|---|---|---|
| C-DEP-01 | §9 step 6 | A skill with `dependencies` has each dependency installed before itself, including when the dependency's reference tail differs from the `name` its `SKILL.md` declares. |
| C-DEP-02 | §9 step 6 | A bare-name dependency resolves first to a sibling at the same source and ref when present. |
| C-DEP-03 | §9 step 6 | A bare-name dependency whose parent came from a tap falls back to that tap before searching other taps. |
| C-DEP-04 | §9 step 6 | A bare-name dependency unambiguously present in only one configured tap resolves to that tap. |
| C-DEP-05 | §9 step 6 | A bare-name dependency present in multiple taps, with no closer match, produces `ambiguous_dependency`. |
| C-DEP-06 | §9 step 6 | A fully qualified dependency (`tap/name`, `gh:...`, URL) bypasses bare-name precedence. |
| C-DEP-07 | §9 step 6 | Two skills in a transitive install set with the same `name` but different source paths or resolved SHAs produce `conflicting_dependencies`. |
| C-DEP-08 | §9 step 6 | A dependency cycle terminates normally (each skill appears in the install set at most once). |
| C-DEP-09 | §9 step 6 | A dependency that cannot be resolved causes the root install to fail; other root skills in the same command are not blocked. |

#### C-SAFE: Safety checks (§7.3, §13)

| ID | Reference | Assertion |
|---|---|---|
| C-SAFE-01 | §7.3 4d | A destination directory with no `.crew.json` marker produces `untracked_directory`, exit 6, and no files are modified. |
| C-SAFE-02 | §7.3 4b | A destination with a valid marker whose recomputed content hash differs produces `customized`, exit 6, and no files are modified. |
| C-SAFE-03 | §7.3 4b | A destination with a valid marker whose recomputed content hash matches is silently overwritten. |
| C-SAFE-04 | §7.3 4c | A destination with a marker whose `name` does not match the skill being installed produces `inconsistent_marker`, exit 6. |
| C-SAFE-05 | §13 | `--force` on `customized` succeeds and overwrites the customized directory. |
| C-SAFE-06 | §13 | `--force` on `untracked_directory` succeeds and overwrites. |
| C-SAFE-07 | §13 | `--force` does NOT override `invalid_skill`, `conflicting_dependencies`, or `name_conflict`. |

#### C-HASH: Content hashing (§12.1)

| ID | Reference | Assertion |
|---|---|---|
| C-HASH-01 | §12.1 | The hash of an empty directory is the SHA-256 of the empty byte string, prefixed `sha256:`. |
| C-HASH-02 | §12.1 | The hash is invariant across directory iteration order (same files, same relative paths → same hash). |
| C-HASH-03 | §12.1 | The hash ignores `.crew.json` at the directory root. |
| C-HASH-04 | §12.1 | `chmod +x` on a file inside the skill does NOT change the hash. |
| C-HASH-05 | §12.1 | Touching a file (changing mtime without changing contents) does NOT change the hash. |
| C-HASH-06 | §12.1 | Renaming a file within the skill DOES change the hash. |
| C-HASH-07 | §12.1 | A file containing bytes `0x00` hashes correctly (no null-termination bug). |
| C-HASH-08 | §12.1 | Relative paths in the hash use `/` as separator regardless of platform. |
| C-HASH-09 | §12.1 | Two implementations produce the same hash on the same directory, byte-for-byte. |

#### C-UPD: Update (§10.1)

| ID | Reference | Assertion |
|---|---|---|
| C-UPD-01 | §10.1 | `crew update` with no args re-resolves every unpinned skill's ref and reinstalls if the SHA moved. |
| C-UPD-02 | §10.1 | A skill whose `resolved_sha` equals the newly resolved SHA is reported as up-to-date and NOT re-copied. |
| C-UPD-03 | §10.1 | A skill pinned to an exact SHA is skipped by `crew update` without `--force`. |
| C-UPD-04 | §10.1 | A skill pinned to a tag: if the tag has not moved, reports up-to-date; if moved, skipped without `--force`. |
| C-UPD-04b | §10.1 step 3b | `crew update --force` on a skill pinned to a tag that moved installs the tag's new commit's content. |
| C-UPD-04c | §10.1 step 3c | A skill installed from `@<branch>` is updated from that branch, not from the tap's default branch. |
| C-UPD-04d | §9 step 3, §10.1 | A skill pinned to a tag deleted upstream fails with `ref_not_found` (exit 1 for the run) rather than reporting up-to-date, and its installed bytes and state entry are preserved. |
| C-UPD-05 | §10.1 | `crew update <skill>` restricts processing to the named skill(s). |
| C-UPD-06 | §10.1 | A network failure on one skill does NOT stop processing of others. |
| C-UPD-07 | §10.1 | A customized install on one skill does NOT stop processing of others. |
| C-UPD-08 | §10.1 | The summary at end of `crew update` lists successes, skips (with reason), and failures. |
| C-UPD-09 | §10.1 | `crew update` exits 0 when every skill was either up-to-date, updated, or cleanly skipped (customized / pinned). |
| C-UPD-10 | §10.1 | `crew update` exits 1 when any skill had a hard failure (network, fetch, validation). |
| C-UPD-11 | §10.1 | When an installed skill's upstream source resolves but the skill's directory or tap entry no longer exists, `crew update` reports `source_gone` for that skill and leaves the local install, marker, and state entry untouched. |
| C-UPD-12 | §10.1 | An update run whose only abnormalities are `source_gone` exits 0. |
| C-UPD-12b | §10.1 | When an installed skill's tap is no longer in `config.yaml`, `crew update` reports `tap_missing` for that skill, leaves the local install, marker, and state entry untouched, and exits 0 when that is the run's only abnormality. Other skills in the same run still update. |
| C-UPD-13 | §10.1 | `crew update` never deletes a agent's installed skill directory, its marker, or its state entry as a consequence of upstream changes. Removal is only ever performed by `crew uninstall`. |
| C-UPD-14 | §16.5 | `crew install <git-url>` against a source with no matching configured tap creates an auto tap (`registered: false`) in `config.yaml`. Every resulting state entry's `source.tap` names that tap. |
| C-UPD-15 | §10.1.1 | `crew update` re-walks every tap group where any member has `tracks_tap: true` and installs any child skill added to the tap upstream since the last update. Groups with no whole-tap members are NOT re-expanded (`crew install <tap>/<skill>` or `crew install <bare-name>` doesn't subscribe the user to the tap's siblings). |
| C-UPD-16 | §10.1.1 | A child skill removed from a tap upstream produces `source_gone` for that skill and leaves the local install, marker, and state entry untouched. |
| C-UPD-16b | §10.1.1 | A whole-tap install at an explicit `@<ref>` is re-expanded against that ref: a child added to the tap's default branch but absent at the ref is NOT installed, and a child present at the ref is installed carrying that ref and the group's `pinned` value. |
| C-UPD-16c | §10.1, §13 | A `crew update` run in which any skill failed for a reason outside the soft set (`source_gone` / `no_skills_found` / `invalid_ref`) exits 1. A failure crew cannot classify MUST NOT be reported as a `failed` row on a run that exits 0. |
| C-UPD-17 | §16.5 | An auto tap whose last associated state entry is uninstalled is garbage-collected: removed from `config.yaml`; its clone is deleted only when no remaining configured tap references that repository. Registered taps are NOT garbage-collected by uninstall. |
| C-UPD-18 | §10.1.1 | `crew update --dry-run` fetches taps — the one thing it does change — then reports pending per-skill updates as `would_update` and pending tap additions as `would_add` without staging, installing, or writing `state.json`. Installed files, markers, store entries, and state are byte-identical before and after; `--json` carries `dry_run: true`. |
| C-UPD-18a | §10.1.1, §14 | `crew update --dry-run` against a home with no `state.json` leaves it absent: the state lock is never acquired, so neither the state file nor its lock is created. |
| C-UPD-18b | §10.1.1 | `--force --dry-run` previews a pinned skill whose upstream moved as `would_update` (rather than `skipped`) and still writes nothing. |
| C-UPD-18c | §10.1.1, §9 step 4 | A newly-discovered directory-tap candidate whose frontmatter fails spec validation, including name-only indexing, is reported with `invalid_skill` and is not installed, identically in real and `--dry-run` runs; the run exits 1 while healthy children continue. A candidate without a valid declared name uses the tap as its error-row subject and names its source path and reason without inventing a skill name. A tracked rejected source path remains present for normal per-skill validation rather than becoming `source_gone`; its previous install and state are preserved. |
| C-UPD-18d | §10.1.1, §14 | `crew update` holds a per-repository clone lock spanning refresh through source read, in both real and `--dry-run` runs, so a concurrent run cannot change the clone's checked-out commit between SHA resolution and byte read. A run blocked past the timeout exits `state_locked`. |
| C-UPD-18e | §10.1.1 | A newly-discovered child that fails validation is named in human output along with its error code and message, and is counted as a failure in the run totals. |
| C-UPD-18f | §10.1.1 | `crew outdated [<selector>...]` behaves as `crew update --dry-run`: identical `--json` payload (`dry_run: true`, `would_update` / `would_add` kinds), identical exit code, and the same write boundary — tap clones refresh, while installed skills, markers, store entries, and `state.json` are unchanged. Human output lists only rows that would change and prints a single "up to date" line when none would. |
| C-UPD-18g | §10.1.1, §14 | `crew outdated` against a home with no `state.json` leaves it absent, and never acquires the state lock. |
| C-UPD-18h | §10.1.1 | When a tap refresh or re-expansion fails, `crew outdated` reports the results as possibly stale rather than printing an unqualified "up to date", even if every locally-known row is up to date. |
| C-UPD-19 | §10.1 | `crew update` with no args fetches every configured tap (`git fetch` + fast-forward) before walking per-skill updates, so `crew search` reflects upstream changes without requiring the user to reinstall from the tap first. |
| C-UPD-23 | §10.1 / §16.6 | `crew update <selector>...` restricts fetching to taps that back the selected entries (and any taps reached via the dependency closure of step 2). Taps hosting only unrelated skills are NOT fetched. |
| C-UPD-24 | §10.1 | `crew update <selector>...` includes each selected entry's transitive dependency closure (as determined by `required_by` in state) in the update set. Entries pulled in that way are reported alongside the selected entries, marked as transitively required in `--json` output. |
| C-UPD-25 | §10.1 | `crew update <tap>/<skill>` accepts a tap-qualified selector for an installed skill and updates the matching state entry. |
| C-UPD-26 | §10.1 | `crew update <tap>` selects every installed entry attributed to that tap, fetches the tap, and (for whole-tap installs) re-expands it so newly added upstream skills are installed alongside the updates. |
| C-UPD-27 | §10.1 | `crew update <tap>/<namespace>` and a bare `<namespace>` unique across taps select only the installed entries under `skills/<namespace>/`; sibling entries in other namespaces are left untouched. |
| C-UPD-28 | §10.1 | An installed skill name wins over a same-named tap or namespace; a bare namespace with installed entries in more than one tap, or a word that is both a tap and a namespace elsewhere, is `ambiguous_reference` naming each qualified form. |
| C-UPD-29 | §10.1 | `crew update <tap>` for a configured tap with no installed entries fetches the tap, reports that nothing is installed from it, and exits 0. |
| C-UPD-30 | §10.1 | A selector matching no installed skill, tap, or namespace is `unknown_skill` and the message says so; `--json` carries `selectors` with each argument's resolved `kind`. |
| C-UPD-31 | §10.1 | Selecting an installed skill never re-expands or fetches an unrelated tap whose name equals that skill's name. |
| C-UPD-32 | §10.1 | A selector's resolved kind is fixed at resolution: a tap selector still selects every member after re-expansion installs a new child whose declared name equals the tap's name. |
| C-UPD-33 | §10.1 | A selector stays bound to the entries it resolved to by full identity: a same-named skill installed from another tap, or at another scope, that appears during the run is neither updated nor used to re-expand its group. |
| C-UPD-34 | §10.1.1 | One tap installed as a whole at both user and project scope re-expands both groups: a newly added sibling is installed into each. |
| C-UPD-35 | §10.1 | A tap named as a selector whose refresh fails is a hard failure (exit 1), even with nothing installed from it; an unnamed configured tap whose refresh fails remains a warning and the run exits 0. |
| C-UPD-36 | §10.1, §10.1.1 | A namespace selector bounds re-expansion additions to that namespace: a child added upstream under a different namespace of the same tap is not installed. Naming the tap installs both. |
| C-UPD-37 | §10.1, §11.1 | A selected entry whose skill moved to a different tap-relative path upstream is still updated in the same run that records the move: entry identity excludes the source path, so re-expansion rewriting it does not drop the entry from the selection. |
| C-UPD-38 | §10.1.1 | A new tap child whose target installation fails produces a per-child `tap_error` naming failed targets and reasons, exits 1, and is absent from state until every applicable target group succeeds. Remaining target groups, other children, and existing entries still process; the next non-dry-run update that re-expands the affected tap group retries the child. Replacements observed as still owned by the attempt are rolled back to their prior bytes, markers, and symlinks, and owned new copies are removed; targets detected as changed, removed, unreadable, or carrying a non-regular marker are preserved with lost ownership and any retained recovery path reported. Failed publication may restore a prior copy into an absent destination; completed publication later removed stays absent. Restoration failures report the problem and any retained recovery path. |
| C-UPD-39 | §10.1 | For an existing skill update containing failed or safety-skipped targets, human output names each affected target. Its aggregate skill row is `partially updated` when any target installed or was already current; otherwise it is `failed` if any target failed, or `skipped`. Totals distinguish partial from full success while counting hard failures. JSON, state/retry behavior, and exit codes are unchanged. |
| C-UPD-40 | §10.1.1 | If rollback-directory cleanup fails after a new tap child is successfully added, the child remains installed and recorded in state, and cleanup failure alone does not make the run fail. Human output displays the cleanup warning and leftover path; JSON includes the diagnostic in an optional `warnings` array on the successful `added` row. When cleanup succeeds, that row omits `warnings`. |
| C-UPD-41 | §10.1, §10.1.1 | Normal human output for an existing-entry `failed` outcome in `crew update` and `crew outdated` shows its error code and primary message, including retained recovery paths already present. The whole diagnostic redacts credentials and escapes controls. Ordinary `failed` and group/child `tap_error` primary diagnostic messages also redact credentials and escape controls in JSON, with each message formatted before adjacent display labels or remedies. JSON error codes and raw identity fields, state/retry behavior, and exit codes remain unchanged. |
| C-UPD-44 | §10.1 | After a local path skill root passes its availability check, a qualifying source hash/load lookup failure reports `source_gone` only when a fresh check finds that same root missing, non-directory, or a looping link. Normal and preview runs preserve the affected install, marker, and logical state entry, continue healthy selected entries, and exit 0 when this is the only abnormality. Previews leave installed/store/state bytes unchanged. Missing or invalid manifests in a still-resolvable directory, original permission failures, parser/validation errors, and other operational failures remain hard even if the root disappears later. |
| C-UPD-45 | §10.1, §10.1.1, §11.1 | A moved skill with no applicable recorded agent targets (empty, unknown-only, or unsupported scope) reports a soft `skipped` outcome after source validation in real and preview runs, without staging or changing installed copies, markers, or its complete state entry. Other selected entries still process, and restoring an applicable recorded target permits retry. Any existing-entry update with zero completed targets, including all safety skips, preserves its complete state entry and remains retryable; per-target diagnostics, soft safety skips, successful partial updates, and hard-failure retry semantics are preserved. |
| C-UPD-46 | §10.1, §10.1.1, §13 | Human `source_gone` rows and update summaries describe source absence without assuming remote/upstream removal, for both Git and local path sources; rows say that the installed copy is kept. Update, update preview, and outdated preserve the existing JSON shape/kind, soft exit code, install/marker/state preservation, and quiet suppression. |
| C-UPD-42 | §5.2, §10.1, §10.1.1 | On a hard-failed run, human `--quiet` update (including dry run) and outdated suppress summaries while sending ordinary failed entries, failed targets, tap re-expansion errors, and explicitly selected tap refresh failures to stderr with affected subjects, error codes, full primary messages, and retained recovery paths. Diagnostics redact credentials and escape controls. Successful and soft-only quiet runs stay silent except for §9 step 5’s aggregate Git discovery warning; a hard-failed run may include existing soft `tap_error` diagnostics without reclassification. Normal human output, JSON shapes and identity fields, isolation, exit codes, state, and retries remain unchanged; primary JSON diagnostic messages follow C-UPD-41. |
| C-UPD-43 | §10.1.1 | Every project-scope tap re-expansion result carries its originating recorded `project_root`; user-scope results omit the field. Real update, preview, and outdated preserve identity for additions, successful-addition warnings, validation and rejected-location errors, conflicting names, vanished sources, and group failures. Human addition summaries remain separate by tap/scope/project root, and project warnings and errors identify the location, including quiet errors, with safe path formatting. Source/state/marker identity, classification, retries, and exit codes are unchanged. |
| C-UPD-47 | §5.2, §10.1, §10.1.1, §13 | Ordinary `failed` and group/child `tap_error` results preserve an originating explicit nonempty remedy as optional `error.remedy`, safely rendered beside the existing diagnostic in normal/quiet update, update preview, and outdated, and safely exposed in JSON. Undefined/null/empty hints omit the field and added text without generic defaults. Code, primary message content subject to C-UPD-41 diagnostic formatting, raw identity and project location, no-hint shapes/text, classification, quiet policy, state, retries, and exit behavior remain unchanged. |
| C-UPD-20 | §10.1 | A tap whose fetch fails (network error, URL 404, etc.) produces a per-tap warning in the update summary but does NOT abort the run; other taps and per-skill updates continue to be processed. |
| C-UPD-21 | §11.1 | `crew update` for a project-scope entry reinstalls at the entry's recorded `project_root`, NOT the user's current working directory. This holds whether update is run by the user from any shell, or by the autoupdate background scheduler from its scheduler-assigned cwd. |
| C-UPD-22 | §11.1 | A project-scope entry whose `project_root` no longer exists on disk is reported as `missing_project_root` and SKIPPED on update — the local install is preserved and no files are written. |

#### C-INFO: Info (§9.1)

| ID | Reference | Assertion |
|---|---|---|
| C-INFO-01 | §9.1 | `crew info <tap>/<skill>` resolves the argument against installed state first; if matching state entries exist, it renders the installed view rather than walking the tap source. |
| C-INFO-02 | §9.1 | `crew info <installed-skill>` renders the source with the §5.1 label rule, and for an auto tap also shows that tap's name so the user can act on it. `--json` carries the rendered label as `source_label`. |

#### C-UNINST: Uninstall (§7.4)

| ID | Reference | Assertion |
|---|---|---|
| C-UNINST-01 | §7.4 | `crew uninstall <selector>` removes the skill directory from every agent the skill was installed in. |
| C-UNINST-02 | §7.4 | Uninstall updates `state.json` to no longer list the skill. |
| C-UNINST-03 | §7.4 | Uninstall does not touch sibling skill directories in the same agent. |
| C-UNINST-04 | §7.4 | `crew uninstall` on a skill that is not installed produces `not_installed_here`, exit 6, without `--force`. |
| C-UNINST-05 | §7.4 | `crew uninstall <selector>` without `--prune` does NOT remove that skill's transitive dependencies, even if they are no longer required by anything else. |
| C-UNINST-06 | §7.4 | `crew uninstall <selector> --prune` removes the selected skill, then recursively removes any remaining skill with `explicit: false` and an empty `required_by` at the same install location (`(scope, project_root)`). |
| C-UNINST-07 | §7.4 | `--prune` never removes a skill with `explicit: true`, even if no other skill depends on it. |
| C-UNINST-08 | §11.1 | After `crew uninstall`, every remaining state entry **at the removed entry's install location** has a `required_by` that no longer names the uninstalled skill. Entries at other locations (another `project_root`, or user scope) are left untouched, because the skill is still installed there. |
| C-UNINST-09 | §11.1 | A skill first installed as a dependency (`explicit: false`) and then later installed directly (`crew install <name>`) has `explicit: true` after the second install. |
| C-UNINST-10 | §7.4 | `crew uninstall --agent <name> <skill>` removes the skill only from the named agent(s); other agents keep their installs. |
| C-UNINST-11 | §7.4 | After a partial `--agent` uninstall, the state entry survives with a reduced `agents` list; `required_by` on other entries is unchanged. |
| C-UNINST-12 | §7.4 | When `--agent` removal empties the `agents` list, the entry is removed entirely and `required_by` on other entries at the same install location is scrubbed — as with a full uninstall. |
| C-UNINST-13 | §7.4 | `--prune` does not cascade through a partial (`--agent`) uninstall that leaves the entry alive. Pruning only triggers when the entry was fully removed. |
| C-UNINST-13a | §7.4 | A removal that aborts on a safety check keeps its `state.json` entry and its `required_by` edges: state never reports a skill gone while its bytes remain at the install site. |
| C-UNINST-13b | §7.4 | `--prune` seeds its sweep only from confirmed physical removals. A run whose only removal aborted prunes nothing, so a protected skill's dependencies survive. |
| C-UNINST-14 | §7.4 | `--agent <name>` naming an agent the skill isn't installed in is a silent per-agent no-op; it never causes `not_installed_here` on its own. |
| C-UNINST-15 | §11.1 | `crew uninstall --scope project <name>` removes the install at the targeted entry's recorded `project_root`, NOT the user's current working directory. When the skill has exactly one project-scope entry, the command finds and removes the correct files from any cwd; when it has several, the cwd selects which one (C-UNINST-15b) and an unrelated cwd is `not_installed_here` (C-UNINST-15c). |
| C-UNINST-15a | §7.4 | `crew uninstall <name>` without `--scope` removes only the user-scope entry; a project-scope entry with the same name is untouched. |
| C-UNINST-15b | §7.4 | With one skill installed at project scope in two different project roots, `crew uninstall --scope project <name>` run from one of those roots removes only that root's entry. |
| C-UNINST-15c | §7.4 | `crew uninstall --scope project <name>` when the skill is installed only at user scope (or vice versa) produces `not_installed_here`, exit 6, and the `--json` details list every scope/project root where the skill is installed; `--force` turns it into a no-op. |
| C-UNINST-16 | §7.4 | When two agents share a `dest` (e.g. `codex` + `gemini-cli` both at `~/.agents/skills/<name>/`), `crew uninstall --agent codex <name>` removes `codex` from the marker's `agents` list but leaves the bytes on disk; `gemini-cli` continues to work. |
| C-UNINST-17 | §7.4 | After `crew uninstall --agent codex <name>` in a path-shared install, the marker at `dest` contains every remaining owning adapter and no others. |
| C-UNINST-18 | §7.4 | `crew uninstall <tap>/<skill>` accepts a tap-qualified selector for an installed skill and removes the matching state entry. |
| C-UNINST-19 | §7.4 | `crew uninstall --dry-run <selector>` reports what would be removed (including `--prune` orphans) but leaves every install directory, marker, and `state.json` untouched; `--json` output carries `dry_run: true`. |
| C-UNINST-19a | §7.4 | `crew uninstall --dry-run` against a `CREW_HOME` with no `state.json` does not create it (the state lock is not taken), and writes nothing else under `~/.crew/` — including `version-check.json`, which §10.4's dry-run suppression keeps untouched even on a TTY. |
| C-UNINST-19b | §7.4 | Both the preview and the real run name every retained agent — human output lists each, and `--json` carries them in `remainingAgents`. An agent is retained when an `--agent` filter excludes it OR when its removal aborts on a safety check, since its bytes remain either way. |
| C-UNINST-20 | §7.4 | `crew uninstall <tap>` removes every skill installed from that tap at the target scope and leaves skills from other taps installed. `--agent` composes with the expansion. |
| C-UNINST-21 | §7.4 | `crew uninstall <tap>/<namespace>`, and a bare `<namespace>` unique across taps, removes only the installed entries under `skills/<namespace>/`; sibling namespaces are untouched. |
| C-UNINST-22 | §7.4 | An installed skill name wins over a same-named tap or namespace: only that skill is removed. |
| C-UNINST-23 | §7.4 | A selector that is both a configured tap and a namespace with installed entries elsewhere (or a namespace present in several taps) is `ambiguous_reference`, exit 4, naming each qualified form; nothing is removed. |
| C-UNINST-24 | §7.4 | `crew uninstall <tap>` for a configured tap with nothing installed from it reports that and exits 0. |
| C-UNINST-25 | §5.3.1 | `crew uninstall --all` removes every skill at the target scope after confirmation (`--yes` or an interactive `[y/N]`); declining removes nothing, a non-TTY run without `--yes` is a `usage_error` naming `--yes`, combining `--all` with a selector is a `usage_error`, and nothing installed at that scope is `not_installed_here`. |
| C-UNINST-26 | §7.4 | Overlapping selectors (`crew uninstall <tap> <skill-in-that-tap>`) remove each installed entry exactly once and exit 0; no entry is reported as a failure for already having been removed by an earlier selector in the same run. |
| C-UNINST-27 | §7.4 | A collection selector narrows to the target scope exactly as a skill selector does, including the lone-project fallback, and collection ambiguity is decided only among entries at that scope. |
| C-SHARE-01 | §7.2, §7.3 | When `codex` and `gemini-cli` are both active, `crew install <name>` writes bytes to `~/.agents/skills/<name>/` exactly once, and the per-agent summary reports both adapter names as installed. |
| C-SHARE-02 | §7.5 | The `agents` field in `.crew.json` is non-empty, alphabetically sorted, and lists every agent currently owning the install. |
| C-SHARE-03 | §7.3 | Installing into a path already owned by agent X with agent Y active (and not X) results in a marker whose `agents` contains both X and Y, preserving X's ownership. |

#### C-TAP: Taps (§16)

| ID | Reference | Assertion |
|---|---|---|
| C-TAP-01 | §16.3, §6 | `crew tap add <url>` clones the repo into the repository's shared clone directory under `~/.crew/repos/`. |
| C-TAP-02 | §16.3 | `crew tap add <url> <name>` uses the given name instead of the derived one. |
| C-TAP-03 | §16.3 | `crew tap remove <name>` updates config and deletes the local clone when no other configured tap points at the same repository. |
| C-TAP-28 | §6 | Two taps over different subpaths of one repository share a single clone directory; URLs differing only by a trailing `.git` resolve to the same clone. |
| C-TAP-28b | §16.3, §16.5 | Removing one of several taps over a repository leaves the clone in place; removing the last one deletes it. |
| C-TAP-28c | §6 | A single `crew update` fetches a shared repository once, however many of its tap rows are in scope. |
| C-TAP-29 | §6 | A home using the pre-0.11 `taps/<tap-name>/` layout has its clones relocated on the next command that uses them, without re-cloning; a redundant old copy is discarded when the shared clone already exists. |
| C-TAP-04 | §16.3 | `crew tap list` reports every configured tap with name, kind/status, source target, recursive discovery mode when non-standard, and last-fetched timestamp for git-kind taps. |
| C-TAP-05 | §16.2 | The default tap named `core` is present on first run. |
| C-TAP-06 | §16.2 | `crew tap remove core` is refused without `--force`. |
| C-TAP-07 | §16.6 | `crew search <skill>` matches case-insensitively against `name` and `description` across every tap. |
| C-TAP-08 | §16.6 | `crew search --json` emits a structured object `{ tap, hits, known_hits, warnings }`. `tap` is the `--tap <name>` filter's tap name, or `null` when the flag was absent. Each hit in `hits` includes `installed: boolean`, `same_name_installed: boolean`, and `namespace: string \| null` fields. |
| C-TAP-08b | §16.6 | `crew search` (no query) lists every skill in every configured tap. Installed skills are marked `✓` in human output and `installed: true` in JSON. |
| C-TAP-08c | §16.6 | A same-name skill from a different tap/path is not marked installed in `crew search`; JSON reports `installed: false` and `same_name_installed: true`. |
| C-TAP-08d | §9, §16.6 | Directory-tap candidates rejected during name-only indexing retain path-specific validation diagnostics without inferred names. Search reports invalid directory manifests in human stderr and JSON warnings, regardless of query, while healthy siblings remain hits and the command exits 0. Gist invalid files remain ignored. |
| C-TAP-08e | §8.3, §9 | Final tap-source resolution misses retain `invalid_ref`, exit 4, original details and remedy, while human and JSON error messages report scoped rejected directory locations, validation code and reason without inferred names. Healthy resolution, ambiguity, `--tap` misses, requested-ref trees, known-tap suggestions, and ignored invalid gist files retain their existing behavior. |
| C-TAP-08f | §16.6 | When a directory skill passes name indexing but a later full-manifest read fails operationally, search emits one safe warning identifying the tap, indexed skill, source path, `source_unreachable`, and OS reason, regardless of query. Only the failed skill is skipped, healthy hits continue, human stderr and JSON warnings retain the diagnostic, and the command exits 0. Invalid-manifest warning behavior is unchanged. |
| C-TAP-08g | §9, §9.1, §10.1.1, §16.6 | Actual Git directory discovery that excludes symlink entries in its chosen layout produces exactly one fixed aggregate warning per returned search, install, source-info, update, or outdated result, after existing diagnostics: human stderr including quiet mode, or top-level JSON warnings on stdout with empty stderr. Repeated scans/taps/groups do not repeat it. No links are followed or targets read, counted, or listed; assets, unvisited/pruned/filtered positions, path-kind links, and ignored gist files do not trigger it. Candidates, errors, exits, state, and locks are unchanged; clean non-search results omit warnings. |
| C-TAP-08h | §5.2, §13, §16.6 | Configured-tap source-read warnings append an originating explicit nonempty remedy to the existing warning string, with whole-diagnostic credential redaction and control escaping. Human stderr and JSON `warnings` contain the same strings; warning cardinality, `string[]` shape, healthy hits, and exit 0 remain unchanged. Undefined/null/empty hints and generic defaults add no text; no-hint warnings retain their existing text. |
| C-TAP-10 | §16.3 | `crew tap <git-url> [<name>]` behaves identically to `crew tap add <git-url> [<name>]` when the first positional is a recognized git source (URL, `gh:`, `@owner/repo`, etc.). |
| C-TAP-11 | §16.3 | `crew tap <unknown-word>` where `<unknown-word>` is neither a subcommand nor a git source is a `usage_error` whose message names the word and directs the user to `crew help tap`. Bare `crew tap` (no arguments) shows the help page with exit 0. |
| C-TAP-12 | §16.3 | `crew tap add <url>//<subpath>` configures a tap rooted at `<subpath>` inside the repo. Skills at the top level of `<subpath>` are installable by bare name, just like a root tap. |
| C-TAP-13 | §16.3 | Default name derivation for a subpath tap is `<last-repo-segment>-<last-subpath-segment>` (e.g. `@with-logic/backend//skills` → `backend-skills`); for a root tap it remains the final repo segment. |
| C-TAP-14 | §16.3 | Adding a tap whose `(name, url, subpath)` already exists is a no-op (exit 0). Adding the same name with a different URL or subpath is `usage_error`. |
| C-TAP-15 | §16.3 | `crew tap add` is transactional: if the clone fails, the tap is NOT recorded in `config.yaml` and does NOT appear in `crew tap list`. Any partially-materialized clone directory is removed. |
| C-TAP-16 | §16.3 | `crew tap update` fetches + fast-forwards every configured tap. `crew tap update <name>...` restricts to the named taps. Unknown names produce `usage_error`. It does not touch installed skills. |
| C-TAP-16b | §16.3 | `crew tap add --dry-run`, `crew tap remove --dry-run`, and `crew tap update --dry-run` report the outcome that would apply and exit 0 without cloning, fetching, deleting a clone, writing `config.yaml`, or rewriting markers. The same `usage_error`s as the real command still fire. JSON output carries `dry_run: true`. |
| C-TAP-16c | §16.3 | `crew tap remove <name>` where any state entry has `source.tap == <name>` is a `usage_error` (exit 4) that names each attached skill with its scope and offers both `--uninstall` and `--force`. The tap stays in `config.yaml` and its clone is not deleted. |
| C-TAP-16d | §16.3 | `crew tap remove --uninstall <name>` uninstalls every attached entry at every scope, then removes the tap; its clone is deleted only when no remaining configured tap references that repository. Only entries attributed to `<name>` are touched; a same-named skill installed from another tap, or the same skill in another project root, is left installed. With `--dry-run` nothing is removed: the installs, markers, `state.json`, and `config.yaml` are all unchanged. |
| C-TAP-16d1 | §16.3, §7.4 | When a per-agent safety check aborts a `--uninstall` removal, the skill's state entry is retained alongside its bytes, so the attached-skill guard still sees it and a later `--force --uninstall` cannot remove the tap while leaving the install unattributed. |
| C-TAP-16d2 | §5.1, §16.3 | `crew untap --uninstall <name>` behaves identically to `crew tap remove --uninstall <name>`. An alias accepts exactly the flags its resolved subcommand accepts, so `crew untap --recursive` remains a `usage_error`. |
| C-TAP-16e | §16.3 | `crew tap remove --force <name>` with attached skills removes the tap, keeps every attached install and state entry, and warns naming those skills. |
| C-TAP-16f | §16.2, §16.3 | The default-tap guard is evaluated before the attached-skill guard: `crew tap remove core` with attached skills is refused without `--force`, and `crew tap remove --uninstall --force core` removes both the skills and the tap. |
| C-TAP-17 | §16.6 | `crew search`, `crew info`, `crew list`, and `crew install` for bare-name or `<tap>/<skill>` references do not issue a `git fetch`. They read from local tap clones only. A missing clone is materialized on first read; an unreachable tap at that moment warns and is skipped. |
| C-TAP-18 | §16.4 | `crew install <tap-name>` (where `<tap-name>` matches a configured tap, registered or auto) installs every skill the tap currently exposes. Each resulting state entry has `source.tap = <tap-name>` and `explicit = true`. |
| C-TAP-19 | §16.4 | When `<positional>` matches both a tap name and a skill name in exactly one other tap, `crew install <positional>` prompts with `[Y/n]` (tap wins on enter). `--yes` skips the prompt and installs the tap. In a non-TTY environment, the command aborts with `usage_error` instructing the user to pass `--yes` or qualify the skill as `<other-tap>/<name>`. |
| C-TAP-19b | §16.4 | When `<positional>` matches both a tap name and a skill name in two or more other taps, `crew install <positional>` prompts with a numbered menu listing the tap (as choice 1, the default) and each qualified skill. Empty input or `1` picks the tap; `2..N` pick the corresponding qualified skill. `--yes` skips the prompt and installs the tap. Non-TTY aborts with `usage_error` listing every qualified candidate. |
| C-TAP-20 | §16.5 | `crew install <git-url>` against a URL not matching any configured tap creates a new auto tap (kind: git, registered: false), choosing a unique derived name (suffixing `-2`, `-3`, ... if a name collision exists with a different URL). |
| C-TAP-21 | §16.5 | `crew install <local-path>` creates an auto tap with `kind: path`, `registered: false`, `path: <abs-path>`. `crew tap update` skips path-kind taps; `crew search` walks them when reachable. |
| C-TAP-22 | §16.5 | Running `crew tap add <url>` against a URL that already backs an auto tap promotes it (`registered` flips to `true`) without re-cloning, and applies any user-supplied `<name>` argument. |
| C-TAP-22b | §16.3 / §16.6 | `crew tap add --recursive <url-or-path> <name>` persists recursive discovery for that tap; later `crew search` and `crew install <name>/<skill>` can find skills only reachable through bounded recursive fallback. |
| C-TAP-23 | §16.2.1 / §16.6 | `crew search <query>` surfaces matching known-tap registry entries that are not already configured as suggestions after configured-tap hits, without cloning, fetching, mutating config, or listing them for `crew search` with no query. Suggestions include the canonical `crew tap add <source-ref> <name>` command. JSON includes those suggestions in `known_hits`. |
| C-TAP-23a | §16.6 | `crew search --tap <name> [<query>]` walks only the named configured tap: hits from other taps are absent, known-tap suggestions are omitted, and JSON reports `tap: <name>`. An unknown `<name>` is a `usage_error` naming it and pointing at `crew tap list`. Without `--tap`, JSON reports `tap: null`. |
| C-TAP-24 | §9 / §16.2.1 | `crew install <tap-source>` that cannot resolve from configured taps surfaces exact known-tap registry matches in the `invalid_ref` error, including canonical `crew tap add` and follow-up install commands, without cloning, fetching, mutating config, or installing from the known tap. JSON errors include `known_tap_suggestions`. |
| C-TAP-24b | §8.5 / §9 / §16.2.1 | `crew install <owner>/<repo>` and `crew info <owner>/<repo>` where `<owner>` is neither a configured tap nor a namespace produce `invalid_ref` whose human output suggests `@<owner>/<repo>`; when the known-tap registry has a tap at `https://github.com/<owner>/<repo>`, the install error also carries that tap's `crew tap add` command and JSON `known_tap_suggestions` includes it. |
| C-TAP-24c | §16.3 | `crew tap add <owner>/<repo>` is a `usage_error` whose remedy suggests `crew tap add @<owner>/<repo>`. |
| C-TAP-24e | §13 | Every command crew prints for the user to run quotes each interpolated reference as one literal shell argument, on both the human and `--json` surface. A reference carrying shell syntax in its `@<ref>` tail — `pdf@$(id)` — MUST be rendered `crew install 'anthropic/pdf@$(id)'`, never bare. A reference needing no quoting is left unquoted. |
| C-TAP-24f | §16.3 | `crew tap add <owner>/<repo>@<ref>` keeps the ref in the suggested correction: `crew tap add @<owner>/<repo>@<ref>`. |
| C-TAP-24g | §16.2.1 | When an argument matches both a skill inside a known tap and the GitHub repository that tap lives at, both suggestions are offered; neither interpretation suppresses the other. |
| C-TAP-24d | §8.5 / §9 | `crew install <owner>/<repo>@<ref>` and `crew info <owner>/<repo>@<ref>` preserve `@<ref>` in every suggested command and in the echoed reference. |
| C-TAP-25 | §6.1 / §16.5 | A tap name in `config.yaml` that is not a single directory component (contains `/` or `\`, or is `.`/`..`) is rejected with `config_invalid`, and no clone-directory deletion ever targets a path resolving outside crew-owned `repos/` or legacy `taps/` roots. |

#### C-STATE: State and markers (§11)

| ID | Reference | Assertion |
|---|---|---|
| C-STATE-01 | §11.1 | `state.json` is valid JSON after every successful command. |
| C-STATE-02 | §11.1 | Every installed skill has exactly one entry per (skill, scope, project_root) triple. User-scope entries carry no `project_root`, so a skill has at most one user-scope entry; project-scope entries with different `project_root` values are independent installs. |
| C-STATE-03 | §7.5 | Every crew-installed skill directory contains a `.crew.json` marker with matching `name` and `resolved_sha`. |
| C-STATE-04 | §11.1 | `pinned: true` in state iff the ref was a SHA or a tag at install time. |
| C-STATE-04b | §9 step 3, §11.1 | `resolved_sha` equals the commit the requested ref resolves to, and the entry's `content_hash` is the hash of that commit's bytes. |
| C-STATE-05 | §11.2 | `crew doctor` detects state-vs-marker drift and reports every inconsistency. |
| C-STATE-06 | §11.2 | `crew doctor --repair` reconstructs `state.json` from markers if `state.json` is deleted. |
| C-STATE-07 | §11.2 | `crew doctor --verify` recomputes content hashes and reports mismatches. |
| C-STATE-08 | §11.2 | `crew doctor --repair` confines filesystem changes to `~/.crew/`, the managed skill directories, and Crew’s own platform scheduler files (§10.2), including the macOS attribution bundle. |
| C-LIST-01 | §5.1 | `crew list` with no `--scope` shows user- and project-scope installations together; `--json` has `scope: null`. |
| C-LIST-02 | §5.1 | `crew list --scope user` shows only user-scope installations and `crew list --scope project` shows only project-scope installations (one row per project root); `--json` filters `installations` identically and sets `scope` to the filter. |
| C-LIST-03 | §5.1 | When a `--scope` filter matches nothing, `crew list` prints a scope-specific empty message (not the getting-started hint) and `--json` returns an empty `installations` array. |
| C-LIST-04 | §5.1 | `crew list --agent <name>` shows only installations recorded against that agent (repeatable, any-of); an unknown agent is a `usage_error` naming the known agents; `--json` reports the filter in `agent`. |
| C-LIST-05 | §5.1 | `crew list --tap <name>` shows only installations attributed to that tap; an unknown tap is a `usage_error` pointing at `crew tap list`; `--json` reports the filter in `tap`. |
| C-LIST-06 | §5.1 | `--agent`, `--tap`, and `--scope` compose; when the combination matches nothing and an agent or tap filter was given, `crew list` says no skills match those filters. |
| C-LIST-07 | §5.1, §5.2 | A repeated single-value flag (e.g. `crew list --tap a --tap b`) is a `usage_error` per §5.2's flag-uniqueness rule; it never silently drops the filter. `crew skills` accepts every flag `crew list` accepts. |
| C-LIST-08 | §5.1 | `crew list` shows a registered tap's configured name in the source column, and renders an auto tap as a reference (`@owner/repo//<location>`, host shorthand, or the directory for a path tap) rather than the derived tap name. `--json` reports `source.tap` and `source.path` unchanged. |
| C-LIST-09 | §5.1 | A source label rendered for an auto git tap parses as a reference resolving to that tap's exact URL and the skill's location inside the repo, for any URL carrying no credentials. Where a scheme URL carries userinfo, C-LIST-10's masking takes precedence and the label identifies the remote without remaining usable for cloning. An entry whose tap is absent from `config.yaml` falls back to `<tap>/<path>`. |
| C-LIST-10 | §5.1 | A source label never discloses URL credentials or emits control characters: a scheme URL's entire userinfo is masked to `***` (including a username-only token), query strings and fragments are dropped, and C0, DEL, and C1 control characters are escaped as `\xNN`. An SCP-style remote keeps its protocol user. |
| C-STATE-10 | §11.1 | After any install, every name appearing in any `required_by` array is itself an installed skill at the same install location (`(scope, project_root)`). |
| C-STATE-11 | §11.2 | `crew doctor` reports `missing_project_root` for any project-scope entry whose `project_root` directory no longer exists. |
| C-STATE-11a | §11.2 | `crew doctor --repair` with `autoupdate.enabled: true` in config and no loaded scheduler writes and loads the platform scheduler at the configured interval; the run exits 0 and reports the repair. |
| C-STATE-11b | §11.2 | `crew doctor --repair` with `autoupdate.enabled: false` in config and a loaded scheduler unloads and removes it; the run exits 0 and reports the repair. |
| C-STATE-11c | §11.2 | A platform failure while reconciling autoupdate drift is reported as an `autoupdate_repair_failed` repair result, other repairs still apply, and the run exits 1. |
| C-STATE-11d | §11.2 | A reconciliation whose backend reports success while the scheduler's actual state still disagrees with the config is reported as `autoupdate_repair_failed`, not as a successful repair. This holds in both directions: a load that leaves the job absent and an unload that leaves it loaded both fail. |
| C-STATE-11e | §11.2 | `repairs` appears in `--json` output for any `--repair` run that applies repairs, including as an empty array when an unparseable config prevented applying any; a plain or `--dry-run` run omits the field. |
| C-STATE-11f | §11.2 | A reconciliation whose confirming scheduler query cannot run is reported as `autoupdate_repair_failed` carrying the platform error, not as a successful repair. An unanswerable query is not a confirmed "not loaded". |
| C-STATE-12 | §11.2 | `crew doctor --repair --dry-run` reports the findings a repair would address and changes nothing: state, config, and the store are byte-identical afterward. |
| C-STATE-12a | §11.2 | Findings `--repair` cannot fix (`customized`, `agent_missing`, `config_invalid`, `missing_project_root`) are excluded from both the dry-run "would address" count and the post-repair "addressed" count; an unrepairable error-level finding keeps the exit code non-zero after `--repair`. |
| C-STATE-13 | §6 | `crew cache clean --dry-run` reports the bytes and orphan store entries a clean would free and deletes nothing. |
| C-STATE-14 | §11.2 | Unreadable or invalid markers (including unsupported owners, invalid content-hash text or tap-kind-incompatible resolved SHAs, invalid source-relative paths, symbolic links at install-directory leaves or `.crew.json` entries, and a declared scope with no base among the marker’s owning adapters at the inventoried physical directory), and operational failures to inspect/search project roots or inventory directories or list adapter bases, produce path-specific error findings without aborting doctor; repair and repair previews apply no repairs or destructive inference from the incomplete inventory. State, config, store and scheduler remain unchanged, and the run exits 1. Genuinely missing paths and ordinary non-directory inventory entries remain absent rather than unreadable. |
| C-STATE-15 | §7.5, §9 | Recorded skill acquisition rejects absolute paths, NUL and complete parent components before source reads. Git-kind acquisition also rejects descendant symlinks without an explicit ref. Trusted local path-kind layout links, source-root aliases, empty-root skills and literal filename characters remain supported; rejected acquisition preserves installed bytes and state. |
| C-STATE-16 | §11.1, §9, §16.3 | An actual tap-name/discovery metadata rewrite with unusable project roots attributed to the old tap emits one fixed aggregate human stderr warning, including under `--quiet`; usable roots across every tap still supply authoritative markers, rejected roots are not probed, and entries are retained. JSON payloads, exit codes and per-skill results remain unchanged. Dry-runs, existing metadata no-ops and unrelated unusable roots are silent. |

#### C-AUTO: Autoupdate (§10.2)

| ID | Reference | Assertion |
|---|---|---|
| C-AUTO-01 | §10.2 | On macOS, `crew autoupdate enable` writes a plist to `~/Library/LaunchAgents/sh.crew.autoupdate.plist`. On Linux, it writes `sh.crew.autoupdate.service` and `sh.crew.autoupdate.timer` under `~/.config/systemd/user/`. |
| C-AUTO-02 | §10.2 | The platform scheduler invokes `crew update --quiet`, sets `CREW_HOME` and `CREW_AUTOUPDATE_LOG`, and uses the configured interval. |
| C-AUTO-03 | §10.2 | `crew autoupdate enable` loads the platform scheduler (`launchctl` on macOS, `systemctl --user enable --now` on Linux). |
| C-AUTO-04 | §10.2 | `crew autoupdate disable` unloads the platform scheduler and removes its scheduler files. |
| C-AUTO-05 | §10.2 | `crew autoupdate status` reports enabled/disabled state, configured interval, and last-run info. |
| C-AUTO-06 | §10.2 | A failure to load the scheduler produces `autoupdate_failure`, exit 8, with a clear message. |
| C-AUTO-07 | §10.2 | Default interval when none is specified is 14400 seconds (4 hours). |
| C-AUTO-08 | §10.2 | Interval strings `30s`, `5m`, `2h`, `1d` are accepted; `0` with any unit is rejected with `usage_error`. |
| C-AUTO-09 | §10.2 | On macOS, `crew autoupdate enable` writes an attribution bundle at `~/.crew/Homecrew.app/Contents/Info.plist` with `CFBundleIdentifier = sh.crew.autoupdater` and `CFBundleDisplayName = "Homecrew Skill Autoupdate"`. |
| C-AUTO-10 | §10.2 | On macOS, the plist carries an `AssociatedBundleIdentifiers` array containing `sh.crew.autoupdater`. |
| C-AUTO-11 | §10.2 | `crew autoupdate enable --dry-run` and `disable --dry-run` name the scheduler files they would touch, invoke no scheduler, and leave config and scheduler files unchanged. |
| C-AUTO-12 | §10.2, §17.1 | Only scheduled macOS updates may use a Homebrew GitHub CLI outside PATH, subject to §17.1. The job’s PATH stays unchanged. |

#### C-SELF: Self-update (§10.3, §10.4)

| ID | Reference | Assertion |
|---|---|---|
| C-SELF-01 | §10.3 | `crew self-update --check` queries the release feed, prints the latest tag, and makes no filesystem changes. |
| C-SELF-02 | §10.3 | `crew self-update` on a version equal to `latest_tag` prints "already on the latest version" and exits 0. |
| C-SELF-03 | §10.3 | `crew self-update` downloads `SHA256SUMS`, `SHA256SUMS.sig`, and the asset for the current arch; verifies the checksum-file signature and asset digest; `chmod +x`s it; and atomically renames over the running binary. |
| C-SELF-04 | §10.3 | A release-feed, asset-download, signature-verification, or checksum-verification failure produces `self_update_unavailable`, exit 5. |
| C-SELF-05 | §10.3 | A failure to replace the binary produces `self_update_failed`, exit 8. The old binary is left in place. |
| C-SELF-06 | §10.3 | `crew self-update --version v0.1.0` targets the named tag instead of the latest, and errors `self_update_unavailable` if the tag does not exist. |
| C-SELF-07 | §10.4 | A human `crew` invocation whose stderr is a TTY and whose cached `latest_tag` differs from `CREW_VERSION` emits exactly one stderr notice naming both versions. |
| C-SELF-08 | §10.4 | The update notice is suppressed when `--json`, `--quiet`, `CREW_NO_UPDATE_CHECK=1`, `CI`, or `CREW_AUTOUPDATE_LOG=1` is set, or when stderr is not a TTY. |
| C-SELF-09 | §10.4 | The update notice is never emitted during `crew self-update` or `crew version`. |

#### C-AGENT: Agents (§7)

| ID | Reference | Assertion |
|---|---|---|
| C-AGENT-01 | §7.2 | Every adapter listed in the §7.2 table is registered and listed by `crew agents`. |
| C-AGENT-02 | §7.2 | `crew agents` lists every adapter with its detection status. |
| C-AGENT-03 | §7.1 | `crew agents disable <name>` causes subsequent installs to skip that agent. |
| C-AGENT-04 | §7.1 | `crew agents enable <name>` forces a agent active even if `detect()` returns false. |
| C-AGENT-05 | §9 step 7 | When no agent is active (none detected and none forced), install fails with `no_agents`, exit 4. |
| C-AGENT-06 | §7.3 | An adapter never modifies files outside `{base}/<name>/`. |
| C-AGENT-07 | §7.2 | The `agent-skills` adapter's `detect()` returns true iff `~/.agents/` exists on the filesystem. |
| C-AGENT-08 | §7.2 | When `agent-skills` is the only active adapter, `crew install` writes to `~/.agents/skills/<name>/` (user scope) or `<project>/.agents/skills/<name>/` (project scope) and the install summary reports the adapter as `agent-skills`. |
| C-AGENT-09 | §7.2 | `crew agents enable|disable <name> --dry-run` reports the change and leaves `forced_agents` / `disabled_agents` unchanged; an unknown name is still a `usage_error`. |

#### C-CONC: Concurrency (§14)

| ID | Reference | Assertion |
|---|---|---|
| C-CONC-01 | §14 | A second `crew` process attempting a state-mutating command while another holds the lock waits up to 30 seconds. |
| C-CONC-02 | §14 | If the lock is not acquired within the timeout, the second process exits with `state_locked`, exit 7. |
| C-CONC-03 | §14 | Read-only commands (`list`, `info`, `search`, `agents`, `tap list`, `help`, `version`) do NOT take the state lock. |
| C-CONC-04 | §14 | The lock is released when the holding process exits for any reason (including crash). |
| C-CONC-05 | §6, §14 | A maintenance collector waits while another command consumes a source export or stages an install; timeout returns `state_locked` without deleting its bytes. Read-only source commands use this separate coordination lock without creating `state.json`. |
| C-CONC-06 | §7.2–§7.4, §14 | Independent homes writing the same physical user/project skill-base exclude each other before safety/owner reads, including trusted base aliases and adapter sharing; a later successful install or detach preserves the fresh owner set. |
| C-CONC-07 | §10.1, §14, §16.3 | Update/reinstall, new-child source preflight and rollback, removal/prune/tap removal, metadata promotion/discovery, and source reattribution all hold physical-target exclusion through their complete mutation/rollback batch. |
| C-CONC-08 | §14 | Complete multi-base sets acquire in deterministic filesystem identity order; contention times out per lock with state_locked/exit 7 before any target mutation, unwinds earlier locks, and permits retry. |
| C-CONC-09 | §6, §14 | Read-only commands and dry runs take no physical-target locks and create none of the reserved target coordination entries; existing source clone/maintenance preview coordination remains. |

#### C-CLI: CLI contract (§5)

| ID | Reference | Assertion |
|---|---|---|
| C-CLI-01 | §5.1 | Every command listed in §5.1 is present and reachable. |
| C-CLI-01b | §5.1 | Each alias behaves identically to its canonical command, including accepting that command's flags (e.g. `crew rm --prune <name>`): `crew remove` and `crew rm` → `crew uninstall`; `crew ls` → `crew list`; `crew upgrade` → `crew update`. |
| C-CLI-02 | §5.5 | `crew help` (and `crew` with no arguments) prints the overview on stdout and exits 0. |
| C-CLI-03 | §5.5 | `crew help <command>` prints per-command help on stdout and exits 0. |
| C-CLI-04 | §5.1 | `crew version` prints a version string and exits 0. |
| C-CLI-05 | §5.2 | `--json` on `list`, `search`, `info`, `agents`, `autoupdate status` produces valid JSON on stdout and no human-readable noise. |
| C-CLI-06 | §5.2 | `--quiet` suppresses non-error stdout. Error output still reaches stderr. |
| C-CLI-06a | §5.2 | `--verbose` emits progress lines (git invocations, store staging, per-agent install paths) on stderr and nothing extra on stdout; without the flag those lines are absent, including on the run after a failed `--verbose` run. |
| C-CLI-06b | §5.2 | `--verbose` output redacts credentials: a URL password, an `https://<token>@host` userinfo token, and sensitive query-parameter values are replaced with `***`, while SSH usernames are preserved. Control characters in echoed values are escaped, newlines included, so an interpolated value cannot forge a second message line. The same redaction applies to source URLs in user-visible errors through every channel: the rendered message, diagnostics quoted from `git`, and the `details` object of a `--json` error payload. |
| C-CLI-06c | §5.2, §13 | Malformed HTTP(S) diagnostic/progress openers with missing or mixed separators, raw or visible escaped controls, or zero-separator userinfo suppress their ambiguous suffix. Rejected references remain `invalid_ref` (exit 4) in human and JSON output; valid structured URL rendering, SSH/SCP behavior, stable details keys, and ordinary non-ambiguous prose remain unchanged. |
| C-CLI-07 | §13 | `--json` outputs use the stable error `name` values listed in §13 for any non-zero result. |
| C-CLI-08 | §5.2 | Unknown flags produce a usage error, exit 4. |
| C-CLI-08a | §5.2 | A non-repeatable flag passed more than once is a `usage_error` (exit 4) naming the flag — boolean (`--json --json`) as well as value (`--scope user --scope project`); the repeatable `--agent` collects every occurrence. |
| C-CLI-08c | §5.2, §13 | A parse-stage failure honors the requested output mode: with `--json`, the error is the structured `{ error: { name, message, details } }` payload on stdout, not human text on stderr. |
| C-CLI-09 | §5.5 | Bare `crew` is equivalent to `crew help` — same output, exit 0 (no "usage error"). |
| C-CLI-10 | §5.5 | `crew help <unknown>` falls back to the overview and exits 0. |
| C-CLI-11 | §5.5 | The overview contains a one-sentence description of crew, a getting-started section with at least three example invocations, and a command list covering every command from §5.1. |
| C-CLI-12 | §5.5 | Per-command help for every command in §5.1 contains a USAGE synopsis and a description. Every command except `version` also contains at least one example. |
| C-CLI-13 | §5.5 | `crew help --json` emits `{version, commands: [{name, synopsis, summary}]}` covering every command in §5.1. |
| C-CLI-14 | §5.5 | `crew help <command> --json` emits `{name, synopsis, summary, ...}` with the per-command fields defined in §5.5. |
| C-CLI-15 | §5.5 | `crew --help`, `crew -h`, `crew <command> --help`, and `crew <command> -h` print the same output as `crew help` / `crew help <command>` on stdout and exit 0; `--json` selects structured help. |
| C-CLI-16 | §5.5 | `crew --version`, `crew -v`, and `crew -V` print the same output as `crew version` and exit 0; `--json` emits `{version}`. |
| C-CLI-17 | §5.5 | `-v` after a command name (e.g. `crew install -v`) is an unknown flag: `usage_error`, exit 4. |
| C-CLI-17a | §5.5 | Every `--json` spelling the parser accepts behaves identically for a rewritten flag form and its canonical command: `crew --help --json=true` matches `crew help --json=true`, `crew --version --json=true` matches `crew version --json=true`, and a repeated `--json` (`--json --json=false`) is the same §5.2 `usage_error` (exit 4) for both. |
| C-CLI-17b | §5.5 | `--help` takes precedence over a first-token version flag in either order: `crew --version --help` and `crew --help --version` both print the overview and exit 0. |
| C-CLI-17c | §5.5 | Only a leading `help` token is skipped when resolving the help target, so `crew help help --help` prints the `help` command's page, not the overview. |
| C-CLI-17d | §5.5 | The help target is the first parser positional, so a flag's value is never mistaken for the command. `crew --scope project install --help`, `crew --agent codex install --help`, `crew --from-git gh:acme/skills install --help`, and the spaced boolean `crew --help --json false install` all print the `install` page, byte-identical to `crew help install`. |
| C-CLI-17e | §5.5 | A command-scoped flag placed BEFORE its command still resolves the target: `crew --prune uninstall --help` prints the `uninstall` page and `crew --recursive install -h` prints the `install` page, byte-identical to their canonical forms. |
| C-CLI-17f | §5.5, §13 | A malformed value flag in a conventional-flag rewrite fails as `usage_error` with exit 4, not as an unnamed internal error: `crew --help --agent` (no value) reports the stable error name. |

#### C-RC: Project manifest (§9.2)

| ID | Ref | Assertion |
|---|---|---|
| C-RC-01 | §9.2 | Bare `crew install` installs every skill the manifest declares, from git and in-project path lines alike, at project scope under the manifest's directory; nothing is written at user scope and each state entry's `project_root` is the manifest's directory. |
| C-RC-02 | §9.2 | Run from a subdirectory, bare `crew install` uses the nearest manifest above it; skills land under the manifest's directory, not the working directory, and relative path lines resolve against the manifest's directory. With manifests at two levels, only the nearest is used. |
| C-RC-03 | §9.2, §5.4 | A repeat bare `crew install` with nothing new exits 0, reports the skills as already installed, and installs nothing. Its `--json` result carries `manifest_path`, the manifest's absolute path. |
| C-RC-04 | §9.2 | A manifest with no reference lines installs nothing and exits 0, unless a removal it triggers aborts (C-RC-25). |
| C-RC-05 | §9.2 | A manifest with no reference lines needs no active agent: installing is decided before agents are selected. Removing what it owned still runs, so the C-RC-25 exception applies. Its `--json` result carries `manifest_path`, and `dry_run: true` under `--dry-run`. |
| C-RC-06 | §9.2 | Bare `crew install` with no manifest at or above the working directory, and none in a directory beneath it that the command would apply, is a `usage_error`, exit 4, whose message mentions `.crewrc`. |
| C-RC-07 | §9.2 | A manifest above a repository root does not govern that repository, whether the root's `.git` entry is a directory or a file: bare `crew install` inside the repository is a `usage_error` and installs nothing. |
| C-RC-08 | §9.2 | A directory named `.crewrc` is not a manifest. A symbolic link named `.crewrc` is not a manifest, and its target's contents never appear in output. |
| C-RC-09 | §9.2, §13 | An invalid manifest fails with `manifest_invalid`, exit 4, with `details` carrying `file`, `line`, and `ref`. This includes ambiguous shorthands (§8.2). Omit shorthand queries and fragments from diagnostics. Even valid lines stay uninstalled. |
| C-RC-10 | §9.2 | Bare `crew install --scope user` is a `usage_error` and installs nothing; bare `crew install --scope project` behaves as bare `crew install`. |
| C-RC-11 | §9.2 | Bare `crew install` with `--recursive`, `--tap`, `--bundle`, or `--skill` is a `usage_error` and installs nothing. |
| C-RC-12 | §9.2 | `crew install <ref>` never reads a manifest: with an invalid `.crewrc` in the working directory it installs `<ref>` at the requested scope and succeeds. |
| C-RC-13 | §9.2, §11.1 | After a bare `crew install`, every state entry in the manifest's resolved install set carries `manifest_owned: true`, including a dependency no line names. |
| C-RC-14 | §9.2 | Entries the manifest does not resolve to are not marked: a skill installed in the project by hand, the same skill at user scope, and the same skill under another project root. |
| C-RC-15 | §9.2 | A skill installed in the project by hand gains `manifest_owned: true` once the manifest declares it. |
| C-RC-16 | §9.2 | No entry is marked when a declared reference fails to resolve, when one skill of a multi-skill source fails validation, or on `--dry-run`. |
| C-RC-17 | §9.2 | A repeat bare `crew install` with nothing new to claim leaves `state.json` byte-for-byte unchanged. |
| C-RC-18 | §9.2, §10.1 | `crew update`, with or without `--force`, reports a manifest-owned skill as `skipped` with reason `managed by .crewrc`, leaves its files and state entry unchanged, and exits 0 even when that skill's source is unreachable. No sibling is added to a tap group containing an owned entry, even when the group also has a hand-installed member. An explicit reinstall of an owned skill keeps `manifest_owned: true`. |
| C-RC-19 | §9.2, §10.1.1 | The same source installed by hand under another project root is still updated and re-expanded by `crew update`, and its entries stay unowned. |
| C-RC-20 | §9.2 | After a line is dropped from the manifest, the next bare `crew install` uninstalls the skill it provided, reports it in `removed`, leaves the other declared skills installed, and garbage-collects the dropped line's auto tap when nothing else uses it. |
| C-RC-21 | §9.2 | A manifest emptied of references removes every skill it owned that none of the kept cases covers, with or without an active agent; human output names each under a heading naming `.crewrc`, and their install directories are gone. |
| C-RC-22 | §9.2 | A skill installed in the project with `crew install --scope project <ref>` and never claimed is not removed by any bare `crew install`. |
| C-RC-23 | §9.2 | Removal is confined to the manifest's install location: the same skill at user scope, or under another project root, keeps its files and its state entry. A project install directory that is also a user-scope install directory, by being the same path or by being reached through a link, is left alone and named in a warning, with or without `--force`. |
| C-RC-24 | §9.2, §5.2 | Bare `crew install --dry-run` lists the skills that would be removed in `removed` and in human output, removes none, and leaves state and config unchanged. |
| C-RC-25 | §9.2, §7.4 | A dropped skill whose removal aborts on a §7.4 safety check keeps its files and state entry, appears in `removed` with that failure, and the command exits 1, whether or not other skills are still declared. An unrelated dropped skill is still removed. Under `--quiet` the failure is written to stderr, naming the skill, agent, and error code. With `--force` it is removed. |
| C-RC-26 | §9.2 | A manifest path line that reaches outside the project through a symbolic link is `manifest_invalid`, with `details` naming its line; nothing from outside the project is installed. |
| C-RC-27 | §9.2 | When a declared reference fails to resolve, a declared skill fails validation, a declared skill cannot be installed into its directory, or the manifest is invalid, nothing is removed and dropped skills keep `manifest_owned: true`. |
| C-RC-28 | §9.2 | Dropped skills that a skill staying in the project requires, directly or down a chain or cycle, stay installed and stay owned; a dropped skill nothing requires is still removed. This holds whether the staying skill was installed by hand or is still declared. Once a hand-installed skill that required them is uninstalled, the next bare `crew install` removes them. |
| C-RC-29 | §9.2 | When a dropped dependent's removal aborts, the dependency it requires stays installed and owned. |
| C-RC-30 | §9.2 | A dropped skill is kept, gets no removal record, and is named in a warning when its install directory is reached through a symbolic link (to the user-scope directory, to another project's, or anywhere else), when its recorded name is not a valid skill name, when it records no agent, or when it records an agent that is unknown or has no project-scope directory. `--force` does not change this, and the files at that location remain. A directory that becomes a link after the pre-checks is still not deleted. |
| C-RC-31 | §9.2 | When `.crewrc` is replaced, becomes invalid, or is deleted while a bare `crew install` is running, that run marks no entry `manifest_owned`, warns on stderr and in `warnings` of the `--json` result, and exits as it otherwise would. |
| C-RC-32 | §9.2 | A dropped dependency chain that nothing else needs is removed in full, dependents first. A dropped dependency cycle is removed in full when nothing kept needs it, and kept in full, with exit 1, when one member's removal would abort. |
| C-RC-33 | §9.2 | A bare `crew install` that read a manifest since replaced removes nothing it would have dropped. If the manifest is replaced partway through the removals, no further skill is removed, and the run warns. |
| C-RC-34 | §9.2 | With no active agent and no `--agent`, bare `crew install` of a manifest that declares at least one skill exits 0 with `no_agents: true` and empty `records`, `already_installed`, `skipped`, and `removed` in `--json`, acquires no source (it succeeds even when a declared source is unreachable), and writes no state and no skill. An agent that is not detected but is force-enabled counts as active. |
| C-RC-35 | §9.2, §13 | With no active agent, bare `crew install --agent <name>` on a manifest that declares at least one skill fails with `no_agents`, exit 4. |
| C-RC-36 | §9.2, §16.6 | When every declared skill is already installed and its tap's local clone is present, bare `crew install` exits 0 even though the git remote can no longer be reached. |
| C-RC-37 | §9.2 | When one declared source is unreachable, bare `crew install` fails with `source_unreachable`, exit 5, and installs none of the manifest's other skills. |
| C-RC-38 | §9.3 | A manifest line with a lock entry is installed at the entry's commit even though its source has since moved; a line with no entry is installed as written. |
| C-RC-39 | §9.3, §5.4 | When a lock entry's commit changes, the next bare `crew install` moves the installed skill to that commit. |
| C-RC-40 | §9.3 | A lock entry for a reference the manifest does not contain, or for a line already pinned to a full commit, is ignored. |
| C-RC-41 | §9.3, §13 | A malformed lockfile, or a symbolic link or directory at the lock path, fails a bare `crew install` with `manifest_invalid` and `details` naming the lockfile, before anything is installed, including when the manifest declares nothing; what is at the lock path is left as it was. |
| C-RC-42 | §9.3 | After a successful bare `crew install`, `.crewrc.lock` holds the commit each git line resolved to: for a whole-repository line, a line naming one subpath, two lines naming one repository at different refs (each its own commit), and two lines reaching one skill at one commit (both). It holds nothing for a path line or a line pinned to a full commit, and no lockfile is created when no line needs an entry. A second machine given that manifest and lockfile installs the same commit after the source has moved. |
| C-RC-43 | §9.3 | A line dropped from the manifest is dropped from the lockfile by the next successful bare `crew install`, without its stale entry being resolved, including when the manifest is emptied. |
| C-RC-44 | §9.3 | A bare `crew install` that changes nothing does not rewrite the lockfile, and `--dry-run` never writes or rewrites one. |
| C-RC-45 | §9.3 | When a declared reference fails to resolve, a skill of a declared git source fails validation, or the manifest changes during the run, the lockfile is left byte-for-byte as it was, or absent if it was absent. |
| C-RC-46 | §9.3 | An entry present in the lockfile for a line when a bare `crew install` comes to write it is kept; the run does not replace it with its own resolution. |
| C-RC-47 | §9.3 | After a line's source publishes a new commit, a plain bare `crew install` leaves the skill and the lockfile as they were; `crew install --latest` installs the new commit and records it in the lockfile, for a line naming no ref, a branch, or a tag (which goes to wherever the tag now points). A second checkout given that lockfile installs the same commit after the source has moved again. |
| C-RC-48 | §9.3 | Under `--latest`, a line pinned to a full commit and a path line are not moved and get no lock entry; a line naming an abbreviated commit keeps the commit it is locked to; and when nothing has moved, nothing is installed and neither the lockfile nor `state.json` is rewritten. |
| C-RC-49 | §9.3, §5.2 | `--latest` with a reference on the command line, positional or `--from-git`, is a `usage_error`. `--latest --dry-run` reports the skills that would move and writes neither skills, the lockfile, nor state. |
| C-RC-50 | §9.3 | Under `--latest`, an unreachable source fails the command with `source_unreachable` and leaves the installed skills and the lockfile unchanged. With no active agent and no `--agent`, it exits 0 with `no_agents: true` without contacting any source; with `--agent` it remains `no_agents`. |
| C-RC-51 | §9.2 | `crew install --save <ref>` appends the reference to the governing `.crewrc`, leaving its other lines and comments as they were, installs it, marks it `manifest_owned`, and records it in the lockfile. `--json` carries it in `saved`. With no manifest, one is created in the current directory. `--from-git <value>` is saved as the git reference it names. Displayed references omit URL fragments, including those in shorthands. |
| C-RC-52 | §9.2 | Under `--save`, a path given from a subdirectory is written relative to the manifest's directory and no manifest is created in the subdirectory. A reference already listed is not written again: the file is byte-for-byte unchanged and `saved` is empty. |
| C-RC-53 | §9.2 | Under `--save`, a tap skill name, a path outside the project, an absolute path, or a malformed reference fails with `manifest_invalid` without modifying or creating `.crewrc`. When the install that follows fails (an unreachable source, a skill that fails validation), `.crewrc` is restored byte-for-byte, or removed if the run created it, and stderr says it was left as it was. |
| C-RC-54 | §9.2 | `--save` with `--dry-run`, with `--scope user`, with `--recursive`, with `--latest`, or with no reference is a `usage_error` and leaves `.crewrc` unchanged. |
| C-RC-55 | §9.2 | `crew uninstall --save <ref>` (and `crew remove --save <ref>`) deletes that line from the governing `.crewrc`, leaving its other lines and comments as they were, uninstalls the skill the line brought in, and drops its lockfile entry. `--json` carries the reference in `unsaved` and the skill in `removed`. A path given from a subdirectory matches the line written relative to the manifest. Displayed references omit URL fragments, including those in shorthands. |
| C-RC-56 | §9.2 | Under `crew uninstall --save`, a reference that is not a line of the manifest, including a skill name, is a `usage_error` listing it in `details.refs` exactly as typed (C-REF-28 does not apply to this list), and neither `.crewrc` nor any skill changes even when other references given do match. When the removal that follows aborts, the command exits 1, `.crewrc` and `.crewrc.lock` are restored byte-for-byte, and stderr says it was left as it was. |
| C-RC-57 | §9.2 | `crew uninstall --save` with `--dry-run`, `--scope user`, `--all`, `--prune`, `--agent`, with no reference, or with no manifest governing the current directory is a `usage_error`; `.crewrc` is unchanged and none is created. |
| C-RC-58 | §9.2 | In a git repository with a `.crewrc` at the root and in two directories beneath it, bare `crew install` at the root installs each project's skills under that project's own directory, marks each `manifest_owned`, and writes each project's lockfile beside its manifest. `--json` carries the root's result at the top level and the others in `nested`, in path order, each with its `manifest_path`; human output reports each under its manifest's path. With no manifest at the root, the manifests beneath are still applied, all in `nested`. |
| C-RC-59 | §9.2 | Run in a project's directory, bare `crew install` applies that project and those beneath it and leaves its parent and siblings untouched. A `.crewrc` that git ignores is not applied, and outside a git work tree no manifest beneath the governing one is applied. An install with a reference on the command line does not look for nested manifests. |
| C-RC-60 | §9.2 | With several manifests, one that exits non-zero sets the command's exit code (the first such code, when several do) and the others are still applied; one that raises an error fails the command with that error, later manifests are not applied, and earlier ones stay installed. With no active agent every project reports `no_agents: true` and nothing is installed. |
| C-RC-61 | §9.2 | A line dropped from a nested manifest removes that project's copy of the skill and leaves another project's copy of the same skill installed. `crew install --save` and `crew uninstall --save` edit and install the governing project only: the result has no `nested` and projects beneath are untouched. Under `--latest`, a source and ref named by several manifests, in any spelling of the repository §5.4 treats as the same, is looked up once per command; different refs are looked up separately. |
| C-RC-62 | §9.2 | A nested project directory that git lists but that is now a symbolic link out of the repository, and a nested `.crewrc` that is a symbolic link, each fail the command with `manifest_invalid` naming that manifest before anything is installed: neither the repository's other projects nor the link's target receive a skill. The same holds when the link's target has no `.crewrc`, or does not exist. A tracked project deleted from the work tree, with its directory or only its `.crewrc`, is passed over. A project removed or replaced by a link while an earlier project is being installed fails the command with `manifest_invalid` when its turn comes, and the earlier project stays installed. |

### 18.4 Worked examples

These examples are normative — an implementation MUST reproduce the observable behavior described. Fixtures can be synthesized from the descriptions.

#### Example 1: Install a single skill from a local path

**Setup.** A directory `./my-skill/` exists containing:

```
my-skill/
└── SKILL.md
```

Where `SKILL.md` has frontmatter `name: my-skill`, a valid description, and an empty body. The machine has Claude Code detected (its user-scope base directory exists).

**Command.**
```
crew install ./my-skill
```

**Expected observable outcome.**
- Exit code: 0.
- Stdout contains a line indicating `my-skill` was installed into `claude-code`.
- The file `{claude-code-base}/my-skill/SKILL.md` exists and is byte-for-byte identical to the source.
- The file `{claude-code-base}/my-skill/.crew.json` exists, is valid JSON, and has `name: "my-skill"`, `source.type: "path"`, `resolved_sha: null`, and a non-empty `content_hash` prefixed `sha256:`.
- `~/.crew/state.json` contains an entry with `name: "my-skill"` listing `claude-code` in `agents`.

#### Example 2: Install from GitHub pinned to a tag, with subpath

**Setup.** A public GitHub repo `github.com/acme/skills` has a tag `v1.0.0` pointing at a commit where a directory `python/testing/` contains a valid `SKILL.md` with `name: testing`.

**Command.**
```
crew install gh:acme/skills@v1.0.0//python/testing
```

**Expected observable outcome.**
- Exit 0.
- The skill `testing` is installed into every detected agent.
- The marker's `source.type` is `"git"`, `source.url` is `"https://github.com/acme/skills.git"`, `source.subpath` is `"python/testing"`.
- The marker's `ref` is `"v1.0.0"`, `resolved_sha` is the 40-character SHA the tag points at.
- `state.json` entry has `pinned: true` (tag counts as pinned).

#### Example 3: Directory expansion

**Setup.** A repo `gh:acme/skills` has no `SKILL.md` at its root. Its top-level contains three subdirectories — `python-testing/`, `python-linting/`, `python-docs/` — each containing a valid `SKILL.md`. It also contains a `README.md` and a `docs/` directory with no `SKILL.md`.

**Command.**
```
crew install gh:acme/skills
```

**Expected observable outcome.**
- Exit 0.
- Exactly three skills installed: `python-testing`, `python-linting`, `python-docs`.
- `README.md` and `docs/` are ignored.
- `state.json` contains three entries, each with the same `source.url` but distinct `name`.

#### Example 4: Customized skill detected on update

**Setup.** `my-skill` is installed from `gh:me/my-skill` at SHA `aaa111`. After install, the user edits `{claude-code-base}/my-skill/SKILL.md` by hand (the content hash no longer matches the marker). Upstream publishes a new commit at SHA `bbb222`.

**Command.**
```
crew update
```

**Expected observable outcome.**
- Exit code: 0 (customized-skip is a clean outcome, not a hard failure).
- Stdout summary lists `my-skill` as skipped with reason "customized" (or equivalent).
- `{claude-code-base}/my-skill/SKILL.md` is unchanged (user's edits preserved).
- The marker's `resolved_sha` is still `aaa111`.
- `state.json` is unchanged for `my-skill`.

**Command.**
```
crew update --force my-skill
```

**Expected observable outcome after forced update.**
- Exit 0.
- The skill directory contents match the new SHA `bbb222`.
- The marker's `resolved_sha` is now `bbb222` and `content_hash` matches the new contents.

#### Example 5: Error isolation on update

**Setup.** Three skills installed: `a`, `b`, `c`. Skill `b`'s source is at an unreachable URL (simulate with a bad host).

**Command.**
```
crew update
```

**Expected observable outcome.**
- Stdout summary lists outcomes for all three skills: `a` updated or up-to-date, `b` failed with `source_unreachable`, `c` updated or up-to-date.
- Exit code: 1 (at least one hard failure).
- `a` and `c` reflect their latest SHAs. `b` is unchanged on disk and in state.

#### Example 6: Tap re-expansion on update

**Setup.** A GitHub repo `github.com/with-logic/skills` has no root
`SKILL.md`. Its top level contains two skill directories, `alpha/` and
`beta/`, each with a valid `SKILL.md`.

**Command.**
```
crew install @with-logic/skills
```

**Expected observable outcome.**
- Exit 0.
- An auto tap named `skills` is created (or `skills-2`, etc., if name is taken) with `kind: git`, `registered: false`, `url: https://github.com/with-logic/skills.git`.
- Two skills installed: `alpha` and `beta`. Each state entry has `source.tap = "skills"` (the new auto tap), `explicit: true`, and `path` set to its directory inside the tap.

**Setup continues.** The `with-logic/skills` repo maintainers add a
third directory `gamma/` with a valid `SKILL.md` and push to the
default branch.

**Command.**
```
crew update
```

**Expected observable outcome.**
- Exit 0.
- `gamma` is installed into every agent `alpha` and `beta` were installed into, at the same scope.
- `gamma`'s state entry has `source.tap = "skills"` (the same auto tap as `alpha` and `beta`).
- `alpha` and `beta` are reported as updated or up-to-date per normal §10.1 logic.

**Setup continues.** The maintainers later delete `beta/` from the repo.

**Command.**
```
crew update
```

**Expected observable outcome.**
- Exit 0 (upstream deletion is a soft outcome).
- `beta` is reported as `source_gone`.
- `{agent-base}/beta/` is still present on disk, unchanged.
- `state.json` still contains the `beta` entry.
- The user removes it explicitly with `crew uninstall beta` when they decide to.

### 18.5 Test suite

A conformance test suite, packaged separately from this specification, is the authoritative executable form of these criteria. Until published, each criterion above is sufficient to drive ad-hoc tests by any implementation. The suite when it exists will live at a URL added to this section; it will provide fixtures, a runner, and machine-readable pass/fail output keyed by criterion ID.

### 18.6 Ambiguities resolved during drafting

Writing out the criteria surfaced a few holes in the earlier text. Each has since been folded into the main spec, which is normative; this list is kept as a changelog so readers of older drafts can find where the answer now lives.

1. **Exit code for `crew install` with mixed outcomes** (some roots succeeded in ≥1 agent, others failed everywhere) → exit 1. Now stated in §9 step 9's exit-code table. Exit code 2, which older drafts reserved for "nothing was attempted", is not emitted (§15).
2. **Content hash of the empty directory** → `sha256:` + SHA-256 of the empty byte string. Now stated in §12.1; criterion C-HASH-01.
3. **Install order of dependencies** → topological, dependencies before dependents; cycles may be broken in any valid order. Now stated in §9 step 6; criteria C-DEP-01 and C-DEP-08.

## 19. FAQ

1. **Default tap URL and name.** The `core` tap name is fixed in this spec; the URL is implementation-set, though configured in `config.yaml` which is bundled with the app. Once the default tap repo exists, the URL should be added to this document and to the shipped `config.yaml` default.
3. **Project-scope lockfile.** A `crew.lock` at a project's root that `crew install` in that directory restores exactly (npm/bundler style) is an obvious follow-on but out of scope for v1.
4. **Per-agent content overlays.** Some skills might want slightly different instructions per agent. This spec keeps skills agent-agnostic; overlays can be revisited if demand appears.
5. **Renaming on name conflict.** Currently a hard error. An opt-in `--rename-on-conflict` mode could be added later without breaking anything here.
