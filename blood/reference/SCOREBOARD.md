# Scoreboard

Each track keeps its own row. Cases are test cases ported, failing in Blood, and left to port.

| Track           | Done | Failing | Left        | Notes                                                  |
| --------------- | ---- | ------- | ----------- | ------------------------------------------------------ |
| 1 reference     | 225  | 0       | 0           | Scripts. 13 are replaced but not yet deleted. [Below](#the-check-scripts), with the saved runs and calls |
| 2 drawing-tests | 696  | 0       | 0           | Of 708, with 12 in [DROPPED.md](DROPPED.md#2-drawing-tests). 671 are replayed, 18 written by hand and 7 are the shares of the shape sweep. 555 of the replayed match in full. The other 116 leave out calls: 86 that differ for a reason, 107 the Blood compiler refuses, 480 on values no JSON holds, and in 18 tests all but a sample. [DRAWING-TESTS.md](DRAWING-TESTS.md) has each |
| 3 reading-tests | 410  | 0       | 0           | Of 414, 4 are in [DROPPED.md](DROPPED.md#3-reading-tests). 380 are replayed and 30 have a test by hand, by case in [READING-TESTS.md](READING-TESTS.md) |
| 4 builder       | 638  | 0       | 0           | Whole tests, of the 661 replayed for drawing-tests outside `bounded`, so not to be added to row 2. [BUILDER-GAPS.md](../BUILDER-GAPS.md) names the other 23 |
| 5 command       | 170  | 0       | 0           | Of 276 cases, by case in [COMMAND-TESTS.md](COMMAND-TESTS.md): 109 are saved runs of npm's command, 42 Blood tests and 19 live checks. 106 are in [DROPPED.md](DROPPED.md#5-command) |
| 6 agents        | 57   | 0       | 0           | Of 60 cases, 3 are in [DROPPED.md](DROPPED.md). Tests: `mcp-tests` 22, `command-feedback-tests` 13, `command-docs-tests` 5, `docs-loop-tests` 2, and 8 live cases in `mcp-live-tests` that CI runs. It also ported track 2's `guide` (3) and `docs-prose` (2) |
| 7 examples      | 6    | 0       | 0           | Kitchen, site plan, shower (2), the 15-sheet plan set and Copperleaf, which also checks its own DXF. Tests still import the TypeScript of the first four |
| 8 tools         | 2    | 0       | 23 scripts  | PNG, install test and preview page done. [SCRIPTS.md](SCRIPTS.md) says what the rest wait for |

TypeScript, JavaScript and npm files left: 426 (started at 915)

## The check scripts

225 `check-*.mjs` compared Blood with TypeScript. 212 are gone: what they compared is saved in `calls`,
`runs` and `data`, or tested in Blood, or [dropped](DROPPED.md#1-reference). 13 remain in `blood/`, in track
5's area. Nothing needs or runs them, and [DROPPED.md](DROPPED.md#5-command) says what replaces each. They can
be deleted, and so can `cli-dev-watch-driver.blood`, which only one of them used.

| Saved runs of the command and check programs | Runs  |
| -------------------------------------------- | ----- |
| Match the saved output                       | 4,974 |
| Differ from TypeScript, [accepted](CHANGED.md#accepted-differences-from-typescript-091) with a reason | 347 |
| Fail, listed in [FAILING.md](FAILING.md)     | 0     |
| Fail, not listed: `cli-project-media` 15 16, since `7cf4b020` raised the media limit | 2 |
| All                                          | 5,323 |

### Calls Blood declined

Of the 127,700 saved library calls, 122,769 give the saved output. Blood declined the other 4,931, as
it did then, and TypeScript answered or refused in its place. The replay only holds that Blood still
declines them, so they are not matches. Many are bad input that both refuse, but nobody has sorted
them. The library's own tests, which the other tracks replay, are the better measure of what is missing.

| Calls | Declined | Of |
| ----- | -------- | -- |
| `author-api` | 1,227 | 2,841 |
| `dxf-r2018` | 812 | 1,037 |
| `model` | 782 | 2,165 |
| `raster` | 470 | 702 |
| `dimension-api` | 457 | 3,850 |
| `object-read` | 358 | 597 |
| `cli-options` | 245 | 2,307 |
| `lint-input` | 99 | 496 |
| `live-render` | 71 | 294 |
| `pdf-pages` | 70 | 88 |
| `path` | 35 | 65 |
| 86 others | 305 | 113,258 |

## Which track has each library test file

Every `test/*.test.ts` is in one list below. Counts are the `test(` calls in the file. A call in a
loop counts once here, and as the cases it makes in the track's own table.

Track 2, drawing-tests: 45 files with 698 cases, the seven shares of `test/shape-sweep/`, and the
7 files with 18 cases that test the TypeScript repository's own tools and pages:
`guide`, `docs-prose`, `plugins`, `lint-ratchet`, `time-limit`, `time-limit-rule`, `verify-tools`.

`blocks` 13, `bounded` 37, `curves` 8, `dimensions` 39, `drawing` 7, `drawn` 19, `format` 7, `gradients` 2, `grid-figure` 2, `images` 24, `inspect-dimensions` 17, `inspect-over` 10, `inspect-scale` 16, `inspect` 42, `intent` 16, `layouts` 30, `leaders` 11, `leader-tips` 11, `linetypes` 8, `measure` 7, `model-colors` 4, `named-linetypes` 5, `paragraphs` 22, `patterns` 8, `pdf-links` 11, `pdf-pages` 24, `pdf` 12, `place-callouts` 74, `plan-set` 1, `point-options` 3, `points` 11, `polylines` 25, `printed-heights` 5, `rules` 38, `shapes` 12, `shape` 4, `standard-lint` 30, `standard` 17, `tables` 23, `text-font` 10, `truetype` 2, `underlays` 10, `unknown-options` 5, `viewport-notes` 6, `xrefs` 10.

Track 3, reading-tests: 24 files with 409 cases, all replaced and deleted.

`edit-additions` 24, `edit-change` 26, `edit-copy` 30, `edit-mirror` 7, `edit-notes` 3, `edit-revision` 40, `edit-upright` 4, `edit-xref` 16, `edit` 19, `export` 27, `inspect-read-text` 15, `modeler` 5, `ole-picture` 8, `plot-ink` 5, `read-dwg` 3, `read-fields` 23, `read-fuzz` 16, `read-kept` 6, `read-leader-fields` 14, `read-part` 12, `read-picture` 28, `read-questions` 10, `read` 62, `write-dwg` 6.

A file goes with what it asserts, not what it calls: `inspect-over` checks a new drawing over a
file, so it is track 2's, and `export` checks the written DXF, so it is track 3's. The helpers in
`test/` without `.test.ts` hold no cases and go with the files that import them.
