# The text an agent reads

Rules for agents who change what an agent using tsdraft reads: the guide in `docs/guide.md`, which is
also the skill `draw`; the primer in `docs/blood.md`; the other pages in `docs/`, which `tsdraft docs`
prints and `tsdraft mcp` serves as the skill's files; the MCP server's instructions and its tools'
descriptions (`blood/command-mcp.blood`, `blood/command-mcp-execute.blood`); each command's `--help`
(`blood/command-help.blood`); and the words of a refusal or a diagnostic. [README.md](README.md) has the
rules that hold for every change.

## What the text is for

In this order:

1. The interface: the commands and tools, what they really print, what each promises, and the
   facts a model cannot know from its training, such as a limit of the format or a rule of the
   leading CAD app that tsdraft holds.
2. The check loop: how to check each change, and what a clean check does not establish. A build
   with no diagnostics says the file is valid, not that it is the drawing meant.
3. Strategy, only where an agent went wrong without it.

Every line costs each agent that reads it, on every run. A line that does none of the three
comes out.

## Before adding a line

Ask these in order, and stop at the first yes, except that a yes to the third sends the line to
the guide and the questions after it still apply.

1. **Can the tool say it instead?** A refusal or a diagnostic is read at the moment it matters,
   by the agent it concerns. Fix the tool; the text then needs a clause at most.
2. **Is it said already?** Each fact has one home. Everywhere else links to it.
3. **Does only some work need it?** Then it goes in the page the guide's first table sends that
   work to, not in the guide, which every run reads whole.
4. **Would a capable agent do it right anyway?** Then leave it out.
5. **What is the evidence?** The pull request names what an agent did wrong without the line:
   a transcript, an eval run or a note from a trial. With none, the line waits.

When a line goes in, look for one to take out.

## Where each thing goes

| What | Where |
| --- | --- |
| What every drawing needs: setup, the loop, the checks | `docs/guide.md`, which is the skill |
| What an agent needs to write Blood at all | `docs/blood.md`, under 1,500 tokens |
| What every MCP run needs before the skill is read | The server's instructions |
| What one tool or argument does | Its description in `blood/command-mcp.blood` |
| What some drawings need: a kind of entity, sheets | Its page, routed from the guide |
| A command's arguments and what it prints | `docs/command.md`; `--help` is short |
| What to do when a call is wrong | The refusal or diagnostic itself |
| How tsdraft works inside | A page in `docs/agents/` |
| What changed and when | `CHANGELOG.md` |
| Why a line was added or cut | The pull request |

## Writing it

- Show the real command and the output it really gives, cut to the part that matters, never
  a made-up one.
- Run every command and snippet before it ships, and again when what it shows changes. The tests build
  every `blood` sample in the pages, the skills and the readmes, and draw the guide's drawing to compare
  what the guide says `render` prints (`blood/docs-loop-tests.blood`). A sample that is part of a drawing
  gets the rest from `blood/doc-samples-given.blood`. Mark one that must not build as `text`.
- A number names where it comes from: a limit in the code, the format, or a run that was
  measured.
- Name a Blood call as Blood spells it, `text_height` and not `textHeight`. The names of fields in JSON
  keep their own spelling.
- Say what a check does not establish, beside what it does.
- Keep a fact's condition with it. "Only where…" and "unless…" are what a short line drops first.

## What a message shows

`blood/message-words_tests.blood` reads every message in the sources and fails when one breaks these.

- A message shows Blood that compiles when it is pasted into a drawing: `d.text_style("NOTES", "Arial")`, not
  `d.text_style(name, font)`. Each call and option a message shows is also in the samples at the end of that
  test, which build.
- An option has the name its call gives it. A key of a standard's JSON is in quotes, such as `"textRoles"`.
- No message shows TypeScript: a name in camel case, options in braces, `[x, y]` or `undefined`.

## A rewrite

A rewrite is the guide or a section of it written again, a method changed, or a section cut.
Check it two ways before it merges.

1. **An A/B run in the eval**, old text against new on the same tasks. The eval lives outside
   this package, and running it is its own job.
2. **An audit against the old text**, by two readers in turn. Each lists, for every passage of
   the old text, where it now lives, or that it was rightly cut, or that it was lost. The second
   reads the old and new text alone, without the first's account.

What goes missing most is a fact's condition. Put each lost fact back as a clause where it
belongs, and list in the pull request what was rightly cut, so a reviewer can disagree.
