# Authoring log

What it took to write each example in Blood. Counts are from `wc`, compile errors from every build
of the example. A compile error is one the compiler named, so a build can give several. "Same" means
the drawing JSON, DXF, DWG, PDF and every SVG have the bytes TypeScript 0.9.1 gives.

## Size

The TypeScript files are wrapped at 100 columns with one property to a line in long calls. The Blood
files are wrapped by hand up to about 160. So compare characters, not lines.

The last column is the same Blood file before the builder took plain values (`BUILDER-STYLE.md`).

| Example           | TypeScript lines | Characters | Blood lines | Characters | Ratio | Before |
| ----------------- | ---------------: | ---------: | ----------: | ---------: | ----: | -----: |
| `lib/drafting`    |              337 |     12,569 |         297 |     13,586 |  1.08 | 13,771 |
| Outdoor kitchen   |              761 |     26,638 |         545 |     26,688 |  1.00 | 27,808 |
| Site plan         |              954 |     40,684 |         561 |     29,801 |  0.73 | 31,418 |
| Shower            |            2,106 |     61,176 |       1,308 |     67,359 |  1.10 | 69,433 |
| Plan set, 27 files |           12,591 |    428,695 |       6,684 |    367,065 |  0.86 | 376,973 |
| Copperleaf, code  |           20,294 |    739,029 |      16,929 |    934,076 |  1.26 |       - |
| Copperleaf, data  |           33,161 |  1,791,790 |       4,691 |    488,760 |  0.27 |       - |

Copperleaf's data was JSON. The Blood data has only the fields a sheet reads.

## Compile errors

| Example                            | Builds until it compiled | Errors | Differences on the first run    |
| ---------------------------------- | -----------------------: | -----: | ------------------------------- |
| Outdoor kitchen and `lib/drafting` |                        3 |      3 | None                            |
| Site plan                          |                        6 |     10 | None                            |
| Shower                             |                        3 |      9 | 5 coordinates in the last digit |
| Plan set, 15 sheets                |                        - |     36 | See below                       |
| Plan set, to the new builder style |                       15 |     43 | None                            |
| Copperleaf, 29 sheets              |                        - |    271 | 18 places, from 2 causes        |

What the errors were:

| Kind                                           | Times | Cause                                                                                           |
| ---------------------------------------------- | ----: | ----------------------------------------------------------------------------------------------- |
| `untyped_literal`                              |     4 | The first number of a list needs `0.0f64`, though the next one is a known `f64`                 |
| A label on a call that takes no options struct |     6 | `align: "center"` works on `d.text`, not on a function whose last parameters are plain          |
| `moved_read_param`, `use_after_move`           |     6 | A style name, a view's id or a caption used twice needs `.clone()`                              |
| `dot_call` on a list                           |     3 | `let points = [from]` is a fixed array, which can't grow. `let points: Vec<Point> = [from]` can |
| Syntax                                         |     3 | Labels take no shorthand, a list has no pattern `[a, b]`                                        |
| No order for `f64`                             |     1 | `sort_by` needs a comparison written out                                                        |
| Other                                          |     2 | A helper's name was taken by the shared library, and a map takes its values by `move`           |

The plan set was written a sheet at a time, so it has no first build. Its 36 errors: `type_mismatch` 9,
`dot_call` 6, syntax 6, `untyped_literal` 5, `moved_read_param` and `use_after_move` 3,
`unhandled_failure` 2, and one each of `field_default`, `trait_impl`, `mut_place_empty`,
`invalid_inout_argument` and `duplicate_definition`. The move to plain values was a script and 43
errors: `unhandled_failure` 14, `untyped_literal` 8, `dot_call` 5, `type_mismatch` 4 and 12 others.

## The plan set follows its house

`example_tests.blood` changes the house in one file and compares with TypeScript given the same change:
the lanai 12" narrower and 12" longer, a window 4" over, an inside wall 12" over, and the roof at 5:12.
All 15 sheets match, with their DXF, DWG and PDF.

The Blood set took 6 edits, all in `model/house.blood`. TypeScript took 14 more in five sheets, which
have the number typed in: the slope on the roof plan, the framing plan and the elevations, the lanai's
depth on the foundation plan, and the cut line on the floor plans. At first the Blood sheets had copied
some of those numbers too, and only this comparison showed it. TypeScript also leaves the hatch out of
the south wall in the building section when the cut misses the window. The Blood section draws it.

The first drafts of the sheets differed from TypeScript in these places: a symbol block that kept the
sheet's origin, dimensions the TypeScript left on layer 0, two notes' wording, a -0 from `Math.round`
and last digits on the one-line diagram. The layer 0 dimensions, in the opening elevation on S-102,
are a slip in the TypeScript. They are kept, with a comment, so that the bytes match.

## Copperleaf was converted, not written

20,000 lines were too many to write again by hand, so this one says less about writing Blood than the
others. It went in four steps:

1. The TypeScript was reworked, checked at every step against its own frozen drawing. It read its own
   drawing back, changed lists from many modules and kept functions in records. Afterwards one struct
   carries the drawing and what the sheets share, and the sheets run in the order they are bound.
2. A script turned that into Blood, with types worked out from use. It began with 1,345 places it could
   not convert and ended with none. The script is not kept.
3. The first full type check gave 271 reports, most of them numbers that are counts in one place and
   lengths in another, and optional values. They took the counts 271, 199, 80, 39, 11, 9 and 0.
4. It then stopped six times while it ran: three reads past the end of a list, a missing name, a search
   that found nothing and a layer's lineweight. The first drawing it finished had 19 of 7,427 model
   entities missing and 5 sheets different, from two causes: a change made to a copy of a list, and an
   optional flag read as true when it was set to false.

About 200 names were then chosen by hand, since the files share one namespace and each had its own `r`,
`w` and `B`. The result still shows its origin: the longest function is 675 lines, as it was.

All 38 frozen outputs match, and so does the DXF hash in the old README. A changed set matches too: with
the kitchen island and the primary bed moved in both versions, 41 entities change and the drawing JSON
is the same. `example_tests.blood` repeats that. A higher ridge, a wider overhang and a moved bath wall are
refused by both, by the same checks. That comparison was made once by hand and is not a test.

The checks around the TypeScript set were lost at first and then written again in Blood:

- `build.mjs` and `plot.mjs` read the DXF back and held it against the model. `examples/checks/copperleaf.blood`
  does that, with 2,777 comparisons. Four faults put into the set on purpose are each named by it.
- Two checks that the inputs of the calculations are the ones their results were made with are in `inputs.blood`.
  They needed the inputs no sheet draws, which the first Blood version had left out.
- Text too wide for its column in a service table stops the set again, with the name of each cell.
- Three warnings about text fit on the civil sheets are `assert`s now, so they stop the set.
- `bookmarks.mjs` rewrote the finished PDF to put the sheet's title in each bookmark. `layout` has an option for
  it now, `bookmark`.

It found one fault in the engine. The text check walked every insert of model space again for every viewport,
used its 16 million steps and stopped at B-4. It now skips inserts that reach no note, as TypeScript does.

## What was awkward

- `height += a + b` is `height + (a + b)`, and TypeScript had `height + a + b`. The last digit
  differed in five coordinates. Matching another program's bytes needs its order of additions.
- A closure can't be kept in a local. The TypeScript shower has 20 small functions that close over
  the builder and the model. In Blood they became methods of a `Shower` struct that owns both. It
  reads well, and `s.` is on every call.
- `s.d.use_layer("P-DRAIN")?` before each entity was shorter than the callback, since every helper
  names its layer.
- Escapes. A drawing is full of inch marks, and `"3/8\" MOSAIC TILE"` has no other quote to use.
  `r#"..."#` is longer.
- An `if` between two strings makes a new string. `s.pick(a, b)` exists only to clone the one chosen.
- `mut_place_empty` for `let (a, b) = (list[k].0, list[k].1)`, which moves text out of a borrowed
  tuple. The message is about a place being empty and the fix is `.clone()`.
- `for (x, y) in [(0.0, 1.0), ...]` needs `0.0f64, 1.0f64` in the first pair. It is the most common error
  in the new style, and in a list of 30 device positions it looks like a typing mistake.
- An entity's `linetype` is `"ByLayer"` when left out and a layer's is `UNSET_TEXT`. A helper that passes
  the wrong one on gets `Linetype "\u0000"` from the build.
- Files under the package folder are compiled, whatever they are for. Copies of the examples that a test
  wrote to `dist/` broke every later build with `duplicate_definition`.
- All files of a set share one namespace, `priv` names too. Two sheets can't each have a `const w`, and a
  short constant in one file makes every other file's local `w` a clash.
- A record can't be read by a name held in a string. Data looked up both ways needs a list of pairs beside it.
- A loop variable, an element of a list and a field are copies. Changing one changes nothing, with no warning.
  This was one of the two differences in Copperleaf.
- A struct that holds a file read back and is passed as `mut` ends in `LenderKilled` ownership errors. The checks
  keep what was read in one value that never changes and count the faults in another.
- `blood check` and `blood lint` can't run at once: the second one ends the first.

What the new style improved: no `.Some(...)`, no `?` on drawing calls, tuples for points, and wrappers
that pass options straight on. The plan set's text helper went from 5 lines to 3 and its table helper
from 20 to 16. Helpers that can't fail now say so, and the `?` that is left marks a real check, such as
a panel without room or a pipe too small for its load.
