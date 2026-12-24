# The drawing tests, case by case

Made by `library-tests/tests.mjs` from a run of `tsdraft.library_check.main`. A replayed case makes
the calls of the TypeScript test in Blood and compares every answer and error text.
`library-tests/by-hand.json` lists the cases written by hand, those not ported, and the calls that
differ for a reason. Each is below with its reason.

| File | Cases | Replayed | By hand | Not ported | Failing |
| --- | ---: | ---: | ---: | ---: | ---: |
| `blocks` | 13 | 13 | 0 | 0 | 0 |
| `curves` | 8 | 8 | 0 | 0 | 0 |
| `dimensions` | 39 | 39 | 0 | 0 | 0 |
| `drawing` | 7 | 7 | 0 | 0 | 0 |
| `drawn` | 19 | 19 | 0 | 0 | 0 |
| `format` | 7 | 6 | 0 | 1 | 0 |
| `gradients` | 2 | 2 | 0 | 0 | 0 |
| `grid-figure` | 2 | 2 | 0 | 0 | 0 |
| `images` | 24 | 23 | 0 | 1 | 0 |
| `inspect-dimensions` | 17 | 17 | 0 | 0 | 0 |
| `inspect-over` | 10 | 10 | 0 | 0 | 0 |
| `inspect-scale` | 16 | 16 | 0 | 0 | 0 |
| `inspect` | 42 | 42 | 0 | 0 | 0 |
| `intent` | 15 | 15 | 0 | 0 | 0 |
| `layouts` | 30 | 30 | 0 | 0 | 0 |
| `leaders` | 11 | 11 | 0 | 0 | 0 |
| `leader-tips` | 11 | 11 | 0 | 0 | 0 |
| `linetypes` | 8 | 8 | 0 | 0 | 0 |
| `measure` | 7 | 6 | 1 | 0 | 0 |
| `model-colors` | 4 | 4 | 0 | 0 | 0 |
| `named-linetypes` | 5 | 5 | 0 | 0 | 0 |
| `paragraphs` | 22 | 22 | 0 | 0 | 0 |
| `patterns` | 8 | 8 | 0 | 0 | 0 |
| `pdf-links` | 11 | 11 | 0 | 0 | 0 |
| `pdf-pages` | 24 | 24 | 0 | 0 | 0 |
| `pdf` | 12 | 12 | 0 | 0 | 0 |
| `place-callouts` | 74 | 74 | 0 | 0 | 0 |
| `plan-set` | 1 | 1 | 0 | 0 | 0 |
| `point-options` | 3 | 3 | 0 | 0 | 0 |
| `points` | 11 | 11 | 0 | 0 | 0 |
| `polylines` | 25 | 24 | 0 | 1 | 0 |
| `printed-heights` | 5 | 5 | 0 | 0 | 0 |
| `rules` | 39 | 37 | 1 | 1 | 0 |
| `shapes` | 12 | 12 | 0 | 0 | 0 |
| `shape` | 4 | 3 | 0 | 1 | 0 |
| `standard-lint` | 30 | 24 | 3 | 3 | 0 |
| `standard` | 17 | 15 | 2 | 0 | 0 |
| `tables` | 23 | 21 | 1 | 1 | 0 |
| `text-font` | 10 | 4 | 6 | 0 | 0 |
| `truetype` | 2 | 2 | 0 | 0 | 0 |
| `underlays` | 10 | 10 | 0 | 0 | 0 |
| `unknown-options` | 5 | 5 | 0 | 0 | 0 |
| `viewport-notes` | 6 | 6 | 0 | 0 | 0 |
| `xrefs` | 10 | 10 | 0 | 0 | 0 |
| `bounded` | 37 | 30 | 3 | 1 | 3 |
| **All** | 698 | 668 | 17 | 10 | 3 |

## Failing

Each with the first call that differs, and how many do.

- `bounded/14` what an entity holds is read once, however many times it is drawn: 5 differ. `svg.svgWithin: [3] is refused, and the reference takes it: The picture walks more than toSVG does for one, 4000000 blocks and entities that inserts reach. Draw a part of it with view, or nest fewer inserts`
- `bounded/22` lines on leader layers are read through a guard, a long polyline is no leader, and a chain of any length is joined: 8 differ. `inspect.inspectWithin: [1] is refused, and the reference takes it: Unknown SVG layer 0`
- `bounded/37` a dashed spline a block holds is placed by each insert in time in proportion to what it writes: 1 differ. `svg.svgWithin: [2] took 5432 ms, past 3000 ms`

## Replayed but for a call or more that differs

A call listed here gives another answer in Blood for the reason given. The rest of the test is compared.

- `curves/03` call 2, 4, 6, 9: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `dimensions/09` call 10: The Blood checker takes a smaller range of numbers here and gives no verdict past it.
- `dimensions/39` call 6: The Blood checker takes a smaller range of numbers here and gives no verdict past it.
- `drawn/01` call 19: An option left out and one given its default are the same in Blood. call 21: Blood refuses a changed standard when it reads it, before a drawing is made with it.
- `drawn/05` call 25: The test changes a view it was given. In Blood a view is its entry in the drawing's list, checked by its id and scale.
- `drawn/14` call 12: In Blood the first refusal ends the drawing, where TypeScript goes on with the builder after it.
- `drawn/17` call 18: In Blood the first refusal ends the drawing, where TypeScript goes on with the builder after it.
- `format/04` call 4: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `format/05` call 15, 18, 19, 20, 26: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `gradients/01` call 4: An option left out and one given its default are the same in Blood.
- `images/18` call 5, 6: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `inspect/27` call 6: An option inside the library checks linework without a plot scale.
- `inspect/30` call 6006: An option inside the library checks linework without a plot scale.
- `inspect/33` call 8: An option inside the library checks linework without a plot scale.
- `leaders/01` call 33, 36: An option left out and one given its default are the same in Blood.
- `leader-tips/02` call 20, 21, 23: A preview keeps each leader's target beside its data, which the recording doesn't hold. The test "leader-tips: a handle names the same switch in a preview of additions" checks it.
- `leader-tips/04` call 13: An option left out and one given its default are the same in Blood.
- `linetypes/03` call 5: Two definitions of one name. A TypeScript drawing holds both, and the Blood builder holds a definition by its name.
- `named-linetypes/04` call 8: The Blood compiler refuses this call.
- `paragraphs/04` call 3: Each engine counts its own work, so they stop at different places. Both stop in time.
- `paragraphs/08` call 10: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `patterns/04` call 13: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `pdf/11` call 10: The Blood compiler refuses this call.
- `place-callouts/36` call 13: The test changes a view it was given. In Blood a view is its entry in the drawing's list, checked by its id and scale.
- `place-callouts/46` call 430, 431: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `place-callouts/70` call 9: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `polylines/04` call 2: The Blood compiler refuses this call.
- `printed-heights/02` call 25: An option left out and one given its default are the same in Blood.
- `rules/15` call 19: Blood writes a cell given as { text } alone as the text, which draws the same.
- `rules/20` call 14, 15: Two definitions of one name. A TypeScript drawing holds both, and the Blood builder holds a definition by its name.
- `rules/23` call 37, 41: Two definitions of one name. A TypeScript drawing holds both, and the Blood builder holds a definition by its name.
- `rules/38` call 4: An option left out and one given its default are the same in Blood.
- `standard-lint/07` call 1: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `standard-lint/15` call 2: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `standard-lint/25` call 23: An option left out and one given its default are the same in Blood.
- `standard-lint/28` call 10: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `standard-lint/29` call 5: The test changes a view it was given. In Blood a view is its entry in the drawing's list, checked by its id and scale.
- `tables/21` call 5: Blood writes a cell given as { text } alone as the text, which draws the same.
- `text-font/03` call 6: The call takes a copy of the font object. Blood takes the font's file.
- `unknown-options/05` call 3: The Blood compiler refuses this call.
- `viewport-notes/03` call 24: An option left out and one given its default are the same in Blood.
- `bounded/05` call 72: The box a file would hold, of a text or paragraph that no file holds. lint refuses the drawing, and Blood gives no box for it. Its picture is the same.
- `bounded/06` call 11, 14, 38, 39, 46, 47, 50, 51, 107, 112, 145, 204, 205, 208, 209, 212, 213, 214, 223, 275, 314, 326, 363, 364, 366, 378, 379, 388, 399, 400, 426, 447, 460, 506, 507, 510, 516, 525, 536, 537: Blocks that insert themselves. lint refuses the drawing. Its picture has another view box, or an ellipse turned 90 degrees and not -90.
- `bounded/12` call 7: Each engine counts its own work, so they stop at different places. Both stop in time.
- `bounded/13` call 5: The recording holds no result this long.
- `bounded/16` call 211: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `bounded/17` call 9, 10: Each engine counts its own work, so they stop at different places. Both stop in time.
- `bounded/18` call 5: One object is in many places. JSON writes a copy in each, so there is nothing shared to count.
- `bounded/19` call 10, 11: Each engine counts its own work, so they stop at different places. Both stop in time. call 14: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `bounded/26` call 7, 15, 128: Each engine counts its own work, so they stop at different places. Both stop in time.
- `bounded/27` call 2: One object is in many places. JSON writes a copy in each, so there is nothing shared to count.
- `bounded/31` call 41, 138, 144, 150: The box a file would hold, of a text or paragraph that no file holds. lint refuses the drawing, and Blood gives no box for it. Its picture is the same. call 83, 89, 101, 107, 113, 126: A paragraph of 300,000 characters that each wrap to a line of their own is past the 64 MiB Blood gives a layout. TypeScript draws it.

## Written by hand

- `measure/01` the width table holds every font, with a number for each character of its ranges: `measure: every font has a number for each character it measures, and only TrueType a bold face`
- `rules/11` a DrawingError names no file format: `rules: a refusal counts its problems, lists ten and names no file format`
- `standard-lint/17` the checks of heights stop at a limit, and say so: `standard-lint: the checks of heights stop at a limit, and say so`
- `standard-lint/23` the checks of a standard stay bounded on any data, and never throw: `a standard's checks stay in time on deep, wide and cyclic trees of blocks, and the two tests after it`
- `standard-lint/27` a wrong view must show part of a fill or attachment, even with a hole or inverted clip: `standard-lint: a wrong view shows part of a fill or an attachment, past a hole or an inverted clip`
- `standard/16` the schema refuses the prefixes, suffixes and xref paths the runtime refuses: `the schema refuses the prefixes, suffixes and xref paths the engine refuses`
- `standard/17` the files the package ships are the ones the script writes: `the files that ship beside the library are the engine's own standard and fields`
- `tables/06` a table of no columns costs nothing to read, however many rows it has: `tables: a table of no columns costs nothing, however many rows it has`
- `text-font/02` a file and a family must agree and another set of faces replaces the first: `text-font: a file and a family must agree and another set of faces replaces the first`
- `text-font/06` a read paragraph measures, wraps and draws in its supplied regular face: `text-font: a read paragraph measures, wraps and draws in its supplied regular face`
- `text-font/07` change a leader in the file's face and keep its landing and arrow in place: `text-font: change a leader in the file's face and keep its landing and arrow in place`
- `text-font/08` a supplied style places a new callout and a column break but refuses an unmeasured glyph: `text-font: a supplied style places a new callout and a column break but refuses an unmeasured glyph`
- `text-font/09` a supplied face places a changed Middle cell when copying a row: `text-font: a supplied face places a changed Middle cell when copying a row`
- `text-font/10` a supplied face belongs to one read, and a justified addition keeps its anchor on disk: `text-font: a supplied face belongs to one read, and a justified addition keeps its anchor on disk`
- `bounded/29` hatches that share their loops, and loops that share one list of points, are drawn in a bounded time: `bounded: hatches of many loops, and one of many long loops, are drawn or refused in a bounded time`
- `bounded/30` masked paragraphs that share a long value read its mask's box once: `bounded: masked paragraphs of one long value have its mask's box worked out once`
- `bounded/34` gradients that many hatches share, and a gradient of many fields, are checked and drawn in a bounded time: `bounded: hatches with a gradient of many fields are checked and drawn in a bounded time`

## Not ported

- `format/03` canonical JSON counts an object's keys against its budget before it reads a value: Its values are live JavaScript objects: a getter, a proxy, a list with empty slots or a list with a named field. No JSON holds one.
- `images/19` a clip many images share is read once a picture, and one with other keys is refused: Its values are live JavaScript objects: a getter, a proxy, a list with empty slots or a list with a named field. No JSON holds one.
- `polylines/23` lint stops where toDXF would, on polylines whose boxes pay for a list read again: It counts what one list held in many places costs. JSON writes a copy in each, so nothing is shared.
- `rules/16` the blocks leaders place are found reading a list many layouts share once: It counts what one list held in many places costs. JSON writes a copy in each, so nothing is shared.
- `shape/02` each share of the sweep has its test file: It looks for the TypeScript file of each share of the shape sweep. The Blood sweep names its own shares.
- `standard-lint/18` layouts that share one list pay for it, so their checks stop at the limit: It counts what one list held in many places costs. JSON writes a copy in each, so nothing is shared.
- `standard-lint/20` a check that throws on a value another rule reports is left out, and a bug is not: It tests a helper that lets a RangeError pass and no TypeError. A Blood check can't throw either.
- `standard-lint/22` lint stops at the first empty slot of a list, as the other rules do: Its values are live JavaScript objects: a getter, a proxy, a list with empty slots or a list with a named field. No JSON holds one.
- `tables/17` a table style whose read throws keeps its name in lint and is missing from pictures: Its values are live JavaScript objects: a getter, a proxy, a list with empty slots or a list with a named field. No JSON holds one.
- `bounded/28` polylines that share a long list of points, each with lists or a width of its own, are boxed in a bounded time: It counts what one list held in many places costs. JSON writes a copy in each, so nothing is shared.

## Replayed in part

- `blocks/01`: without 5 calls the Blood compiler refuses
- `blocks/02`: without 4 calls the Blood compiler refuses
- `blocks/10`: a sample of its calls
- `curves/06`: a sample of its calls
- `dimensions/04`: without 1 calls the Blood compiler refuses
- `dimensions/05`: without 1 calls the Blood compiler refuses
- `dimensions/23`: without 2 calls the Blood compiler refuses
- `dimensions/39`: without 1 calls the Blood compiler refuses
- `drawn/01`: without 3 calls the Blood compiler refuses
- `drawn/05`: without 2 calls the Blood compiler refuses
- `drawn/11`: without 9 calls the Blood compiler refuses
- `drawn/13`: without 2 calls the Blood compiler refuses
- `drawn/18`: without 1 calls the Blood compiler refuses
- `format/05`: without 9 calls on values no JSON holds
- `images/05`: a sample of its calls, without 57 calls on values no JSON holds
- `inspect/24`: without 1 calls on values no JSON holds
- `inspect/25`: without 2 calls on values no JSON holds
- `inspect/31`: without 1 calls on values no JSON holds
- `intent/04`: a sample of its calls
- `intent/05`: a sample of its calls
- `intent/07`: without 1 calls on values no JSON holds
- `intent/10`: without 1 calls on values no JSON holds
- `layouts/11`: without 14 calls the Blood compiler refuses
- `layouts/13`: without 4 calls the Blood compiler refuses
- `leaders/01`: without 1 calls the Blood compiler refuses
- `named-linetypes/04`: without 1 calls the Blood compiler refuses
- `paragraphs/04`: a sample of its calls
- `paragraphs/07`: without 1 calls on values no JSON holds
- `paragraphs/11`: without 2 calls on values no JSON holds
- `pdf-links/02`: without 4 calls the Blood compiler refuses
- `pdf-links/11`: without 4 calls on values no JSON holds
- `pdf-pages/15`: a sample of its calls
- `pdf-pages/16`: a sample of its calls
- `pdf/03`: a sample of its calls
- `place-callouts/05`: without 1 calls on values no JSON holds
- `place-callouts/17`: without 1 calls on values no JSON holds
- `place-callouts/21`: without 1 calls on values no JSON holds
- `place-callouts/48`: without 2 calls the Blood compiler refuses
- `plan-set/01`: a sample of its calls
- `point-options/03`: without 9 calls the Blood compiler refuses
- `points/10`: without 2 calls on values no JSON holds
- `points/11`: a sample of its calls, without 2 calls on values no JSON holds
- `rules/03`: without 1 calls the Blood compiler refuses
- `rules/10`: a sample of its calls
- `rules/15`: without 4 calls the Blood compiler refuses
- `rules/19`: without 2 calls the Blood compiler refuses
- `rules/27`: a sample of its calls
- `rules/28`: a sample of its calls
- `rules/35`: without 1 calls the Blood compiler refuses
- `rules/38`: without 4 calls the Blood compiler refuses
- `shapes/05`: without 4 calls on values no JSON holds
- `shapes/11`: without 4 calls on values no JSON holds
- `shapes/12`: without 3 calls on values no JSON holds
- `shape/04`: a sample of its calls, without 3 calls on values no JSON holds
- `standard-lint/12`: without 2 calls on values no JSON holds
- `standard/15`: without 1 calls on values no JSON holds
- `tables/04`: without 1 calls on values no JSON holds
- `tables/13`: without 1 calls on values no JSON holds
- `tables/14`: without 3 calls on values no JSON holds
- `tables/15`: without 3 calls on values no JSON holds
- `tables/16`: without 4 calls on values no JSON holds
- `tables/21`: without 1 calls the Blood compiler refuses
- `truetype/02`: a sample of its calls
- `underlays/07`: a sample of its calls
- `unknown-options/01`: without 2 calls the Blood compiler refuses
- `unknown-options/02`: without 3 calls the Blood compiler refuses
- `unknown-options/03`: without 4 calls the Blood compiler refuses
- `unknown-options/04`: without 9 calls the Blood compiler refuses
- `unknown-options/05`: without 1 calls on values no JSON holds
- `xrefs/01`: without 1 calls the Blood compiler refuses
- `xrefs/02`: without 2 calls the Blood compiler refuses
- `xrefs/07`: without 3 calls on values no JSON holds
- `xrefs/08`: a sample of its calls, without 2 calls on values no JSON holds
- `bounded/04`: without 2 calls on values no JSON holds
- `bounded/05`: without 115 calls on values no JSON holds
- `bounded/08`: without 1 calls on values no JSON holds
- `bounded/15`: without 24 calls on values no JSON holds
- `bounded/16`: without 20 calls on values no JSON holds
- `bounded/19`: without 9 calls on values no JSON holds
- `bounded/20`: without 9 calls on values no JSON holds
- `bounded/21`: without 8 calls on values no JSON holds
- `bounded/24`: without 6 calls on values no JSON holds
- `bounded/25`: without 2 calls on values no JSON holds
- `bounded/26`: without 95 calls on values no JSON holds
- `bounded/27`: without 43 calls on values no JSON holds
- `bounded/32`: without 11 calls on values no JSON holds
- `bounded/33`: without 2 calls on values no JSON holds
- `bounded/35`: without 4 calls on values no JSON holds
- `bounded/36`: without 4 calls on values no JSON holds
