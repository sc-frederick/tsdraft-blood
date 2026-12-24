# Layouts

Draw the plan once in model space. Add a layout for each printed sheet and use
[viewports](#a-viewport) to show the model at scale. Each R2018 layout becomes a tab and plots as
one page.

Here the lot measures 100 × 140 ft. Sheet C-101 shows it on ARCH D at 1 inch to 10 ft. The
half-inch margin belongs to the paper.

```blood
pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing(units: "ft")
    d.on("C-PROP", color: 2, lineweight: 0.5) { d => d.rect((0.0, 0.0), 100.0, 140.0) }
    d.layer("G-ANNO-NPLT", color: 8, plot: .Some(false))

    d.layout("C-101", paper: "ARCH D") { d, sheet =>
        // On the sheet, lengths are inches of paper from its lower-left corner.
        d.rect((0.5, 0.5), sheet.width - 1.0, sheet.height - 1.0, lineweight: 0.7)
        d.text((1.0, 1.0), "SITE PLAN", height: 0.25)
        // The model at 1" = 10', in a viewport whose border does not plot.
        d.on("G-ANNO-NPLT") { d =>
            d.viewport((1.0, 2.0), 26.0, 21.0, center: (50.0, 70.0), ratio: 120.0, id: "plan")
        }
    }
    d
}
```

## A layout

With `d.layout(name, paper: ...) { d, sheet => ... }`, everything drawn between the braces goes on
the sheet. The current layer starts at `"0"`. Change it with `d.on(...)`.

1. Add each layout once, in tab order. The leading CAD app opens on the first one. You can add any
   number of layouts.
2. Keep layout calls outside blocks and other layouts. Define blocks before a layout and insert them
   inside it.
3. Position content using `sheet.name`, `sheet.paper`, `sheet.units`, `sheet.width` and
   `sheet.height`.
4. Make a view title or a callout go to another sheet in the PDF with `d.link()`. See
   [Links between sheets](plotting.md#links-between-sheets).

### Use a drawing standard

`d.layout(name) { d, sheet => ... }` takes paper and plot style from the standard's
`"defaultSheetFormat"`. `sheet_format: "..."` names another format.

`sheet.drawing_area` and `d.zone(name)` say where to draw, and `d.title_block()` places the title
block. See [Title blocks](title-blocks.md#the-title-block-of-a-standard).

Under a standard, names must also pass the leading CAD app's `AUDIT` comparison. For example,
`STRAßE` and `STRASSE` conflict even though the app can keep both tabs.

### Paper

Choose `paper` from this list. The leading CAD app's `DWG To PDF.pc3` plotter offers these sizes as
full bleed, with no reserved margin.

Use the name as shown for landscape or append ` portrait` for an upright sheet.
For example, `"Tabloid"` is 17 × 11 inches and `"Tabloid portrait"` is 11 × 17 inches.
`"A4 portrait"` is 210 × 297 mm.

| Paper     | Also accepted       | Landscape width × height |
| --------- | ------------------- | ------------------------ |
| `ANSI A`  | `Letter`            | 11 × 8.5 in              |
| `ANSI B`  | `Tabloid`, `Ledger` | 17 × 11 in               |
| `ANSI C`  |                     | 22 × 17 in               |
| `ANSI D`  |                     | 34 × 22 in               |
| `ANSI E`  |                     | 44 × 34 in               |
| `ANSI F`  |                     | 40 × 28 in               |
| `ARCH A`  |                     | 12 × 9 in                |
| `ARCH B`  |                     | 18 × 12 in               |
| `ARCH C`  |                     | 24 × 18 in               |
| `ARCH D`  |                     | 36 × 24 in               |
| `ARCH E`  |                     | 48 × 36 in               |
| `ARCH E1` |                     | 42 × 30 in               |
| `ISO A0`  | `A0`                | 1189 × 841 mm            |
| `ISO A1`  | `A1`                | 841 × 594 mm             |
| `ISO A2`  | `A2`                | 594 × 420 mm             |
| `ISO A3`  | `A3`                | 420 × 297 mm             |
| `ISO A4`  | `A4`                | 297 × 210 mm             |
| `ISO A5`  | `A5`                | 210 × 148 mm             |

Measure from `(0.0, 0.0)` at the lower left in `sheet.units`, inches for ARCH and ANSI or
millimetres for ISO, regardless of model units.

For a drawing that uses both, choose
a margin with `let margin = if sheet.units == "mm" { 12.0 } else { 0.5 }`.

**Printing to scale.** Choose the matching paper in the printer dialog and print the PDF
at actual size (100%). Fitting to the printable area changes the scale. Keep the border
and notes inside the printer's margins even though the PDF goes to the edge.

**Reading a sheet.** DXF and DWG store the plotter's medium and rotation. A preview of a
file written with `"Letter portrait"` therefore reports `"ANSI A portrait"`.

For ARCH E, ARCH E1, ANSI E, ANSI F and ISO A0 the plotter has only an upright medium.
Landscape uses a quarter turn and portrait uses none.

Page setups need exact plotter names such as `ARCH_full_bleed_D_(36.00_x_24.00_Inches)`, which is
why the list is fixed. For an unknown name the leading CAD app uses matching dimensions if
available. Otherwise it plots nothing.

### Print one drawing on ARCH D, Tabloid and A4

Save this as `bench.blood`. Draw a 96 × 36 inch workbench once. Each viewport centers on
the same point in model inches, while its margin uses the units of its sheet.

```blood
pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing(units: "in")
    d.rect((0.0, 0.0), 96.0, 36.0)
    d.layer("VIEWPORTS", color: 8, plot: .Some(false))

    let sizes: Vec<(str, f64)> = [("ARCH D", 4.0), ("Tabloid", 8.0), ("A4", 12.0)]
    for (paper, ratio) in sizes {
        d.layout(paper, paper: paper.clone()) { d, sheet =>
            let margin = if sheet.units == "mm" { 12.0 } else { 0.5 }
            let width = sheet.width - 2.0 * margin
            let height = sheet.height - 2.0 * margin
            d.on("VIEWPORTS") { d =>
                d.viewport((margin, margin), width, height, center: (48.0, 18.0), ratio: ratio)
            }
            d.text((margin, margin), "WORKBENCH  1:$ratio", height: margin / 3.0)
        }
    }
    d
}
```

Run `tsdraft render bench.blood --pdf`. Open `out/bench.pdf` for the three-page set
or print the individual PDFs beside it on the matching printers.

At **Actual size**, the long edge measures 24 inches on ARCH D, 12 inches on Tabloid
and 203.2 mm on A4. Measure that edge to check the printer scaling.

### The page setup

Only the paper and plot style table vary between layouts.

| Setting          | Value                                        |
| ---------------- | -------------------------------------------- |
| Plotter          | `DWG To PDF.pc3`                             |
| What to plot     | The layout                                   |
| Scale            | 1:1                                          |
| Plot style table | The one you choose                           |
| Lineweights      | Plotted, each line as wide as its lineweight |
| Orientation      | Landscape or portrait, set by `paper`        |

`plot_style` is one of the color-dependent tables the leading CAD app installs. Each plots a line as
wide as its lineweight, apart from `DWF Virtual Pens.ctb`:

| Table                  | Colors                                                           |
| ---------------------- | ---------------------------------------------------------------- |
| `monochrome.ctb`       | Every color in black. The default                                |
| `acad.ctb`             | Each color in its own, and 7 in black                            |
| `Grayscale.ctb`        | Each color in a gray of its own, and 7 in black                  |
| `DWF Virtual Pens.ctb` | Each color in the color of its pen, and every line 0.254 mm wide |

Pictures use the selected table's colors and widths. Under `DWF Virtual Pens.ctb`, all pens and
viewport borders plot at 0.254 mm.

Pen colors in that table can differ from the index. For example, 9 plots as `#c0c0c0` and 12 as
`#a50000`.

If the table is missing in the leading CAD app, it plots each pen in its own color.

### Names

Choose a unique tab name from 1 to 255 characters. The `LAYOUT` command rejects longer names.

| Avoid                                                           | What the leading CAD app does                                                                                              |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Leading or trailing spaces                                      | `-PLOT` can't find the name. An empty answer selects the current layout.                                                   |
| Control characters, the backtick and `< > / \ " : ; ? * \| , =` | The naming command rejects them even if the app opens an existing file containing them.                                    |
| `Model` in any case                                             | `MODEL` can invalidate the file. With `model` the sheet can disappear. A second `Model` can prevent the file from opening. |
| Case-only differences like `Sheet` and `SHEET` or `É1` and `é1` | The app keeps one tab and `AUDIT` reports a missing dictionary entry.                                                      |

Layout lookup uses a different case table than layer lookup. It includes Ÿ but omits many letters
added since about 2008.

For example, `Ꭰ1` and `ꭰ1` stay distinct, as do `straße` and `STRASSE` and composed and decomposed
é. The [standard](#use-a-drawing-standard) adds a stricter check.

## A viewport

Call `d.viewport(corner, width, height, center: ..., ratio: ...)` inside the layout. The
viewport is locked against zooming, like a locked `MVIEW` in the leading CAD app.

| Value                       | Coordinate system                                                                            |
| --------------------------- | -------------------------------------------------------------------------------------------- |
| `corner`, `width`, `height` | Lower-left corner and size on paper                                                          |
| `center`                    | Model point at the middle of the viewport, in drawing units                                  |
| `ratio`                     | Model length divided by plotted length in matching units, as for `from_paper`                |
| `id`                        | Unique across entities and viewports                                                         |
| `frozen_layers`             | [Layers to hide in this view alone](#frozen-layers-and-a-twist), like `VPLAYER`              |
| `twist`                     | Counterclockwise degrees around the view center. Default 0. Stay within one turn either way. |

### Pick the ratio

| Printed scale | `ratio` |
| ------------- | ------- |
| 1 in = 10 ft  | `120.0` |
| 1/8 in = 1 ft | `96.0`  |
| 1:50          | `50.0`  |

At 1:50, one inch of paper shows 50 inches, or 1,270 mm, in the model.

The file stores rectangle height and visible model height. The CAD app divides the first by the
second to get the scale.

### Frozen layers and a twist

Use multiple viewports to show the same model in different ways. The
[example sheet](../examples/site-plan/site-plan.blood) pairs a plan with a smaller, rotated key plan
of the same lot.

```blood
d.on("G-ANNO-NPLT") { d =>
    d.viewport((21.0, 2.0), 6.5, 6.5, center: (50.0, 70.0), ratio: 480.0, twist: 30.0,
        frozen_layers: ["C-ANNO-TEXT", "C-ANNO-DIMS"])
}
```

#### Hide a layer in one view

List the layer in `frozen_layers` to hide it without changing the model or other viewports.

Freezing an insert's layer hides its whole block. Layer `0` inside a block follows the insert's
layer.

Use a defined layer or a declared xref layer. For example, `frozen_layers: ["BASE|WALL"]` hides the
`WALL` layer of `BASE` and keeps the host's `WALL`. Names follow layer case rules and duplicates
count once.

The builder checks the xref and layer spelling. If the layer is missing from the
referenced file, the freeze hides nothing.

The host records the layer with color 7 and linetype Continuous. It sets `VISRETAIN` to 1 to
preserve the freeze.

Thawed CAD views may use these defaults. A supplied preview uses the referenced layer's own
properties.

#### Rotate the plan

At `twist: 30`, an eastbound line rises 30° on the sheet. Model text turns with it. Rotate a
paper-space north arrow by the same angle to keep it true.

The file stores the center after the twist in view coordinates to six decimals.

### One plan on two sheets

In a drawing in feet under the built-in standard, both sheets can show the same plan:

```blood
let plan = d.view("plan", scale: "1-8in-1ft")
// Drawn once: the tag at the match line shows on both sheets.
d.on("C-ANNO-TEXT") { d => d.text((1104.0, 40.0), "F-2", role: "label", view: plan) }
d.layout("S-101A") { d, _ =>
    d.on("G-ANNO-NPLT") { d => d.viewport((2.0, 2.0), 26.0, 20.0, view: plan, center: (1004.0, 60.0)) }
}
d.layout("S-101B") { d, _ =>
    d.on("G-ANNO-NPLT") { d =>
        d.viewport((2.0, 2.0), 26.0, 20.0, view: plan, id: "plan-b", center: (1208.0, 60.0))
    }
}
```

If both viewports end at the match line, you're done. In an overlap, an annotation meant for one
viewport can appear in both.

1. Put that annotation on its own layer.
2. Freeze the layer in the other viewport.

An enlarged plan beside the whole plan still needs two views because the scales differ.

### The border

A viewport goes on the current layer. The layer controls the border without changing the view
itself.

| The viewport's layer | The border  | The view |
| -------------------- | ----------- | -------- |
| On, thawed, plots    | Plotted     | Plotted  |
| Off                  | Not plotted | Plotted  |
| Frozen               | Not plotted | Plotted  |
| Set not to plot      | Not plotted | Plotted  |

Offices typically hide the border by putting the viewport on a nonplotting layer. The builder
provides none by default, so create one as in the example above.

The leading CAD app plots a visible border as its thinnest line, regardless of the layer's
lineweight.

### Linetypes on a sheet

Judge dashes on the **layout**. The pattern and `linetype_scale` set a paper length independent of
viewport scale. `DASHED` at 0.5 prints a 1/4 in dash at both 1 in = 10 ft and 1 in = 20 ft.

On the model tab and in its picture, that dash measures 1/4 of a drawing unit. On a
100 ft plan, quarter-foot dashes may appear solid.

#### How the pattern fits

| Geometry                    | Fit                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------ |
| Line, polyline side or arc  | Use as many complete patterns as fit. Each end gets half the first dash plus half the remainder. |
| Circle                      | Round to the nearest whole repeat count, scale evenly and start with a dash at angle 0.          |
| Shorter than one repeat     | Solid                                                                                            |
| Pattern starting with a dot | Put a dot at both ends. Split the spare length between the gaps next to the end dots.            |
| Inside a block              | Same dash length except for an [unevenly scaled circle or mirrored arc](blocks.md#the-preview).  |

With `DASHED` at 0.5, each repeat has a 1/4 in dash and 1/8 in gap.

- A 9½ in line fits 25 repeats with 1/8 in left. Its end dashes measure 3/16 in.
- A 4 in diameter circle fits about 33.5 repeats, so it gets 34 slightly shorter ones.

#### Keep pipe labels and symbols on the line

1. Define the firm's linetypes with [`d.linetype()`](../blood/builder.md). A linetype's `marks`
   repeat its letters so they move with the pipe.
2. Set `linetype_generation: true` to continue the pattern past polyline vertices. Short segments
   between bends can then carry letters.
3. For shapes such as fence circles or insulation loops, copy the shape file beside the drawing.
   Missing shapes leave gaps and trigger `linetype-shape`.

## What is drawn on a sheet

Sheets use the same options and rules as model space for lines, circles, arcs, polylines, text,
block inserts and xref inserts.

| Where to draw | What to put there                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------- |
| Sheet         | Border, title block, notes, legends, each view's title and its graphic scale                      |
| Model space   | Dimensions and labels you read in the plan. Size them with `from_paper` for the viewport's ratio. |

Define a symbol once as a block. Insert it in model space at the plan's scale and in the sheet
legend at its plotted size.

Sheet inserts carry attributes. For a title block, insert a block with attribute definitions. [Title
blocks](title-blocks.md) also shows how to place a firm's border under the sheet as an xref.

Keep the border inside the paper. The leading CAD app clips half the width of lines along the left,
bottom and right edges. It omits lines along the top edge.

An `id` is unique in the whole drawing: model space, every block and every layout share one set of
ids.

## The preview

`tsdraft render` draws each sheet as it plots, and the model alone.

The white sheet uses paper units. Lineweights and dashes keep their plotted sizes through each
viewport. The selected plot table sets colors and widths, including black for indexed colors under
`monochrome.ctb` and 0.254 mm lines under `DWF Virtual Pens.ctb`.

Each `data-viewport` group uses the viewport index. Its contents are scaled, twisted, filtered for
frozen layers and clipped to the intersection of the viewport, paper and picture.

| Preview detail           | Meaning                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------- |
| Hidden first rectangle   | Visible part of the viewport, used for positioning                                                |
| Empty group with no clip | No visible area or nothing to draw in it                                                          |
| Only a border            | Check for viewport errors                                                                         |
| Missing border           | Check that its layer is on, thawed and set to plot. `--draw-no-plot` includes nonplotting layers. |

A plotted border uses the thinnest printable line except under `DWF Virtual Pens.ctb`, where it is
0.254 mm.

## What is reported

A warning says when a viewport extends past the paper or shows none of the model. Another names
a broken [link](plotting.md#links-between-sheets). For a rotated view,
it checks whether any model geometry reaches into the rotated rectangle.

| Viewport setting       | Error condition                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------- |
| Ratio, width or height | Zero or less                                                                          |
| Twist                  | One full turn or more in either direction. DXF stores degrees and DWG stores radians. |
| Frozen layer           | The drawing has no such layer.                                                        |

## Handles

A layout's five handles come from its name, with A–Z lowercased. They are the layout's, its block
record's, both DXF block boundaries' and that of the viewport for the whole sheet. These handles survive changes elsewhere in the
drawing.

A viewport or sheet entity with an ID has its
[ID's handle](format.md#an-id-gives-a-handle).

## What a file holds

A drawing with sheets includes a layout dictionary and model tab. Each sheet gets its own page
setup and block. The block starts with a viewport for the whole sheet.

The leading CAD app discards a file missing its model tab or containing another viewport before
the whole-sheet viewport. `$TILEMODE` is 0, so the drawing opens on its first layout.

With no layouts, the writer keeps the original file structure. The leading CAD app supplies its
usual two empty layouts.
