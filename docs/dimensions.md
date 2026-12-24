# Dimensions

Use a dimension to keep a measurement editable in CAD. When a drafter moves the defining points,
CAD can recalculate the label. Dimensions require R2018.

| What to measure                                                  | Method                                                                                                      |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Horizontal, vertical or projected distance                       | [`linear_dimension`](#linear-and-aligned)                                                                   |
| Direct distance between points                                   | [`aligned_dimension`](#linear-and-aligned)                                                                  |
| Circle or arc radius, diameter or a radius with a distant center | [`radius_dimension`, `diameter_dimension` or `jogged_radius_dimension`](#radius-diameter-and-jogged-radius) |
| Angle between rays                                               | [`angular_dimension`](#angular)                                                                             |
| Distance along a curve of constant radius                        | [`arc_length_dimension`](#arc-length)                                                                       |
| An X or Y distance from a datum                                  | [`ordinate_dimension`](#ordinate)                                                                           |

## Dimension a rectangle

Draw a 52 × 30 ft rectangle. Label the width below it, the height on its right and the diagonal
parallel to the line between opposite corners.

```blood
let d = create_drawing(units: "ft")
d.layer("A-WALL", color: 7)
d.layer("A-ANNO-DIMS", color: 1, lineweight: 0.18)
d.text_style("NOTES", "Arial")

d.dimension_style("PLAN-10", text_style: "NOTES", text_height: 0.09375, arrowhead: "architectural-tick",
    arrow_size: 0.0625, extension_offset: 0.0625, extension_beyond: 0.125, text_gap: 0.0625,
    scale: from_paper(1.0, "in", 120.0, "ft")?, precision: 1, suffix: "'")

d.on("A-WALL") { d => d.rect((0.0, 0.0), 52.0, 30.0, id: "walls") }
d.on("A-ANNO-DIMS") { d =>
    d.linear_dimension((0.0, 0.0), (52.0, 0.0), (0.0, -10.0), style: "PLAN-10", id: "width") // 52.0'
    d.linear_dimension((52.0, 0.0), (52.0, 30.0), (62.0, 0.0), style: "PLAN-10", along: "y") // 30.0'
    d.aligned_dimension((0.0, 0.0), (52.0, 30.0), 12.0, style: "PLAN-10", text: "<> DIAG") // 60.0' DIAG
}
```

**Check the three labels.** Expect `52.0'`, `30.0'` and `60.0' DIAG`. Only the diagonal uses the
direct distance. The other two use projections.

## A dimension style

Call `d.dimension_style(name, ...)` once under a unique name before using that name on a
dimension. Use `scale` to **size the marks and text** and `measurement_scale` to **convert the
number**.

### Names, text and marks

| Option             | What it sets                                                                       |
| ------------------ | ---------------------------------------------------------------------------------- |
| `name`             | The style's name, held to the rules of a layer's name, and at most 255 characters. |
| `text_style`       | Text style for the label. Defaults to `"Standard"`.                                |
| `text_height`      | The height of the text. Greater than 0.                                            |
| `arrowhead`        | `"closed-filled"`, the default, `"architectural-tick"` or `"oblique"`.             |
| `arrow_size`       | The length of an arrowhead. 0 draws none.                                          |
| `extension_offset` | How far from its point an extension line starts.                                   |
| `extension_beyond` | How far an extension line runs past the dimension line.                            |
| `text_gap`         | The gap between the dimension line and the text above it.                          |
| `scale`            | What every size above is multiplied by. 1 unless given.                            |

### Measurement and precision

| Option              | What it sets                                                                                   |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| `units`             | `"decimal"`, the default, or `"architectural"`, which writes feet and inches: `4'-1 7/16"`.    |
| `precision`         | A whole number from 0 to 8: the decimals, or in feet and inches the least fraction, 1/2^n.     |
| `prefix`, `suffix`  | Written before and after each measurement.                                                     |
| `suppress_zeros`    | Decimal units: `"leading"` writes 0.5 as `.5`, `"trailing"` 52.50 as `52.5`, `"both"` both.    |
| `feet_inch_zeros`   | Feet and inches: which zeros are written. `"inches"` unless given: see below.                  |
| `measurement_scale` | What a length is multiplied by before it is written: 12 writes feet as inches. 1 unless given. |
| `fraction`          | Feet and inches: `"inline"`, the default, as `4'-1 7/16"`, `"stacked"` or `"diagonal"`.        |
| `fraction_scale`    | A stacked fraction's height as a share of the text's, from 0.25 to 1. 1 unless given.          |

### Placement and lineweights

| Option                 | What it sets                                                                             |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| `text_placement`       | `"above"` the dimension line, the default, or `"centered"` in a break of it.             |
| `text_fit`             | Keep tight text `"inside"` the extension lines (default), or let it move `"outside"`.    |
| `text_move`            | Extend the `"line"` (default), draw a `"leader"`, or move the text `"free"` of the line. |
| `dimension_lineweight` | The lineweight of the dimension line, its arrowheads and a leader, in millimetres.       |
| `extension_lineweight` | The lineweight of the extension lines, in millimetres.                                   |

### Sizes and the scale

Enter sizes as they should appear on paper. CAD stores those sizes and the scale separately and
multiplies them when drawing.

**Example at 1" = 10'.** A 1:120 viewport in a drawing in feet needs
`scale: from_paper(1.0, "in", 120.0, "ft")?`.

1. One paper inch corresponds to 10 model feet.
2. Multiply 3/32 by 10 to get a model text height of **0.9375 ft**.
3. At the specified viewport scale the printed height is **3/32 in**.

For two viewport ratios, define a style per scale. For a layout, omit the scale because the
dimension is already in paper units.

### How a dimension is drawn

Set `text_placement` on a single dimension to override its style. For example,
`d.linear_dimension((0.0, 0.0), (12.0, 0.0), (0.0, 2.0), style: "PLAN", text_placement: "centered")`
breaks the line for just that measurement.

| Placement    | Position                                                       | `overrides.textVertical` on read |
| ------------ | -------------------------------------------------------------- | -------------------------------- |
| `"above"`    | Text box one gap above the line. Required for a jogged radius. | 1                                |
| `"centered"` | Box centered in the line with a gap on each side               | 0                                |

Without an override, the style applies. The same limits hold either way.

Read the label from the bottom or right of the sheet. Its box runs from the tallest letter or stack
to the lowest letter.

#### Lines and arrowheads

- **Closed filled arrow.** The tip sits on the extension line. Length is `arrow_size`, width one
  third of that. The dimension line spans the extension lines.
- **Ticks.** Architectural ticks are heavy strokes at 45°. Oblique ticks have the dimension line's
  weight. Both extend the line one arrow size beyond each extension line.
- **Weights.** `dimension_lineweight` applies to the line, arrowheads and leader.
  `extension_lineweight` applies to extensions. Both inherit the dimension layer's weight by
  default.
- **Label.** Center the measurement between extensions. `measurement_scale` converts it to the
  chosen units. `fraction` controls whether architectural fractions stack.

### What a dimension needs room for

At 1" = 10' with the example sizes and **closed filled arrows**, `6.0'` fits and `3.8'` fails.
Ticks or zero-size arrows remove the minimum arrow clearance.

For `text_fit: "inside"` or text moving out on a leader, a closed-arrow span at or below this limit
is refused.

```text
text above the line:      max(2 × arrow_size, text) + 2 × text_gap
text centered in a break: text + 2 × arrow_size + 2 × text_gap
text = widths × text_height × width_factor + lean
```

Scale each size by the style's `scale`. Use the wider of the lines above and below the dimension.
Count a stacked fraction by its longer part and a diagonal fraction by both parts plus the slash.

#### Calculate the allowance

`widths` adds these conservative widths. The font's actual layout wins if wider, so
a narrow face cannot squeeze a diagonal stack's gap.

| Character                                                      | Width |
| -------------------------------------------------------------- | ----- |
| Digit other than 9, point, apostrophe, quotation mark or space | 1.1   |
| `9`                                                            | 1.104 |
| Hyphen or slash                                                | 1.239 |
| Other character                                                | 2     |

Use the text style's `width_factor`. For slanted text, `lean` equals
`text_height × |tan(oblique_angle)|`.

**Ticks turn outward** when the label above exceeds the line length minus two gaps. For centered
text the limit is the text plus two arrow sizes. The dimension line then breaks at each tick.

### A text that does not fit

Set `text_fit: "outside"` on a linear or aligned dimension style to let tight labels move. If the
text and two gaps fit between the extension lines, the label stays inside.

Use `text_move` to choose where the label goes when it needs more room.

| `text_move` | Where the text goes                                | How the line changes                                                               |
| ----------- | -------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `"line"`    | Past the **second** point, even from right to left | A stroke extends under above-line text. Centered text follows the stroke.          |
| `"leader"`  | Away from the measured points                      | A leader runs from the midpoint if its elbow clears the marks and extension lines. |
| `"free"`    | Away from the measured points, above the midpoint  | The line stays put without a leader.                                               |

With a leader, above-line text sits one gap above the landing. Centered text follows a landing two
gaps long.

`text_fit: "leader"` is shorthand for `text_fit: "outside", text_move: "leader"`. An explicit
`text_move` takes precedence. With the default `text_fit: "inside"`, setting `text_move` alone
leaves automatic text inside.

With a small gap, the text can move out without a leader. At zero gap, a warning says if the elbow
has exactly the required clearance.

Rounding can change whether CAD draws the leader. Give the style a positive `text_gap`, or set
`text_at` and `text_move: "free"` on this dimension.

#### When marks turn outward

For outside fit with `"line"` or `"free"`, closed arrows can turn outward. If centered text and
arrows each fit separately, the wider stays inside.

With text outside, ticks turn out only on a line shorter than two gaps at six decimals.

These combinations are refused.

- Words below text that moves out
- Arrowheads at least twice the text height in an outside-fit style
- A leader with centered text and closed filled arrows

### Placing the text yourself

Set `text_at` on a linear or aligned dimension to move its label without changing the two measured
points.

For example, `style: "DIMS", text_at: (3.0, 2.0), text_move: "free"` centers the measurement at
`(3.0, 2.0)`.

A dimension's own `text_move` overrides its style for that dimension alone, even without `text_at`.
With `text_at`, the mode determines what follows the point.

| `text_move` | Dimension line                                 | Text                                                                                     |
| ----------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `"free"`    | Stays in place and can break around text on it | Centers on the point                                                                     |
| `"leader"`  | Stays in place                                 | The near end sits at the point on the landing.                                           |
| `"line"`    | Passes through the point                       | Above-line text stays above. Beyond either end, text leaves room for the mark and a gap. |

For a leader from the midpoint, place the point well clear of the line. Closer to the line, the
leader can disappear.

Omit `text_at` to let the style fit the text. A placed linear or aligned measurement cannot also
have `text_below`. An [ordinate](#ordinate) can have both.

## The kinds

### Linear and aligned

| Method                                  | What it measures                                                                      | Where to put the line                                                                                                       |
| --------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `d.linear_dimension(from, to, line)`    | Projection along X by default. Set `along: "y"`, or `angle` counterclockwise from +X. | Through `line`, with an extension from each point                                                                           |
| `d.aligned_dimension(from, to, offset)` | Direct distance                                                                       | Parallel to the two points. Positive `offset` lies to the left looking from `from` toward `to`. Negative lies to the right. |

Give angles from −360° to 360°. Equivalent directions normalize to one turn, so −90° and 270° give
the same result.

Both methods require a named `style`. Use `text_at` and `text_move` for
[placing the text](#placing-the-text-yourself). Supply an optional [`id`](format.md#ids) as for any
entity.

#### Customize the label

Use `text` to replace or annotate the measurement. Only the first `<>` across `text` and
`text_below` expands to the measurement as the style formats it.

| Options                         | Result                                                            |
| ------------------------------- | ----------------------------------------------------------------- |
| `text: "<> TYP"`                | Appends TYP to the measurement                                    |
| `text: "VARIES"`                | Replaces the measurement with VARIES                              |
| `text_below: "WINDOW HEAD HT."` | Shows the measurement above the line and WINDOW HEAD HT. below it |

With words below, even centered text sits a gap above the line. The line breaks for the wider of the
two labels.

Never type feet and inches into the label. Use `units: "architectural"` in the style. A typed length
stays fixed when a drafter stretches the dimension.

#### Choose a layer and space

Dimensions inherit the current layer's color and lineweight. You can override [`color`](colors.md).
Individual linetypes and lineweights are unavailable.

Place dimensions in model space or on a [layout](layouts.md). Blocks cannot contain them.

### Radius, diameter and jogged radius

| Method                                                 | Result                                                                                                                  |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `d.radius_dimension(center, point)`                    | Distance from center to point. `"<> TYP."` includes the R, as in `R2.50 TYP.`. The line always reaches the center.      |
| `d.diameter_dimension(center, point)`                  | Twice the radius, as in `∅5.00`. Arrows at both ends of a line through the center. Text at the `point` end.             |
| `d.jogged_radius_dimension(center, point, start, jog)` | Measures a radius when the center is too far away to show. The line runs from `start` through a bend centered on `jog`. |

On a jogged radius, the text sits inside on the last segment and the arrow points out.

#### Place a radial label

By default, a radius or diameter label sits beyond the circle with the arrow pointing inward.

Set `text_from_center` to place the label's middle along the line. A negative value takes it
past the center.

Inside the circle, the arrow points out and the line runs from beyond the text to the circle.

CAD reserves two arrow sizes plus a gap from the circle. The following settings affect only radial
dimensions.

- `radial_text: "aligned"` follows the line by default. `radial_text: "horizontal"` uses a short
  level landing outside the circle or breaks a jogged line around the label.
- `jog_angle` takes 5°–90° and defaults to 45°.

**If refused**, remove any `prefix` that could replace the R or diameter sign. Use a positive
radius, aligned above-line text for a placed label and above-line text for a jogged radius.

### Angular

Use `d.angular_dimension(vertex, from, to, at)` for the angle between two rays. **`at`
selects the angle** and sets the arc radius. Swapping `from` and `to` makes no difference.

```blood
d.angular_dimension((0.0, 0.0), (10.0, 0.0), (0.0, 10.0), (6.0, 6.0), style: "DIMS") // 90°
d.angular_dimension((0.0, 0.0), (10.0, 0.0), (0.0, 10.0), (-6.0, -6.0), style: "DIMS") // 270°
```

With the same two rays, `(6.0, 6.0)` picks 90° and `(-6.0, -6.0)` picks the remaining 270°.

#### Read the arc

Extension lines start at the style's offset and continue the specified distance past the arc. They
point inward when the arc lies nearer the vertex than the defining point.

The arc spans ticks or arrowheads with chords equal to the arrow size. The upright label sits at the
midpoint, above a gap or centered in a break.

Words below form a second line, such as `90°` over `MIN.`.

| Condition                              | What happens                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------ |
| Centered text and gaps crowd the marks | Marks turn out with tails one arrow size long. The arc runs whole beneath the label. |
| `"leader"` fit                         | Closed arrows turn out too.                                                          |
| Short arc with above-line text         | Text and marks stay put.                                                             |

#### Set angle units and precision

- `angle_units`: `"degrees"`, the default, as `45.5°`; `"degrees-minutes-seconds"`, as `45°30'`;
  `"grads"`, as `50.56g`; or `"radians"`, as `0.79r`.
- `angle_precision` takes 0–8 decimals, default 0. For degrees, minutes and seconds, the value
  selects the parts to include. Zeros stay visible.

| `angle_precision` | Display for 123.456705888° |
| ----------------- | -------------------------- |
| 0                 | `123°`                     |
| 1–2               | `123°27'`                  |
| 3–4               | `123°27'24"`               |
| 5                 | `123°27'24.1"`             |
| 8                 | `123°27'24.1412"`          |

For decimal angles, `suppress_angle_zeros` works like `suppress_zeros`. Starting with 0.50°,
`"leading"` gives `.50°`, `"trailing"` gives `0.5°` and `"both"` gives `.5°`.

Angles round half up with carry. At precision 5, 45.99999° becomes `46°0'0.0"`. Prefix and suffix
apply, but `measurement_scale` has no effect.

#### Fix a rejected angle

1. Move points away from the vertex and keep the rays distinct.
2. Choose an arc point off both lines and an arc that misses both defining points so rounding cannot
   reverse the choice.
3. Leave room on both sides of centered text. Even with outside fit, the text needs room on the arc.
4. Shorten closed arrows that span the diameter.
5. Avoid nearly complete turns whose endpoints coincide at six decimals. Remove words below centered
   text.

### Arc length

Use `d.arc_length_dimension(center, radius, start_angle, end_angle, at)` for a
counterclockwise arc in degrees, like `d.arc`. The dimension arc goes through `at`. Its label uses
the style's length units.

```blood
d.arc((0.0, 0.0), 10.0, 30.0, 120.0)
d.arc_length_dimension((0.0, 0.0), 10.0, 30.0, 120.0, (0.0, 13.0), style: "DIMS") // ⌒15.71
```

A quarter circle of radius 10 measures `5π`, which rounds to **15.71**. The extension lines depend
on the sweep.

| Sweep       | Extensions               | Placement                                                                      |
| ----------- | ------------------------ | ------------------------------------------------------------------------------ |
| 90° or more | Along radii              | Through `at` about the same center                                             |
| Below 90°   | Parallel to the bisector | Put `at` outside the measured arc. Inside, CAD may stop short of an extension. |

Use the angular rules for marks and breaks, with text on the bisector. The default
`arc_symbol: "before"` adds a semicircle one text height tall.

Choose `"above"` or `"none"` to change it. For centered text, allow the leading symbol's width on
both sides. The break extends past the symbol.

#### Fix a rejected arc length

- Use a positive radius and nonzero sweep.
- Keep `at` away from the center and measured arc.
- Leave room on both sides of centered text.
- Check the digit limit for lengths.
- Remove the arc symbol to use words below.

### Ordinate

Use `d.ordinate_dimension(feature, leader_end, axis: ...)` for the unsigned distance along
`"x"` or `"y"`.

Measure from `origin`, which defaults to `(0.0, 0.0)`. Either side gives the same distance. A
feature at the origin reads 0.

```blood
let datum: (f64, f64) = (4.0, 16.0)
d.ordinate_dimension((7.0, 13.0), (7.0, 17.5), axis: "x", origin: datum, style: "DIMS") // 3.00
d.ordinate_dimension((7.0, 7.5), (2.5, 8.25), axis: "y", origin: datum, style: "DIMS") // 8.50
```

The X value is `7 − 4 = 3`. The Y value is `|7.5 − 16| = 8.5`. Each leader runs perpendicular to
its measurement axis.

#### Move the label

Set `text_at` when drawing or editing. For example,
`text_at: (6.5, 19.0), text_move: "free"` on the first one moves the label clear while the
leader stops at `leader_end`.

- `"line"` and `"leader"` carry the leader with the label, even across the feature. The new end is
  saved in the file.
- With `text_below`, `text_at` falls between the two lines.
- An ordinary label sits one gap beyond the end and one gap above the line, with any second line
  below.
- A centered label sits on the line and the leader stops at its end.

#### Read a jog

The leader uses `extension_lineweight` without an arrowhead. It starts one extension offset from
the feature. Unless centered or moved free, it continues under the label.

An offset end creates a jog. An end level with the feature sends the line back, down or left.

1. Start the jog two arrow sizes along or four sizes short of the end, whichever is farther along.
2. Finish two arrow sizes from the end.

#### When a small jog disappears

Use the feature's stored coordinate on the measurement axis before subtracting `origin`. Multiply
its absolute value by `1e-10`. If the sideways offset is at most that threshold, CAD draws one
straight segment.

Near the threshold, the difference between the two numbers read by CAD matters. Rounding the
decimals can put apparently equal cases on opposite sides.

| Feature coordinate | Offset            | Result   |
| ------------------ | ----------------- | -------- |
| 100,000            | 0.000001          | Straight |
| 100,000            | 0.00001           | Jog      |
| 70,000             | 0.000007          | Jog      |
| 1,000,000          | 0.00001 or 0.0001 | Straight |
| 30,000             | 0.000003          | Straight |

CAD can also read 1,000,000,000,000 and 1,000,000,000,000.0001 as one value. tsdraft uses those same
coordinates.

If the end is that close along the leader, the leader runs back. If it's also that close across it,
no leader remains.

**Check the axis.** The builder refuses an invalid axis, a leader ending on its feature or too many
digits. A leader that runs farther across than along warns that you may have chosen the other
axis.

## How a measurement is written

Start with the points as stored at six decimals. Multiply the length by `measurement_scale` and
round half up to `precision`. Apply `suppress_zeros` and add the `prefix` and `suffix`.

| Measured   | At one decimal |
| ---------- | -------------- |
| 2.25       | `2.3`          |
| 52.15      | `52.2`         |
| 1234567.15 | `1234567.2`    |
| 5000000.05 | `5000000.1`    |

### Why a half can round up

Binary arithmetic can put a number just below halfway. To round such values up, tsdraft allows a
small difference.

| Value     | Allowed difference                                             |
| --------- | -------------------------------------------------------------- |
| Below 1   | One ten-billionth of the value                                 |
| 1 or more | One ten-billionth plus 1.5 units in the 16th significant digit |

Near the threshold, CAD arithmetic can still differ by a few units in the last place.

### Feet and inches

Set `units: "architectural"` and convert the length to inches. For an inch drawing, keep
`measurement_scale` at 1.0. For feet, set it to 12.0.

Round half up to `1 / 2^precision` inches and reduce the fraction. At precision 4, 49.4375 inches
reads `4'-1 7/16"`. At precision 0 it reads `4'-1"`.

Use `fraction: "stacked"` for a horizontal bar or `"diagonal"` for a slash immediately after the
inches.

`fraction_scale` sets the fraction's height relative to the label. Placement follows ink
bounds, so 7 over 16 sits slightly lower than 1 over 16.

Choose which zeros to keep with `feet_inch_zeros`.

| `feet_inch_zeros`    | 48      | 6       | 0.5         |
| -------------------- | ------- | ------- | ----------- |
| `"inches"` (default) | `4'-0"` | `6"`    | `1/2"`      |
| `"feet"`             | `4'`    | `0'-6"` | `0'-0 1/2"` |
| `"both"`             | `4'-0"` | `0'-6"` | `0'-0 1/2"` |
| `"neither"`          | `4'`    | `6"`    | `1/2"`      |

A fraction keeps the zero before it when feet are present. For example, 48.5 inches reads
`4'-0 1/2"`. Use `"<> CLR."` for a label such as `3'-6" CLR.` that updates when a drafter moves a
defining point.

### Inspect a calculated label

[The report's JSON](command.md#the-json) lists each dimension with its ID, its measured number in
drawing units and the string it shows. The file, preview and report share that string. CAD
recalculates it after the points move.

## The preview

An SVG includes dimensions in model space, viewports and sheets. Extents include the labels. Use
the following fields to locate the parts.

| SVG element       | What to inspect                                                                     |
| ----------------- | ----------------------------------------------------------------------------------- |
| Dimension `<g>`   | `data-layer`, `data-entity`, `data-id` and the displayed string in `data-dimension` |
| Child `data-part` | `extension-line`, `dimension-line`, `leader`, `arrowhead` or `text`                 |
| Text              | [Paragraph groups](paragraphs.md) including stacks                                  |

The render checks each line of the label for collisions.

## A dimension that measures blank paper

Each render looks for endpoints in empty space. Even a convincing wall dimension
can miss its target because of a typo.

| Warning                  | Next step                                                                                                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `dimension-off-geometry` | Find the missed field in `point` (such as `"from"` or `"to"`) and its coordinates in `at`. Zoom to `bounds`. |
| `dimension-not-judged`   | Read the reason. Check for a missing xref, unlocated file object or a partial read too close to an edge.     |
| `dimension-check-capped` | The check stopped early. The affected space and later spaces remain unverified.                              |

To fix a miss, reuse the exact coordinates that drew the corner. Repeating the calculation can
introduce a discrepancy.

### Which points must land

| Dimension                  | Points checked       |
| -------------------------- | -------------------- |
| Linear, aligned or angular | `from` and `to`      |
| Radius or diameter         | `center` and `point` |
| Jogged radius              | `point`              |
| Arc length                 | Both arc endpoints   |
| Ordinate                   | `feature`            |

By default, a point counts if it lands within half the label height of any of these targets.

- A line, polyline, arc, circle, ellipse or spline
- A hatch or wipeout edge
- A point, circle center, arc center or insert base point

**Visibility.** The check normally skips dimensions on off, frozen or nonplotting layers. A
nonplotting construction line can still be measured. Only off or frozen layers hide the measured
geometry.

**Inserts and sheets.** Count block geometry at its inserted position and model geometry shown
through sheet viewports. Points inside an image or underlay clip get no miss warning.

### Extension gaps and rounded corners

Linear, aligned and ordinate points can stop short along the extension line away from the
dimension line. Allow two text heights, or the opposite endpoint's gap plus two, up to 200
heights.

- Look for an endpoint, corner, midpoint, center of an opening across the extension or a side
  running along it.
- A side between the defining point and dimension line also counts with the same gap allowance.
- For a round under half a turn, the sharp corner where its end tangents meet still counts.

### Inspect an existing file

The picture block's plotted text height sets tolerance. A ray, construction line, insert array or
multiline can be a target.

A render skips a file's own dimensions because templates can hold unattached sample dimensions.
An edit render checks dimensions added or moved by the edit. Warnings identify the dimension by
`handle`.

#### When a space cannot be checked

- Supply referenced drawings and the page sizes of underlays. A missing reference can leave a
  space unjudged.
- A proxy with no known position can hide a possible target, even in a placed block. Sheets depend
  on a checkable model space.
- In a partial read, include enough geometry to test the entire possible extension gap, up to 200
  text heights.

## What is refused

Use the rule name to decide where to look.

### Name and style errors

The `DIMSTYLE` command enforces the 255-character limit. The leading CAD app can discard a
drawing with a forbidden character in a style name. It keeps the first case variant and can
report other duplicate spellings in `AUDIT`.

| Rule                        | What to check                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `dimension-style`           | Use a valid layer-style name of at most 255 characters, reserve `Standard` for CAD and name an existing text style. |
| `duplicate-dimension-style` | Choose a unique name under CAD comparison. Case changes and variants such as `strasse` and `straße` can collide.    |
| `undefined-dimension-style` | Define the style before use. A missing style can cause CAD to discard the drawing.                                  |
| `dimension`                 | Check points, label, direction and available space.                                                                 |

### Size and unit errors

- Use positive `text_height`, `scale` and `measurement_scale`. A zero scale can ask CAD to infer one
  from a viewport. A negative measurement scale can apply only on a layout.
- Keep arrow size, extension lengths and gap nonnegative. CAD can draw a box around the text for a
  negative gap.
- Choose integer precision 0–8. Pair `"decimal"` with `suppress_zeros` and `"architectural"` with
  `feet_inch_zeros`. Reserve stacking for architectural units and `fraction_scale` (0.25–1) for a
  stacked fraction.

### Label and geometry errors

- Keep prefix, suffix and text on one line without `\`, `{` or `}`. Remove `<>` from a prefix.
- Avoid blank text and `[]` alongside `<>`, which repeats the number in alternate units. A `%%`
  control sequence triggers a warning.
- Recheck at six decimals. A nonzero span must survive rounding. Keep scaled text and nonzero arrow
  sizes above zero.
- Keep every scaled size and picture coordinate under 1e100.
- Use linear angles from −360° to 360°.
- Allow room for inside arrows and centered text plus two gaps unless the text can move. See
  [A text that does not fit](#a-text-that-does-not-fit).
- Use R2018 and keep dimensions out of blocks, where CAD can hide them. Reserve `_ArchTick` and
  `_Oblique` in every case for tick geometry.

#### After rounding, count the digits

Stay under 100,000,000 and at most 15 digits **after** rounding. At precision 8,
9,999,999.9999999982 becomes `10000000.00000000`, which has 16 digits.

CAD may drop decimals at larger magnitudes or calculate the final digit differently. For example,
99,999,999.5 can appear as `99999999.50000002`.

## Handles

| Handle of                             | What keeps it stable                              |
| ------------------------------------- | ------------------------------------------------- |
| Style                                 | Style name with ASCII capitals lowercased         |
| Dimension with an ID                  | Entity `id`                                       |
| Architectural tick record and stroke  | Block name                                        |
| Picture block, lines, arrows and text | ID if present. Otherwise layout and entity index. |

Use an ID if surrounding edits might reorder entities. Handle collisions from different names or
IDs are rejected. Handles are stable across tsdraft versions.

## What a file holds

Every R2018 drawing includes the `Standard` dimension style linked to the `Standard` text style.
Without the text style, a dimension added in CAD can appear without a label.

A drawing with no custom style needs no other dimension records.

Each dimension stores its points, style, text, measured result and a block containing its picture.

The writer adds styles to the dimension style table and includes tick blocks when needed.

### Why the picture travels with the file

CAD displays the stored picture when you open the file or attach it as an xref or block insert.
Readers that only draw picture blocks see the dimension too.

The picture uses the dimension's layer and color. It contains these parts.

- Extension lines, one or more dimension line segments and any leader
- Filled triangles or `_ArchTick` or `_Oblique` inserts
- Paragraph text, with a single value such as `<>\XWINDOW HEAD HT.` for a label with words below

When you change points or the style, CAD rebuilds the picture.

Without a picture, CAD may delay drawing until the first layout view or plot. Inserted drawings,
xrefs and readers that rely entirely on blocks can show no dimension.

## What is not drawn yet

| Kind       | Unsupported behavior                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------- |
| Ordinate   | Rotated coordinate system                                                                       |
| Arc length | Partial arc, leader or inside placement on a sweep under 90°                                    |
| Angular    | Definition by two lines, horizontal text or manually positioned text                            |
| Radial     | Center marks or level text placed along the line                                                |
| Formatting | Tolerances, alternate units and formats beyond decimal or feet and inches                       |
| Fit        | Moving arrows first and other fit modes. Words below a manually placed linear or aligned label. |

**Association.** The code supplies defining points. A dimension updates when those points change
in CAD. It does not follow a separate entity that moves.
