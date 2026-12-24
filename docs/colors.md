# Colors

Leave `color` unset to follow the layer. To keep a sidewalk gray on a monochrome sheet, give it a
true color such as `rgb: (128, 128, 128)`. An indexed gray would plot black.

```blood
let d = create_drawing(units: "ft")
d.on("C-PAVE", color: 7) { d =>
    d.line((0.0, 0.0), (100.0, 0.0))
    // The existing sidewalk, gray among the black.
    d.line((0.0, -5.0), (100.0, -5.0), rgb: (128, 128, 128))
}
```

## Choose a color

| Option                    | Result                                                        |
| ------------------------- | ------------------------------------------------------------- |
| `color: BY_LAYER`         | Follows the layer. This default is omitted from the drawing.  |
| `color: 1` to `255`       | CAD color index. Index 7 is black on paper.                   |
| `color: BY_BLOCK`         | Follows the insert that places the block.                     |
| `rgb: (red, green, blue)` | True color. Use whole numbers from 0 to 255 for each channel. |

Use R2018 for overrides. The builder allows only `BY_LAYER` in R12. For opacity, see
[Transparency](transparency.md).

Keep a palette as constants at the top of the file.

```blood
const existing: (i64, i64, i64) = (128, 128, 128)
const proposed: (i64, i64, i64) = (0, 0, 255)

fn curbs(mut d: DrawingBuilder) {
    d.line((0.0, 0.0), (100.0, 0.0), rgb: existing)
    d.line((0.0, 5.0), (100.0, 5.0), rgb: proposed)
}
```

### Which parts change

- A dimension or leader uses the color for all parts, including text and arrowheads.
- A wipeout applies it to the frame. The mask stays paper-colored.
- For a table, set colors in the style or cells. A table itself takes no color. All other entities
  accept one.

## How a color plots

The plot style controls indexed colors. A true color keeps its RGB value under all three styles in
the leading CAD app.

| Plot style       | Indexed colors           | `rgb: (128, 128, 128)` |
| ---------------- | ------------------------ | ---------------------- |
| `monochrome.ctb` | Black, including index 8 | Gray                   |
| `Grayscale.ctb`  | A gray for each index    | Gray                   |
| `acad.ctb`       | Each index's own color   | Gray                   |

## ByBlock

Give the circle in `VALVE` the color `BY_BLOCK`. The first insert below takes its layer's blue. The
second sets its own red.

```blood
d.block("VALVE") { d => d.circle((0.0, 0.0), 0.5, color: BY_BLOCK) }
d.on("C-WATR", color: 5) { d =>
    d.insert("VALVE", (10.0, 10.0)) // blue, its layer's color
    d.insert("VALVE", (20.0, 10.0), color: 1) // red
}
```

When inserts nest, `BY_BLOCK` follows the enclosing insert until it reaches a color or a layer.
Outside a block it resolves to index 7.

A `BY_LAYER` entity on layer `"0"` inside a block takes the insert layer's color even when the
insert has its own override.

## In a paragraph

Use uppercase `\C` for an index and lowercase `\c` for a true color encoded as a number, blue byte
first. Each code colors the characters that follow.

| Inline code                         | Result                                           |
| ----------------------------------- | ------------------------------------------------ |
| `\C1;`                              | Indexed red                                      |
| `\C0;`                              | ByBlock                                          |
| `\C256;`                            | ByLayer, even if the paragraph has its own color |
| `\c255;`, `\c65280;`, `\c16711680;` | True red, green and blue, respectively           |

```blood
d.paragraph("EXISTING {\\C1;TO BE REMOVED}", at: (0.0, 0.0), height: 0.125)
```

## In the file

DXF stores an index in group 62 (0 for ByBlock). A true color adds `0xRRGGBB` in group 420 and keeps
the leading CAD app's matching index in group 62.

[Reading](reading.md) returns both the true color and its index.
