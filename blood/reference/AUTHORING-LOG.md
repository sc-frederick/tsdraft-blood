# Authoring log

What it took to write each example in Blood. Counts are from `wc`, compile errors from every build
of the example. A compile error is one the compiler named, so a build can give several. "Same" means
the drawing JSON, DXF, DWG, PDF and every SVG have the bytes TypeScript 0.9.1 gives.

## Size

The TypeScript files are wrapped at 100 columns with one property to a line in long calls. The Blood
files are wrapped by hand up to about 160. So compare characters, not lines.

| Example         | TypeScript lines | Characters | Blood lines | Characters | Ratio |
| --------------- | ---------------: | ---------: | ----------: | ---------: | ----: |
| `lib/drafting`  |              337 |     12,569 |         293 |     13,771 |  1.10 |
| Outdoor kitchen |              761 |     26,638 |         541 |     27,808 |  1.04 |
| Site plan       |              954 |     40,689 |         577 |     31,418 |  0.77 |
| Shower          |            2,106 |     61,176 |       1,269 |     69,433 |  1.13 |

## Compile errors

| Example                            | Builds until it compiled | Errors | Differences on the first run    |
| ---------------------------------- | -----------------------: | -----: | ------------------------------- |
| Outdoor kitchen and `lib/drafting` |                        3 |      3 | None                            |
| Site plan                          |                        6 |     10 | None                            |
| Shower                             |                        3 |      9 | 5 coordinates in the last digit |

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
