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

## Compile errors

| Example                            | Builds until it compiled | Errors | Differences on the first run    |
| ---------------------------------- | -----------------------: | -----: | ------------------------------- |
| Outdoor kitchen and `lib/drafting` |                        3 |      3 | None                            |
| Site plan                          |                        6 |     10 | None                            |
| Shower                             |                        3 |      9 | 5 coordinates in the last digit |
| Plan set, 15 sheets                |                        - |     36 | See below                       |
| Plan set, to the new builder style |                       15 |     43 | None                            |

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
- `blood check` and `blood lint` can't run at once: the second one ends the first.

What the new style improved: no `.Some(...)`, no `?` on drawing calls, tuples for points, and wrappers
that pass options straight on. The plan set's text helper went from 5 lines to 3 and its table helper
from 20 to 16. Helpers that can't fail now say so, and the `?` that is left marks a real check, such as
a panel without room or a pipe too small for its load.
