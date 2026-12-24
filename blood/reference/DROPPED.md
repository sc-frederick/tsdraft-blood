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

Random files and edits, answered by both libraries, show these differences that stay:

- An edit that catches the refusal of `row` or `revision_row` and carries on: TypeScript keeps the copies drawn
  before the refusal and refuses the row a second time. Blood leaves the edit as it was.
- Two layers in a DWG whose names differ only by the Greek final sigma, `ΟΔΟΣ` and `οδοσ`: TypeScript writes both,
  which AutoCAD takes as one. Blood takes them as one.
- Pictures of damaged files: a coordinate that is not a finite number, a stretched circle whose first turn is
  written `-90` or `90`, and a point drawn at no size.
- Edits of damaged DWG files, 9 of 30,852: which of two problems is named first, and a copy in a file with two
  layouts of one name.
- Names in damaged files: a `\U+` escape in a layout's name, and bytes that are no text in the name of a block.
- A read of more than 128 MB as JSON is refused, the limit of npm's command. TypeScript's library had none.
- Letters added in Unicode 16 and 17 may match in one library and not in the other, by the table each holds.

## 4 builder

## 5 command

106 of the 276 cases. [COMMAND-TESTS.md](COMMAND-TESTS.md) says where each of the other 170 is.

- A drawing can only write to its output. It can start no process, so nothing holds its pipes.
  - `render`: "a timeout ends a build whose pipes a child of the drawing holds"; "a successful build does not wait for a child holding its pipes".
- Every build is a new process of a compiled program. It has no worker to imitate and no answer left from an earlier build.
  - `render`: "a drawing file cannot answer as the worker"; "a drawing file cannot extend its timeout by imitating a read"; "a second stale answer from a child that loaded nothing fails the build".
  - `write`: "write's reasons for a malformed answer are grammatical".
- It tested a JavaScript value or loader: a CommonJS module.
  - `render`: "a drawing file Node reads as CommonJS says how to make it a module".
- There is one library, the command's own, so no other copy of tsdraft can be older or missing something.
  - `render`: "a drawing is checked and drawn by its project's copy of tsdraft"; "an intent that the drawing's copy of tsdraft cannot check is warned of, never passed over"; "a copy of tsdraft from before the SHX names is given the shape files under its own names"; "a standard that the drawing's copy of tsdraft cannot check is warned of, never passed over"; "render --drawing-json refuses an absolute shape file a copy from before the SHX names gives as `shape`"; "a view gets the far-from-origin warning from a copy of tsdraft that writes it where the drawing is"; "--over and --leader-layers that the drawing's copy of tsdraft does not read are warned of".
- It tested a JavaScript value or loader: `NODE_OPTIONS`. The compiler gives each call its place.
  - `render`: "dev's calls name the place a formatter preloaded through NODE_OPTIONS gives".
- It tested a JavaScript value or loader: an error without a stack. The compiler gives each call its place.
  - `render`: "dev's calls keep each sheet's layout and viewports when no stack can be read".
- It tested a JavaScript value or loader: a link in `node_modules`.
  - `render`: "dev rebuilds when a package link in node_modules is pointed at another folder".
- It tested a JavaScript value or loader: a getter.
  - `render`: "a getter in the export `standard` never runs: lint's error stands, with exit 2".
- It tested a JavaScript value or loader: a proxy.
  - `render`: "a refused standard gives no preview, and a proxy is never asked: exit 2, not a timeout".
- The compiler refuses an unknown field in every build, so none reaches render.
  - `render`: "render catches an unknown key in a variable without a type check".
- It tested a JavaScript value or loader: an array with extra keys.
  - `render`: "render --drawing-json refuses a list with a key past its items".
- Blood draws the PNGs in the command. There is no renderer process to die.
  - `render`: "render says which picture the renderer died on, and gives the rest".
- Plots are not sent between processes, so none can fail to be sent.
  - `render`: "a plot that cannot be sent fails alone, and the next plot runs".
- Reads count against one limit for the whole build, not a share of it. The two cases about an edit that never returns are ported.
  - `edit`: "write's xref reads share the edit's deadline, skipping those out of time".
- An edit file is compiled and run once, and applied to the bytes that were already read. There is no second load to differ.
  - `edit`: "render --dxf of an edit file writes nothing when the edit names another source than it built"; "render --dxf of an edit file writes nothing when the edit names another SHA-256 as it is applied"; "render --dxf of an edit file writes nothing when a later load drops a sheet its build named"; "render --dxf of an edit file writes nothing when the edit it loads again is not the one it previewed"; "render --dxf of an edit file writes nothing when its source is a link pointed elsewhere after the build".
  - `write`: "write refuses an edit file that names other sheets when loaded again, and keeps its deadline"; "write never replaces the file its edit's process read, though a link led elsewhere at the first load".
- The edited copy is made in memory. A render has no folder of its own to remove.
  - `edit`: "render --dxf of an edit file removes its write's folder when it is ended".
- Blood reads DXF and DWG files itself, so there is no reader package to find, load, choose, limit or warn of.
  - `read`: "the readers are the dependencies of the project whose tsdraft is the one running"; "two readers of one extension are refused, and --reader picks one"; "a folder that lists tsdraft and resolves another copy stops the walk"; "a project inside an input path is not used"; "a dependency that resolves inside an input path is not a reader"; "a folder whose tsdraft is another copy finds readers where the running tsdraft finds them"; "the walk from the running tsdraft's own install passes over the paths given to read"; "a found reader is used whatever tsdraft it would load: one that refers to itself, and one whose editor has its own"; "a reader denied a file it reads as it loads says which, and to link its tsdraft only for tsdraft's"; "a reader whose error cannot be inspected, or holds a denial past eight causes, keeps its own message"; "a reader that fails to load for any other reason keeps Node's message"; "a reader that cannot load gives its reason where its file is left out: an xref in render, the file in shows"; "the count of xrefs not given keeps one whose own warning a drawing of its name made moot"; "render never takes a reader from the folder of the drawing it was given"; "a read comes back checked, with the reader that read it"; "a reader is given none of the command's secrets, proxies or NODE_OPTIONS"; "a read in format 0 comes back in the current format, and one with format 1's fields or a later format is refused"; "at most two reads run at once, across callers"; "a reader that holds ever more memory is ended at its heap, with no core"; "a reader may not write files, and may import tsdraft through pnpm's link"; "a reader may not start a process or a worker, or read outside the two packages"; "a DWG needs no package and still respects the user's choice of reader"; "the core reads a DXF in a process of its own"; "the reader gets the entire input pipe even when Node presents an empty stdin".
  - `write`: "write refuses a DWG when --reader names a package that reads DWG files and edits none".
- The command reads files itself. Ending it ends the read.
  - `read`: "a command ended by SIGTERM ends its reads, and then ends by SIGTERM".
- It replaced Node's file functions inside the process to win a race. Blood opens files without following links and compares their identity before it publishes; `write-live-tests.blood` races a real write from outside.
  - `write`: "write reads no link put at the source's real path after it was found"; "write does not read a source through an ancestor link put at its real path"; "readRecord does not follow a link swapped in after lstat".
- No process of the command waits with a library loaded. The session's own checks (`session-live-tests.blood`) replace these cases.
  - `warm`: all 19 cases.
- Blood keeps no reads. It reads each file again, so none can be out of date.
  - `read-cache`: all 12 cases.
- It tested npm's reading and drawing of parts of a file for speed. Blood reads and draws whole files, and saved runs hold the pictures.
  - `xref-reads`: "a partial edit suggests blocks to the sheet reader without supplying its geometry"; "an edited attachment shares a complete read but keeps only its own window"; "a missed layout, refusal, missing block or capped model falls back to a fresh read"; "xrefDeadline keeps 30 s or a quarter of the edit's time for the edit and its checks"; "editXrefs caps one read at 120 s and skips the reads the shared deadline reaches".
  - `xref-areas`: all 4 cases. Blood reads by area only a file that holds more than a read keeps. `media-size-tests.blood` checks that through `write`.
  - `sheet-preview`: all 4 cases.
  - `fields`: "the preview keeps fragments only while no picture ran out of its work on fields, and no text of fields is new".

Also dropped:

- `--reader`, `module-host.mjs` and `reader-host.mjs`. They ran npm reader packages and TypeScript modules.
  Blood reads DXF and DWG files itself and compiles `.blood` files. `--reader` is refused in those words.
- npm's flags about TypeScript, and `--brief`. The report of what changed is what a render prints now, and
  `--json` gives the full one.
- The 13 `check-*.mjs` still in `blood/`. Each compared the command with npm's or raced it from Node:

| Script | What replaces it |
| --- | --- |
| `cli-dev-http`, `cli-dev-watch`, `dev-command` | `command-live-tests.blood`, `cli-dev-watch-tests.blood`, the saved `dev-command` runs |
| `cli-publish` | The saved `cli-publish` runs, and four writes at once in `write-live-tests.blood` |
| `write-place`, `write-races` | `write-live-tests.blood` |
| `write-cli` | The saved `npm-write*` runs |
| `edit-module`, `render-program`, `render-typescript` | The saved runs of the same names, `command-render-cases-tests.blood` |
| `module-host`, `reader-host`, `reader-render` | Nothing. The hosts are gone |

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
