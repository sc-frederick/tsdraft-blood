# All-Blood experiment

An experiment on the branch `experiment/all-blood`: tsdraft with no TypeScript, no Node and no npm.
It started from `blood` at `0ed4842` (tsdraft 0.9.1). `blood`, `main` and their worktrees belong to
other work. Never push to them, merge into them or edit them.

## The goal

A person or agent with only the Blood toolchain can write a drawing in Blood, render it, preview it,
plot it, export DXF and DWG, and read and edit existing files. Output matches tsdraft 0.9.1.

At the end the branch has no `.ts`, `.mjs` or `.js` file, no `package.json`, lockfile or tsconfig, and
no step that needs Node. The one exception is script inside the preview page, because browsers run
nothing else. Keep it small. Outside `.repos/`, this must print nothing:

    git ls-files | grep -E '\.(ts|mts|mjs|cjs|js|jsx|tsx)$|package\.json|pnpm|tsconfig'

This is one half of a comparison, so honest results matter as much as finishing. If something can't
be done well in Blood, say so with the evidence.

## Decisions

- **Drawings are Blood files.** A drawing file exports
  `pub fn drawing() -> tsdraft.DrawingBuilder fails { tsdraft.DrawingError }`. An edit file exports
  `pub fn edit(...)` over a `ReadDrawing`. The command track settles the exact form and the loading.
- **The builder is `DrawingBuilder`** in `blood/builder.blood`. The edit SDK is `reader-sdk*.blood`.
  Extend these. Don't write a second one.
- **The command is `tsdraft`,** one native program. `tsdraft render plan.blood` compiles the file,
  keeps the result while its sources are unchanged, and runs it.
- **The reference is frozen data.** Outputs of the TypeScript 0.9.1 are captured once into
  `blood/reference/` with their inputs, and Blood tests compare with them. Where bytes were compared
  before, compare bytes. Keep large outputs as hashes plus enough to debug a mismatch. The whole folder
  stays under 50 MB.
- **Tests are ported, not dropped.** Each TypeScript test case becomes a Blood test, or a line in
  `blood/reference/DROPPED.md` with the reason. "It tested a TypeScript type" is a reason. "It fails"
  is not: list a failing case as failing.
- **Generated Blood files become source.** Their generators read TypeScript, so they go once a
  file's output is final.
- **Easy for agents to write.** Blood drawings cost about 1.5 times the text of TypeScript ones.
  Look for ways to cut that: short imports, plain numbers for optional fields if Blood allows it,
  helpers for common shapes. An error in a drawing should name the file and line.

## The agent loop (added after the first hour)

The command no longer copies the npm command. Drawing output stays identical to 0.9.1: JSON, DXF, DWG,
SVG, PDF, and the rules and words of a refusal. How an agent works with the command is ours to redesign.

Compiling is the slow step and running is nearly free, so:

1. **Compile while the agent thinks.** A background session watches a drawing's sources and compiles on
   save. `tsdraft render` uses that result, or waits for the one in progress. An agent shouldn't have to
   manage the session, and every command still works without one. It never answers from old sources.
2. **Report what changed.** A render compares itself with the last one of that drawing. It says per sheet
   what was added, removed, moved or reworded, which problems are new or fixed, and that the other sheets
   are unchanged, with a before-and-after picture of just the changed area. The full report is there when
   asked for. A first render has nothing to compare with and says so.

A session listens only to its own user on this machine, runs only drawings that user has named, keeps
the checks on what a drawing may do, and ends by itself when idle. It leaves no process behind.

Later, if 1 and 2 work: named dimensions that change without compiling, asking which line drew a point
on a sheet, and one answer with compile errors, refusals and warnings together. Don't start these yet.

Track 5 owns the design and writes it in `blood/AGENT-LOOP.md`. Track 6 teaches it. A `cli/test` case
that only fixes npm's flags, layout or wording may go in `DROPPED.md`, naming what replaces it. Cases about
safety, lost work, broken files or drawing output still get ported.

## Tracks

| Track | Owns |
| --- | --- |
| 1 reference | `blood/reference/`, the Blood test harness, CI, the scoreboard, final removal of `src/` and `cli/` |
| 2 drawing-tests | Library tests about making, checking, drawing and plotting |
| 3 reading-tests | Library tests about reading, editing and writing DXF and DWG |
| 4 builder | `DrawingBuilder`: every method and option of `src/drawing.ts`, errors with file and line, the shorter form |
| 5 command | `render`, `dev`, `shows`, `write`, loading `.blood` files, project files, the read cache |
| 6 agents | `mcp`, `docs`, `feedback`, `export`, all guides, skills and plugins, rewritten for Blood |
| 7 examples | Everything in `examples/`, written by hand in Blood as a user would |
| 8 tools | PNG output, fonts, images, generators, build and check scripts, install and packaging |

Work in your own area. For a change in another's area, keep it small and say so in the commit.
Delete a TypeScript or JavaScript file when the thing that replaces it passes and nothing left uses it.

## Working rules

- Start with `git fetch origin && git switch -c all-blood/<track> origin/experiment/all-blood` in the
  worktree you were given. Use only that worktree. Never use bare `git stash`: the stash is shared.
- Toolchain: `~/.local/share/tsdraft-all-blood/bin/blood` (0.0.19, with LLVM). Don't install another or
  change it. Read `.repos/blood/skills/blood/SKILL.md` before writing Blood.
- This machine is omabox. Editing, `blood check` (about 3 s), dev builds (about 7 s) and single tests run
  here. Run release builds, full suites, fuzzing and benchmarks in Boat or CI.
- Boat: `~/.local/share/tsdraft-all-blood/bin/boat` runs the CLI signed in on another machine. It passes
  stdin through, so add `</dev/null` in scripts. File paths in its arguments are paths on that
  machine, so clone this public repo inside the sandbox or pipe files through `boat exec`. One
  sandbox per track, default size, with `--ttl`, named `allblood-<track>`. Reuse it, stop it when you
  end your turn for any reason, and check that it stopped. Touch no other sandbox. Never put
  credentials in one.
- Split slow work into independent parts and run them together. Keep a measuring script to about a
  minute unless the answer needs longer. Still run every normal check.
- Kill a process only by a PID you checked is yours.
- Never consult the source of another DWG reader or writer, whatever its licence. See
  `docs/agents/reading.md`.
- Start no subagents. Send no names, emails or project details to outside services. Don't contact
  Blood's maintainers. Put compiler bugs, with a small case, in `blood/COMPILER-NOTES.md`.
- Commits are small, with plain messages ending in
  `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Merging

Push finished pieces to `experiment/all-blood` yourself, often:

1. Merge `origin/experiment/all-blood` into your branch.
2. Run `blood check`, `blood lint` and the tests for what you touched.
3. `git push origin HEAD:experiment/all-blood`. If it is refused, repeat. Never force.

Don't open pull requests. Don't leave the branch unable to build. If you find it broken, fix it if it's
small, or tell the owner's track in the commit and carry on.

## Reporting

Keep your row in `blood/reference/SCOREBOARD.md`: cases done, failing and left. End with a report under
400 words: what works and how you checked it, exact counts, what fails or was skipped, what was slower
or harder than in TypeScript, and what you'd do next. Don't call something done if a check is missing.
