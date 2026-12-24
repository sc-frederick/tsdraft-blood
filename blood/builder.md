## create_drawing()

Starts a drawing without a standard.

| Option | Meaning |
| --- | --- |
| `units` | `"in"`, the default, `"ft"`, `"mm"`, `"cm"` or `"m"`. |
| `dxf` | The DXF version it is checked against and written as: `"R2018"`, the default, or `"R12"`. |
| `linetype_scale` | Multiplies every linetype's pattern. Defaults to 1.0. |
| `point_style` | The figure every point plots as. Defaults to a dot. With it come `point_circle` and `point_square`, true to draw either around the figure, and its size as `point_size` in drawing units or, in its place, `point_percent` of the screen. R2018 only. |
| `image_frame` | False for no frame around the drawing's images. Defaults to true. |
| `wipeout_frame` | False for no frame around its wipeouts. Defaults to true. |
| `underlay_frame` | `"on"`, the default, `"screen"` for frames that show in CAD and don't plot, or `"off"`. |

## ModelStandard.drawing()

Starts a drawing to a standard, which gives its layers, pens, styles, scales and sheets.

```blood
pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let standard = ModelStandard.named("tsdraft/standard.json")?
    let d = standard.drawing(units: "ft", fields: [("project", "OAK STREET")])
    let plan = d.view("plan", scale: "1in-10ft")
    d.on("C-PROP") { d => d.rect((0.0, 0.0), 100.0, 140.0) }
    d.layout("C-101") { d, _ =>
        d.on("G-ANNO-NPLT") { d => d.viewport((2.0, 2.0), 20.0, 18.0, center: (50.0, 70.0), view: plan) }
        d.title_block(title: "SITE PLAN")
    }
    d
}
```

`ModelStandard.define(json)?` takes a standard of your own as JSON.

| Option | Meaning |
| --- | --- |
| `units` | As `create_drawing` takes it. |
| `discipline` | The discipline of a model drawing, or of a sheet under `sheetFiles` `"sheet-per-file"`. An entry of the standard with `byDiscipline` takes that discipline's fields. |
| `fields` | What the drawing's sheets share in their title blocks, as `(name, value)`: what a field fills, such as `project`, or its tag. `title_block()` gives a sheet's own. Under `sheetFiles` `"one-drawing"` a sheet's number is its layout's name, and `fields` gives none. |
| `point_style` | With `point_circle`, `point_square`, `point_size` and `point_percent`, as `create_drawing` takes them. |
| `image_frame` | With `wipeout_frame` and `underlay_frame`, as `create_drawing` takes them. |

## Options of every entity

`line`, `polyline`, `rect`, `cloud`, `donut`, `circle`, `arc`, `ellipse`, `spline`, `control_spline`, `point`,
`text`, `paragraph`, `hatch`, `wipeout`, `image` and `underlay` take these after their own.
Dimensions, leaders and inserts take `id`, `color`, `rgb`, `transparency` and `view`.

| Option | Meaning |
| --- | --- |
| `id` | A name that stays the same when the code around it changes: 1 to 64 letters, digits, `.`, `-` and `_`. No two entities share one, whatever its case. |
| `color` | 1 to 255 in CAD's color index, or `BY_BLOCK`. Defaults to `BY_LAYER`. R2018 only. |
| `rgb` | A true color in its place, such as `(128, 0, 0)`. R2018 only. |
| `transparency` | A percent from 0 to 90, or `BY_BLOCK`. Defaults to `BY_LAYER`. R2018 only. |
| `linetype` | A linetype's name, such as `"DASHED"`. Defaults to `"ByLayer"`. R2018 only. |
| `lineweight` | In millimeters, `LINEWEIGHT_DEFAULT` or `LINEWEIGHT_BY_BLOCK`. Defaults to the layer's. Without a standard, R2018 only. |
| `pen` | With a standard, a pen of it in place of a lineweight. |
| `linetype_scale` | Multiplies its linetype's pattern. Defaults to 1.0. R2018 only. |
| `view` | With a standard, the view it belongs to, which `view()` returns. Leave it out for geometry that views share. It scales no linework. |

## d.linetype(name, pattern)

Defines a linetype. In `pattern` a dash is a positive length, a gap a negative one and a dot 0.
An empty list is a solid line. `dashed` and `DASHED` are one linetype, as in CAD, and
keep the first spelling. `"DASHED"`, `"HIDDEN"`, `"CENTER"`, `"PHANTOM"`, `"DOT"` and `"DASHDOT"` need no
definition. A drawing to a standard defines none.

```blood
d.linetype("FENCE", [0.5, -0.25, 0.0, -0.25], description: "Fence line")
d.linetype("GAS", [0.5, -0.2], marks: [linetype_text("GAS", after: 1.0, height: 0.1, offset: (-0.1, -0.05))])
```

| Option | Meaning |
| --- | --- |
| `description` | Shown beside the name in CAD. |
| `marks` | Texts and shapes in the pattern, from `linetype_text(text, after:, height:)` and `linetype_shape(file, after:, scale:)`. Each follows the length of the pattern at index `after`, from 0. |

## d.known_linetype(name)

Defines `DASHED`, `HIDDEN`, `CENTER`, `PHANTOM`, `DOT` or `DASHDOT` ahead of its first use, for a drawing that lists its
linetypes in an order of its own. A layer or an entity that names one defines it too.

## d.linetypes(file)

Adds the linetypes in the text of a `.lin` file.

```blood
d.linetypes("*GAS,Gas ----GAS----\nA,.5,-.2,[\"GAS\",STANDARD,S=.1,X=-0.1,Y=-.05],-.25\n")
d.layer("C-GAS", linetype: "GAS")
```

| Option | Meaning |
| --- | --- |
| `shx` | The compiled shape files it takes shapes from, each a name and its bytes. A shape by its name needs its file. |

## d.patterns(file)

Adds the hatch patterns in the text of a pattern file. tsdraft has none of its own, so paste the
firm's in a `const`. A pattern replaces one of the same name. Nothing is added when one is refused.

```blood
d.patterns("*CONC, Concrete\n45, 0,0, 0,0.25\n")
d.hatch([(0.0, 0.0), (8.0, 0.0), (8.0, 2.0)], pattern: "CONC", scale: 0.5)
```

## d.pattern(name, lines)

Adds one hatch pattern from its lines.

```blood
d.pattern("BRICK", [pattern_line(0.0, (0.0, 2.25)), pattern_line(90.0, (2.25, 4.0), dashes: [2.25, -2.25])])
```

| Option | Meaning |
| --- | --- |
| `description` | Shown beside the name in CAD. |

`pattern_line(angle, offset)` is a family of lines, each `offset` from the last, along and across it. Its options are
`base`, a point the first passes through, and `dashes`, as a linetype's pattern.

## d.text_style(name, font)

Defines a text style. `font` is an SHX font by its file name, such as `"romans.shx"`, or a TrueType font by
its typeface, such as `"Arial"`. `"Standard"` is in every drawing, with `txt.shx`. A drawing
to a standard defines none: its texts name roles.

| Option | Meaning |
| --- | --- |
| `width_factor` | How wide a character is drawn, as a share of the font's own, from 0.01 to 100.0. Defaults to 1.0. |
| `oblique_angle` | The slant of a character in degrees to the right, from -85.0 to 85.0. Defaults to 0.0. |

## d.layer(name)

Defines a layer, or changes one. `wall` and `WALL` are one layer, as in CAD, and keep the first
spelling. To a standard, `name` is a layer of the standard, and only `off`, `frozen` and `locked`
can be given.

A later call changes only what it gives, so `d.layer("SURVEY", color: 4)` leaves a layer that is off as it is.

`off`, `frozen`, `locked` and `plot` take `.Some(true)` or `.Some(false)`. To hide a layer and show it again:

```blood
d.layer("SURVEY", color: 3, off: .Some(true))
d.layer("SURVEY", off: .Some(false))
```

A plain `off: false` is a compile error, `type_mismatch`. Blood can't tell a plain `false` from an option that was
left out.

| Option | Meaning |
| --- | --- |
| `color` | 1 to 255 in CAD's color index. |
| `linetype` | Defaults to `"Continuous"`. R2018 only. |
| `lineweight` | In millimeters. Defaults to `LINEWEIGHT_DEFAULT`, which is 0.25 mm. R2018 only. |
| `off` | `.Some(true)` hides the layer and `.Some(false)` shows it again. R2018 only. |
| `frozen` | Hides it and leaves it out of regeneration. Layer `0` can't be. R2018 only. |
| `locked` | Keeps its entities from being edited in CAD. R2018 only. |
| `plot` | `.Some(false)` for a layer that doesn't plot. R2018 only. |

## d.on(name) { d => ... }

Draws on a layer and goes back to the one before. It defines a layer the drawing doesn't have, and takes
the options of `layer()`.

```blood
d.on("A-WALL", color: 1, lineweight: 0.5) { d =>
    d.line((0.0, 0.0), (12.0, 0.0))
    d.on("A-DOOR", color: 3) { d => d.line((2.0, 0.0), (5.0, 0.0)) }
}
```

## d.use_layer(name)

Draws on a layer from here on. It takes the options of `layer()`.

## d.view(id)

Declares a view of the model at a scale of the standard, and returns it. Viewports show it, and annotation in
model space names it so that it plots at its size. `plan.paper(0.125)` is that length on paper in drawing
units, and `d.scale_label(plan)` is its scale as a title writes it. With a standard only.

| Option | Meaning |
| --- | --- |
| `scale` | **Required.** A scale of the standard by its id, such as `"1in-10ft"`. |

## d.scale_label(view)

The scale of a view as its standard writes it, such as `1" = 10'-0"`.

## d.text_role(role)

A text role of the standard, to lay text out by: `role.height`, `role.length("TEXT")` on paper, and
`role.baselines(text, width)`.

## d.line(from, to)

A line between two points. It also takes the [options of every entity](#options-of-every-entity).

## d.polyline(points)

Straight and curved sides through the points. Also takes the options of every entity.

```blood
d.polyline([(0.0, 0.0), (6.0, 0.0), (6.0, 4.0)], radius: 1.5, width: 0.625)
d.polyline([(0.0, 8.0), (4.0, 8.0), (4.0, 10.0)], closed: true, bulges: [0.0, 1.0, 0.0])
```

| Option | Meaning |
| --- | --- |
| `closed` | True to run back to the first point. |
| `bulges` | One for each side: 0.0 for a straight one, and for an arc the tangent of a quarter of the angle it turns through, above 0 when counterclockwise. `bulge_through(from, through, to)?` gives the bulge of the arc through a third point. R2018 only. |
| `width` | How wide every side is drawn. |
| `widths` | A `(start, end)` width for each side. R2018 only. |
| `radius` | Rounds every corner with an arc, as a bar's bend is drawn. With `width`, and not `bulges` or `widths`. R2018 only. |
| `linetype_generation` | True to run the linetype's pattern on past each vertex. R2018 only. |

## d.rect(corner, across, up)

A closed rectangle from its lower left corner. Also takes the options of every entity.

| Option | Meaning |
| --- | --- |
| `radius` | Rounds the corners, up to half the shorter side. R2018 only. |
| `width` | How wide its sides are drawn. |
| `linetype_generation` | As `polyline` takes it. |

## d.cloud(outline)

A revision cloud along a closed outline. It is one polyline of arcs that bulge out, so it crosses nothing
inside. An arc that would reach across a narrow notch is refused. Also takes the options of
every entity. R2018 only.

| Option | Meaning |
| --- | --- |
| `arc` | **Required.** About how far apart the ends of an arc are. A side holds the whole number of arcs nearest its length over this, and at least one. |
| `width` | How wide it is drawn. |
| `linetype_generation` | As `polyline` takes it. |

## d.donut(center, outside)

A filled ring `outside` across. Also takes the options of every entity. R2018 only.

| Option | Meaning |
| --- | --- |
| `inside` | The diameter of its hole. Defaults to 0.0, a filled dot. |

## d.circle(center, radius)

A circle. It takes the options of every entity.

## d.arc(center, radius, start_angle, end_angle)

An arc counterclockwise from `start_angle` to `end_angle`, in degrees. It takes the options of every
entity. An arc within 0.000001 degrees of a full turn is refused: draw a circle.

## d.ellipse(center, major_axis, ratio)

An ellipse. `major_axis` runs from the center to one end of the longer axis, and `ratio` is the shorter over
the longer, above 0.0 and at most 1.0. Also takes the options of every entity. R2018 only.

```blood
d.ellipse((10.0, 5.0), (4.0, 0.0), 0.5)
d.ellipse((10.0, 5.0), (0.0, 3.0), 0.6, start_parameter: 0.0, end_parameter: 180.0)
```

| Option | Meaning |
| --- | --- |
| `start_parameter` | Where an arc of it starts, in degrees counterclockwise from the end of the major axis. It is the point's angle only at multiples of 90. Give both or neither. |
| `end_parameter` | Where the arc ends. |

## d.spline(points)

The cubic curve CAD's `SPLINE` fits through the points. Also takes the options of every entity. R2018 only.

```blood
d.spline([(0.0, 0.0), (10.0, 4.0), (20.0, 2.0)], start_tangent: (0.0, 1.0))
```

| Option | Meaning |
| --- | --- |
| `start_tangent` | The direction it leaves the first point in. Worked out from the points when left out. |
| `end_tangent` | The direction it arrives at the last point in. |
| `closed` | True to run back to the first point, smooth through it. |

## d.control_spline(points)

A B-spline by its control points. Also takes the options of every entity. R2018 only.

```blood
d.control_spline([(0.0, 0.0), (0.0, 5.0), (5.0, 5.0)], degree: 2.0, weights: [1.0, 0.7071, 1.0])
```

| Option | Meaning |
| --- | --- |
| `degree` | 1.0 to 11.0. Defaults to 3.0. |
| `knots` | As many as the control points and the degree together, and one more, none below the one before. Defaults to clamped uniform knots. |
| `weights` | One above 0 for each control point, for a rational spline. |
| `closed` | True for a periodic spline, smooth where it joins. |

## d.point(at)

A point, which plots as the figure `create_drawing`'s `point_style` gives. Also takes the options of
every entity. R2018 only.

```blood
let d = create_drawing(point_style: "cross", point_circle: true, point_size: 0.25)
d.point((12.0, 5.0), rotation: 30.0)
```

| Option | Meaning |
| --- | --- |
| `rotation` | How far the figure is turned, in degrees counterclockwise. |

## d.hatch(outline)

Fills an outline: solid, with a pattern's lines, or with a gradient. `hatch_loops([outline(...), ...])` takes
several outlines and fills what is inside an odd number of them, so one inside another is a
hole. A pattern that would draw more than 1,000,000 lines is refused. Also takes the options of
every entity. R2018 only.

```blood
d.hatch([(0.0, 1.0), (8.0, 1.0), (8.0, 3.0), (0.0, 3.0)], spacing: 0.125, angle: 45.0)
d.hatch([(0.0, 4.0), (8.0, 4.0), (8.0, 6.0)], gradient: "linear", rgb1: (30, 120, 200), rgb2: (255, 255, 255))
d.hatch_loops([
    outline([(0.0, 7.0), (8.0, 7.0), (8.0, 9.0), (0.0, 9.0)]),
    outline([(3.0, 7.5), (5.0, 7.5), (5.0, 8.5), (3.0, 8.5)]),
])
```

| Option | Meaning |
| --- | --- |
| `bulges` | Makes sides of the outline arcs, as a polyline's do. `outline(points, bulges: [...])` does for one of several. |
| `pattern` | A pattern that `patterns()` or `pattern()` added, by its name. |
| `scale` | The scale of a `pattern`. Defaults to 1.0. |
| `spacing` | In place of a pattern, lines this far apart. |
| `crossed` | True to cross them with as many square to them. |
| `angle` | Turns the pattern, the lines or the gradient, in degrees. |
| `origin` | A point the pattern or the lines start from. A gradient has none. |
| `gradient` | A gradient's kind: `"linear"`, `"cylinder"`, `"inverted-cylinder"`, `"spherical"`, `"inverted-spherical"`, `"hemispherical"`, `"inverted-hemispherical"`, `"curved"` or `"inverted-curved"`. |
| `rgb1` | The gradient's first color, as `(red, green, blue)`. |
| `rgb2` | Its second color. |
| `tint` | In place of a second color, how light the first becomes, from 0.0 to 1.0. |
| `centered` | False to move the gradient toward a corner. Defaults to true. |

## d.hatch_loops(loops)

A hatch of several outlines, each from `outline(points)`. It takes the options of [`hatch`](#dhatchoutline).

## d.wipeout(points)

A polygon of the paper's color, which hides what is drawn before it. It takes the options of every
entity. R2018 only.

## d.text(at, value)

One line of text. Also takes the options of every entity.

| Option | Meaning |
| --- | --- |
| `height` | The height of its capitals. Defaults to 0.125. Not with a standard. |
| `style` | A text style of the drawing. Defaults to `"Standard"`. Not with a standard. R2018 only. |
| `role` | With a standard, the text role that gives its style and the height it plots at. In model space give `view` too. |
| `rotation` | In degrees counterclockwise. |
| `align` | Where `at` is along the line: `"left"`, the default, `"center"`, `"middle"` or `"right"`. R2018 only. |
| `valign` | Where `at` is up the line: `"baseline"`, the default, `"bottom"`, `"middle"` or `"top"`. R2018 only. |

## d.paragraph(value)

Text whose lines wrap at `width` and break at each line feed, held as CAD's multi-line text. Its value
can hold that app's inline codes, which `paragraph_underline`, `paragraph_bold`, `paragraph_stack`,
`paragraph_superscript`, `paragraph_subscript`, `paragraph_list` and `paragraph_plain` write. Also takes the options of every
entity. R2018 only.

```blood
d.paragraph("GENERAL NOTES\n1. ALL WORK SHALL COMPLY WITH ${paragraph_underline("THE CODES")}.", at: (1.0, 10.0),
    width: 4.0, height: 0.1)
```

| Option | Meaning |
| --- | --- |
| `at` | **Required.** The point of its box that `align` and `valign` name, the upper left corner by default. |
| `width` | Where its lines wrap. Without it they break only at a line feed. |
| `height` | As `text` takes it. |
| `style` | As `text` takes it. |
| `role` | As `text` takes it. |
| `rotation` | In degrees counterclockwise. |
| `align` | `"left"`, the default, `"center"` or `"right"`: where `at` is across the box, and how its lines are set. |
| `valign` | `"top"`, the default, `"middle"` or `"bottom"`. |
| `line_spacing` | Multiplies the spacing of its lines, from 0.25 to 4.0. |
| `line_spacing_style` | `"at-least"`, the default, or `"exactly"`. |
| `columns` | The height of each column its lines flow through, each `width` wide. |
| `column_count` | In place of `columns`, how many columns of one `column_height`. |
| `column_height` | Their height. Without a count, as many columns as the text takes. |
| `column_gutter` | The room between columns. |
| `mask` | True to hide what is drawn before it behind its box. |
| `mask_color` | Beside `mask: true`, its color index, or 256 for the layer's, in place of the background. |
| `mask_offset` | Beside `mask: true`, how far it reaches, from 1.0 to 5.0 times the text's height. Defaults to 1.5. |

## d.block(name) { d => ... }

Defines a block, which `insert` then places. What it draws is in the block's own coordinates, and starts on
layer `0`, which takes the layer of each insert. A block is defined once, and not inside
another. `begin_block(name)` and `end_block()` do the same for one drawn over several functions.

```blood
d.block("TREE") { d =>
    d.circle((0.0, 0.0), 1.0)
    d.attribute("TAG", (0.0, 1.2), value: "T-0", height: 0.3, align: "center")
}
d.on("V-TREE") { d => d.insert("TREE", (15.0, 72.0), scale: 5.0, attributes: [("TAG", "T-1")]) }
```

| Option | Meaning |
| --- | --- |
| `base` | The point of the block that an insert puts at its `at`. Defaults to `ORIGIN`. |

## d.begin_block(name)

Opens a block that a later `end_block()` closes. It takes the options of `block`.

## d.end_block()

Closes the block that `begin_block()` opened.

## d.attribute(tag, at)

Adds to the block being drawn a text that each insert carries with a value of its own.

| Option | Meaning |
| --- | --- |
| `value` | What an insert that doesn't set it shows. Defaults to `""`. |
| `prompt` | What CAD asks for when the block is inserted by hand. Defaults to the tag. |
| `kind` | `"text"`, the default, or `"paragraph"`. |
| `height` | As `text` takes it. |
| `style` | As `text` takes it. |
| `role` | As `text` takes it. |
| `rotation` | In degrees counterclockwise. |
| `align` | As `text` or `paragraph` takes it, by its kind. |
| `valign` | As `text` or `paragraph` takes it, by its kind. |
| `width` | For a paragraph, where its lines wrap. |
| `line_spacing` | For a paragraph, as `paragraph` takes it. |
| `line_spacing_style` | For a paragraph, as `paragraph` takes it. |

## d.insert(block, at)

Places a block or an xref on the current layer. Also takes `id`, `color`, `rgb` and `transparency`, as every
entity does.

| Option | Meaning |
| --- | --- |
| `scale` | One number for both axes. A negative one mirrors the block. Defaults to 1.0. |
| `scale_xy` | In place of `scale`, one for each axis, such as `(-1.0, 1.0)`. |
| `rotation` | In degrees counterclockwise about `at`. |
| `attributes` | `(tag, value)` for each attribute to set, once. The others keep their defaults. |
| `view` | With a standard and in model space, the view it is read in, in place of a scale. A block drawn in paper units then plots at its size. A block that holds texts with roles needs one. |

## d.xref(name, path)

References another drawing's DWG, which `insert(name, at)` then places. CAD loads the file each time it opens
this drawing. `path` is from this drawing's folder, such as `"../survey/base.dwg"`. No block or other
xref can have the name.

| Option | Meaning |
| --- | --- |
| `attach` | True for an attachment, which a drawing that references this one draws too. Defaults to an overlay. |

## d.image(path, at)

A PNG or JPEG file, by its path from this drawing's folder, with its lower left corner at `at`. Also takes the
options of every entity. R2018 only.

```blood
d.image("aerial.png", (0.0, 0.0), pixels: (4000.0, 3000.0), width: 400.0, clip: [(20.0, 20.0), (380.0, 260.0)])
```

| Option | Meaning |
| --- | --- |
| `pixels` | **Required.** The file's width and height in pixels. `file aerial.png` prints them. |
| `width` | **Required.** How wide it is, in drawing units. |
| `height` | How high it is. Defaults to the file's proportion. |
| `rotation` | In degrees counterclockwise. |
| `clip` | Two opposite corners of a rectangle, or the points of a polygon, in the drawing's coordinates. What is outside is hidden. |
| `invert_clip` | True to hide what is inside instead. |
| `transparent` | True to show what is behind a PNG's transparent pixels. |

## d.underlay(path, at)

A page of a PDF file, by its path from this drawing's folder, with its lower left corner at `at` and one drawing unit
to an inch of the page, times `scale`. Also takes the options of every entity. R2018 only.

```blood
d.underlay("arch.pdf", (0.0, 0.0), page: "2", page_size: (36.0, 24.0), scale: 48.0)
```

| Option | Meaning |
| --- | --- |
| `page_size` | **Required.** The page's width and height in inches. `pdfinfo arch.pdf` prints them in points, 72 to an inch. |
| `page` | The page's number from 1, as text. Defaults to `"1"`. |
| `scale` | Drawing units to an inch of the page. Defaults to 1.0. |
| `rotation` | In degrees counterclockwise. |
| `clip` | As `image` takes it. |
| `invert_clip` | As `image` takes it. |
| `fade` | How far its colors are mixed toward white, from 0.0 to 80.0. |
| `contrast` | How far its lightness keeps from a middle gray, from 20.0 to 100.0, the default. |
| `monochrome` | True to plot it in grays. |
| `on` | False to show its frame alone. |

## d.dimension_style(name)

Defines a dimension style, once. The sizes are what a dimension plots at, and `scale` multiplies each: for
dimensions in model space that a viewport shows at 1:120, `scale: from_paper(1.0, "in", 120.0, "ft")?`. A
drawing to a standard defines none: its dimensions name the standard's.

```blood
d.dimension_style("PLAN", text_height: 0.1, arrow_size: 0.1, extension_offset: 0.06, extension_beyond: 0.1,
    text_gap: 0.05, precision: 4, units: "architectural", arrowhead: "architectural-tick", scale: 48.0)
```

| Option | Meaning |
| --- | --- |
| `text_height` | **Required.** The height of the text. |
| `arrow_size` | **Required.** The length of an arrowhead, or 0.0 for none. |
| `extension_offset` | **Required.** How far from its point an extension line starts. |
| `extension_beyond` | **Required.** How far it runs past the dimension line. |
| `text_gap` | **Required.** The gap between the dimension line and its text. |
| `precision` | **Required.** 0 to 8: the decimals of a decimal measurement, or in architectural units the least fraction of an inch as a power of 2, so 4 is 1/16". |
| `text_style` | A text style of the drawing. Defaults to `"Standard"`. |
| `arrowhead` | Defaults to `"closed-filled"`. [Dimensions](../docs/dimensions.md) lists them. |
| `scale` | Multiplies every size. Defaults to 1.0. |
| `units` | `"decimal"`, the default, or `"architectural"`, feet and inches from a length in inches. |
| `measurement_scale` | Multiplies a length before it is written, such as 12.0 for architectural units in a drawing in feet. |
| `prefix` | Written before each measurement. |
| `suffix` | Written after each, such as `"'"`. |
| `suppress_zeros` | The zeros a decimal measurement leaves out: `"leading"`, `"trailing"` or `"both"`. |
| `feet_inch_zeros` | The zeros an architectural one writes: `"inches"`, the default, as `4'-0"` and `6"`, `"feet"`, as `4'` and `0'-6"`, `"both"` or `"neither"`. |
| `fraction` | `"inline"`, the default, `"stacked"` or `"diagonal"`. |
| `fraction_scale` | A stacked fraction's height as a share of the text's, from 0.25 to 1.0. |
| `text_placement` | `"above"` the line, the default, or `"centered"` in a break of it. |
| `text_fit` | Text that doesn't fit stays `"inside"`, the default, goes `"outside"`, or goes outside on a `"leader"`. |
| `text_move` | What follows a text that is moved: `"line"`, the default, `"leader"` or `"free"`. |
| `dimension_lineweight` | Of the dimension line and arrowheads, in millimeters. |
| `extension_lineweight` | Of the extension lines, in millimeters. |
| `radial_text` | A radial dimension's text `"aligned"` along its line, the default, or `"horizontal"`. |
| `jog_angle` | A jogged radius dimension's jog, from 5.0 to 90.0 degrees. Defaults to 45.0. |
| `angle_units` | `"degrees"`, the default, `"degrees-minutes-seconds"`, `"grads"` or `"radians"`. |
| `angle_precision` | An angle's decimals, 0 to 8. In degrees, minutes and seconds, 1 and 2 add the minutes, 3 and 4 the seconds, and more their decimals. |
| `suppress_angle_zeros` | As `suppress_zeros`, for an angle. |
| `text_mask` | True to hide what is behind the text. |
| `mask_color` | Beside `text_mask: true`, the mask's color index, or 256 for the layer's. |
| `arc_symbol` | An arc length's symbol `"before"` its text, the default, `"above"` it, or `"none"`. |

## Options of every dimension

Each dimension takes these after its own, and `id`, `color`, `rgb` and `transparency` as every entity does.

| Option | Meaning |
| --- | --- |
| `style` | A dimension style of the drawing. **Required** without a standard. With one, a style of it by its id, by default its `defaultDimensionStyle`. |
| `view` | With a standard and in model space, the view it is read in. |
| `text` | A text in place of the measurement, in which `<>` stands for it: `"<> TYP"`. |
| `text_below` | Words under the dimension line. `<>` stands for the measurement where `text` holds none. |
| `scale` | Its own overall scale in place of its style's. Not with a standard. |
| `text_placement` | `"above"` or `"centered"`, in place of its style's. |

## d.linear_dimension(from, to, line)

The distance from `from` to `to` along X, Y or an angle, with its dimension line through the point `line`. Also
takes the [options of every dimension](#options-of-every-dimension).

| Option | Meaning |
| --- | --- |
| `along` | `"x"`, the default, or `"y"`. |
| `angle` | In place of `along`, a direction in degrees counterclockwise from +X. |
| `text_at` | Where to hold the text. Leave it out for automatic placement. |
| `text_move` | What follows a moved text, in place of its style's: `"line"`, `"leader"` or `"free"`. |

## d.aligned_dimension(from, to, offset)

The distance between two points, with its line `offset` to the left of the way from the first to the
second, or to the right below 0. Also takes the options of every dimension.

| Option | Meaning |
| --- | --- |
| `text_at` | Where to hold the text. |
| `text_move` | What follows a moved text. |

## d.radius_dimension(center, point)

The distance from `center` to a point of the circle, read with an R. Also takes the options of every
dimension.

| Option | Meaning |
| --- | --- |
| `text_from_center` | How far the middle of its text is from the center, along its line. Without it the text is outside the circle. |

## d.diameter_dimension(center, point)

Twice the distance from `center` to `point`, read with a diameter sign. It takes the options of
`radius_dimension`.

| Option | Meaning |
| --- | --- |
| `text_from_center` | As `radius_dimension` takes it. |

## d.jogged_radius_dimension(center, point, start, jog)

A radius whose center is far off: its line starts at `start`, jogs across at `jog` and runs on to
`point`. It takes the options of every dimension.

## d.angular_dimension(vertex, from, to, at)

The angle at `vertex` between the lines to `from` and `to`, with its arc through `at`, which picks the
angle. It takes the options of every dimension.

## d.arc_length_dimension(center, radius, start_angle, end_angle, at)

The length of an arc, as `arc` takes one, with its own arc through `at`. It takes the options of every
dimension.

## d.ordinate_dimension(feature, leader_end)

The X or Y of `feature` from an origin, on a leader to `leader_end`. Also takes the options of every dimension.

| Option | Meaning |
| --- | --- |
| `axis` | **Required.** `"x"`, with its leader along Y, or `"y"`. |
| `origin` | The point it measures from. Defaults to `ORIGIN`. |
| `text_at` | Where to hold the text. Its leader follows unless `text_move` is `"free"`. |
| `text_move` | What follows a moved text. |

## d.leader_style(name)

Defines a leader style, once. Its sizes plot as a dimension style's do. A drawing to a standard defines none.

```blood
d.leader_style("NOTES", text_height: 0.1, arrow_size: 0.12, landing: 0.12, gap: 0.05)
d.leader("EXISTING WINDOW\nTO BE REPLACED", style: "NOTES", at: (4.0, 3.0), to: (3.2, 2.4))
```

| Option | Meaning |
| --- | --- |
| `text_height` | **Required.** The height of the note's capitals. |
| `arrow_size` | **Required.** The length of an arrowhead, or 0.0 for none. |
| `landing` | **Required.** The length of the landing, or 0.0 for none. |
| `gap` | **Required.** The gap between the landing and the note. |
| `text_style` | A text style of the drawing. Defaults to `"Standard"`. |
| `arrowhead` | Defaults to `"closed-filled"`. [Leaders](../docs/leaders.md) lists them. |
| `attachment` | Where the landing meets the side of the note. Defaults to `"first-line"`. |
| `direction` | `"horizontal"`, the default, or `"vertical"`, for a landing that meets the note's top or bottom. |
| `vertical_attachment` | Where it then meets the note: `"center"`, the default, or `"line"`. |
| `frame` | True for a frame around each note. |
| `shaft` | `"straight"`, the default, or `"curved"`. |
| `block` | A block its leaders hold in place of a note. |
| `block_connection` | How a block meets the landing: `"extents"`, the default, or `"insertion"`. |
| `block_scale` | Multiplies the block's size. |
| `scale` | Multiplies every size. Defaults to 1.0. |

## d.leader(text)

A note joined by an arrow to each thing it names. A line feed in `text` starts a new line. The shafts meet at
`at`, where the landing starts. CAD holds it as one multileader. Also takes `id`, `color`, `rgb` and
`transparency`, as every entity does.

| Option | Meaning |
| --- | --- |
| `at` | **Required.** Where the shafts meet and the landing starts. |
| `to` | The tip of its one arrow. A leader needs `to`, `to_all` or `shafts`. |
| `to_all` | The tips of several. |
| `shafts` | A path for each arrow, from its tip through its bends: `[[(1.0, 1.0), (2.0, 3.0)]]`. |
| `to_far_side` | The tips of a second landing, on the note's other side. |
| `far_shafts` | Its paths, as `shafts` gives them. |
| `style` | A leader style of the drawing. **Required** without a standard. With one, a style of it, by default its `defaultLeaderStyle`. |
| `role` | With a standard, a text role for the note in place of its style's. |
| `view` | With a standard and in model space, the view it is read in. |
| `target` | The `id` of the entity that every arrow has to reach. The checks then look at that one alone. |
| `side` | The side of `at` the note is on: `"left"`, `"right"`, `"above"` or `"below"`. Defaults to the side away from the first shaft. |
| `width` | Where the note wraps. |
| `attachment` | In place of its style's. |
| `vertical_attachment` | In place of its style's. |
| `shaft` | In place of its style's. |
| `text_style` | In place of its style's. Not with a standard. |
| `text_height` | In place of its style's. Not with a standard. |
| `arrow_size` | In place of its style's. |
| `landing` | In place of its style's. |
| `gap` | In place of its style's. |
| `frame` | `"on"` or `"off"` for a frame around the note. Defaults to its style's. |
| `mask` | True to hide what is behind the note. |
| `mask_color` | Beside `mask: true`, its color index, or 256 for the layer's. |
| `mask_offset` | Beside `mask: true`, how far it reaches, in text heights. |

## d.leader_block(block)

A leader that ends in a block, such as a bubble with a number, in place of a note. Also takes `id`, `color`, `rgb`
and `transparency`, as every entity does.

```blood
d.block("BUBBLE") { d =>
    d.circle((0.0, 0.0), 0.2)
    d.attribute("NO", (0.0, 0.0), height: 0.15, align: "center", valign: "middle")
}
d.leader_style("TAGS", text_height: 0.1, arrow_size: 0.1, landing: 0.1, gap: 0.0)
d.leader_block("BUBBLE", style: "TAGS", at: (4.0, 3.0), to: (2.0, 2.0), attributes: [("NO", "3")])
```

| Option | Meaning |
| --- | --- |
| `at` | **Required.** As `leader` takes it. |
| `to` | As `leader` takes it. |
| `to_all` | As `leader` takes it. |
| `shafts` | As `leader` takes it. |
| `to_far_side` | As `leader` takes it. |
| `far_shafts` | As `leader` takes it. |
| `attributes` | `(tag, value)` for each attribute of the block to set. |
| `style` | As `leader` takes it. |
| `view` | As `leader` takes it. |
| `target` | As `leader` takes it. |
| `side` | As `leader` takes it. |
| `shaft` | In place of its style's. |
| `arrow_size` | In place of its style's. |
| `landing` | In place of its style's. |
| `gap` | In place of its style's. |

## d.table_style(name)

Defines a table style. `title`, `header` and `data` each take a `CellStyle { ... }` of `text_style`, `text_height`,
`align`, `valign`, `color`, `fill` and `lineweight`. R2018 only.

| Option | Meaning |
| --- | --- |
| `text_height` | **Required.** The height of a cell's capitals, where its kind of row gives none. |
| `text_style` | Defaults to `"Standard"`. |
| `horizontal_margin` | The room at a cell's sides. Defaults to a third of `text_height`. |
| `vertical_margin` | The room above and below its content. Defaults to the same. |
| `title` | How the title's cell looks. |
| `header` | How the header's cells look. |
| `data` | How the other cells look. |

## d.table()

A table with its upper left corner at `at`, held as CAD's own table. R2018 only.

```blood
d.table_style("SCHEDULE", text_height: 0.1, title: CellStyle { text_height: 0.15 })
d.table(style: "SCHEDULE", at: (1.0, 10.0), columns: [0.6, 1.2, 2.4], title: "DOOR SCHEDULE",
    header: ["MARK", "SIZE", "NOTES"], rows: [["D1", "3'-0\" x 7'-0\"", "SOLID CORE"]])
d.table(style: "SCHEDULE", at: (1.0, 6.0), columns: [1.0, 1.0],
    cells: [[cell("SPANS BOTH", columns: 2, align: "center"), covered()], [cell("RED", color: 1), cell("PLAIN")]])
```

| Option | Meaning |
| --- | --- |
| `style` | **Required.** A table style of the drawing. |
| `at` | **Required.** Its upper left corner. |
| `columns` | **Required.** The width of each column. |
| `rows` | Rows of text, a text for each column. |
| `cells` | Rows of cells, for more than text: `cell(text)` with `columns` and `rows` to span, `align`, `valign`, `text_height`, `color`, `fill`, `block` and `block_scale`, and `covered()` for each cell another spans. They follow `rows`. |
| `title` | The title, in one cell across every column. |
| `title_cell` | In place of `title`, a list of one `cell()`. |
| `title_height` | The least height of the title's row. |
| `header` | The header row's texts. |
| `header_cells` | In place of `header`, the header row as cells. |
| `header_height` | Its least height. |
| `row_heights` | The least height of each row, or `FIT_HEIGHT` for as tall as its cells need. |
| `rotation` | In degrees counterclockwise. |
| `id` | As every entity takes it. |

## d.measure_table()

The size `d.table` would draw a table at, without drawing it, for placing what goes below or beside it. It takes the
options of `table`, and returns `width`, `height` and `rows`, the height of each row from the top.

```blood
d.table_style("S", text_height: 0.1)
let schedule = TableOptions { style: "S", at: (1.0, 9.0), columns: [0.5, 2.0], rows: [["1", "DOOR"]] }
let size = d.measure_table(schedule)
d.table(schedule)
d.line((1.0, 8.5 - size.height), (3.5, 8.5 - size.height))
```

## d.layout(name) { d, sheet => ... }

Adds a sheet, which CAD shows as a tab and plots as one page at 1:1. What it draws is in the paper's units
from the sheet's lower left corner, and starts on layer `0`. `sheet` has `width`, `height`, `name`, `paper`, `units` and, with a
standard, `drawing_area`. A layout is defined once, and not inside a block or another layout.
`begin_layout(name)`, `d.sheet()` and `end_layout()` do the same for one drawn over several functions.

```blood
d.layout("A-101", paper: "ARCH D") { d, sheet =>
    d.rect((0.5, 0.5), sheet.width - 1.0, sheet.height - 1.0)
    d.on("VIEWPORTS", plot: .Some(false)) { d => d.viewport((1.0, 1.0), 20.0, 20.0, center: (30.0, 20.0), ratio: 48.0) }
}
```

| Option | Meaning |
| --- | --- |
| `paper` | A size such as `"ARCH D"`, `"ANSI B"` or `"ISO A1"`. **Required** without a standard. |
| `plot_style` | `"monochrome.ctb"`, the default, which plots every color in black, `"acad.ctb"`, `"Grayscale.ctb"` or `"DWF Virtual Pens.ctb"`. Not with a standard. |
| `sheet_format` | With a standard, a sheet format of it. Defaults to its `defaultSheetFormat`. |
| `bookmark` | What the sheet's bookmark in the PDF reads, such as `"A-101   FLOOR PLAN"`. Defaults to the layout's name, which stays the page label. |

## d.begin_layout(name)

Opens a sheet that a later `end_layout()` closes. It takes the options of `layout`.

## d.end_layout()

Closes the sheet that `begin_layout()` opened.

## d.sheet()

The sheet being drawn, as `layout` gives it.

## d.zone(name)

A zone of the sheet's format, such as `views`, with `left`, `bottom`, `right`, `top`, `width` and `height`. With a standard only.

| Option | Meaning |
| --- | --- |
| `sheet_format` | The format to look in before a layout is open. |

## d.title_block()

Places the sheet's title block, once. A field comes from these, then from the drawing's `fields`, then from the
builder: the number is the layout's name under `sheetFiles` `"one-drawing"`, and the scale is the one its viewports
show, or `AS NOTED` for several. With a standard only.

| Option | Meaning |
| --- | --- |
| `number` | The sheet's number. Not under `"one-drawing"`. |
| `title` | The sheet's title. |
| `project` | The project's name. |
| `date` | The date of issue. |
| `scale` | In place of the one worked out. |
| `drawn_by` | Who drew it. |
| `checked_by` | Who checked it. |
| `fields` | `(tag, value)` for the others, each once. |

## d.viewport(corner, across, up)

A window on the model from its lower left corner on the sheet. Its border is on the current layer, so draw it on one
that doesn't plot.

| Option | Meaning |
| --- | --- |
| `center` | **Required.** The model point in its middle. |
| `ratio` | Model size over paper size in one unit: 120.0 for 1" = 10', 96.0 for 1/8" = 1'-0", 50.0 for 1:50. **Required** without a standard. |
| `view` | The view it shows, which gives the ratio. **Required** with a standard. |
| `id` | Its own name. One viewport of a view can take the view's. |
| `frozen_layers` | Layers hidden here alone, by name or as `XREF\|LAYER`. |
| `twist` | How far the view is turned, in degrees counterclockwise about `center`. |

## d.link(id)

Makes an entity of this sheet, by its `id`, go to another sheet when it is clicked in the PDF.
`link_area((left, bottom, right, top), layout: ...)` does the same for a part of the sheet.

| Option | Meaning |
| --- | --- |
| `layout` | **Required.** The sheet it goes to, which can be drawn later. |
| `view` | The part of that sheet to show, as `(left, bottom, right, top)` in its paper units. |
| `title` | What a viewer shows for the link. |

## d.link_area(area)

Makes a part of this sheet, as `(left, bottom, right, top)`, go to another sheet. It takes the options of `link`.

## d.draw_callouts(file, requests, options)?

Places notes clear of a read file and of what is drawn so far, and draws them. It returns a report. [Editing files](../docs/editing.md) has the requests and options.

## d.place_callouts(file, requests, options)?

The same report without drawing anything.

## d.problem()

The first refused call as an `Option<DrawingError>`, or `.None`. Calls after it did nothing. The command reports
it, so a drawing file seldom asks.

## d.units()

The drawing's units, such as `"in"`. `d.dxf()` is its version and `d.linetype_scale()` its linetype scale.

## d.dxf()

`"R2018"` or `"R12"`.

## d.linetype_scale()

The scale every linetype is drawn at.

## d.call_of(entity)

The call that drew an entity, by its index in model space, as a number. `show_call(site, note)` prints the note after
the call's file and line. It is 0 where nothing drew it.

| Option | Meaning |
| --- | --- |
| `layout` | The sheet the entity is on. |
| `block` | The block the entity is in. |

## d.build()?

The drawing as JSON, or the first problem. A drawing file returns `d` and doesn't call it.

## d.into_model()?

The drawing as a `DrawingModel`, for a program of your own: `to_dxf()?`, `to_dwg()?`, `to_svg()?`, `to_pdf()?` and `lint()`.

## Before drawing

| Call | Returns |
| --- | --- |
| `paper_size("ARCH D")` | A paper's `units`, `width` and `height`, or `.None`. `PAPERS` lists the names. |
| `cap_height_of("Arial")` | How tall a TrueType font's capitals are, as a share of its size. `FONTS` lists the fonts. |
| `measure_text(TextToMeasure { value, height })` | A text's `length` and corners. `measure_paragraph` and `layout_paragraph` do the same for a paragraph. |
| `TextFace.read(name, bytes)?` | A font file's measurements, for the `face` of a text to measure or the `fonts` of `ReadOptions`. |
| `raster_size(bytes)` | An image file's width and height in pixels, or `.None`. |
| `sweep(start, end)` | The counterclockwise turn from one angle to another, in degrees. |
| `bulge_through(from, through, to)?` | The bulge of the arc through three points. |
| `id_handle(id)?` | The handle an entity with this id has in every file. |
| `PLOT_STYLE_TABLES`, `LINEWEIGHTS` | What a layout and an entity take. |
