# Fills, wipeouts and masks

Choose the object by what should remain visible. Each needs R2018.

| Goal                                          | Use                          |
| --------------------------------------------- | ---------------------------- |
| Fill a wall, arrowhead or symbol in one color | [Solid hatch](#hatches)      |
| Show concrete, earth or brick                 | [Patterned hatch](#patterns) |
| Shade a roof or sky between colors            | [Gradient](#gradients)       |
| Hide an area behind a polygon                 | [Wipeout](#wipeouts)         |
| Clear space behind a note or dimension        | [Text mask](#masks)          |

A hatch stays one editable, measurable CAD entity. For overlapping objects, check
[draw order](#draw-order).

## Hatches

Give `d.hatch(points)` one outline, or `d.hatch_loops([outline(points), ...])` several. Each closes
back to its first point. Give `bulges`, one per side, to include [arcs](polylines.md#arcs).

Count the loops around a point. One fills, two leave a hole and three fill again. In the wall
below, the second loop cuts out the window.

```blood
let d = create_drawing(units: "in")
d.on("A-WALL-PATT", color: 8) { d =>
    // A wall 8 inches thick with a window cut out of it.
    d.hatch_loops([
        outline([(0.0, 0.0), (96.0, 0.0), (96.0, 8.0), (0.0, 8.0)]),
        outline([(36.0, 0.0), (72.0, 0.0), (72.0, 8.0), (36.0, 8.0)]),
    ])
    // A dot, a circle of two half-circle sides.
    d.hatch([(100.0, 4.0), (101.0, 4.0)], bulges: [1.0, 1.0])
}
```

- Loops can cross and run in either direction or order. Overlapping pairs leave their shared area
  empty. Repeating the same loop twice clears it.
- Supply at least one loop. Each needs three points or two joined by an arc.
- A solid hatch defaults to the layer color and has no outline, even with a lineweight. Draw a
  separate polyline for a visible boundary.
- In a block, inserts scale and rotate the hatch. Negative scale mirrors it.

To blend two colors, see [Gradients](#gradients).

## Patterns

For a named `pattern`, supply your firm's `.pat` file. tsdraft has no built-in pattern library. A
drawing file can't open other files, so paste the entries it needs into a constant.

1. Give the text to `d.patterns(text)`. [`d.pattern(name, lines)`](../blood/builder.md) defines one
   without a file.
2. Set the hatch's `pattern` by name. Case is ignored.
3. Check that the lines appear in the hatch's pen and stop at the loops.

```blood
// From the firm's .pat file.
const FIRM: str = """
*FIRM-EARTH, Undisturbed earth
45, 0,0, 0,0.5, 1,-0.5
135, 0,0, 0,0.5, 1,-0.5
"""

pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing(units: "in")
    d.patterns(FIRM)
    d.on("A-WALL-PATT", color: 8) { d =>
        d.hatch([(0.0, 0.0), (96.0, 0.0), (96.0, 8.0), (0.0, 8.0)], pattern: "FIRM-EARTH", scale: 0.5, angle: 45.0)
    }
    d
}
```

### Place the pattern

| Option   | Default      | Effect                             |
| -------- | ------------ | ---------------------------------- |
| `scale`  | `1.0`        | Multiply every length              |
| `angle`  | `0.0`        | Rotate counterclockwise in degrees |
| `origin` | `(0.0, 0.0)` | Start point of the pattern lines   |

As with `linetype()`, redefining a pattern keeps the first spelling. Within
one call the first occurrence wins.

### Read a pattern definition

Start a `.pat` entry with `*NAME, description`. For each family of parallel lines, write a row of
`angle, x, y, dx, dy` followed by any dashes. A semicolon starts a comment.

| Part of the row | Meaning                                                                                            |
| --------------- | -------------------------------------------------------------------------------------------------- |
| `angle`         | Direction of the lines                                                                             |
| `x, y`          | Base point                                                                                         |
| `dx, dy`        | Offset to the next line, along and across the current one                                          |
| Dashes          | Repeated from the base point. Positive draws, negative skips, 0 marks a dot. Omit for solid lines. |

### Draw simple or crossed lines

For evenly spaced lines, skip the pattern file. Use `spacing` with `angle` and `origin`, and
set `crossed: true` for a second family perpendicular to the first.

```blood
d.hatch([(0.0, 0.0), (8.0, 0.0), (8.0, 4.0), (0.0, 4.0)], spacing: 0.25, angle: 45.0, crossed: true)
```

### If the pattern fails

| Check         | Accepted values                                                                                           |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| Choice        | An existing `pattern` or a positive `spacing`. Use `crossed` only with spacing.                           |
| Size          | Positive `scale` or `spacing` that stays positive when written                                            |
| Definition    | Unique name following linetype name rules. Between 1 and 32,767 lines.                                    |
| Line          | Across-line offset stays nonzero at six decimals. At most 32,767 dashes. A dash list cannot be all zeros. |
| Coverage      | Up to 1,000,000 lines across the bounding box. Increase scale or spacing if there are too many.           |
| Placed values | Below the 1e100 limit after scaling, rotation and translation                                             |

Pictures and PDFs clip lines to areas inside an odd number of loops. Where a line coincides with a
loop side, the side draws once.

Dashes start at the base point. Dots are zero-length round ends.

### Read a saved pattern

A [read](reading.md) has the following hatch fields.

| Field                                     | Meaning                                                                                                                 |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `pattern`                                 | Name or `_U` for user-spaced lines                                                                                      |
| `patternType`                             | 0 for user-spaced lines, 1 for a shipped CAD pattern, 2 for one from a file                                             |
| `patternAngle`, `patternScale`, `crossed` | Saved angle, scale or line spacing, and crossing flag                                                                   |
| `patternLines`                            | Placed lines with the pattern angle added, base scaled, rotated and moved, offset scaled and rotated, and dashes scaled |


## Gradients

Supply `rgb1` and `rgb2`, or `rgb1` and a `tint`. Each channel of `(red, green, blue)` is an integer
from 0 to 255. The tint sets the second color's lightness, from 0 for black to 1 for white.

```blood
let d = create_drawing(units: "ft")
d.hatch([(0.0, 10.0), (40.0, 10.0), (40.0, 20.0), (0.0, 20.0)],
    gradient: "linear", rgb1: (255, 255, 255), rgb2: (30, 120, 200), angle: 90.0)
d.hatch([(0.0, 0.0), (40.0, 0.0), (40.0, 8.0), (0.0, 8.0)],
    gradient: "spherical", rgb1: (60, 160, 60), tint: 0.8)
```

### Choose a gradient

`angle` turns the gradient counterclockwise around the loop box center, in degrees. The defaults
are `angle: 0.0` and `centered: true`. An off-center shift happens before rotation.

| `gradient`        | Centered result                                    | With `centered: false`                                 |
| ----------------- | -------------------------------------------------- | ------------------------------------------------------ |
| `"linear"`        | First color to second across the box               | Midpoint at 30% across                                 |
| `"cylinder"`      | First color on both sides, second along the middle | Middle at 30% across                                   |
| `"spherical"`     | Second color in a spot fading to the first         | Spot moves left and up by a quarter of the longer side |
| `"hemispherical"` | Spot half the longer side below center             | Spot shifts left by half that side                     |
| `"curved"`        | Oval along the bottom                              | Oval shifts left by a quarter of the width             |

Use `"inverted-cylinder"`, `"inverted-spherical"`, `"inverted-hemispherical"` or `"inverted-curved"`
to exchange the two colors.

### Check the extent and color

The bounding box includes the full extent of arcs. A box with zero width or height gets no fill.

| Gradient                   | Extent                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------ |
| Linear, cylinder or curved | At angles other than quarter turns, use the box rotated back by the gradient angle.              |
| Spot                       | Use the longer side of the box. At odd multiples of 45°, use the longer side of the rotated box. |

Gradients keep their colors even under `monochrome.ctb`. SVG uses `linearGradient` or
`radialGradient` and PDF uses shading. Both interpolate within one color level.

The leading CAD app triangulates the picture, so colors can differ by a few levels, especially near
corners of a rotated box.

**Black.** The leading CAD app treats pure black as a missing gradient color. The writer and
renderer use `(0, 0, 1)` instead.

### Validate and read a gradient

- Choose a gradient or a pattern, never both. `rgb1`, `rgb2`, `tint` and `centered` need a `gradient`. `scale`,
  `crossed` and `origin` go with a pattern alone.
- Check RGB channels, a tint from 0 through 1 only with a single color, and a finite angle below
  the 1e100 limit.

A [read](reading.md) returns the stored `gradient` name (such as `LINEAR` or `INVSPHERICAL`),
`angle` in degrees and `centered`.

Look in `colors` for the first two colors as `0xRRGGBB`. Single-color gradients also include a
single-precision `tint`.

## Wipeouts

Use `d.wipeout(points)` to hide earlier geometry behind a polygon of three or more corners. It fills
the polygon with the paper color. Later geometry draws over it.

```blood
d.on("A-ANNO-WIPE", color: 7) { d => d.wipeout([(2.0, 2.0), (5.0, 2.0), (5.0, 3.0), (2.0, 3.0)]) }
```

By default, the wipeout's pen draws a visible frame that also plots. To mask areas behind notes,
give `create_drawing` `wipeout_frame: false`. This CAD setting applies to every wipeout.

A polygon that would hide nothing in CAD is refused. You can repeat the first point at the end.

- Supply at least 3 points.
- Make sure the points don't all fall on one line after rounding to six decimals.
- Keep the sides from crossing.

## Masks

Give a paragraph or leader `mask: true` to hide the linework behind its text in the background's
color. Paragraphs with columns cannot take a mask. The settings below go beside `mask: true`, and are
refused without it.

```blood
d.paragraph("VERIFY ALL DIMENSIONS IN THE FIELD", at: (1.0, 6.0), width: 2.5, height: 0.1, mask: true)
```

| Setting                     | Effect                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `mask_color`                | Color index from 1 through 256. Use 256 for the layer color.                                                  |
| `mask_offset`               | From 1 to 5, default 1.5. Padding per side is `(mask_offset - 1) × text height`.                              |
| Dimension style `text_mask` | With its own `mask_color`, for all dimensions of the style. Padding is a quarter of the text height per side. |

A paragraph mask covers the full width or any wider overflowing line, and the height of all lines.
A leader mask covers the note box. The preview draws a background mask in white and marks it
`data-mask="background"`.

## Draw order

Within model space, a layout or a block, later entities cover earlier ones. Draw a fill first,
then the linework, then a wipeout and finally its note. A text mask hides only earlier content.

For a saved file, see [`drawOrder`](reading.md). A CAD sort table can change the order.

## In the file

### HATCH

A solid `HATCH` uses `SOLID`, normal island detection and a polyline path per loop. A patterned
hatch supplies lines instead.

| DXF group        | Pattern data                                                     |
| ---------------- | ---------------------------------------------------------------- |
| 2, 70            | Name or `_U`, then 0                                             |
| 76               | 2 for a drawing pattern, 0 for user-spaced lines                 |
| 52, 41, 77, 78   | Angle, scale or spacing, crossed flag (1 if crossed), line count |
| 53, 43/44, 45/46 | Placed line angle, base point and offset                         |
| 79, 49           | Dash count, then one 49 per dash with 15 significant digits      |

### Gradient fields after the seed point

| DXF group    | Gradient data                                                 |
| ------------ | ------------------------------------------------------------- |
| 450, 451     | 1 and 0                                                       |
| 460          | Angle in radians, 15 significant digits                       |
| 461          | 0 centered, 1 off center                                      |
| 452, 462     | 1 for one color and its tint. For two colors, group 462 is 1. |
| 453          | 2 colors. A single input gets its second color from the tint. |
| 463, 63, 421 | For each color, position 0 or 1, nearest index and true color |
| 470          | Uppercase name without a hyphen, such as `INVSPHERICAL`       |

### Wipeout and mask records

A `WIPEOUT` is a square one-pixel picture clipped by its polygon. The drawing stores
`WIPEOUTVARIABLES` and the dictionary variable `WIPEOUTFRAME` for frame visibility.

A mask is the background of an `MTEXT`. Dimension styles also store `DIMTFILL` and `DIMTFILLCLR`
alongside the background of the picture's `MTEXT`.
