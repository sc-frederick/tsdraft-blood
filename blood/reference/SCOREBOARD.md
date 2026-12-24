# Scoreboard

Each track keeps its own row. Cases are test cases ported, failing in Blood, and left to port.

| Track           | Done | Failing | Left        | Notes                                                  |
| --------------- | ---- | ------- | ----------- | ------------------------------------------------------ |
| 1 reference     | 211  | 0       | 14          | Scripts, of 225. 13 are track 5's and `write-job-parity` has no replacement. [Below](#the-check-scripts) |
| 2 drawing-tests | 554  | 149     | 10          | By case in [DRAWING-TESTS.md](DRAWING-TESTS.md). Left: `intent` (1), the shape sweep (7 shares) and `time-limit` (2) |
| 3 reading-tests | 0    | 22      | 387         | None is a Blood test yet. 414 recorded cases replay through `dist/replay`: 392 match TypeScript in every call it can replay, 22 do not. Calls to edit, picture and SVG functions are not replayed yet. All 97 `calls` files pass |
| 4 builder       | 531  | 29      | 101         | Whole tests, of the 661 replayed for drawing-tests, so not to be added to row 2. Failing: a builder call differs, in form alone. Left: only other tracks' calls differ, or can't be replayed yet (33). [BUILDER-GAPS.md](../BUILDER-GAPS.md) says which and whose |
| 5 command       |      |         |             |                                                        |
| 6 agents        | 57   | 0       | 0           | Of 60 cases, 3 are in [DROPPED.md](DROPPED.md). Tests: `mcp-tests` 22, `command-feedback-tests` 13, `command-docs-tests` 5, `docs-loop-tests` 2, and 8 live cases in `mcp-live-tests` that CI runs. It also ported track 2's `guide` (3) and `docs-prose` (2) |
| 7 examples      | 6    | 0       | 0           | Kitchen, site plan, shower (2), the 15-sheet plan set and Copperleaf, which also checks its own DXF. Tests still import the TypeScript of the first four |
| 8 tools         | 2    | 0       | 23 scripts  | PNG, install test and preview page done. [SCRIPTS.md](SCRIPTS.md) says what the rest wait for |

TypeScript, JavaScript and npm files left: 457 (started at 915)

## The check scripts

225 `check-*.mjs` compared Blood with TypeScript. 211 are gone: what they compared is saved in `calls`,
`runs` and `data`, or tested in Blood, or [dropped](DROPPED.md#1-reference). These 14 remain:

- 13 in track 5's area, still in `blood/`: `cli-dev-http`, `cli-dev-watch`, `cli-publish`, `dev-command`,
  `edit-module`, `module-host`, `reader-host`, `reader-render`, `render-program`, `render-typescript`,
  `write-cli`, `write-place` and `write-races`. `module-host.mjs`, `reader-host.mjs` and
  `build-module-host.mjs` are with them. They don't run in CI: they need Node and the adapters.
- `write-job-parity` is deleted with nothing in its place. Its edits were TypeScript. It wrote a DWG
  xref and its DXF host in one job, with one picture in both, and compared the pages and PDFs.

| Saved runs of the command and check programs | Runs  |
| -------------------------------------------- | ----- |
| Match the saved output                       | 4,863 |
| Differ from TypeScript, [accepted](CHANGED.md#accepted-differences-from-typescript-091) with a reason | 269 |
| Fail, listed in [FAILING.md](FAILING.md)     | 16    |
| All                                          | 5,148 |

### Calls Blood declined

Of the 131,298 saved library calls, 125,189 give the saved output. Blood declined the other 6,109, as
it did then, and TypeScript answered or refused in its place. The replay only holds that Blood still
declines them, so they are not matches. Many are bad input that both refuse, but nobody has sorted
them. The library's own tests, which the other tracks replay, are the better measure of what is missing.

| Calls | Declined | Of |
| ----- | -------- | -- |
| `author-api` | 1,227 | 2,841 |
| `paragraph` | 1,099 | 40,217 |
| `model` | 830 | 2,165 |
| `dxf-r2018` | 812 | 1,037 |
| `raster` | 470 | 702 |
| `dimension-api` | 457 | 3,850 |
| `object-read` | 358 | 597 |
| `cli-options` | 245 | 2,307 |
| `lint-input` | 99 | 496 |
| `live-render` | 93 | 294 |
| `pdf-pages` | 70 | 88 |
| `path` | 37 | 65 |
| 47 others | 312 | 21,913 |

## Which track has each library test file

Every `test/*.test.ts` is in one list below. Counts are the `test(` calls in the file. A call in a
loop counts once here, and as the cases it makes in the track's own table.

Track 2, drawing-tests: 45 files with 698 cases, the seven shares of `test/shape-sweep/`, and the
7 files with 18 cases that test the TypeScript repository's own tools and pages:
`guide`, `docs-prose`, `plugins`, `lint-ratchet`, `time-limit`, `time-limit-rule`, `verify-tools`.

`blocks` 13, `bounded` 37, `curves` 8, `dimensions` 39, `drawing` 7, `drawn` 19, `format` 7, `gradients` 2, `grid-figure` 2, `images` 24, `inspect-dimensions` 17, `inspect-over` 10, `inspect-scale` 16, `inspect` 42, `intent` 16, `layouts` 30, `leaders` 11, `leader-tips` 11, `linetypes` 8, `measure` 7, `model-colors` 4, `named-linetypes` 5, `paragraphs` 22, `patterns` 8, `pdf-links` 11, `pdf-pages` 24, `pdf` 12, `place-callouts` 74, `plan-set` 1, `point-options` 3, `points` 11, `polylines` 25, `printed-heights` 5, `rules` 38, `shapes` 12, `shape` 4, `standard-lint` 30, `standard` 17, `tables` 23, `text-font` 10, `truetype` 2, `underlays` 10, `unknown-options` 5, `viewport-notes` 6, `xrefs` 10.

Track 3, reading-tests: 24 files with 409 cases.

`edit-additions` 24, `edit-change` 26, `edit-copy` 30, `edit-mirror` 7, `edit-notes` 3, `edit-revision` 40, `edit-upright` 4, `edit-xref` 16, `edit` 19, `export` 27, `inspect-read-text` 15, `modeler` 5, `ole-picture` 8, `plot-ink` 5, `read-dwg` 3, `read-fields` 23, `read-fuzz` 16, `read-kept` 6, `read-leader-fields` 14, `read-part` 12, `read-picture` 28, `read-questions` 10, `read` 62, `write-dwg` 6.

A file goes with what it asserts, not what it calls: `inspect-over` checks a new drawing over a
file, so it is track 2's, and `export` checks the written DXF, so it is track 3's. The helpers in
`test/` without `.test.ts` hold no cases and go with the files that import them.

## What the recorded library tests need from the builder

For track 4. Each line of `/tmp/library-check rules drawn leaders blocks drawing format` that names a
builder call and an error text is a refusal the builder words otherwise or does not make. The
[README](README.md) says how to run it. The largest groups are paragraph codes, records a standard
rules out, names (the reference starts with `Layer "A":`), undefined linetypes and pens, and an
insert's scale on its attributes.

`parse_paragraph(value)?.problem` in `paragraph-text.blood` gives the reference's words for every
paragraph the builder must refuse, about 28 of these refusals. `measure_text`, `layout_paragraph`
and `measure_paragraph` in `text-measure.blood` measure as `measureText` and the rest do.
