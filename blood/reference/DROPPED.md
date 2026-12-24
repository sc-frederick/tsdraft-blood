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

## 3 reading-tests

Of the recorded library calls:

- `tsdraft_rewrite_supported`, 269 calls in `live-rewrite` and `edit-dwg`: a JavaScript adapter asked
  whether Blood could make an edit, and called TypeScript if not. Blood now makes them all.
- `tsdraft_edit_dxf`, 12 calls in `live-rewrite`, `edit-dxf` and `lint-edit`: TypeScript worked out each record's
  changes and Blood only joined the bytes. `dxf-edit.blood` does both, and the calls that give a whole
  edit and its file are kept.

Of the 414 recorded test cases, by [case](READING-TESTS.md), 4 have no Blood test:

- `edit-change/05`: a replacement that splits a pair of surrogates. Blood text is UTF-8, so no
  program can hand over half of a pair.
- `read/04`: `readDXF` of a number, an array or `null`. `ReadDrawing.open` takes bytes, and the compiler
  refuses the rest.
- `read/05`: a stream that gives chunks other than bytes, or an error of its own. Blood reads a file whole.
- `read/10`: tsdraft's own SHA-256 fed in chunks. Blood uses the standard library's.

Of the cases that are replayed, these calls are left out:

- `edit-xref/03` calls 40, 41, 43 and 44: paths and names with half of a surrogate pair, as above.
- `edit/05` calls 10 and 11: TypeScript gave `Cannot read properties of undefined (reading 'entities')`
  for a read without geometry. Blood says that the read has no geometry.
- `read-picture/12` call 2: an xref named `__proto__`, which the recording lost.
- `read-picture/23` call 2 and `read-picture/25` call 1: reads that name each other in a cycle. In Blood
  the reads of xrefs are a tree of up to 256 reads and 16 levels. A nested attachment has a test by hand.
- `read/39` calls 3 and 4: a getter and a hole in an array, which JSON can't hold.
- `write-dwg/05` calls 1, 2 and 4: the test took a font out of TypeScript's table of widths while it ran.
  Every font of Blood's table has its widths.
- `edit-additions/20` call 19 and `edit-change/26` call 13: the test gave a reader of its own that hid a
  link, and a smaller limit. Each has a test by hand.

Steps inside TypeScript that have no call in Blood, but whose results are replayed in the same case:
`arcPoint`, `costOf`, `dxfEditor.links`, `dxfEditor.records`, `fieldReachOf`, `leaderCount`,
`replacement` and `sideArc`. `activeView`, `partFilter`, `plotGrays` and `readDXFDocument` are tested by hand.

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
