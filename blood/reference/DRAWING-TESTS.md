# The drawing tests, case by case

Made by `library-tests/tests.mjs` from a run of `tsdraft.library_check.main`. A replayed case makes
the calls of the TypeScript test in Blood and compares every answer and error text. The cases by
hand and those not ported are in `library-tests/by-hand.json`, and those not ported in
[DROPPED.md](DROPPED.md) too.

| File | Cases | Replayed | By hand | Not ported | Failing |
| --- | ---: | ---: | ---: | ---: | ---: |
| `blocks` | 13 | 11 | 0 | 0 | 2 |
| `curves` | 8 | 7 | 0 | 0 | 1 |
| `dimensions` | 39 | 35 | 0 | 0 | 4 |
| `drawing` | 7 | 7 | 0 | 0 | 0 |
| `drawn` | 19 | 15 | 0 | 0 | 4 |
| `format` | 7 | 4 | 0 | 0 | 3 |
| `gradients` | 2 | 1 | 0 | 0 | 1 |
| `grid-figure` | 2 | 2 | 0 | 0 | 0 |
| `images` | 24 | 14 | 0 | 0 | 10 |
| `inspect-dimensions` | 17 | 17 | 0 | 0 | 0 |
| `inspect-over` | 10 | 10 | 0 | 0 | 0 |
| `inspect-scale` | 16 | 16 | 0 | 0 | 0 |
| `inspect` | 42 | 37 | 0 | 0 | 5 |
| `intent` | 15 | 15 | 0 | 0 | 0 |
| `layouts` | 30 | 26 | 0 | 0 | 4 |
| `leaders` | 11 | 7 | 0 | 0 | 4 |
| `leader-tips` | 11 | 9 | 0 | 0 | 2 |
| `linetypes` | 8 | 7 | 0 | 0 | 1 |
| `measure` | 7 | 6 | 0 | 0 | 1 |
| `model-colors` | 4 | 3 | 0 | 0 | 1 |
| `named-linetypes` | 5 | 0 | 0 | 0 | 5 |
| `paragraphs` | 22 | 19 | 0 | 0 | 3 |
| `patterns` | 8 | 5 | 0 | 0 | 3 |
| `pdf-links` | 11 | 8 | 0 | 0 | 3 |
| `pdf-pages` | 24 | 21 | 0 | 0 | 3 |
| `pdf` | 12 | 5 | 0 | 0 | 7 |
| `place-callouts` | 74 | 67 | 0 | 0 | 7 |
| `plan-set` | 1 | 1 | 0 | 0 | 0 |
| `point-options` | 3 | 2 | 0 | 0 | 1 |
| `points` | 11 | 10 | 0 | 0 | 1 |
| `polylines` | 25 | 20 | 0 | 0 | 5 |
| `printed-heights` | 5 | 4 | 0 | 0 | 1 |
| `rules` | 39 | 25 | 0 | 0 | 14 |
| `shapes` | 12 | 12 | 0 | 0 | 0 |
| `shape` | 4 | 1 | 0 | 0 | 3 |
| `standard-lint` | 30 | 19 | 0 | 0 | 11 |
| `standard` | 17 | 15 | 2 | 0 | 0 |
| `tables` | 23 | 16 | 0 | 0 | 7 |
| `text-font` | 10 | 0 | 0 | 0 | 10 |
| `truetype` | 2 | 2 | 0 | 0 | 0 |
| `underlays` | 10 | 6 | 0 | 0 | 4 |
| `unknown-options` | 5 | 4 | 0 | 0 | 1 |
| `viewport-notes` | 6 | 5 | 0 | 0 | 1 |
| `xrefs` | 10 | 9 | 0 | 0 | 1 |
| `bounded` | 37 | 18 | 0 | 0 | 19 |
| **All** | 698 | 543 | 2 | 0 | 153 |

## Failing

Each with the first call that differs, and how many do.

- `blocks/03` lint reports each block rule in a drawing built another way: 3 differ. `lint: [2] $ has 0 items, wanted 1`
- `blocks/10` an attribute of paragraph text of the wrong shape is drawn as none, and uneven inserts pay: 4 differ. `lint: [6] $ has 0 items, wanted 1`
- `curves/03` the curves refuse a spline of a degree or lists lint refuses, in time in proportion to it: 4 differ. `curves.splinePieces: [2] no call of curves.splinePieces yet`
- `dimensions/05` a dimension is checked when it is drawn, and lint finds the same in a drawing built by hand: 4 differ. `lint: [38] $[0].message is "linear-dimension #0: Dimension style names cannot be empty", wanted "linear-dimension #0: A dimension style's name must be a string"`
- `dimensions/09` every number a dimension draws is under 1e100, and its angle is less than a turn either way: 1 differ. `alignedDimension: [10] is refused in other words`
- `dimensions/15` a dimension is written with its style, its points and the block of its picture: 1 differ. `dimensionPictureHandles: [20] is refused in other words`
- `dimensions/39` an ordinate dimension needs an axis and a leader, and lint warns of one whose leader runs across: 1 differ. `ordinateDimension: [6] is refused in other words`
- `drawn/01` under a standard the builder refuses what the standard does not give: 2 differ. `line: [19] is taken, and the reference refuses it: An entity takes a pen or a lineweight, not both`
- `drawn/05` under a standard the builder refuses a role, a view or a dimension style it does not give: 1 differ. `text: [25] is taken, and the reference refuses it: The view "plan" is not a view of this drawing. Declare it with view(), and give what view() returns`
- `drawn/14` the title block's insert holds the handles of its attributes: 1 differ. `build: [12] $.layers has 1 items, wanted 2`
- `drawn/17` a firm's border is an xref under the block of the fields, shared by every layout: 1 differ. `build: [18] $.layers has 1 items, wanted 2`
- `format/03` canonical JSON counts an object's keys against its budget before it reads a value: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 2 not JSON`
- `format/04` the JSON is canonical: sorted keys, whole numbers, negative zero and no white space: 1 differ. `toJSON: [4] is refused in other words`
- `format/05` fromJSON names what it does not know, and runs lint: 5 differ. `fromJSON: [15] is refused in other words`
- `gradients/01` a gradient is written as CAD programs hold it, black as 0,0,1, and read back: 1 differ. `build: [4] $.entities[0].gradient.centered is missing, wanted false`
- `images/05` lint never throws on an image of hostile fields, and the writers and plots stay bounded: 127 differ. `lint: [2] $[0].item is missing, wanted "layouts[0].entities[0]"`
- `images/08` many files of one name are named in time, each by the next free number: 1 differ. `toDXF: [20005] gives text, wanted {"$":"large"}`
- `images/09` toPDF reads a file once however many times a sheet places it: 1 differ. `toPDF: [604] 45065fc348fdbb7c.bin differs in the 4096 bytes from 0 (line 1), wanted length 1091222, got 88391`
- `images/14` an image not marked transparent is pictured with the colors of its transparent pixels: 1 differ. `toPDF: [20] 1a8e614cc350e32f.bin differs at byte 15 (line 3), wanted 1388 bytes, got 3395`
- `images/17` a damaged PNG is left out of the PDF, which stays whole: 1 differ. `toPDF: [5] 1dd4410cf98ef885.bin differs at byte 15 (line 3), wanted 1138 bytes, got 3395`
- `images/18` an image of malformed fields draws nothing, and lint reports it without a throw: 2 differ. `lint: [5] $ has 0 items, wanted 1`
- `images/19` a clip many images share is read once a picture, and one with other keys is refused: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 3 not JSON`
- `images/20` a PNG stored without compression that is too large to decode is embedded as it is: 1 differ. `toPDF: [5] 90f2a9eb977ed474.bin differs at byte 15 (line 3), wanted 1480 bytes, got 3411`
- `images/22` a PNG with an alpha channel too large to copy is pictured as it is and plotted opaque: 1 differ. `toPDF: [6] 23d977b6af111204.bin differs at byte 15 (line 3), wanted 13639 bytes, got 3403`
- `images/24` a PNG the plot must decode past the most pixels it decodes is its frame and path in both: 1 differ. `toPDF: [6] 4c682a87e10b82ea.bin differs at byte 35 (line 4), wanted 3391 bytes, got 3411`
- `inspect/19` a leader whose content is a block is checked along its far root after a round trip: 1 differ. `pictureDrawing: [11] $.drawing.entities[0].handle is extra: "1D"`
- `inspect/20` a read layout on a paper of its own size warns off the paper as one of the stock papers does: 2 differ. `pictureDrawing: [8] $.drawing.layouts[0].entities[0].handle is extra: "1E"`
- `inspect/27` a text is held against an arc as an arc, however large, not as chords of it: 1 differ. `inspect.inspectWithin: [6] $ has 0 items, wanted 1`
- `inspect/30` a firm's crowd of leaders and notes costs nothing near each other when only an added text concerns: 1 differ. `inspect.inspectWithin: [6006] $[0].rule is "text-check-capped", wanted "text-over-linework"`
- `inspect/33` a text with a mask behind it hides the linework under it: 1 differ. `inspect.inspectWithin: [8] $ has 0 items, wanted 1`
- `layouts/02` a viewport's ratio gives the view the leading CAD app holds, in every pair of units: 1 differ. `viewportView: [21] is refused in other words`
- `layouts/03` a turned view reaches no box apart from it along a model-space axis: 1 differ. `layouts.viewReaches: [2] no call of layouts.viewReaches yet`
- `layouts/16` a viewport freezes layers of its own and turns its view, in the file and in the plot: 4 differ. `lint: [27] $ has 0 items, wanted 1`
- `layouts/18` lint repeats every layout rule for a drawing built another way: 11 differ. `lint: [14] $ has 0 items, wanted 1`
- `leaders/01` a leader style and a leader are checked as literals and when the code runs: 2 differ. `leader: [33] is taken, and the reference refuses it: farShafts: A leader needs a shaft: to is a point, the tip of its one shaft, or a list of shafts, each its tip or its tip and the points it bends at on its way to the landing`
- `leaders/02` lint finds what the builder refuses, in a drawing built by hand: 1 differ. `lint: [16] $ has 0 items, wanted 2`
- `leaders/06` the extents hold a dot that an insert turns and stretches into an ellipse: 1 differ. `extents.extents: [10] is refused, and the reference takes it: Unknown block BASE`
- `leaders/07` a leader's sizes of its own are written as its own, not as a style: 1 differ. `findLeaderStyle: [7] no call of findLeaderStyle yet`
- `leader-tips/02` a handle names the same switch in a file under the drawing and in a preview of additions: 3 differ. `editPreview: [19] no call of editPreview yet`
- `leader-tips/04` a paper arrow can reach a nested symbol through a twisted viewport unless frozen there: 1 differ. `build: [13] $.layouts[0].viewports[0].frozenLayers is missing, wanted []`
- `linetypes/03` an inline linetype's marks compare by their fields, and their offsets are copied: 1 differ. `line: [5] is taken, and the reference refuses it: Linetype "WATER": the drawing has a linetype of this name with another pattern, description or marks. Pass the definition the drawing has, or change it with linetype()`
- `measure/01` the width table holds every font, with a number for each character of its ranges: 22 differ. `fonts.fontInfo: [1] no call of fonts.fontInfo yet`
- `model-colors/02` a far view and its read keep the background and visible ink in the same frame: 3 differ. `readPicture: [6] $.pieces is missing, wanted ["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -5 10 5\">",{"kind":"defs"},"\n  <rect data-background=\"\" x=\"...`
- `named-linetypes/01` a chain preserves methods of the caller's own builder: 2 differ. `sign: [5] the builder has no sign`
- `named-linetypes/02` names at creation and in chained definitions work on a layer and an entity: 13 differ. `createDrawing: [1] cannot be written in Blood: no field linetypes`
- `named-linetypes/03` a layer and its type use one CAD name key for sigma and accented letters: 5 differ. `createDrawing: [1] cannot be written in Blood: no field linetypes`
- `named-linetypes/04` definitions are checked in order at creation and keep the first spelling: 2 differ. `createDrawing: [1] cannot be written in Blood: no field linetypes`
- `named-linetypes/05` a dynamic name cannot authorize other literals, and an unchained definition is local: 7 differ. `createDrawing: [1] cannot be written in Blood: no field linetypes`
- `paragraphs/04` a paragraph is read in time in proportion to its value, however it is made: 1 differ. `layoutParagraph: [3] is refused, and the reference takes it: MTEXT output exceeds 64 MiB`
- `paragraphs/08` columns take a paragraph's lines in turn, where the leading CAD app sets them: 1 differ. `paragraphColumnsHeld: [10] no call of paragraphColumnsHeld yet`
- `paragraphs/12` a line feed a file holds in a paragraph ends its line, as \P does: 8 differ. `toSVG: [21] is refused, and the reference takes it: Invalid live SVG model`
- `patterns/02` a read hatch's pattern builds the same pattern lines again: 3 differ. `hatch: [12] cannot be written in Blood: no field flags`
- `patterns/03` a named hatch uses the written scale and angle without moving the base: 2 differ. `hatch: [10] cannot be written in Blood: no field flags`
- `patterns/04` a mirrored hatch's own crossed lines use their read directions: 3 differ. `hatch: [8] cannot be written in Blood: no field flags`
- `pdf-links/03` lint warns of a link that goes nowhere or reaches off its paper: 1 differ. `lint: [16] $[0].severity is "warning", wanted "error"`
- `pdf-links/07` a link goes to a sheet of another drawing in a set of files: 1 differ. `toPDF: [10] is refused, and the reference takes it: Expected an xref object with at most 32 nesting levels`
- `pdf-links/09` svgToPDF reads a link only as toSVG writes one: 4 differ. `svgToPDF: [11] is refused in other words`
- `pdf-pages/07` pages are numbered from 1, as a string or a number: 2 differ. `pdfPageSize: [13] gives [8.5,11], wanted nothing`
- `pdf-pages/13` garbage and truncated files give undefined: 1 differ. `pdfPageSize: [58] cannot be written in Blood: bytes`
- `pdf-pages/14` the size of each page of a PDF toPDF writes: 1 differ. `toPDF: [7] 8287c8e85b99922f.bin differs at byte 34 (line 4), wanted 1790 bytes, got 1700`
- `pdf/02` the example sheet and the permit set plot every element of their pictures: 1 differ. `toPDF: [2] a9fe739d37bfe765.bin differs in the 4096 bytes from 0 (line 1), wanted length 383110, got 1487652`
- `pdf/03` svgToPDF refuses what toSVG does not draw of a layout: 7 differ. `svgToPDF: [5] is refused in other words`
- `pdf/04` svgToPDF refuses a page with either side outside 3 to 14,400 points: 2 differ. `svgToPDF: [2] is refused in other words`
- `pdf/05` a gradient is a shading painted inside its loops, and a gradient toSVG does not draw is refused: 8 differ. `svgToPDF: [8] is refused in other words`
- `pdf/08` a page sets the thinnest pen 0 wide, turns ARCH E as the plotter holds it, and says what it lacks: 3 differ. `toPDF: [9] 3c028d359d29e151.bin differs at byte 3063 (line 58), wanted 3506 bytes, got 3488`
- `pdf/11` a TrueType font given a file is embedded, cut to the characters set, each in its own glyph: 3 differ. `toPDF: [8] 11e34cdac0145cce.bin differs at byte 35 (line 4), wanted 7430 bytes, got 5627`
- `pdf/12` with plotTransparency an entity plots in a transparency group at its opacity, and opaque without: 1 differ. `svgToPDF: [61] is refused in other words`
- `place-callouts/09` a leader style named by a standard's id is found as d.leader finds it: 1 differ. `drawCallouts: [10] $[0].placed is false, wanted true`
- `place-callouts/14` under a standard a callout takes a view and a style's id, and its leader suits the builder: 2 differ. `view: [14] is refused, and the reference takes it: view() declares a view at a scale of the drawing's standard, and this drawing has none. Draw to a standard with createDrawing({ standard }), or give a viewport its ratio`
- `place-callouts/30` a style of the file tsdraft cannot draw says why, not that it is not defined: 2 differ. `linearDimension: [7] is refused in other words`
- `place-callouts/34` under a standard, an undrawn file leader style says why it cannot be drawn: 1 differ. `leader: [8] is refused in other words`
- `place-callouts/36` under a standard, the firm's own leader style refuses a view its builder did not declare: 3 differ. `leader: [12] is refused in other words`
- `place-callouts/46` as: "lines" draws each note as a paragraph and its leader as a polyline, as clear: 2 differ. `inspect-read-text.readTextFrame: [430] no call of inspect-read-text.readTextFrame yet`
- `place-callouts/70` a note's own path is skipped before the checks pick the linework it lies over, so a later line is still found: 1 differ. `inspect-read-text.inspectReadTextWith: [9] no call of inspect-read-text.inspectReadTextWith yet`
- `point-options/01` builder options take point variables and keep a copy as a pair: 1 differ. `measureTable: [13] $.columns is missing, wanted [2]`
- `points/11` hostile points, styles and block chains are no throw and no runaway work: 1 differ. `toSVG: [7] is refused, and the reference takes it: Invalid live SVG model`
- `polylines/04` polyline refuses options in the place of closed, with the call it meant: 1 differ. `polyline: [2] is taken, and the reference refuses it: polyline's second argument is closed, true or false, and its options go third: d.polyline(points, true, { ... })`
- `polylines/07` lint reports a malformed bulge or width, and an R12 drawing that has one: 1 differ. `lint: [2] $ has 0 items, wanted 1`
- `polylines/08` wide sides join as the leading CAD app plots them: a miter to 151.04 degrees, an arc's line to 75.96: 5 differ. `polylines.polylineBands: [2] $[1].endLeft[0] is 0.10897499125780787, wanted 0.10897499125780792`
- `polylines/22` a DXF edit of a level 3D polyline that faces down keeps its vertices in the world's coordinates, and gives it no bulge: 1 differ. `editDXF: [18] is refused in other words`
- `polylines/23` lint stops where toDXF would, on polylines whose boxes pay for a list read again: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 2 not JSON`
- `printed-heights/02` an inserted text behind a frozen ancestor is left out, as is text outside a twisted view: 1 differ. `build: [25] $.layouts[0].viewports[0].frozenLayers is missing, wanted []`
- `rules/07` sizes, lines and arcs that rounding would collapse: 4 differ. `lint: [18] $[4].message is "text #4: height: This value must be greater than 0", wanted "text #4: height: This value must be finite"`
- `rules/10` lint takes a polyline too long to pass as arguments: 1 differ. `toDXF: [2] gives text, wanted {"$":"large"}`
- `rules/11` a DrawingError names no file format: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped`
- `rules/13` lint refuses layer names that AUDIT would report as duplicates: 1 differ. `layers.layerAuditKey: [55] 0690bf39878d6e81.txt differs at byte 0 (line 1), wanted 400002 bytes, got 0`
- `rules/15` an entity's transparency is a whole percent from 0 to 90, ByLayer or ByBlock: 2 differ. `table: [13] cannot be written in Blood: no field transparency`
- `rules/16` the blocks leaders place are found reading a list many layouts share once: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 1 not JSON`
- `rules/20` linetype mistakes the compiler cannot see are checked when the code runs: 2 differ. `line: [14] is taken, and the reference refuses it: Linetype "fence": the drawing has a linetype of this name with another pattern, description or marks. Pass the definition the drawing has, or change it with linetype()`
- `rules/22` lint checks the linetypes, lineweights and layer states of a drawing: 1 differ. `lint: [3] $[3].item is missing, wanted "linetypes[3]"`
- `rules/23` text style and justification mistakes are compile errors and runtime errors: 2 differ. `text: [37] is taken, and the reference refuses it: Text style "NOTES": the drawing has a text style of this name with another font, width factor or oblique angle. Pass its name, or change it with textStyle()`
- `rules/27` the example sheet at 1in-10ft is laid out in its two spaces: 1 differ. `extents.extents: [2] is refused, and the reference takes it: Unknown leader style NOTES-1in-10ft`
- `rules/28` the example sheet at 1in-20ft is laid out in its two spaces: 1 differ. `extents.extents: [2] is refused, and the reference takes it: Unknown leader style NOTES-1in-20ft`
- `rules/29` entity ids are checked as literals, when the code runs, and by lint: 2 differ. `lint: [16] $ has 0 items, wanted 1`
- `rules/35` hatch patterns and a hatch's pattern are checked by the builder and by lint: 1 differ. `lint: [53] $ has 0 items, wanted 1`
- `rules/38` a hatch's gradient is checked by the builder and by lint: 1 differ. `build: [4] $.entities[1].gradient.centered is missing, wanted false`
- `shape/02` each share of the sweep has its test file: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped`
- `shape/03` a field nobody knows inside an object is reported, and the rest of the entity still read: 1 differ. `lint: [1] $[0].rule is "entity-color", wanted "format"`
- `shape/04` a value of the wrong shape is reported in these words, once: 1 differ. `lint: [2] $[0].message is "Xref \"\": Block names cannot be empty", wanted "Xref a value of type object: A block's name must be a string"`
- `standard-lint/07` a viewport whose fields are inherited is checked as one that holds them: 1 differ. `lint: [1] lint gives no verdict`
- `standard-lint/15` under sheet-per-file a drawing has one layout, and its number names a file: 1 differ. `lint: [2] lint gives no verdict`
- `standard-lint/17` the checks of heights stop at a limit, and say so: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 1 budget`
- `standard-lint/18` layouts that share one list pay for it, so their checks stop at the limit: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 1 not JSON`
- `standard-lint/20` a check that throws on a value another rule reports is left out, and a bug is not: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 2 inner`
- `standard-lint/22` lint stops at the first empty slot of a list, as the other rules do: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 8 not JSON`
- `standard-lint/23` the checks of a standard stay bounded on any data, and never throw: 18 differ. `standard/lint.lintStandard: [2] no call of standard/lint.lintStandard yet`
- `standard-lint/25` view-specific walls warn only for ink another viewport actually shows: 1 differ. `build: [23] $.layouts[0].viewports[0].frozenLayers is missing, wanted []`
- `standard-lint/27` a wrong view must show part of a fill or attachment, even with a hole or inverted clip: 7 differ. `inspect.lineworkInView: [1] no call of inspect.lineworkInView yet`
- `standard-lint/28` a repeated view check pays for the points of its linework: 1 differ. `standard/lint.lintStandard: [10] no call of standard/lint.lintStandard yet`
- `standard-lint/29` linework names a view of its own drawing in model space only: 1 differ. `line: [5] is taken, and the reference refuses it: The view "south" is not a view of this drawing. Declare it with view(), and give what view() returns`
- `tables/01` a referenced drawing's table draws and boxes the block in each of its cells: 1 differ. `extents.extents: [15] is refused, and the reference takes it: Unknown block BASE`
- `tables/03` a table's box holds what a cell's block draws through an xref: 1 differ. `extents.extents: [12] is refused, and the reference takes it: Unknown block FAR`
- `tables/06` a table of no columns costs nothing to read, however many rows it has: 1 differ. `table-walks.tableRepeats: [2] no call of table-walks.tableRepeats yet`
- `tables/08` a line feed a file stores in a cell's text ends its line, as \P does: 4 differ. `toSVG: [7] is refused, and the reference takes it: Invalid live SVG model`
- `tables/17` a table style whose read throws keeps its name in lint and is missing from pictures: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 3 not JSON`
- `tables/21` a table takes no color of its own, from the builder or from lint: 2 differ. `table: [4] cannot be written in Blood: no field color`
- `tables/23` the boxes of tables' blocks in referenced drawings count against one limit: 1 differ. `extents.extents: [478] is refused, and the reference takes it: Unknown block A`
- `text-font/01` TrueType placement uses the top of A, the ink of each word and the Windows descent: 16 differ. `textStartOffset: [1] cannot be written in Blood: a font read from a file`
- `text-font/02` a file and a family must agree and another set of faces replaces the first: 42 differ. `readTextFont: [7] no call of readTextFont yet`
- `text-font/03` a supplied face sets the wrap, bearings, advances and underline of a paragraph: 5 differ. `layoutParagraph: [2] cannot be written in Blood: a font read from a file`
- `text-font/04` an inline font selects its own runs and leaves the surrounding face intact: 1 differ. `layoutParagraph: [1] cannot be written in Blood: a font read from a file`
- `text-font/05` a long paragraph cached with one supplied file never gives that face to another: 1 differ. `readTextFont: [2] no call of readTextFont yet`
- `text-font/06` a read paragraph measures, wraps and draws in its supplied regular face: 5 differ. `withTextFonts: [7] no call of withTextFonts yet`
- `text-font/07` change a leader in the file's face and keep its landing and arrow in place: 9 differ. `withTextFonts: [7] no call of withTextFonts yet`
- `text-font/08` a supplied style places a new callout and a column break but refuses an unmeasured glyph: 10 differ. `withTextFonts: [7] no call of withTextFonts yet`
- `text-font/09` a supplied face places a changed Middle cell when copying a row: 4 differ. `withTextFonts: [12] no call of withTextFonts yet`
- `text-font/10` a supplied face belongs to one read, and a justified addition keeps its anchor on disk: 12 differ. `withTextFonts: [7] no call of withTextFonts yet`
- `underlays/04` the host and its attachment take the same page name from different folders: 3 differ. `drawnXrefs: [8] $.PLAN.underlays.arch.pdf.1 is "iVBORw0KGgoAAAANSUhEUgAAAFoAAAA8CAYAAADmBa1FAABUp0lEQVR4AQGcVGOrAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA..., wanted {"$":"bytes","base64":"iVBORw0KGgoAAAANSUhEUgAAAFoAAAA8CAYAAADmBa1FAABUp0lEQVR4AQGcVGOrAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.…`
- `underlays/05` the plot draws a page given, its frame by the drawing's setting, and a page not given as missing: 1 differ. `toPDF: [8] 35142a1a9542d644.bin differs at byte 15 (line 3), wanted 1674 bytes, got 3524`
- `underlays/07` lint and the plot stay whole on underlays of hostile fields: 9 differ. `lint: [9] $[0].item is missing, wanted "entities[0]"`
- `underlays/08` a picture fits its page when one resolution draws both sides within a pixel: 5 differ. `underlays.pictureFits: [1] no call of underlays.pictureFits yet`
- `unknown-options/05` prototype names are keys too, and an unknown getter never has to run: 1 differ. `line: [3] is taken, and the reference refuses it: line() has no option "__proto__". Run tsdraft docs d.line for its options`
- `viewport-notes/03` a turned, scaled view respects nested layer freezes and a nonplotting border: 1 differ. `build: [24] $.layouts[0].viewports[1].frozenLayers is missing, wanted []`
- `xrefs/03` lint reports each xref rule in a drawing built another way: 5 differ. `lint: [3] $ has 0 items, wanted 1`
- `bounded/05` every walk stops at the first empty slot of a list: 13 differ. `extents.extents: [6] is refused, and the reference takes it: Missing dimension picture or unsupported dimension in block`
- `bounded/06` a block's box holds a walk's, and is a walk's where no insert is turned: 267 differ. `toSVG: [1] is refused, and the reference takes it: The drawing has 2 problems:`
- `bounded/09` a cycle's box holds what each way in draws: 2 differ. `extents.extents: [1] is refused, and the reference takes it: Cyclic block reference`
- `bounded/12` repeated work stops at the limit, and once a limit is reached no more is done: 2 differ. `extents.extents: [7] is refused, and the reference takes it: R2018 record or output limit exceeded`
- `bounded/13` what each insert, line or block of a cycle reads again is worked out once: 2 differ. `svg.svgWithin: [4] is refused, and the reference takes it: The drawing has 1 problem:`
- `bounded/14` what an entity holds is read once, however many times it is drawn: 10 differ. `svg.svgWithin: [3] is refused, and the reference takes it: SVG exceeds entity walk limit`
- `bounded/16` a list of frozen layers many viewports share, and model space walked again for each set, are paid for: 1 differ. `standard/lint.lintStandard: [211] no call of standard/lint.lintStandard yet`
- `bounded/17` numbers that leave the range of doubles on the way are walked, so the box holds the walk's: 2 differ. `extents.extents: [9] is refused, and the reference takes it: Cyclic block reference`
- `bounded/18` toDXF refuses nothing lint passed, and toSVG refuses only what its walk would: 1 differ. `svg.svgWithin: [5] 97ccfea3b8ae20bd.txt differs at byte 1872942 (line 16388), wanted 1872961 bytes, got 3745681`
- `bounded/19` what many places share is paid for through every field that reads it: 3 differ. `lint.lintWithin: [10] $ has 0 items, wanted 1`
- `bounded/22` lines on leader layers are read through a guard, a long polyline is no leader, and a chain of any length is joined: 8 differ. `inspect.inspectWithin: [1] is refused, and the reference takes it: Unknown SVG layer 0`
- `bounded/26` lint, inspectText, extents and toSVG stay bounded on any drawing, and lint never throws: 8 differ. `extents.extents: [7] is refused, and the reference takes it: Invalid or unsupported R2018 paragraph`
- `bounded/27` a chain of references ends however the drawings given share, circle or nest: 18 differ. `inspect.inspectWithin: [2] $ has 3 items, wanted 0`
- `bounded/28` polylines that share a long list of points, each with lists or a width of its own, are boxed in a bounded time: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 5 not JSON`
- `bounded/29` hatches that share their loops, and loops that share one list of points, are drawn in a bounded time: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 2 not JSON`
- `bounded/30` masked paragraphs that share a long value read its mask's box once: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 1 not JSON`
- `bounded/31` a paragraph of many lines, runs or braces, a long word and numbers past drawing stay bounded: 24 differ. `lint.lintWithin: [19] lint gives no verdict`
- `bounded/34` gradients that many hatches share, and a gradient of many fields, are checked and drawn in a bounded time: 1 differ. `nothing of it is replayed: 0 the same, 0 untyped, 2 not JSON`
- `bounded/37` a dashed spline a block holds is placed by each insert in time in proportion to what it writes: 1 differ. `svg.svgWithin: [2] took 34688 ms, past 30000 ms`

## Replayed in part

- `blocks/01`: without 5 calls the Blood compiler refuses
- `blocks/02`: without 4 calls the Blood compiler refuses
- `curves/06`: a sample of its calls
- `dimensions/04`: without 1 calls the Blood compiler refuses
- `dimensions/23`: without 2 calls the Blood compiler refuses
- `drawn/11`: without 9 calls the Blood compiler refuses
- `drawn/13`: without 2 calls the Blood compiler refuses
- `drawn/18`: without 1 calls the Blood compiler refuses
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
- `pdf-links/02`: without 4 calls the Blood compiler refuses
- `pdf-links/11`: without 4 calls on values no JSON holds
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
- `tables/14`: without 3 calls on values no JSON holds
- `tables/15`: without 3 calls on values no JSON holds
- `tables/16`: without 4 calls on values no JSON holds
- `truetype/02`: a sample of its calls
- `unknown-options/01`: without 2 calls the Blood compiler refuses
- `unknown-options/02`: without 3 calls the Blood compiler refuses
- `unknown-options/03`: without 4 calls the Blood compiler refuses
- `unknown-options/04`: without 9 calls the Blood compiler refuses
- `xrefs/01`: without 1 calls the Blood compiler refuses
- `xrefs/02`: without 2 calls the Blood compiler refuses
- `xrefs/07`: without 3 calls on values no JSON holds
- `xrefs/08`: a sample of its calls, without 2 calls on values no JSON holds
- `bounded/04`: without 2 calls on values no JSON holds
- `bounded/08`: without 1 calls on values no JSON holds
- `bounded/15`: without 24 calls on values no JSON holds
- `bounded/20`: without 9 calls on values no JSON holds
- `bounded/21`: without 8 calls on values no JSON holds
- `bounded/24`: without 6 calls on values no JSON holds
- `bounded/25`: without 2 calls on values no JSON holds
- `bounded/32`: without 11 calls on values no JSON holds
- `bounded/33`: without 2 calls on values no JSON holds
- `bounded/35`: without 4 calls on values no JSON holds
- `bounded/36`: without 4 calls on values no JSON holds
