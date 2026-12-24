# The drawing tests, case by case

Made by `library-tests/tests.mjs` from a run of `tsdraft.library_check.main`. A replayed case makes
the calls of the TypeScript test in Blood and compares every answer and error text.
`tsdraft.library_speed.main` holds the calls that have a time limit to it, in a release build.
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
| `text-font` | 10 | 3 | 7 | 0 | 0 |
| `truetype` | 2 | 2 | 0 | 0 | 0 |
| `underlays` | 10 | 10 | 0 | 0 | 0 |
| `unknown-options` | 5 | 5 | 0 | 0 | 0 |
| `viewport-notes` | 6 | 6 | 0 | 0 | 0 |
| `xrefs` | 10 | 10 | 0 | 0 | 0 |
| `bounded` | 37 | 33 | 3 | 1 | 0 |
| **All** | 698 | 670 | 18 | 10 | 0 |

## Failing

Each with the first call that differs, and how many do.



## Replayed but for a call or more that differs

A call listed here gives another answer in Blood for the reason given. The rest of the test is compared.

- `curves/03` call 2, 4, 6, 9: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `format/04` call 4: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `format/05` call 15, 18, 19, 20, 26: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `images/18` call 5, 6: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `inspect/19` call 11: TypeScript works out which end of a read leader's block its landing meets, and writes it in the style. Blood keeps where the file holds the block beside the leader.
- `inspect/27` call 6: An option inside the library checks linework without a plot scale.
- `inspect/30` call 6006: An option inside the library checks linework without a plot scale.
- `inspect/33` call 8: An option inside the library checks linework without a plot scale.
- `leader-tips/02` call 20, 21, 23: A preview keeps each leader's target beside its data, which the recording doesn't hold. The test "leader-tips: a handle names the same switch in a preview of additions" checks it.
- `paragraphs/04` call 3: The layout of so long a paragraph is past the 64 MiB Blood gives one. TypeScript lays it out.
- `paragraphs/08` call 10: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `pdf/11` call 10: The Blood compiler refuses this call.
- `place-callouts/46` call 430, 431: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `place-callouts/70` call 9: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `standard-lint/07` call 1: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `standard-lint/15` call 2: The value is one JSON can't hold: a getter, a hidden or inherited field, NaN or V8's own words for bad JSON.
- `standard-lint/28` call 10: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `text-font/03` call 6: The call takes a copy of the font object. Blood takes the font's file.
- `bounded/05` call 72: The box a file would hold, of a text or paragraph that no file holds. lint refuses the drawing, and Blood gives no box for it. Its picture is the same.
- `bounded/06` call 11, 14, 107, 145, 212, 223, 275, 314, 326, 366, 388, 426, 447, 460, 510, 516, 525: A block that inserts itself. lint refuses the drawing. Each engine stops going round at another place, so the box of the picture differs. call 38, 39, 208, 209, 536, 537: The view box differs by 0.000001, in its last digit. call 46, 47, 50, 51, 204, 205: npm's view box is wider round a block inside a turned block: npm turns the box of a block's whole picture, and Blood each point of it. The items are the same. call 112, 213, 214, 363, 364, 378, 379, 399, 400, 506, 507: One ellipse, written with a turn of 90 degrees and not -90, from the sign of a rounding error. It draws the same.
- `bounded/12` call 7: An inner function that gives a box alone. The test gave npm a small limit, so its box holds only the part it had walked. `limits/` has what npm gives without that limit.
- `bounded/13` call 5: The recording holds no result this long.
- `bounded/16` call 211: The call goes inside the TypeScript library, and Blood has no function like it. A later call of the test shows its result.
- `bounded/17` call 9, 10: npm counts the work of a box in units of its own, and stops at another place than Blood, which takes the box from its picture. toSVG gives the same in both.
- `bounded/18` call 5: One object is in many places. JSON writes a copy in each, so there is nothing shared to count.
- `bounded/19` call 10, 11: Each engine counts its own work, so they stop at different places. Both stop in time. call 14: An inner function that gives a box alone. The test gave npm a small limit, so its box holds only the part it had walked. `limits/` has what npm gives without that limit.
- `bounded/26` call 7, 15, 128: An inner function that gives a box alone. The test gave npm a small limit, so its box holds only the part it had walked. `limits/` has what npm gives without that limit.
- `bounded/27` call 2: One object is in many places. JSON writes a copy in each, so there is nothing shared to count.
- `bounded/31` call 41, 138, 144, 150: The box a file would hold, of a text or paragraph that no file holds. lint refuses the drawing, and Blood gives no box for it. Its picture is the same.
- `large/bounded-21` call 3: The test gave npm a small limit, so its box holds only the part it had walked. `limits/` has what npm gives without that limit.
- `large/bounded-26` call 8: The test gave npm a small limit, so its box holds only the part it had walked. `limits/` has what npm gives without that limit.
- `large/bounded-32` call 1, 2, 5, 9: The test gave npm a small limit, so its box holds only the part it had walked. `limits/` has what npm gives without that limit.
- `large/polylines-23` call 2: npm stops at its limit on one list that many polylines share. JSON holds a copy in each, so Blood has nothing shared to count.
- `limits/bounded-01` call 1: The message leaves out the viewport and layout where it stopped. Not fixed yet.
- `limits/bounded-05` call 1: The box a file would hold, of a text or paragraph that no file holds. lint refuses the drawing, and Blood gives no box for it. Its picture is the same.
- `limits/bounded-06` call 1, 2, 3, 4: A block that inserts itself. lint refuses the drawing. Each engine stops going round at another place, so the box of the picture differs.
- `limits/bounded-12` call 1: npm counts the work of a box in units of its own, and stops at another place than Blood, which takes the box from its picture. toSVG gives the same in both. call 2: The message leaves out the entity where it stopped. Not fixed yet.
- `limits/bounded-17` call 1, 2: npm counts the work of a box in units of its own, and stops at another place than Blood, which takes the box from its picture. toSVG gives the same in both.
- `limits/bounded-26` call 2, 3, 17, 18: inspectText refuses blocks nested more than 512 deep, and npm checks them. Known limit of Blood. call 9, 19: npm counts the work of a box in units of its own, and stops at another place than Blood, which takes the box from its picture. toSVG gives the same in both. call 11, 12, 21, 22: The message leaves out the viewport and layout where it stopped. Not fixed yet. call 13: Blood names a dimension's text by its first line alone, and npm by both. Not fixed yet. call 14, 15: Both refuse the picture, each at a limit of its own: npm's of 500,000,000 characters, or of its work on boxes, and Blood's of 32,000,000 steps, or of characters.
- `limits/bounded-31` call 4, 7, 10, 13, 16, 27, 30, 33, 36, 39, 43, 47, 50, 54, 58, 62, 66, 75, 91, 95, 98, 101: The message leaves out the viewport and layout where it stopped. Not fixed yet. call 11, 18, 21, 22, 24, 41, 67, 76, 77, 79, 81, 82, 84, 85, 86, 88, 102, 104: One faulty paragraph makes Blood refuse the whole call, naming the fault. npm passes over it. lint refuses the drawing in both. Not fixed yet. call 80: npm says that its checks stopped, and where. Blood lists the paragraph's fault in that place. Both report the drawing.
- `limits/bounded-32` call 1: Each engine counts its own work, so they stop at different places. Both stop in time.
- `limits/bounded-35` call 2: One hatch with no points makes Blood refuse the whole sheet. npm leaves the hatch out. Not fixed yet.
- `limits/inspect-26` call 1: Each engine counts its own work, so they stop at different places. Both stop in time.
- `limits/large-bounded-19` call 1, 3: Each engine counts its own work, so they stop at different places. Both stop in time. call 2: npm's list of messages is over 70 MB. Blood gives no verdict on a list that long, so the drawing isn't passed.
- `limits/large-bounded-26` call 2, 3: inspectText refuses blocks nested more than 512 deep, and npm checks them. Known limit of Blood.
- `limits/large-bounded-32` call 1, 2, 4, 6, 7, 8: npm stops at its work limit. Blood finishes, as it lays each text out once. call 3: Each engine counts its own work, so they stop at different places. Both stop in time. call 5, 9: Both refuse the picture, each at a limit of its own: npm's of 500,000,000 characters, or of its work on boxes, and Blood's of 32,000,000 steps, or of characters.
- `limits/standard-lint-17` call 1: Each engine counts its own work, so they stop at different places. Both stop in time.

## Written by hand

- `measure/01` the width table holds every font, with a number for each character of its ranges: `measure: every font has a number for each character it measures, and only TrueType a bold face`
- `rules/11` a DrawingError names no file format: `rules: a refusal counts its problems, lists ten and names no file format`
- `standard-lint/17` the checks of heights stop at a limit, and say so: `standard-lint: the checks of heights stop at a limit, and say so`
- `standard-lint/23` the checks of a standard stay bounded on any data, and never throw: `a standard's checks give a verdict on deep, wide and cyclic trees of blocks, and the two tests after it`
- `standard-lint/27` a wrong view must show part of a fill or attachment, even with a hole or inverted clip: `standard-lint: a wrong view shows part of a fill or an attachment, past a hole or an inverted clip`
- `standard/16` the schema refuses the prefixes, suffixes and xref paths the runtime refuses: `the schema refuses the prefixes, suffixes and xref paths the engine refuses`
- `standard/17` the files the package ships are the ones the script writes: `the files that ship beside the library are the engine's own standard and fields`
- `tables/06` a table of no columns costs nothing to read, however many rows it has: `tables: a table of no columns costs nothing, however many rows it has`
- `text-font/02` a file and a family must agree and another set of faces replaces the first: `text-font: a file and a family must agree and another set of faces replaces the first`
- `text-font/05` a long paragraph cached with one supplied file never gives that face to another: `text-font: a long paragraph cached with one supplied file never gives that face to another`
- `text-font/06` a read paragraph measures, wraps and draws in its supplied regular face: `text-font: a read paragraph measures, wraps and draws in its supplied regular face`
- `text-font/07` change a leader in the file's face and keep its landing and arrow in place: `text-font: change a leader in the file's face and keep its landing and arrow in place`
- `text-font/08` a supplied style places a new callout and a column break but refuses an unmeasured glyph: `text-font: a supplied style places a new callout and a column break but refuses an unmeasured glyph`
- `text-font/09` a supplied face places a changed Middle cell when copying a row: `text-font: a supplied face places a changed Middle cell when copying a row`
- `text-font/10` a supplied face belongs to one read, and a justified addition keeps its anchor on disk: `text-font: a supplied face belongs to one read, and a justified addition keeps its anchor on disk`
- `bounded/29` hatches that share their loops, and loops that share one list of points, are drawn in a bounded time: `bounded: hatches of many loops, and one of many long loops, are drawn or refused`
- `bounded/30` masked paragraphs that share a long value read its mask's box once: `bounded: masked paragraphs of one long value have a box`
- `bounded/34` gradients that many hatches share, and a gradient of many fields, are checked and drawn in a bounded time: `bounded: hatches with a gradient of many fields are checked and drawn`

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

## Stopped at a limit the test set

A test may give a call a small limit. Each engine counts its work its own way, so where npm stopped, the
replay lets Blood stop elsewhere or not at all. That was so for 152 calls of 27 tests. npm was asked each of them
again with its own limits, and Blood is compared with that answer in `data/library/limits/`.

- `blocks/10` call 16
- `bounded/01` call 9
- `bounded/08` calls 7, 10
- `bounded/11` calls 2, 3, 6, 9, 12
- `bounded/12` calls 10, 16
- `bounded/14` call 14
- `bounded/19` call 12
- `bounded/26` calls 3, 4, 5, 8, 9, 10, 13, 16, 17, 18, 46, 50, 51, 124, 125, 126, 129, 130, 131
- `bounded/27` call 62
- `bounded/31` calls 1, 2, 5, 6, 7, 11, 12, 13, 17, 18, 20, 23, 24, 25, 29, 30, 31, 32, 35, 38, 39, 42, 43, 44, 48, 49, 50, 54, 55, 57, 60, 61, 62, 66, 67, 68, 72, 73, 74, 75, 78, 79, 80, 81, 84, 85, 86, 90, 91, 92, 93, 96, 97, 98, 99, 102, 103, 104, 105, 108, 109, 110, 111, 114, 115, 117, 120, 123, 124, 127, 128, 130, 133, 134, 136, 139, 140, 141, 142, 145, 146, 148, 151, 152, 154, 157, 158, 159, 160, 163, 164, 165, 169, 170, 171, 175, 176, 178, 181, 182
- `bounded/32` calls 6, 21
- `bounded/35` calls 1, 2
- `bounded/37` call 2
- `grid-figure/02` call 8
- `images/23` call 12
- `inspect/26` call 2006
- `inspect/28` call 44
- `inspect/32` call 306
- `inspect-scale/13` call 516
- `leader-tips/11` call 6
- `patterns/06` call 4
- `polylines/18` call 2
- `printed-heights/05` call 50
- `standard-lint/17` call 1
- `tables/23` call 476
- `viewport-notes/02` call 12
- `viewport-notes/06` call 109

## Recorded again

`limits/` has the calls above, asked again with npm's own limits. No limit is let pass there: each call that
still differs is listed with its reason, under "Replayed but for a call or more that differs".
`large/` has the values of 7 tests that were too large for the first recording and that Blood
can take. Both are named by the test they come from, and number their calls from 1.

| Folder | Cases | Replayed | Failing |
| --- | ---: | ---: | ---: |
| `large` | 7 | 7 | 0 |
| `limits` | 36 | 36 | 0 |

## Calls inside the library

The tests also call 16 functions inside the TypeScript library that Blood has no match for, 1089 times. The
replay skips them.

| Function | Calls | Tests | What it gives |
| --- | ---: | --- | --- |
| `blocks.blocksByKey` | 450 | `rules/27` `rules/28` | The test's own walk over the example sheets, to count what they draw. Blood has no part in it, and nothing here compares it. |
| `blocks.eachDrawn` | 450 | `rules/27` `rules/28` | The other half of that walk. |
| `colors.storedColor` | 28 | `curves/04` `paragraphs/13` `paragraphs/15` `paragraphs/17` `paragraphs/18` `points/04` | The test works out the color code it expects in the file. The `readDXF` after it reads the file Blood wrote. |
| `transparency.storedTransparency` | 28 | `curves/04` `paragraphs/13` `paragraphs/15` `paragraphs/17` `paragraphs/18` `points/04` | The test works out the transparency it expects in the file. The `readDXF` after it reads the file Blood wrote. |
| `transparency.readAlpha` | 28 | `curves/04` `paragraphs/13` `paragraphs/15` `paragraphs/17` `paragraphs/18` `points/04` | The test works out the transparency it expects in the file. The `readDXF` after it reads the file Blood wrote. |
| `linetypes.entityLinetype` | 22 | `curves/04` `paragraphs/13` `paragraphs/15` `points/04` | The test works out the linetype it expects in the file. The `readDXF` after it reads the file Blood wrote. |
| `linetypes.lineweightCode` | 22 | `curves/04` `paragraphs/13` `paragraphs/15` `points/04` | The test works out the lineweight it expects in the file. The `readDXF` after it reads the file Blood wrote. |
| `paragraphs.paragraphAttachment` | 22 | `paragraphs/13` `paragraphs/15` `paragraphs/17` `paragraphs/18` | The test works out the place a paragraph hangs from, as it expects in the file. The `readDXF` after it reads the file Blood wrote. |
| `format.heldNumber` | 13 | `dimensions/37` | The number a dimension's file holds. The `dimensionPicture` after it is given that number, and is compared. |
| `leader-walks.leaderPlacesBlock` | 7 | `curves/04` `paragraphs/13` `paragraphs/15` `paragraphs/17` `paragraphs/18` `points/04` | It gives a function that the test asks about its leaders. The recording doesn't hold what that gave. |
| `paragraphInStyle` | 7 | `paragraphs/14` `paragraphs/15` | It gives the paragraph that the next `layoutParagraph` or `layoutMtext` lays out, which is compared. |
| `blocks.referencedByKey` | 5 | `leaders/06` `tables/01` `tables/03` `tables/23` | It gives a map that the next `extents.extents` takes, which is compared. |
| `extents.boxer` | 2 | `blocks/10` | It gives a function that stops at a limit. The recording doesn't hold what that gave, and nothing compares it. |
| `paragraphs.paragraphMeasurer` | 2 | `paragraphs/08` `text-font/05` | It gives an object that keeps its layouts. `paragraphs/08` compares the layouts, and a test in `text-font-read_tests.blood` the case of `text-font/05`. |
| `standard/lint.guarded` | 2 | `standard-lint/20` | Of `standard-lint/20`, which is not ported. |
| `measure.measurer` | 1 | `measure/04` | It gives an object that keeps its measures. The `measureText` calls beside it are compared. |

## Replayed in part

536 calls take or give a value the recording doesn't hold. 327 of those are values no JSON holds: lists
with empty slots or fields of their own, proxies, getters, cycles, big integers and half characters. The
other 209 were only too large to record. They run from 9 MB to no end, and Blood takes a drawing file of
64 MiB at most. Those that fit are in `data/library/large/`.

- `blocks/02`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `blocks/10`: a sample of its calls
- `curves/06`: a sample of its calls
- `dimensions/04`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `dimensions/23`: without 2 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `dimensions/39`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `drawn/01`: without 3 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `drawn/05`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `drawn/11`: without 4 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `drawn/13`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `format/05`: without 9 calls on values no JSON holds
- `images/05`: a sample of its calls, without 57 calls on values no JSON holds
- `inspect/24`: without 1 call on values no JSON holds
- `inspect/25`: without 2 calls on values no JSON holds
- `inspect/31`: without 1 call on values too large to record
- `intent/04`: a sample of its calls
- `intent/05`: a sample of its calls
- `intent/07`: without 1 call on values no JSON holds
- `intent/10`: without 1 call on values no JSON holds
- `layouts/11`: without 2 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `layouts/13`: without 2 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `leaders/01`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `linetypes/03`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `named-linetypes/04`: without 2 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `paragraphs/04`: a sample of its calls
- `paragraphs/07`: without 1 call on values no JSON holds
- `paragraphs/11`: without 2 calls on values no JSON holds
- `pdf-links/02`: without 4 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `pdf-links/11`: without 4 calls on values too large to record
- `pdf-pages/15`: a sample of its calls
- `pdf-pages/16`: a sample of its calls
- `pdf/03`: a sample of its calls
- `place-callouts/05`: without 1 call on values no JSON holds
- `place-callouts/17`: without 1 call on values no JSON holds
- `place-callouts/21`: without 1 call on values no JSON holds
- `place-callouts/48`: without 2 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `plan-set/01`: a sample of its calls
- `point-options/03`: without 6 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `points/10`: without 2 calls on values no JSON holds
- `points/11`: a sample of its calls, without 2 calls on values no JSON holds
- `polylines/04`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `rules/03`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `rules/10`: a sample of its calls
- `rules/15`: without 4 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `rules/19`: without 2 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `rules/20`: without 2 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `rules/23`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `rules/27`: a sample of its calls
- `rules/28`: a sample of its calls
- `rules/35`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `rules/38`: without 4 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `shapes/05`: without 4 calls on values no JSON holds
- `shapes/11`: without 4 calls on values no JSON holds
- `shapes/12`: without 3 calls on values too large to record
- `shape/04`: a sample of its calls, without 3 calls on values no JSON holds
- `standard-lint/12`: without 2 calls on values too large to record
- `standard/15`: without 1 call on values no JSON holds
- `tables/04`: without 1 call on values too large to record
- `tables/13`: without 1 call on values no JSON holds
- `tables/14`: without 3 calls on values no JSON holds
- `tables/15`: without 3 calls on values no JSON holds
- `tables/16`: without 4 calls on values no JSON holds
- `tables/21`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `truetype/02`: a sample of its calls
- `underlays/07`: a sample of its calls
- `unknown-options/01`: without 2 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `unknown-options/02`: without 3 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `unknown-options/03`: without 4 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `unknown-options/04`: without 9 calls of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `unknown-options/05`: without 1 call on values no JSON holds, without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `xrefs/01`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `xrefs/02`: without 1 call of a kind in [REFUSED-CALLS.md](REFUSED-CALLS.md)
- `xrefs/07`: without 3 calls on values no JSON holds
- `xrefs/08`: a sample of its calls, without 2 calls on values no JSON holds
- `bounded/04`: without 2 calls on values too large to record
- `bounded/05`: without 115 calls on values no JSON holds
- `bounded/08`: without 1 call on values too large to record
- `bounded/14`: without 3 calls on values too large to record
- `bounded/15`: without 3 calls on values no JSON holds, without 21 calls on values too large to record
- `bounded/16`: without 20 calls on values no JSON holds
- `bounded/19`: without 9 calls on values too large to record
- `bounded/20`: without 9 calls on values too large to record
- `bounded/21`: without 8 calls on values too large to record
- `bounded/22`: without 1 call on values too large to record
- `bounded/24`: without 6 calls on values no JSON holds
- `bounded/25`: without 2 calls on values no JSON holds
- `bounded/26`: without 15 calls on values no JSON holds, without 80 calls on values too large to record
- `bounded/27`: without 16 calls on values no JSON holds, without 27 calls on values too large to record
- `bounded/32`: without 11 calls on values too large to record
- `bounded/33`: without 2 calls on values too large to record
- `bounded/35`: without 3 calls on values no JSON holds
- `bounded/36`: without 4 calls on values too large to record
