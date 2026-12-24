# The drawing tests, case by case

Made by `library-tests/tests.mjs` from a run of `tsdraft.library_check.main`. A replayed case makes
the calls of the TypeScript test in Blood and compares every answer and error text. The cases by
hand and those not ported are in `library-tests/by-hand.json`, and those not ported in
[DROPPED.md](DROPPED.md) too.

| File | Cases | Replayed | By hand | Not ported | Failing |
| --- | ---: | ---: | ---: | ---: | ---: |
| `blocks` | 13 | 10 | 0 | 0 | 3 |
| `curves` | 8 | 7 | 0 | 0 | 1 |
| `dimensions` | 39 | 34 | 0 | 0 | 5 |
| `drawing` | 7 | 7 | 0 | 0 | 0 |
| `drawn` | 19 | 6 | 0 | 0 | 13 |
| `format` | 7 | 4 | 0 | 0 | 3 |
| `gradients` | 2 | 1 | 0 | 0 | 1 |
| `grid-figure` | 2 | 2 | 0 | 0 | 0 |
| `images` | 24 | 13 | 0 | 0 | 11 |
| `inspect-dimensions` | 17 | 17 | 0 | 0 | 0 |
| `inspect-over` | 10 | 10 | 0 | 0 | 0 |
| `inspect-scale` | 16 | 16 | 0 | 0 | 0 |
| `inspect` | 42 | 37 | 0 | 0 | 5 |
| `intent` | 15 | 15 | 0 | 0 | 0 |
| `layouts` | 30 | 24 | 0 | 0 | 6 |
| `leaders` | 11 | 6 | 0 | 0 | 5 |
| `leader-tips` | 11 | 8 | 0 | 0 | 3 |
| `linetypes` | 8 | 6 | 0 | 0 | 2 |
| `measure` | 7 | 6 | 0 | 0 | 1 |
| `model-colors` | 4 | 3 | 0 | 0 | 1 |
| `named-linetypes` | 5 | 0 | 0 | 0 | 5 |
| `paragraphs` | 22 | 19 | 0 | 0 | 3 |
| `patterns` | 8 | 3 | 0 | 0 | 5 |
| `pdf-links` | 10 | 6 | 0 | 0 | 4 |
| `pdf-pages` | 24 | 21 | 0 | 0 | 3 |
| `pdf` | 12 | 5 | 0 | 0 | 7 |
| `place-callouts` | 74 | 65 | 0 | 0 | 9 |
| `plan-set` | 1 | 1 | 0 | 0 | 0 |
| `point-options` | 3 | 2 | 0 | 0 | 1 |
| `points` | 11 | 10 | 0 | 0 | 1 |
| `polylines` | 25 | 19 | 0 | 0 | 6 |
| `printed-heights` | 5 | 4 | 0 | 0 | 1 |
| `rules` | 39 | 21 | 0 | 0 | 18 |
| `shapes` | 12 | 12 | 0 | 0 | 0 |
| `shape` | 4 | 1 | 0 | 0 | 3 |
| `standard-lint` | 30 | 19 | 0 | 0 | 11 |
| `standard` | 17 | 6 | 0 | 0 | 11 |
| `tables` | 23 | 11 | 0 | 0 | 12 |
| `text-font` | 10 | 0 | 0 | 0 | 10 |
| `truetype` | 2 | 2 | 0 | 0 | 0 |
| `underlays` | 10 | 6 | 0 | 0 | 4 |
| `unknown-options` | 5 | 4 | 0 | 0 | 1 |
| `viewport-notes` | 6 | 5 | 0 | 0 | 1 |
| `xrefs` | 10 | 8 | 0 | 0 | 2 |
| **All** | 660 | 482 | 0 | 0 | 178 |

## Failing

Each with the first call that differs, and how many do.

- `blocks/02` the builder refuses what a drawing's blocks cannot be, at the call: 5 differ. `insert: is taken, and the reference refuses it: its scale makes the attribute "TAG" 1000000 times as wide as its font draws it. A width factor must be from 0.01 to 100, the range the leading CAD app's STYLE command takes. That app's AUDIT reports a text style with a width factor of 0 or less, of 0.0…`
- `blocks/03` lint reports each block rule in a drawing built another way: 3 differ. `lint: $ has 0 items, wanted 1`
- `blocks/10` an attribute of paragraph text of the wrong shape is drawn as none, and uneven inserts pay: 4 differ. `lint: $ has 0 items, wanted 1`
- `curves/03` the curves refuse a spline of a degree or lists lint refuses, in time in proportion to it: 4 differ. `curves.splinePieces: no call of curves.splinePieces yet`
- `dimensions/05` a dimension is checked when it is drawn, and lint finds the same in a drawing built by hand: 8 differ. `linearDimension: is taken, and the reference refuses it: The angle a dimension measures along must be from -360 to 360 degrees, not 100000000000000000000. tsdraft takes no angle of more than a turn, so that one direction has one angle less than a turn. Give the same direction less a whole number of …`
- `dimensions/09` every number a dimension draws is under 1e100, and its angle is less than a turn either way: 1 differ. `alignedDimension: is refused in other words`
- `dimensions/15` a dimension is written with its style, its points and the block of its picture: 1 differ. `dimensionPictureHandles: is refused in other words`
- `dimensions/36` an arc length dimension is refused where the leading CAD app would draw what tsdraft does not: 1 differ. `arcLengthDimension: is refused in other words`
- `dimensions/39` an ordinate dimension needs an axis and a leader, and lint warns of one whose leader runs across: 1 differ. `ordinateDimension: is refused in other words`
- `drawn/01` under a standard the builder refuses what the standard does not give: 13 differ. `layer: is refused in other words`
- `drawn/03` a layer with fields by discipline takes the drawing's discipline: 2 differ. `layer: is refused in other words`
- `drawn/05` under a standard the builder refuses a role, a view or a dimension style it does not give: 13 differ. `text: is refused in other words`
- `drawn/06` a role and a view size a text, a symbol and a dimension where each is drawn: 2 differ. `insert: is taken, and the reference refuses it: Block "TAGGED" holds texts with roles, which are drawn in paper units, so an insert of it in model space names the view it is read in, as insert(name, at, { view })`
- `drawn/08` a standard refuses a name the leading CAD app would take for another of its dimension styles: 9 differ. `defineStandard: is refused in other words`
- `drawn/10` a role and a dimension style with fields by discipline take the drawing's discipline: 1 differ. `text: is refused in other words`
- `drawn/11` a layout is on a sheet format of the standard, laid out by its zones: 4 differ. `zone: is refused in other words`
- `drawn/12` a failed layout releases only the view ids its viewports took: 1 differ. `viewport: is refused in other words`
- `drawn/13` the title block is the standard's, filled from the sheet, the drawing and the builder: 6 differ. `titleBlock: is refused in other words`
- `drawn/14` the title block's insert holds the handles of its attributes: 1 differ. `build: library/values/d13edae7e7e63680.json $.layers has 1 items, wanted 2`
- `drawn/16` a title block refused for a layer it draws on takes no layer or linetype: 1 differ. `titleBlock: is refused in other words`
- `drawn/17` a firm's border is an xref under the block of the fields, shared by every layout: 3 differ. `titleBlock: is refused in other words`
- `drawn/18` under sheet-per-file a drawing is one sheet, with a number that names its file: 9 differ. `layout: is refused in other words`
- `format/03` canonical JSON counts an object's keys against its budget before it reads a value: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 2 not JSON`
- `format/04` the JSON is canonical: sorted keys, whole numbers, negative zero and no white space: 1 differ. `toJSON: is taken, and the reference refuses it: A drawing with a value of NaN cannot be written as JSON`
- `format/05` fromJSON names what it does not know, and runs lint: 5 differ. `fromJSON: is refused in other words`
- `gradients/01` a gradient is written as CAD programs hold it, black as 0,0,1, and read back: 1 differ. `build: $.entities[0].gradient.centered is missing, wanted false`
- `images/05` lint never throws on an image of hostile fields, and the writers and plots stay bounded: 127 differ. `lint: $[0].item is missing, wanted "layouts[0].entities[0]"`
- `images/08` many files of one name are named in time, each by the next free number: 1 differ. `toDXF: gives text, wanted {"$":"large"}`
- `images/09` toPDF reads a file once however many times a sheet places it: 1 differ. `toPDF: library/values/45065fc348fdbb7c.bin differs in the 4096 bytes from 0 (line 1), wanted length 1091222, got 88391`
- `images/14` an image not marked transparent is pictured with the colors of its transparent pixels: 1 differ. `toPDF: library/values/1a8e614cc350e32f.bin differs at byte 15 (line 3), wanted 1388 bytes, got 3395`
- `images/17` a damaged PNG is left out of the PDF, which stays whole: 1 differ. `toPDF: library/values/1dd4410cf98ef885.bin differs at byte 15 (line 3), wanted 1138 bytes, got 3395`
- `images/18` an image of malformed fields draws nothing, and lint reports it without a throw: 2 differ. `lint: $ has 0 items, wanted 1`
- `images/19` a clip many images share is read once a picture, and one with other keys is refused: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 3 not JSON`
- `images/20` a PNG stored without compression that is too large to decode is embedded as it is: 1 differ. `toPDF: library/values/90f2a9eb977ed474.bin differs at byte 15 (line 3), wanted 1480 bytes, got 3411`
- `images/22` a PNG with an alpha channel too large to copy is pictured as it is and plotted opaque: 1 differ. `toPDF: library/values/23d977b6af111204.bin differs at byte 15 (line 3), wanted 13639 bytes, got 3403`
- `images/23` base64 is one flat string, and a file too long for the picture is refused before it is read: 1 differ. `svg.svgWithin: no call of svg.svgWithin yet`
- `images/24` a PNG the plot must decode past the most pixels it decodes is its frame and path in both: 1 differ. `toPDF: library/values/4c682a87e10b82ea.bin differs at byte 35 (line 4), wanted 3391 bytes, got 3411`
- `inspect/19` a leader whose content is a block is checked along its far root after a round trip: 1 differ. `pictureDrawing: library/values/6b2e8942284214f0.json $.drawing.entities[0].handle is extra: "1D"`
- `inspect/20` a read layout on a paper of its own size warns off the paper as one of the stock papers does: 2 differ. `pictureDrawing: $.drawing.layouts[0].entities[0].handle is extra: "1E"`
- `inspect/27` a text is held against an arc as an arc, however large, not as chords of it: 1 differ. `inspect.inspectWithin: $ has 0 items, wanted 1`
- `inspect/30` a firm's crowd of leaders and notes costs nothing near each other when only an added text concerns: 1 differ. `inspect.inspectWithin: $[0].rule is "text-check-capped", wanted "text-over-linework"`
- `inspect/33` a text with a mask behind it hides the linework under it: 1 differ. `inspect.inspectWithin: $ has 0 items, wanted 1`
- `layouts/02` a viewport's ratio gives the view the leading CAD app holds, in every pair of units: 1 differ. `viewportView: is refused in other words`
- `layouts/03` a turned view reaches no box apart from it along a model-space axis: 1 differ. `layouts.viewReaches: no call of layouts.viewReaches yet`
- `layouts/16` a viewport freezes layers of its own and turns its view, in the file and in the plot: 4 differ. `lint: $ has 0 items, wanted 1`
- `layouts/18` lint repeats every layout rule for a drawing built another way: 11 differ. `lint: $ has 0 items, wanted 1`
- `layouts/21` a turned view of a sliver of model space draws where the file puts it: 2 differ. `viewport: is refused, and the reference takes it: ratio: This value is written as 0, because tsdraft writes 6 decimals. Use 0.000001 or more`
- `layouts/22` a view written from its own origin rounds each point as the drawing writes it: 2 differ. `viewport: is refused, and the reference takes it: ratio: This value is written as 0, because tsdraft writes 6 decimals. Use 0.000001 or more`
- `leaders/01` a leader style and a leader are checked as literals and when the code runs: 6 differ. `leader: is refused in other words`
- `leaders/02` lint finds what the builder refuses, in a drawing built by hand: 1 differ. `lint: $ has 0 items, wanted 2`
- `leaders/06` the extents hold a dot that an insert turns and stretches into an ellipse: 1 differ. `extents.extents: is refused, and the reference takes it: Unknown block BASE`
- `leaders/07` a leader's sizes of its own are written as its own, not as a style: 1 differ. `findLeaderStyle: no call of findLeaderStyle yet`
- `leaders/08` under a standard a leader names its style by id, and model space has one for each scale: 3 differ. `leader: is refused in other words`
- `leader-tips/01` at 1:12 a disconnect arrow can hit the hatched circle and still miss the switch by an inch: 1 differ. `leader: is refused in other words`
- `leader-tips/02` a handle names the same switch in a file under the drawing and in a preview of additions: 3 differ. `editPreview: no call of editPreview yet`
- `leader-tips/04` a paper arrow can reach a nested symbol through a twisted viewport unless frozen there: 1 differ. `build: $.layouts[0].viewports[0].frozenLayers is missing, wanted []`
- `linetypes/03` an inline linetype's marks compare by their fields, and their offsets are copied: 1 differ. `line: is taken, and the reference refuses it: Linetype "WATER": the drawing has a linetype of this name with another pattern, description or marks. Pass the definition the drawing has, or change it with linetype()`
- `linetypes/04` a mark's rules hold in the type and when the code runs: 1 differ. `linetype: is refused in other words`
- `measure/01` the width table holds every font, with a number for each character of its ranges: 22 differ. `fonts.fontInfo: no call of fonts.fontInfo yet`
- `model-colors/02` a far view and its read keep the background and visible ink in the same frame: 3 differ. `readPicture: $.pieces is missing, wanted ["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -5 10 5\">",{"kind":"defs"},"\n  <rect data-background=\"\" x=\"...`
- `named-linetypes/01` a chain preserves methods of the caller's own builder: 2 differ. `sign: the builder has no sign`
- `named-linetypes/02` names at creation and in chained definitions work on a layer and an entity: 13 differ. `createDrawing: cannot be written in Blood: no field linetypes`
- `named-linetypes/03` a layer and its type use one CAD name key for sigma and accented letters: 5 differ. `createDrawing: cannot be written in Blood: no field linetypes`
- `named-linetypes/04` definitions are checked in order at creation and keep the first spelling: 2 differ. `createDrawing: cannot be written in Blood: no field linetypes`
- `named-linetypes/05` a dynamic name cannot authorize other literals, and an unchained definition is local: 7 differ. `createDrawing: cannot be written in Blood: no field linetypes`
- `paragraphs/04` a paragraph is read in time in proportion to its value, however it is made: 1 differ. `layoutParagraph: is refused, and the reference takes it: MTEXT output exceeds 64 MiB`
- `paragraphs/08` columns take a paragraph's lines in turn, where the leading CAD app sets them: 1 differ. `paragraphColumnsHeld: no call of paragraphColumnsHeld yet`
- `paragraphs/12` a line feed a file holds in a paragraph ends its line, as \P does: 8 differ. `toSVG: is refused, and the reference takes it: Invalid live SVG model`
- `patterns/02` a read hatch's pattern builds the same pattern lines again: 3 differ. `hatch: cannot be written in Blood: no field flags`
- `patterns/03` a named hatch uses the written scale and angle without moving the base: 2 differ. `hatch: cannot be written in Blood: no field flags`
- `patterns/04` a mirrored hatch's own crossed lines use their read directions: 3 differ. `hatch: cannot be written in Blood: no field flags`
- `patterns/06` a pattern whose lines would be written as 1e+100 is refused, and its repeats are paid for: 1 differ. `lint.lintWithin: no call of lint.lintWithin yet`
- `patterns/07` a line that crosses a thousand holes is cut in time: 1 differ. `svg.svgWithin: no call of svg.svgWithin yet`
- `pdf-links/02` sheet.link refuses a link it cannot make, at the call: 1 differ. `link: is refused in other words`
- `pdf-links/03` lint warns of a link that goes nowhere or reaches off its paper: 1 differ. `lint: $[0].severity is "warning", wanted "error"`
- `pdf-links/07` a link goes to a sheet of another drawing in a set of files: 1 differ. `toPDF: is refused, and the reference takes it: Expected an xref object with at most 32 nesting levels`
- `pdf-links/09` svgToPDF reads a link only as toSVG writes one: 4 differ. `svgToPDF: is refused in other words`
- `pdf-pages/07` pages are numbered from 1, as a string or a number: 2 differ. `pdfPageSize: gives [8.5,11], wanted nothing`
- `pdf-pages/13` garbage and truncated files give undefined: 1 differ. `pdfPageSize: cannot be written in Blood: bytes`
- `pdf-pages/14` the size of each page of a PDF toPDF writes: 1 differ. `toPDF: library/values/8287c8e85b99922f.bin differs at byte 34 (line 4), wanted 1790 bytes, got 1700`
- `pdf/02` the example sheet and the permit set plot every element of their pictures: 1 differ. `toPDF: library/values/a9fe739d37bfe765.bin differs in the 4096 bytes from 0 (line 1), wanted length 383110, got 1487652`
- `pdf/03` svgToPDF refuses what toSVG does not draw of a layout: 7 differ. `svgToPDF: is refused in other words`
- `pdf/04` svgToPDF refuses a page with either side outside 3 to 14,400 points: 2 differ. `svgToPDF: is refused in other words`
- `pdf/05` a gradient is a shading painted inside its loops, and a gradient toSVG does not draw is refused: 8 differ. `svgToPDF: is refused in other words`
- `pdf/08` a page sets the thinnest pen 0 wide, turns ARCH E as the plotter holds it, and says what it lacks: 3 differ. `toPDF: library/values/3c028d359d29e151.bin differs at byte 3063 (line 58), wanted 3506 bytes, got 3488`
- `pdf/11` a TrueType font given a file is embedded, cut to the characters set, each in its own glyph: 3 differ. `toPDF: library/values/11e34cdac0145cce.bin differs at byte 35 (line 4), wanted 7430 bytes, got 5627`
- `pdf/12` with plotTransparency an entity plots in a transparency group at its opacity, and opaque without: 1 differ. `svgToPDF: is refused in other words`
- `place-callouts/09` a leader style named by a standard's id is found as d.leader finds it: 1 differ. `drawCallouts: $[0].placed is false, wanted true`
- `place-callouts/14` under a standard a callout takes a view and a style's id, and its leader suits the builder: 2 differ. `view: is refused, and the reference takes it: This drawing has no standard`
- `place-callouts/30` a style of the file tsdraft cannot draw says why, not that it is not defined: 2 differ. `linearDimension: is refused in other words`
- `place-callouts/32` d.leader refuses a DXF's leader style that draws no leader lines: 1 differ. `leader: is refused in other words`
- `place-callouts/33` an edit cannot define a leader style under the name of the file's no-shaft style: 2 differ. `leaderStyle: is refused in other words`
- `place-callouts/34` under a standard, an undrawn file leader style says why it cannot be drawn: 1 differ. `leader: is refused in other words`
- `place-callouts/36` under a standard, the firm's own leader style refuses a view its builder did not declare: 3 differ. `leader: is refused in other words`
- `place-callouts/46` as: "lines" draws each note as a paragraph and its leader as a polyline, as clear: 2 differ. `inspect-read-text.readTextFrame: no call of inspect-read-text.readTextFrame yet`
- `place-callouts/70` a note's own path is skipped before the checks pick the linework it lies over, so a later line is still found: 1 differ. `inspect-read-text.inspectReadTextWith: no call of inspect-read-text.inspectReadTextWith yet`
- `point-options/01` builder options take point variables and keep a copy as a pair: 1 differ. `measureTable: $.columns is missing, wanted [2]`
- `points/11` hostile points, styles and block chains are no throw and no runaway work: 1 differ. `toSVG: is refused, and the reference takes it: Invalid live SVG model`
- `polylines/04` polyline refuses options in the place of closed, with the call it meant: 1 differ. `polyline: is taken, and the reference refuses it: polyline's second argument is closed, true or false, and its options go third: d.polyline(points, true, { ... })`
- `polylines/07` lint reports a malformed bulge or width, and an R12 drawing that has one: 1 differ. `lint: $ has 0 items, wanted 1`
- `polylines/08` wide sides join as the leading CAD app plots them: a miter to 151.04 degrees, an arc's line to 75.96: 5 differ. `polylines.polylineBands: $[1].endLeft[0] is 0.10897499125780787, wanted 0.10897499125780792`
- `polylines/18` toSVG pays for a long list that one polyline after another reads again: 2 differ. `svg.svgWithin: no call of svg.svgWithin yet`
- `polylines/22` a DXF edit of a level 3D polyline that faces down keeps its vertices in the world's coordinates, and gives it no bulge: 1 differ. `editDXF: is refused in other words`
- `polylines/23` lint stops where toDXF would, on polylines whose boxes pay for a list read again: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 2 not JSON`
- `printed-heights/02` an inserted text behind a frozen ancestor is left out, as is text outside a twisted view: 1 differ. `build: $.layouts[0].viewports[0].frozenLayers is missing, wanted []`
- `rules/07` sizes, lines and arcs that rounding would collapse: 4 differ. `lint: $[4].message is "text #4: height: This value must be greater than 0", wanted "text #4: height: This value must be finite"`
- `rules/10` lint takes a polyline too long to pass as arguments: 1 differ. `toDXF: gives text, wanted {"$":"large"}`
- `rules/11` a DrawingError names no file format: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped`
- `rules/13` lint refuses layer names that AUDIT would report as duplicates: 1 differ. `layers.layerAuditKey: library/values/0690bf39878d6e81.txt differs at byte 0 (line 1), wanted 400002 bytes, got 0`
- `rules/14` linetype, lineweight and layer state mistakes are compile errors and runtime errors: 3 differ. `circle: is taken, and the reference refuses it: R12 entities take no linetype or lineweight of their own. Use DXF version "R2018" for an entity linetype or lineweight`
- `rules/15` an entity's transparency is a whole percent from 0 to 90, ByLayer or ByBlock: 2 differ. `table: cannot be written in Blood: no field transparency`
- `rules/16` the blocks leaders place are found reading a list many layouts share once: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 1 not JSON`
- `rules/17` a block a leader places takes no percent of its own, which CAD programs drop: 1 differ. `leader: is refused in other words`
- `rules/20` linetype mistakes the compiler cannot see are checked when the code runs: 3 differ. `tableStyle: is refused in other words`
- `rules/22` lint checks the linetypes, lineweights and layer states of a drawing: 1 differ. `lint: library/values/ceceeca59d65b495.json $[3].item is missing, wanted "linetypes[3]"`
- `rules/23` text style and justification mistakes are compile errors and runtime errors: 2 differ. `text: is taken, and the reference refuses it: Text style "NOTES": the drawing has a text style of this name with another font, width factor or oblique angle. Pass its name, or change it with textStyle()`
- `rules/27` the example sheet at 1in-10ft is laid out in its two spaces: 1 differ. `extents.extents: is refused, and the reference takes it: Unknown leader style NOTES-1in-10ft`
- `rules/28` the example sheet at 1in-20ft is laid out in its two spaces: 1 differ. `extents.extents: is refused, and the reference takes it: Unknown leader style NOTES-1in-20ft`
- `rules/29` entity ids are checked as literals, when the code runs, and by lint: 2 differ. `lint: $ has 0 items, wanted 1`
- `rules/35` hatch patterns and a hatch's pattern are checked by the builder and by lint: 10 differ. `hatch: is refused in other words`
- `rules/37` an attribute of paragraph text and each insert's value of it are checked as a paragraph: 5 differ. `attribute: is refused in other words`
- `rules/38` a hatch's gradient is checked by the builder and by lint: 5 differ. `build: $.entities[1].gradient.centered is missing, wanted false`
- `rules/39` ellipses and splines are checked by the builder and by lint: 2 differ. `controlSpline: is refused in other words`
- `shape/02` each share of the sweep has its test file: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped`
- `shape/03` a field nobody knows inside an object is reported, and the rest of the entity still read: 1 differ. `lint: $[0].rule is "entity-color", wanted "format"`
- `shape/04` a value of the wrong shape is reported in these words, once: 1 differ. `lint: $[0].message is "Xref \"\": Block names cannot be empty", wanted "Xref a value of type object: A block's name must be a string"`
- `standard-lint/07` a viewport whose fields are inherited is checked as one that holds them: 1 differ. `lint: lint gives no verdict`
- `standard-lint/15` under sheet-per-file a drawing has one layout, and its number names a file: 1 differ. `lint: lint gives no verdict`
- `standard-lint/17` the checks of heights stop at a limit, and say so: 1 differ. `lint: lint gives no verdict`
- `standard-lint/18` layouts that share one list pay for it, so their checks stop at the limit: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 1 not JSON`
- `standard-lint/20` a check that throws on a value another rule reports is left out, and a bug is not: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 2 inner`
- `standard-lint/22` lint stops at the first empty slot of a list, as the other rules do: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 8 not JSON`
- `standard-lint/23` the checks of a standard stay bounded on any data, and never throw: 18 differ. `standard/lint.lintStandard: no call of standard/lint.lintStandard yet`
- `standard-lint/25` view-specific walls warn only for ink another viewport actually shows: 1 differ. `build: library/values/f28941b983ea7945.json $.layouts[0].viewports[0].frozenLayers is missing, wanted []`
- `standard-lint/27` a wrong view must show part of a fill or attachment, even with a hole or inverted clip: 7 differ. `inspect.lineworkInView: no call of inspect.lineworkInView yet`
- `standard-lint/28` a repeated view check pays for the points of its linework: 1 differ. `standard/lint.lintStandard: no call of standard/lint.lintStandard yet`
- `standard-lint/29` linework names a view of its own drawing in model space only: 1 differ. `line: is taken, and the reference refuses it: The view "south" is not a view of this drawing. Declare it with view(), and give what view() returns`
- `standard/03` a role and each discipline check the minimum and height they inherit: 2 differ. `defineStandard: is refused in other words`
- `standard/04` literal mistakes in a standard are compile errors and runtime errors: 38 differ. `defineStandard: is refused in other words`
- `standard/05` values the compiler cannot see are checked when the code runs, and names fold as the leading CAD app folds them: 1 differ. `defineStandard: is refused in other words`
- `standard/06` a child replaces an entry whole under its parent's spelling, and null removes one: 10 differ. `defineStandard: is refused in other words`
- `standard/08` a standard reads only its own fields, and drops what is for people: 6 differ. `defineStandard: is refused in other words`
- `standard/09` a string names a standard or a drawing in files, and the library reads no file: 3 differ. `defineStandard: is refused in other words`
- `standard/11` how a firm keeps its sheets decides where a title block's fields come from: 8 differ. `defineStandard: is refused in other words`
- `standard/12` a title block's names are one definition each in a drawing: 10 differ. `defineStandard: is refused in other words`
- `standard/13` boxes lie inside the boxes that hold them, and the leading CAD app's names of dimension styles are distinct: 6 differ. `defineStandard: is refused in other words`
- `standard/16` the schema refuses the prefixes, suffixes and xref paths the runtime refuses: 95 differ. `standard/shape.standardSchema: no call of standard/shape.standardSchema yet`
- `standard/17` the files the package ships are the ones the script writes: 1 differ. `standard/shape.standardSchema: no call of standard/shape.standardSchema yet`
- `tables/01` a referenced drawing's table draws and boxes the block in each of its cells: 3 differ. `table: cannot be written in Blood: no field blockScale`
- `tables/03` a table's box holds what a cell's block draws through an xref: 3 differ. `table: cannot be written in Blood: no field blockScale`
- `tables/06` a table of no columns costs nothing to read, however many rows it has: 1 differ. `table-walks.tableRepeats: no call of table-walks.tableRepeats yet`
- `tables/08` a line feed a file stores in a cell's text ends its line, as \P does: 4 differ. `toSVG: is refused, and the reference takes it: Invalid live SVG model`
- `tables/10` a fitted block fits by each side it has a size along, from its base: 2 differ. `table: cannot be written in Blood: no field blockScale`
- `tables/14` sharing a table style costs and reports its unknown keys once: 2 differ. `table: cannot be written in Blood: no field blockScale`
- `tables/15` distinct table styles share one cell-style copy: 2 differ. `table: cannot be written in Blood: no field blockScale`
- `tables/16` inherited table-style keys are budgeted in lint and not read for pictures: 2 differ. `table: cannot be written in Blood: no field blockScale`
- `tables/17` a table style whose read throws keeps its name in lint and is missing from pictures: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 3 not JSON`
- `tables/20` a table's style-driven row heights and turned corners cannot pass 1e100: 4 differ. `table: is refused in other words`
- `tables/21` a table takes no color of its own, from the builder or from lint: 2 differ. `table: cannot be written in Blood: no field color`
- `tables/23` the boxes of tables' blocks in referenced drawings count against one limit: 2 differ. `extents.extents: is refused in other words`
- `text-font/01` TrueType placement uses the top of A, the ink of each word and the Windows descent: 16 differ. `textStartOffset: cannot be written in Blood: a font read from a file`
- `text-font/02` a file and a family must agree and another set of faces replaces the first: 42 differ. `readTextFont: no call of readTextFont yet`
- `text-font/03` a supplied face sets the wrap, bearings, advances and underline of a paragraph: 5 differ. `layoutParagraph: cannot be written in Blood: a font read from a file`
- `text-font/04` an inline font selects its own runs and leaves the surrounding face intact: 1 differ. `layoutParagraph: cannot be written in Blood: a font read from a file`
- `text-font/05` a long paragraph cached with one supplied file never gives that face to another: 1 differ. `readTextFont: no call of readTextFont yet`
- `text-font/06` a read paragraph measures, wraps and draws in its supplied regular face: 5 differ. `withTextFonts: no call of withTextFonts yet`
- `text-font/07` change a leader in the file's face and keep its landing and arrow in place: 9 differ. `withTextFonts: no call of withTextFonts yet`
- `text-font/08` a supplied style places a new callout and a column break but refuses an unmeasured glyph: 10 differ. `withTextFonts: no call of withTextFonts yet`
- `text-font/09` a supplied face places a changed Middle cell when copying a row: 4 differ. `withTextFonts: no call of withTextFonts yet`
- `text-font/10` a supplied face belongs to one read, and a justified addition keeps its anchor on disk: 12 differ. `withTextFonts: no call of withTextFonts yet`
- `underlays/04` the host and its attachment take the same page name from different folders: 3 differ. `drawnXrefs: library/values/cb952ff39209be9e.json $.PLAN.underlays.arch.pdf.1 is "iVBORw0KGgoAAAANSUhEUgAAAFoAAAA8CAYAAADmBa1FAABUp0lEQVR4AQGcVGOrAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA..., wanted {"$":"bytes","base64":"iVBORw0KGgoAAAANSUhEUgAAAFoAAAA8CAYAAADmBa1FAABUp0lEQVR4AQGcVGOrA…`
- `underlays/05` the plot draws a page given, its frame by the drawing's setting, and a page not given as missing: 1 differ. `toPDF: library/values/35142a1a9542d644.bin differs at byte 15 (line 3), wanted 1674 bytes, got 3524`
- `underlays/07` lint and the plot stay whole on underlays of hostile fields: 9 differ. `lint: $[0].item is missing, wanted "entities[0]"`
- `underlays/08` a picture fits its page when one resolution draws both sides within a pixel: 5 differ. `underlays.pictureFits: no call of underlays.pictureFits yet`
- `unknown-options/05` prototype names are keys too, and an unknown getter never has to run: 1 differ. `line: is taken, and the reference refuses it: line() has no option "__proto__". Run tsdraft docs d.line for its options`
- `viewport-notes/03` a turned, scaled view respects nested layer freezes and a nonplotting border: 1 differ. `build: $.layouts[0].viewports[1].frozenLayers is missing, wanted []`
- `xrefs/02` the builder refuses what an xref cannot be or have, at the call: 1 differ. `insert: is refused in other words`
- `xrefs/03` lint reports each xref rule in a drawing built another way: 5 differ. `lint: $ has 0 items, wanted 1`

## Replayed in part

- `blocks/01`: without 5 calls the Blood compiler refuses
- `curves/06`: a sample of its calls
- `dimensions/04`: without 1 calls the Blood compiler refuses
- `dimensions/23`: without 2 calls the Blood compiler refuses
- `inspect/24`: without 1 calls on values no JSON holds
- `inspect/25`: without 2 calls on values no JSON holds
- `inspect/31`: without 1 calls on values no JSON holds
- `intent/04`: a sample of its calls
- `intent/05`: a sample of its calls
- `intent/07`: without 1 calls on values no JSON holds
- `intent/10`: without 1 calls on values no JSON holds
- `layouts/11`: without 14 calls the Blood compiler refuses
- `layouts/13`: without 4 calls the Blood compiler refuses
- `paragraphs/07`: without 1 calls on values no JSON holds
- `paragraphs/11`: without 2 calls on values no JSON holds
- `pdf-links/10`: without 4 calls on values no JSON holds
- `pdf-pages/15`: a sample of its calls
- `pdf-pages/16`: a sample of its calls
- `place-callouts/05`: without 1 calls on values no JSON holds
- `place-callouts/17`: without 1 calls on values no JSON holds
- `place-callouts/21`: without 1 calls on values no JSON holds
- `place-callouts/48`: without 2 calls the Blood compiler refuses
- `plan-set/01`: a sample of its calls
- `point-options/03`: without 9 calls the Blood compiler refuses
- `points/10`: without 2 calls on values no JSON holds
- `rules/03`: without 1 calls the Blood compiler refuses
- `rules/19`: without 2 calls the Blood compiler refuses
- `shapes/05`: without 4 calls on values no JSON holds
- `shapes/11`: without 4 calls on values no JSON holds
- `shapes/12`: without 3 calls on values no JSON holds
- `standard-lint/12`: without 2 calls on values no JSON holds
- `standard/15`: without 1 calls on values no JSON holds
- `tables/04`: without 1 calls on values no JSON holds
- `tables/13`: without 1 calls on values no JSON holds
- `truetype/02`: a sample of its calls
- `unknown-options/01`: without 2 calls the Blood compiler refuses
- `unknown-options/02`: without 3 calls the Blood compiler refuses
- `unknown-options/03`: without 4 calls the Blood compiler refuses
- `unknown-options/04`: without 9 calls the Blood compiler refuses
- `xrefs/01`: without 1 calls the Blood compiler refuses
- `xrefs/07`: without 3 calls on values no JSON holds
- `xrefs/08`: a sample of its calls, without 2 calls on values no JSON holds
