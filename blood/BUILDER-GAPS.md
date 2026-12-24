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
| `leader` | 139 | `leader`, and `leader_block` for a symbol | ok |
| `block`, `insert`, `attribute` | 311 | The same names, and `begin_block`, `end_block` | ok |
| `text`, `paragraph` | 121 | The same names, with a `height` or a `role` | ok, but inline text styles |
| `hatch`, `wipeout` | 99 | `hatch`, `hatch_loops`, `wipeout` | ok |
| `view`, `plan.paper`, `fromPaper`, `plan.label` | 124 | `view`, `paper`, `from_paper`, `scale_label` | ok |
| `table` | 73 | `table`, with `cell`, `block_cell` and `covered` | ok |
| `layout` | 39 | `layout`, and `begin_layout`, `end_layout` | ok |
| `linearDimension` and the seven others | 51 | The same names in snake case | ok |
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

[DRAWING-TESTS.md](reference/DRAWING-TESTS.md) lists each recorded test of TypeScript's library: how many replay
with every answer the same, which are written by hand and which aren't ported, with the reason. No builder call
differs in any of them.

These differ by design, and the replay allows for them:

| Difference | Why |
| --- | --- |
| A linetype or text style written whole in another call's options | Blood defines it first, by name, in a call of its own |
| Unknown options and wrong types have no refusal | The compiler refuses them, at their line |
| Nothing is drawn after a refused call | The first refusal ends the drawing. TypeScript can catch one and go on |
| A view of another drawing is told by the line that started that drawing, its id, its scale and its units | TypeScript compares objects. Two drawings started by one line, as in a loop, take each other's view only where it is the same view, and it then draws the same |
| `lint` runs before a drawing is plotted, drawn or inspected | A drawing with an error is refused with that error, where TypeScript's functions drew it |
| A picture of many inserts of long splines is refused, where TypeScript draws it | Each insert of a spline counts by the spline's length. 3,000 inserts of a block of 40 dashed splines, each through 2,000 points, are refused in under 4 seconds with the insert it stopped at and what to do: `Draw a part of it with view, or insert the block fewer times`. TypeScript writes 324 MB |

## Options written at their defaults

In TypeScript an option that is left out is `undefined`, so `off: false` is told from no `off`. In Blood both give the
callee `false`: an options struct holds only values, its fields' defaults must be constants, `Option<bool>` takes no plain
`false`, and there are no trait objects. A field of a generic type could tell them apart, but then the compiler can't infer
the type of a call without options, such as `d.on("WALL") { d => ... }`.

So each option whose default is a value that somebody could write was checked: 84 names in 184 places, in every options
struct of `builder*.blood`. TypeScript drew each twice, with the value written and with the option left out, and the two
drawings, DXF files and pictures were compared. For `nearest`, `on_path`, `turn`, `try_longer_reaches` and `setbacks` its code
was read instead. [builder-given_tests.blood](builder-given_tests.blood) writes the ones that differ as a person would.

Fixed, since writing the value should do something else:

| Option | Written | Before | Now |
| --- | --- | --- | --- |
| `centered` of a gradient | `false` | Ignored | Moves the gradient, as in TypeScript. The default is true |
| `off`, `frozen`, `locked`, `plot` of a layer | `false`, or `true` for `plot` | Ignored without `reset: true` | `off: .Some(false)` and so on. One left out stays as it was. A plain `true` or `false` doesn't compile, and `reset` is gone |
| `plot` of a standard's layer | `true` | Drawn as the standard says | Refused in TypeScript's words |
| `color` of a layer | `BY_LAYER` | Kept the layer's color | Refused in TypeScript's words |
| `row_heights` | `0.0` for a row | As tall as its text | Refused in TypeScript's words. `FIT_HEIGHT` is TypeScript's `null` |
| `color`, `transparency` | `-1`, `-2` | Taken for `BY_LAYER` and `BY_BLOCK` | Refused in TypeScript's words. The constants are numbers nobody writes |
| `lineweight` | `-1.0`, `-2.0`, `-3.0` | Taken for the layer's, the insert's and the app's default | Refused in TypeScript's words |
| `frame` of a leader | `false` | Ignored, so a style's frame stayed | `frame: "on"` or `"off"`. `true` and `false` don't compile, and `no_frame` is gone |
| `mask` of a leader | `false` | Ignored | The same drawing as without it, so `no_mask` is gone |
| `bulges` of `polyline`, `hatch` and `outline`, `widths` | `[]` | Ignored | Refused in TypeScript's words |
| `clip` of `image` and `underlay` | `[]` | Drew the whole of it | Refused in TypeScript's words |
| `knots`, `weights` | `[]` | Ignored | Refused in TypeScript's words |
| `columns` of a paragraph | `[]` | Ignored | Refused in TypeScript's words |
| `header`, `header_cells`, `row_heights` of a table | `[]` | Ignored | Refused in TypeScript's words |
| `far_shafts` | `[]` | Ignored | Refused in TypeScript's words, as `to_far_side` was |
| `layouts` of `to_pdf` | `[]` | Plotted every sheet | Refused: `There is no layout to plot` |
| `discipline` of `standard.drawing` | `""` | Ignored | Refused in TypeScript's words |
| `ratio` of `draw_callouts` | `0.0` | Took the edit's ratio | Refused in TypeScript's words |

A layer call changes only what it gives, as in TypeScript. [builder-layers_tests.blood](builder-layers_tests.blood) makes
each of the 81 first calls that give or leave out the four states with each of the 81 second calls, and the DXF is
TypeScript's, byte for byte. It does the same under a standard, for layer `0`, in R12 and for the layers of an edited file.
A text style, linetype or pattern defined again is replaced whole in both. Any other definition of a name the drawing has is
refused in both.

Still different. None of these changes a drawing:

| Option | Written | What happens |
| --- | --- | --- |
| `crossed` with a named `pattern` | `false` | Drawn without a second set of lines, as it says. TypeScript refuses `crossed` with a name, whatever its value. `crossed: true` is refused in both |
| `centered`, `crossed`, `point_circle`, `point_square`, `mask` of a leader, `attributes` of `leader_block`, `dashes` | Their defaults | The same drawing, DXF and picture. TypeScript's JSON also holds the field |

The same drawing in TypeScript, given or left out, so nothing to fix:

- **True or false:** `closed`, `linetype_generation`, `invert_clip`, `transparent`, `monochrome`, `on`, `mask` of a paragraph, `text_mask`,
  `frame` of a leader style, `attach`, `nearest`, `on_path`, `try_longer_reaches`, `draw_no_plot`, `plot_transparency`,
  `check_leader_tips`, `check_text_size` and `warn_on_screening`.
- **Numbers:** `linetype_scale` 1.0, `inside` 0.0, `degree` 3.0, `rotation` 0.0 of a text, a paragraph and an attribute, `width_factor` 1.0,
  `oblique_angle` 0.0 and `stroke_width` 1.0.
- **Text:** `units` `"in"`, `dxf` `"R2018"`, `along` `"x"`, `kind` `"text"`, `linetype` `"ByLayer"`, and `value` and `description` `""`.
- **Points:** `base` of a block and of a pattern line, and `origin` of an ordinate dimension, at `ORIGIN`.
- **Constants:** `color` and `transparency` `BY_LAYER`, and `lineweight` `LINEWEIGHT_BY_LAYER`, of an entity.
- **Choices:** `turn` `.Either`, `mode` `.Multileader` and `version` `.Original`.
- **Lists:** `marks`, `linetypes`, `fields`, `attributes` of an insert, `sheets`, `leader_layers`, `setbacks`, `shx`, `xrefs`, `page_sizes`, and a table's `rows` and `cells`. The `title`,
  `header` and `data` of a table style are the same as `CellStyle {}`. A leader with `to_all: []` or `shafts: []` and no `to` is refused in TypeScript's words.

`image_frame`, `wipeout_frame`, `underlay_frame`, `by_name_only`, `file`, `compress`, `render` and `title_cell` are Blood's own
options, and their defaults are what the value says.

Every other option starts as `UNSET`, `UNSET_TEXT`, `UNSET_POINT`, `UNSET_COUNT`, `UNSET_RGB`, `NO_VIEW` or `.None`, which nobody
writes as a value, so 0.0, `""` and `(0.0, 0.0)` are taken as given.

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
