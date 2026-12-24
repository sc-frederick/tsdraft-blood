# Builder gaps

What a TypeScript drawing file can call, and whether the Blood builder has it. "Uses" counts calls in
the TypeScript `examples/`, `docs/` and README. [BUILDER-STYLE.md](BUILDER-STYLE.md) says how the forms
differ.

Every row is closed but for the differences listed under it. `ok` means the same options, the same rules
and the same words in a refusal. Each call is in a test that `blood test` runs, most with the
output or the message that TypeScript gives. `library_check` also replays the calls that TypeScript's own tests make, as
`reference/library-tests` recorded them.

## DrawingBuilder

| TypeScript | Uses | Blood | Status |
| --- | ---: | --- | --- |
| `line`, `rect`, `polyline`, `circle`, `arc` | 1,561 | The same names | ok |
| `layer(name, options, draw)` | 750 | `layer` defines, `on(name) { d => ... }` draws, `use_layer` stays | ok |
| `leader` | 139 | `leader`, and `leader_block` for a symbol | ok, but `farShafts: []` |
| `block`, `insert`, `attribute` | 311 | The same names, and `begin_block`, `end_block` | ok |
| `text`, `paragraph` | 121 | The same names, with a `height` or a `role` | ok, but inline text styles |
| `hatch`, `wipeout` | 99 | `hatch`, `hatch_loops`, `wipeout` | ok |
| `view`, `plan.paper`, `fromPaper`, `plan.label` | 124 | `view`, `paper`, `from_paper`, `scale_label` | ok |
| `table` | 73 | `table`, with `cell`, `block_cell` and `covered` | ok |
| `layout` | 39 | `layout`, and `begin_layout`, `end_layout` | ok |
| `linearDimension` and the seven others | 51 | The same names in snake case | ok, but numbers near 1e100 |
| `ellipse`, `spline`, `controlSpline`, `cloud`, `donut`, `point` | 73 | The same names | ok |
| `textStyle`, `leaderStyle`, `dimensionStyle`, `tableStyle`, `linetype`, `patterns` | 84 | The same names, `pattern` for one, `linetypes` for a `.lin` file | ok |
| `xref`, `image`, `underlay` | 26 | The same names | ok |
| `build`, `units`, `dxf`, `linetypeScale` | 36 | `build` or `into_model`, `units`, `dxf`, `linetype_scale` | ok |
| `sheet.viewport`, `titleBlock`, `zone`, `link` | 75 | `viewport`, `title_block`, `zone`, `link`, `link_area` | ok |
| `sheet.width`, `height`, `name`, `paper`, `units`, `drawingArea` | 28 | Fields of the `sheet` a layout's closure gets, or of `d.sheet()` | ok |
| `createDrawing` with `units`, `dxf`, `linetypeScale`, `pointStyle`, and a picture's frames | | `create_drawing` | ok |
| `createDrawing` with `standard`, `discipline`, `fields` | | `standard.drawing` | ok |
| `createDrawing` with `linetypes` | | `d.linetype`, `d.linetypes`, `d.known_linetype` | A call each, not an option |

## Errors and locations

| TypeScript | Blood | Status |
| --- | --- | --- |
| A refusal names the caller's file and line | `DrawingError.site`, and the file and line in what `tsdraft render` reports | ok, without the column |
| `DrawingError.diagnostics` | `message` and `rule` of the first refusal | ok |
| `callOf`, `recordCalls`, `call` in a finding | `d.call_of(entity)` and `show_call(site, note)`. A report's findings carry `call` | ok, always on |

The location is a number the compiler passes in for a parameter's default, `std.dbg_site()`. Only the compiler's
own message can turn it into a file and line, in a build with `--dev` or `--symbols`, so a plain `--release` program
reports the message alone.
## What the permit set lost

The permit set of 15 sheets builds to the same bytes as before this work, and slower. In Boat, 60 runs of 20 sets of
each version, taking turns on one core:

| Version | Instructions per set | Median per set |
| --- | ---: | ---: |
| Before | 136.2 million | 12.4 ms |
| With every option and check | 149.4 million | 14.1 ms |
| Now | 144.6 million | 13.7 ms |

- One cause was clear and is fixed. The text check passed ASCII from its bytes and walked the characters of anything
  else, up to three times a text, so each label with a degree sign or a dash paid for it. The bytes also show that a
  text has no private-use or astral character, so now only a text that might be refused is walked.
- What is left is about 600 instructions for each of the 13,777 entities. They go to turning plain options into a
  record, one field at a time (`author_common`, `opt_*` and `put_line`). No one function has more than 2 million, and
  the only way found to avoid it is a second path for lines beside the generated records.
- The locations cost no time that could be measured, and 124 KB of a 7.8 MB program.
- Memory went from 13.9 to 14.4 MB, measured before the fix.

## Other exports a drawing file uses

| TypeScript | Uses | Blood | Status |
| --- | ---: | --- | --- |
| `DASHED`, `PHANTOM`, `HIDDEN`, `CENTER`, `DOT`, `DASHDOT` | 80 | The name, such as `linetype: "DASHED"`, or `known_linetype` | ok |
| `toSVG`, `toDXF`, `toPDF`, `toDWG`, `toJSON`, `fromJSON` | 63 | `DrawingModel` | ok |
| `FONTS`, `PAPERS`, `PLOT_STYLE_TABLES`, `LINEWEIGHTS`, `capHeightOf` | 40 | `FONTS`, `PAPERS`, `paper_size`, `PLOT_STYLE_TABLES`, `LINEWEIGHTS`, `cap_height_of` | ok, without a paper's plotter margins |
| `stack`, `list`, `paragraphFormat`, `underline`, `bold`, `plain`, `superscript`, `subscript` | 28 | `paragraph_stack` and so on | ok |
| `lint`, `inspectText`, `inspectDimensions`, `checkIntent` | 17 | `DrawingModel` | ok |
| `measureText`, `measureParagraph`, `measureTable`, `layoutParagraph` | 17 | `measure_text`, `measure_paragraph`, `d.measure_table`, `layout_paragraph` | ok |
| `drawCallouts`, `placeCallouts` | 9 | `draw_callouts`, `place_callouts` | ok |
| `defineStandard`, `BUILT_IN_STANDARD` | 6 | `ModelStandard.define`, `ModelStandard.named` | ok |
| `idHandle`, `sweep`, `rasterSize`, `bulgeThrough` | 9 | `id_handle`, `sweep`, `raster_size`, `bulge_through` | ok |
| `readDXF`, `readDWG`, `sheetShows`, `nearPoint`, `xrefAreas`, `readPicture`, `pictureDrawing` | 25 | `ReadDrawing` | ok |
| `parseLinetypes`, `parsePatterns` | 3 | `d.linetypes`, `d.patterns`, or `parse_definitions` for JSON | ok |
| `readTextFont`, `withTextFonts` | 2 | `TextFace`, given to a measuring call or in `fonts` of `ReadOptions` | ok |

The remaining exports of `src/index.ts` read, edit or write files, or are parts of the renderer. They
belong to the reading, command and tools tracks.

## What still differs, and why

Of TypeScript's 661 recorded tests outside `bounded`, 529 replay whole, with 163,143 calls the same, and 2 more are
tested by hand. The other 130, by case in [DRAWING-TESTS.md](reference/DRAWING-TESTS.md):

| Tests | What they need | Whose |
| ---: | --- | --- |
| 29 | A call of the builder that differs. The table below explains every one | builder |
| 22 | A function the replay can't call yet, such as `withTextFonts`, `readTextFont`, `lintStandard` or `splinePieces`. 9 of them differ in another call too | drawing-tests, whose replay it is |
| 11 | Something to replay: all they do is on values JSON can't hold, on a work budget, or inside the library | drawing-tests |
| 2 | A font read from a file (`text-font/03`, `/04`) | drawing-tests |
| 60 | The same answer from a drawing function: `lint`, `toPDF`, `toSVG`, `toDXF`, `extents` and others | drawing-tests |
| 6 | The same answer from a reading function: `dimensions/15`, `inspect/19`, `/20`, `paragraphs/12`, `polylines/22`, `underlays/04` | reading-tests has the functions, drawing-tests the cases |

In the 29 tests, 36 calls differ: 5 refusals have other words, 12 are missing, 6 calls can't be written and 13 drawings
differ. Another 23 calls only follow from one of those, on a builder the replay couldn't make.

| Difference | Why |
| --- | --- |
| A call's options hold a whole linetype or text style | Blood defines it first, by name. So there is no refusal for a second definition of one name |
| `pen` together with `lineweight: "ByLayer"` isn't refused | An option left out and one given its default are the same in Blood |
| `farShafts: []` isn't refused, `frozenLayers: []` and `gradient.centered: false` aren't written | As above. The drawing is the same |
| A view of another drawing with the same id and scale is taken | A view is its entry in the drawing's list, checked by id and scale. TypeScript compares objects |
| Nothing is drawn after a refused call | The first refusal ends the drawing. TypeScript can catch one and go on |
| Two dimensions with coordinates past 1e90 are refused in other words | The checker's own range is smaller |
| A changed standard is refused when it is read, not by `createDrawing` | `ModelStandard` can't be made from one that doesn't check |
| Unknown options, wrong types, and a table's `color` and `transparency` have no refusal | The compiler refuses them, at their line |
| A view of another drawing is refused as "This view", where TypeScript names it | As above. The view carries no name |
| `createDrawing({ linetypes })`, and the 23 calls after it | `d.linetype` or `d.linetypes` after `create_drawing` |
| 3 calls on a read that the test changed by hand | The replay can't make them. The rule has tests of its own, with and without a standard |

## From writing the examples (track 7)

The kitchen, the site plan, the shower, the 15-sheet plan set and Copperleaf's 29 sheets are written in the
settled style and give the same bytes as TypeScript. What they still meet is the compiler's to change:

| Wanted | Today |
| --- | --- |
| Whole numbers as lengths: `d.rect(at, 12, 8)` | `expected f64, found u64`. Every length needs `.0` |
| `for (x, y) in [(0.5, 7.5), ...]` | The first pair needs `0.5f64, 7.5f64`. This is the most common error in a drawing |
| `let center = (0.0, 0.0)` | `let center: (f64, f64) = ...`, or `ORIGIN` |
| `(0.0, 0.0)` as a parameter's default | `ORIGIN`, since the compiler takes no tuple there |

Copperleaf also met these, which are the builder's:

| Wanted | Today |
| --- | --- |
| A title for each PDF bookmark, `C-3   DRAINAGE & GRADING` | ok: `bookmark` on `layout` and `begin_layout`. Without it the bookmark is the sheet's number |
| Data from a file: a survey grid, a table of results | A drawing file can't read one. 1.8 MB of JSON became 0.5 MB of Blood constants |
| The layers defined so far, for a view that freezes all but a few | The drawing keeps its own list beside the builder's |
| `lineweight: UNSET` on a layer and an entity alike | An entity left to its layer is `LINEWEIGHT_BY_LAYER`, which a layer refuses |
| A list as an option with nothing in it | `[]` is refused as the default of a `[T]` parameter that holds text or lists. A struct field of `Vec` takes it |
