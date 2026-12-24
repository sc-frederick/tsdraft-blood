# Points

Use `point` to mark a survey shot, benchmark or control point in an R2018 drawing. Set the symbol
once in `point_style` and rotate individual points as needed.

In this example, both points have the same circled cross. The second cross turns 30°
counterclockwise.

```blood
let d = create_drawing(point_style: "cross", point_circle: true, point_size: 0.25)
d.point((10.0, 5.0))
d.point((12.0, 5.0), rotation: 30.0)
```

The DXF header stores the shared style in `$PDMODE` and `$PDSIZE`.

## The point style

Choose a `point_style`. The default is `"dot"`. Add a ring with `point_circle: true`, a box with
`point_square: true`, or both.

| Style     | Mark                                            |
| --------- | ----------------------------------------------- |
| `"dot"`   | Dot at the location                             |
| `"none"`  | No center mark. The ring or box can still show. |
| `"plus"`  | + with each arm extending by its size           |
| `"cross"` | × with each arm extending by its size           |
| `"tick"`  | Upward stroke half that long                    |

The ring and box are each as wide as that size.

### Choose how the mark scales

- **Drawing units.** `point_size: 0.25` scales with a block insert, like the block's lines.
- **View percentage.** `point_percent: 5.0`, the default, means 5% of half the view height. An
  insert still turns, mirrors or skews the mark but leaves that size unchanged.

Give one of the two.

Use the sheet height for paper space, the model view height through a viewport and the picture
height in a model-space picture.

## A point

`d.point(at, rotation: 30.0)` measures degrees counterclockwise. The builder normalizes the angle
into the range from 0 up to 360.

In the drawing's JSON the entity is `{ "kind": "point", "layer", "at", "rotation" }`. It can also
carry `linetype` and `lineweight`.

## How it plots

The printer draws a solid mark with its thinnest line regardless of entity settings. It draws the
circle first, then the square, then the center mark.

A dot is a zero-length stroke. A plain model-space dot seen through a viewport plots one device
pixel wide (1/600 in).

Extents count only the point location. A relative mark needs those extents to determine its size.

## Reading

A read gives a point its place and rotation, and keeps the header's raw `pdmode` and `pdsize`. An
unsupported mode displays a dot. A size of 0 means 5 percent.

## Checks

If the builder refuses a point or style, check these values.

- Use R2018. R12 supports neither points nor point styles here.
- Choose one of the five styles.
- Use a positive size or percent below 1e100 that stays above zero when written.
- Supply finite coordinates and a normalized rotation from 0 up to 360.
