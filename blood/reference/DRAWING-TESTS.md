# The drawing tests, case by case

Made by `library-tests/tests.mjs` from a run of `tsdraft.library_check.main`. A replayed case makes
the calls of the TypeScript test in Blood and compares every answer and error text. The cases by
hand and those not ported are in `library-tests/by-hand.json`, and those not ported in
[DROPPED.md](DROPPED.md) too.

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
| `images` | 24 | 22 | 0 | 1 | 1 |
| `inspect-dimensions` | 17 | 17 | 0 | 0 | 0 |
| `inspect-over` | 10 | 10 | 0 | 0 | 0 |
| `inspect-scale` | 16 | 16 | 0 | 0 | 0 |
| `inspect` | 42 | 39 | 0 | 3 | 0 |
| `intent` | 15 | 15 | 0 | 0 | 0 |
| `layouts` | 30 | 30 | 0 | 0 | 0 |
| `leaders` | 11 | 11 | 0 | 0 | 0 |
| `leader-tips` | 11 | 11 | 0 | 0 | 0 |
| `linetypes` | 8 | 8 | 0 | 0 | 0 |
| `measure` | 7 | 7 | 0 | 0 | 0 |
| `model-colors` | 4 | 4 | 0 | 0 | 0 |
| `named-linetypes` | 5 | 4 | 1 | 0 | 0 |
| `paragraphs` | 22 | 21 | 0 | 1 | 0 |
| `patterns` | 8 | 8 | 0 | 0 | 0 |
| `pdf-links` | 11 | 10 | 0 | 0 | 1 |
| `pdf-pages` | 24 | 24 | 0 | 0 | 0 |
| `pdf` | 12 | 8 | 0 | 0 | 4 |
| `place-callouts` | 74 | 73 | 0 | 1 | 0 |
| `plan-set` | 1 | 1 | 0 | 0 | 0 |
| `point-options` | 3 | 3 | 0 | 0 | 0 |
| `points` | 11 | 11 | 0 | 0 | 0 |
| `polylines` | 25 | 24 | 0 | 1 | 0 |
| `printed-heights` | 5 | 5 | 0 | 0 | 0 |
| `rules` | 39 | 37 | 1 | 1 | 0 |
| `shapes` | 12 | 12 | 0 | 0 | 0 |
| `shape` | 4 | 3 | 0 | 1 | 0 |
| `standard-lint` | 30 | 23 | 1 | 6 | 0 |
| `standard` | 17 | 15 | 2 | 0 | 0 |
| `tables` | 23 | 21 | 1 | 1 | 0 |
| `text-font` | 10 | 4 | 0 | 0 | 6 |
| `truetype` | 2 | 2 | 0 | 0 | 0 |
| `underlays` | 10 | 10 | 0 | 0 | 0 |
| `unknown-options` | 5 | 5 | 0 | 0 | 0 |
| `viewport-notes` | 6 | 6 | 0 | 0 | 0 |
| `xrefs` | 10 | 10 | 0 | 0 | 0 |
| `bounded` | 37 | 19 | 0 | 4 | 14 |
| **All** | 698 | 645 | 6 | 21 | 26 |

## Failing

Each with the first call that differs, and how many do.

- `images/05` lint never throws on an image of hostile fields, and the writers and plots stay bounded: 4 differ. `toPDF: [105] is refused in other words`
- `pdf-links/09` svgToPDF reads a link only as toSVG writes one: 4 differ. `svgToPDF: [11] is refused in other words`
- `pdf/03` svgToPDF refuses what toSVG does not draw of a layout: 7 differ. `svgToPDF: [5] is refused in other words`
- `pdf/04` svgToPDF refuses a page with either side outside 3 to 14,400 points: 2 differ. `svgToPDF: [2] is refused in other words`
- `pdf/05` a gradient is a shading painted inside its loops, and a gradient toSVG does not draw is refused: 8 differ. `svgToPDF: [8] is refused in other words`
- `pdf/12` with plotTransparency an entity plots in a transparency group at its opacity, and opaque without: 1 differ. `svgToPDF: [61] is refused in other words`
- `text-font/02` a file and a family must agree and another set of faces replaces the first: 41 differ. `withTextFonts: [8] no call of withTextFonts yet`
- `text-font/06` a read paragraph measures, wraps and draws in its supplied regular face: 4 differ. `withTextFonts: [7] no call of withTextFonts yet`
- `text-font/07` change a leader in the file's face and keep its landing and arrow in place: 8 differ. `withTextFonts: [7] no call of withTextFonts yet`
- `text-font/08` a supplied style places a new callout and a column break but refuses an unmeasured glyph: 10 differ. `withTextFonts: [7] no call of withTextFonts yet`
- `text-font/09` a supplied face places a changed Middle cell when copying a row: 4 differ. `withTextFonts: [12] no call of withTextFonts yet`
- `text-font/10` a supplied face belongs to one read, and a justified addition keeps its anchor on disk: 11 differ. `withTextFonts: [7] no call of withTextFonts yet`
- `bounded/05` every walk stops at the first empty slot of a list: 3 differ. `extents.extents: [72] is refused, and the reference takes it: Unknown attribute layer`
- `bounded/06` a block's box holds a walk's, and is a walk's where no insert is turned: 75 differ. `extents.extents: [14] is refused, and the reference takes it: Unknown attribute of block B2`
- `bounded/09` a cycle's box holds what each way in draws: 2 differ. `extents.extents: [1] is refused, and the reference takes it: Cyclic block reference`
- `bounded/12` repeated work stops at the limit, and once a limit is reached no more is done: 2 differ. `extents.extents: [7] is refused, and the reference takes it: R2018 record or output limit exceeded`
- `bounded/13` what each insert, line or block of a cycle reads again is worked out once: 1 differ. `lint: [5] $ is [{"rule":"block-cycle","severity":"error","message":"Block \"R0\" holds an insert of itself, through \"R1\" and \"R2\" a..., wanted {"$":"large"}`
- `bounded/14` what an entity holds is read once, however many times it is drawn: 4 differ. `svg.svgWithin: [3] is refused, and the reference takes it: SVG exceeds entity walk limit`
- `bounded/16` a list of frozen layers many viewports share, and model space walked again for each set, are paid for: 1 differ. `standard/lint.lintStandard: [211] no call of standard/lint.lintStandard yet`
- `bounded/17` numbers that leave the range of doubles on the way are walked, so the box holds the walk's: 2 differ. `extents.extents: [9] is refused, and the reference takes it: Cyclic block reference`
- `bounded/18` toDXF refuses nothing lint passed, and toSVG refuses only what its walk would: 1 differ. `svg.svgWithin: [5] 97ccfea3b8ae20bd.txt differs at byte 1872942 (line 16388), wanted 1872961 bytes, got 3745681`
- `bounded/19` what many places share is paid for through every field that reads it: 3 differ. `lint.lintWithin: [10] $ has 400 items, wanted 1`
- `bounded/22` lines on leader layers are read through a guard, a long polyline is no leader, and a chain of any length is joined: 8 differ. `inspect.inspectWithin: [1] is refused, and the reference takes it: Unknown SVG layer 0`
- `bounded/26` lint, inspectText, extents and toSVG stay bounded on any drawing, and lint never throws: 11 differ. `extents.extents: [7] is refused, and the reference takes it: Invalid or unsupported R2018 paragraph`
- `bounded/27` a chain of references ends however the drawings given share, circle or nest: 9 differ. `inspect.inspectWithin: [2] $ has 3 items, wanted 0`
- `bounded/31` a paragraph of many lines, runs or braces, a long word and numbers past drawing stay bounded: 22 differ. `lint.lintWithin: [19] lint gives no verdict`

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
- `format/04`: without 1 calls the Blood compiler refuses
- `format/05`: without 13 calls on values no JSON holds
- `images/18`: without 2 calls on values no JSON holds
- `inspect/24`: without 1 calls on values no JSON holds
- `inspect/25`: without 2 calls on values no JSON holds
- `inspect/31`: without 1 calls on values no JSON holds
- `intent/04`: a sample of its calls
- `intent/05`: a sample of its calls
- `intent/07`: without 1 calls on values no JSON holds
- `intent/10`: without 1 calls on values no JSON holds
- `layouts/02`: without 1 calls the Blood compiler refuses
- `layouts/11`: without 14 calls the Blood compiler refuses
- `layouts/13`: without 4 calls the Blood compiler refuses
- `leaders/01`: without 1 calls the Blood compiler refuses
- `linetypes/03`: without 1 calls the Blood compiler refuses
- `named-linetypes/04`: without 3 calls the Blood compiler refuses
- `paragraphs/07`: without 1 calls on values no JSON holds
- `paragraphs/11`: without 2 calls on values no JSON holds
- `paragraphs/12`: without 4 calls on drawings with an error, which Blood refuses to draw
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
- `points/11`: a sample of its calls, without 1 calls on drawings with an error, which Blood refuses to draw, without 2 calls on values no JSON holds
- `polylines/04`: without 1 calls the Blood compiler refuses
- `rules/03`: without 1 calls the Blood compiler refuses
- `rules/10`: a sample of its calls
- `rules/15`: without 4 calls the Blood compiler refuses
- `rules/19`: without 2 calls the Blood compiler refuses
- `rules/20`: without 2 calls the Blood compiler refuses
- `rules/23`: without 1 calls the Blood compiler refuses
- `rules/27`: a sample of its calls
- `rules/28`: a sample of its calls
- `rules/35`: without 1 calls the Blood compiler refuses
- `rules/38`: without 4 calls the Blood compiler refuses
- `shapes/05`: without 4 calls on values no JSON holds
- `shapes/11`: without 4 calls on values no JSON holds
- `shapes/12`: without 3 calls on values no JSON holds
- `shape/04`: a sample of its calls, without 3 calls on values no JSON holds
- `standard-lint/07`: without 1 calls on values no JSON holds
- `standard-lint/12`: without 2 calls on values no JSON holds
- `standard/15`: without 1 calls on values no JSON holds
- `tables/04`: without 1 calls on values no JSON holds
- `tables/13`: without 1 calls on values no JSON holds
- `tables/14`: without 3 calls on values no JSON holds
- `tables/15`: without 3 calls on values no JSON holds
- `tables/16`: without 4 calls on values no JSON holds
- `tables/21`: without 1 calls the Blood compiler refuses
- `text-font/03`: without 1 calls on values no JSON holds
- `truetype/02`: a sample of its calls
- `underlays/07`: a sample of its calls, without 1 calls on drawings with an error, which Blood refuses to draw
- `unknown-options/01`: without 2 calls the Blood compiler refuses
- `unknown-options/02`: without 3 calls the Blood compiler refuses
- `unknown-options/03`: without 4 calls the Blood compiler refuses
- `unknown-options/04`: without 9 calls the Blood compiler refuses
- `unknown-options/05`: without 1 calls on values no JSON holds, without 1 calls the Blood compiler refuses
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
