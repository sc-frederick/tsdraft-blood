# TypeScript tests with no Blood version

One line per case, with the reason. A failing case is not dropped: count it as failing in
[SCOREBOARD.md](SCOREBOARD.md). Keep to your track's section, so merges stay simple.

## 1 reference

Of the `check-*.mjs` comparisons:

- `snapshot` and `engine`: how JavaScript packed a drawing for the library, and that the native and
  WebAssembly builds answered alike. There is one program now, and it reads the drawing itself.
- The fallback cases in the `-api` scripts, where a Proxy, a getter or an iterator made the JavaScript
  adapter call TypeScript instead. No such values reach Blood.
- `corpus` and `preview-corpus`: they ran the TypeScript library's tests on both. Those tests are
  recorded in `data/library`, and tracks 2, 3 and 4 replay them.
- `cli-project-fonts` 1 3 5 14: they ran resvg. `pixels_tests.blood` compares with its pictures.
- Runs whose drawing, edit or reader was a JavaScript or TypeScript module. Blood files replace them.
- `command-feedback` 24: it depended on the time of day. `command-feedback-tests.blood` tests that limit.

## 2 drawing-tests

12 cases. Their ids are the ones in [DRAWING-TESTS.md](DRAWING-TESTS.md).

- `bounded/28`, "polylines that share a long list of points, each with lists or a width of its own, are
  boxed in a bounded time". 2,000 polylines hold one list of 1,000,000 points. JSON would write each
  polyline a copy.
- `polylines/23`, "lint stops where toDXF would, on polylines whose boxes pay for a list read again".
  The limit counts a list each time another polyline shares it. TypeScript has no limit on copies of
  the list, nor does Blood.
- `rules/16`, "the blocks leaders place are found reading a list many layouts share once", and
  `standard-lint/18`, "layouts that share one list pay for it, so their checks stop at the limit". Both
  count the reads of one list that 1,000 or more layouts share.
- `format/03`, "canonical JSON counts an object's keys against its budget before it reads a value", and
  `tables/17`, "a table style whose read throws keeps its name in lint and is missing from pictures".
  Both give an object with getters.
- `images/19`, "a clip many images share is read once a picture, and one with other keys is refused". It
  counts reads through a proxy, and gives a list with a named field.
- `standard-lint/22`, "lint stops at the first empty slot of a list, as the other rules do". No JSON list
  has an empty slot.
- `standard-lint/20`, "a check that throws on a value another rule reports is left out, and a bug is not".
  It tests a helper that catches a RangeError and passes on a TypeError.
- `shape/02`, "each share of the sweep has its test file". It looks for the TypeScript files.
- `time-limit`, both cases. They test the helper that scaled the TypeScript tests' time limits.

## 3 reading-tests

Of the recorded library calls:

- `tsdraft_rewrite_supported`, 269 calls in `live-rewrite` and `edit-dwg`: a JavaScript adapter asked
  whether Blood could make an edit, and called TypeScript if not. Blood now makes them all.
- `tsdraft_edit_dxf`, 12 calls in `live-rewrite`, `edit-dxf` and `lint-edit`: TypeScript worked out each record's
  changes and Blood only joined the bytes. `dxf-edit.blood` does both, and the calls that give a whole
  edit and its file are kept.

## 4 builder

## 5 command

## 6 agents

`cli/test` had 60 cases for `mcp` (35), `docs` (5), `feedback` (19) and the guide (1). 57 are Blood tests
now, and these 3 have none:

- `mcp`, "MCP answers over a socket pair that Node did not recognize as its standard streams". It tested
  how Node opens its own standard streams. Blood reads file descriptor 0.
- `mcp`, "a waiting process that died is not given the next program". Node kept a warm process for the next
  program. Blood starts one for each program, so none waits.
- `feedback`, "with feedback off, the command loads nothing of it beyond the mode". It counted the modules
  Node loaded. One native program has none to load. That nothing is kept or sent is still tested.

Three are ported in part. "programs at once, and one cancelled as it starts, leave one process waiting"
tests the queue and the cancelled call, since there is no waiting process to count. The two about
`check` running `tsc` test the same turn of the loop with the Blood compiler, which `render` and
`execute` run themselves.

`render`'s cases about the JSON brief test the change report instead, which is what the tool answers now.
There was no `export` command in the TypeScript.


## 7 examples

## 8 tools

These tested the TypeScript repository's own lint and test tools, which are gone.

- `lint-ratchet`: "the shared rules report each pinned rule by the code the pins name" and "the
  files that may take unknown input hold as much of it as their pins say". Both read oxlint's rules.
- `time-limit-rule`: all 5 cases. They tested an oxlint rule about time limits in TypeScript tests.
- `verify-tools`: "the test reporter prints one line for a pass, and each failure with its error"
  and "lint fails on a warning and a disable comment, and its baseline only shrinks".

Both `plugins` cases are ported, in [plugin_tests.blood](../pack/plugin_tests.blood).

Scripts removed with their subject:

- `check-package.mjs`, `check-addon.mjs`, `scripts/package-smoke.ts`, `scripts/node-consumer.mjs` and
  `scripts/library-alone.ts` tried the npm archives, the Node addon and the library in a browser.
  [pack/check.blood](../pack/check.blood) tries the archive people install now.
- `check-cli-raster.mjs` compared the PNG text and pens with the SVG that `cli/src/png-input.ts` made
  for resvg. [pixels_tests.blood](../pixels_tests.blood) compares the pictures with resvg's.
