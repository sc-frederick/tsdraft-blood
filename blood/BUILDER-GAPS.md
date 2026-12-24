# Builder gaps

What a TypeScript drawing file can call, and whether the Blood builder has it.
"Uses" counts calls in `examples/`, `docs/` and the README, and includes the few
that aren't builder calls. Rows are closed in order of use.

| Status | Meaning |
| --- | --- |
| ok | Same calls and options, same refusals and text, with a Blood test |
| text | It draws the same, but refusals have Blood's own words or an option is spelled differently |
| part | Something in the "Missing" column can't be written yet |
| no | Not in Blood |

## DrawingBuilder

| TypeScript | Uses | Blood today | Status | Missing |
| --- | ---: | --- | --- | --- |
| `line` | 970 | `line` | part | `pen` |
| `layer(name, options, draw)` | 750 | `layer`, `use_layer`, `on_layer`, `standard_layer`, `on_standard_layer` | part | Drawing on a layer that isn't defined yet, defining and drawing in one call, inline linetypes |
| `rect` | 348 | `rect` | part | `pen` |
| `polyline` | 142 | `polyline` | part | `pen` |
| `leader` | 139 | `leader` | part | One point for `to`, block content's `role` rules, `view` object |
| `block(name, options, draw)` | 138 | `block`, `begin_block`, `end_block` | text | |
| `insert` | 133 | `insert`, `view_insert` | text | |
| `text` | 101 | `text`, `role_text` | part | `pen`, inline text styles, one method for sizes and roles |
| `hatch` | 95 | `hatch` | part | `pen`, a plain outline without `HatchLoop` |
| `view` | 80 | `view` | text | |
| `circle` | 79 | `circle` | part | `pen` |
| `table` | 73 | `table` | part | Rows of plain text |
| `attribute` | 40 | `attribute`, `paragraph_attribute`, `role_*` | text | |
| `layout(name, options, draw)` | 39 | `layout`, `standard_layout`, `begin_*`, `end_layout` | text | |
| `build` | 36 | `build`, `into_model` | text | |
| `linearDimension` | 30 | `linear_dimension` | part | Scale from `view`, no named style with a standard |
| `ellipse` | 29 | `ellipse` | part | `pen` |
| `textStyle` | 26 | `text_style` | text | |
| `arc` | 22 | `arc` | part | `pen` |
| `paragraph` | 20 | `paragraph`, `role_paragraph` | part | `pen`, inline text styles |
| `point` | 15 | `point` | part | `pen` |
| `leaderStyle` | 15 | `leader_style` | text | |
| `xref` | 15 | `xref` | text | |
| `linetype` | 14 | `linetype` | text | |
| `dimensionStyle` | 13 | `dimension_style` | text | |
| `cloud` | 13 | `cloud` | part | `pen` |
| `patterns` | 8 | `patterns`, `pattern` | text | |
| `tableStyle` | 8 | `table_style` | text | |
| `spline`, `controlSpline` | 13 | `spline`, `control_spline` | part | `pen` |
| `image` | 7 | `image` | part | `pen` |
| `underlay` | 4 | `underlay` | part | `pen` |
| `angularDimension`, `ordinateDimension`, `radiusDimension`, `alignedDimension`, `arcLengthDimension`, `diameterDimension`, `joggedRadiusDimension` | 21 | The same names in snake case | part | As `linearDimension` |
| `wipeout`, `donut` | 6 | `wipeout`, `donut` | part | `pen` |
| `units`, `dxf`, `linetypeScale` | | none | no | Reading the drawing's settings back |

### Sheet

| TypeScript | Uses | Blood today | Status | Missing |
| --- | ---: | --- | --- | --- |
| `sheet.viewport` | 48 | `viewport`, `standard_viewport` | text | |
| `sheet.titleBlock` | 14 | `title_block` | text | |
| `sheet.width`, `sheet.height` | 26 | `sheet_size` | text | |
| `sheet.zone` | 8 | `zone`, `standard_zone` | text | |
| `sheet.link` | 5 | `link` | text | |
| `sheet.drawingArea` | 2 | none | no | The standard's drawing area |
| `sheet.name`, `sheet.paper`, `sheet.units` | | none | no | |

### createDrawing options

| Option | Blood today | Status |
| --- | --- | --- |
| `units`, `dxf`, `linetypeScale`, `linetypes`, `pointStyle` | `DrawingOptions` | text |
| `standard`, `discipline`, `fields` | `DrawingBuilder.from_standard` | text |
| `recordCalls` | none | no |

## Errors and locations

| TypeScript | Uses | Blood today | Status |
| --- | ---: | --- | --- |
| A refusal names the caller's file and line | | none | no |
| `DrawingError.diagnostics` (rule, id, layer, call) | | message only | no |
| `callOf`, and `call` in lint and inspection findings | 3 | none | no |

## Other exports a drawing file uses

| TypeScript | Uses | Blood today | Status |
| --- | ---: | --- | --- |
| `DASHED`, `PHANTOM`, `HIDDEN`, `CENTER`, `DOT`, `DASHDOT` | 80 | `known_linetype("DASHED")` in `builder-linetypes.blood`, added by track 7 | yes |
| `view.paper(length)` | 33 | `DrawingView.paper` | text |
| `FONTS`, `PAPERS`, `PLOT_STYLE_TABLES`, `LINEWEIGHTS`, `capHeightOf` | 40 | private | no |
| `toSVG`, `toDXF`, `toPDF`, `toDWG`, `toJSON`, `fromJSON` | 63 | `DrawingModel` | ok |
| `measureText`, `measureParagraph`, `measureTable`, `layoutParagraph` | 17 | `d.measure_table(table)` in `builder-table.blood`, added by track 7; the rest by the byte interface only | part |
| `fromPaper` | 11 | `from_paper` | text |
| `stack`, `list`, `paragraphFormat`, `underline`, `bold`, `plain`, `superscript`, `subscript` | 28 | none | no |
| `lint`, `inspectText`, `inspectDimensions`, `checkIntent` | 17 | `DrawingModel` | ok |
| `drawCallouts`, `placeCallouts` | 9 | `draw_callouts`, `place_callouts` | ok |
| `defineStandard`, `BUILT_IN_STANDARD` | 6 | `ModelStandard.define`, `ModelStandard.named` | ok |
| `idHandle` | 6 | private | no |
| `readDXF`, `readDWG`, `sheetShows`, `nearPoint`, `xrefAreas` | 20 | `ReadDrawing` | ok |
| `readPicture`, `pictureDrawing` | 5 | byte interface only | no |
| `bulgeThrough` | 2 | `bulge_through` | text |
| `parseLinetypes`, `parsePatterns` | 3 | `parse_definitions`, as JSON | part |
| `readTextFont`, `withTextFonts` | 2 | byte interface only | no |
| `sweep` | 0 | private | no |

The remaining exports of `src/index.ts` read, edit or write files, or are parts
of the renderer. They belong to the reading, command and tools tracks.

## Refusals

The builder has 263 `fail` lines, and most use their own words. For an insert of
a block the drawing doesn't have, TypeScript says `Block "BORE" is not defined.
The leading CAD app's AUDIT reports an insert of a block ...` and Blood says
`Define BORE in blocks first`. Some rules differ too: TypeScript's
`layer("STEAL", draw)` defines a layer it doesn't know, and Blood's `on_layer`
refuses it. Each `text` and `part` row closes only when a Blood test holds the
exact TypeScript message for the rules the call checks.

## From writing the examples (track 7)

The kitchen, the site plan, the shower and the 15-sheet plan set are written in the settled style and
give the same bytes as TypeScript. The first list here is closed: plain options, one `text`, `layer` and
`insert` for both kinds of drawing, public trigonometry. Added on the way: `measure_table`, which gives
a table's size for stacking what goes under it, and `known_linetype`, which defines `DASHED` and the
others in a chosen order.

Still open, most felt first:

| Wanted | Today |
| --- | --- |
| Whole numbers as lengths: `d.rect(at, 12, 8)` | `expected f64, found u64`. Every length needs `.0` |
| `for (x, y) in [(0.5, 7.5), ...]` | The first pair needs `0.5f64, 7.5f64`. This is the compiler's, and the most common error in a drawing |
| `let center = (0.0, 0.0)` | `let center: (f64, f64) = ...`, or `ORIGIN` |
| One word for "as the layer has it" | `linetype` is `"ByLayer"` on an entity and `UNSET_TEXT` on a layer. A helper that passes on the wrong one is refused with `Linetype "\u0000"` |
| `(0.0, 0.0)` as a parameter's default | `ORIGIN`, since the compiler takes no tuple there |
| `list`, `paragraphFormat`, `layoutParagraph` | Codes written by hand. `DrawingRole.baselines` covers the last |
| `rasterSize` | The pixel size of an image typed as a constant |
