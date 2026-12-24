# Scoreboard

Each track keeps its own row. Cases are test cases ported, failing in Blood, and left to port.

| Track           | Done | Failing | Left        | Notes                                                  |
| --------------- | ---- | ------- | ----------- | ------------------------------------------------------ |
| 1 reference     | 0    | 0       | 225 scripts | Harness and capture work. `check-*.mjs` not yet ported |
| 2 drawing-tests | 554  | 149     | 10          | By case in [DRAWING-TESTS.md](DRAWING-TESTS.md). Left: `intent` (1), the shape sweep (7 shares) and `time-limit` (2) |
| 3 reading-tests | 0    | 22      | 387         | None is a Blood test yet. 414 recorded cases replay through `dist/replay`: 392 match TypeScript in every call it can replay, 22 do not. Calls to edit, picture and SVG functions are not replayed yet. All 97 `calls` files pass |
| 4 builder       | 531  | 29      | 101         | Whole tests, of the 661 replayed for drawing-tests, so not to be added to row 2. Failing: a builder call differs, in form alone. Left: only other tracks' calls differ, or can't be replayed yet (33). [BUILDER-GAPS.md](../BUILDER-GAPS.md) says which and whose |
| 5 command       |      |         |             |                                                        |
| 6 agents        | 57   | 0       | 0           | Of 60 cases, 3 are in [DROPPED.md](DROPPED.md). Tests: `mcp-tests` 22, `command-feedback-tests` 13, `command-docs-tests` 5, `docs-loop-tests` 2, and 8 live cases in `mcp-live-tests` that CI runs. It also ported track 2's `guide` (3) and `docs-prose` (2) |
| 7 examples      | 6    | 0       | 0           | Kitchen, site plan, shower (2), the 15-sheet plan set and Copperleaf. Tests still import the TypeScript of the first four |
| 8 tools         | 2    | 0       | 120 scripts | PNG, install test and preview page done. [SCRIPTS.md](SCRIPTS.md) says what the rest wait for |

TypeScript, JavaScript and npm files left: 915 (started at 915)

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
