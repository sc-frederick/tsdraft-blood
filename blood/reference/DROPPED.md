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

Of the 698 library tests about making, checking and drawing, 21. `library-tests/by-hand.json` holds the
same list, which `tests.mjs` counts from.

- `bounded` 28 29 30 34, `polylines` 23, `rules` 16 and `standard-lint` 18 made one list in memory that many
  entities share, and counted the reads. JSON, which is all Blood reads, writes each list out.
- `format` 3, `images` 19, `standard-lint` 20 and 22 and `tables` 17 gave values only JavaScript has: getters, a
  Proxy, functions that throw and arrays with empty slots.
- `inspect` 27, 30 and 33 asked an internal function for the linework checks without a plot scale. Every
  call a program can make checks linework at a scale.
- `standard-lint` 15, 23 and 28 called the checks of a standard on malformed drawings, or with a budget of
  TypeScript's own steps. Blood names what is malformed and stops, before any standard.
- `place-callouts` 70 gave an internal check a note's own path. Blood's search checks its notes itself.
- `paragraphs` 4 laid out 2,000,000 characters. Blood stops at 64 MiB of layout and says so.
- `shape` 2 checked that each share of the shape sweep had a TypeScript test file.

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
