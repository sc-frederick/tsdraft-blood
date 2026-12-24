# A guide for agents

tsdraft writes 2D CAD drawings from Blood, a compiled language.

Your drawing file calls a builder. tsdraft compiles it, checks the drawing against CAD rules, draws
a preview and writes a DXF or DWG.

If you have never written Blood, read [blood.md](blood.md) first. It is one page and has all you
need. Then start here for every drawing, and use the tables below to open only the references you
need. `tsdraft docs <call>` prints one builder call with its options.

## Start with the task

### Sheets, standards and annotation

| Task                                           | Start with                                                    | Page                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| A sheet: border, title block, viewports, notes | `examples/site-plan/site-plan.blood`                          | [Sheets](#a-sheet), [layouts.md](layouts.md), [title-blocks.md](title-blocks.md) |
| A firm's layers, pens, text roles, scales      | `ModelStandard.define(json)?`, then `standard.drawing()`      | [standard.md](standard.md)                                                       |
| Notes of more than one line, lists, columns    | `d.paragraph`, `paragraph_list`, `measure_paragraph`          | [paragraphs.md](paragraphs.md)                                                   |
| Text that must fit a box or a cell             | `measure_text`                                                | [text.md](text.md)                                                               |
| Dimensions                                     | `d.dimension_style`, then `d.linear_dimension`                | [dimensions.md](dimensions.md)                                                   |
| Callouts that point at something               | `d.leader_style`, then `d.leader`                             | [leaders.md](leaders.md)                                                         |
| A schedule or a legend                         | `d.table_style`, then `d.table`                               | [tables.md](tables.md)                                                           |

### Geometry and appearance

| Task                                                      | Start with                                                  | Page                                                       |
| --------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------- |
| A symbol that repeats, attributes                         | `d.block`, `d.attribute`, `d.insert`                        | [blocks.md](blocks.md)                                     |
| Arcs in a polyline, wide or rounded lines, clouds, donuts | `d.polyline` with `bulges`, `width` or `radius`, `d.cloud`  | [polylines.md](polylines.md)                               |
| Ellipses, splines, points                                 | `d.ellipse`, `d.spline`, `d.point`                          | [curves.md](curves.md), [points.md](points.md)             |
| Hatches, gradients, wipeouts, masks                       | `d.hatch`, `d.wipeout`                                      | [fills.md](fills.md)                                       |
| Lettered linetypes, such as a water line                  | `d.linetype` with `linetype_text`                           | [layouts.md](layouts.md#linetypes-on-a-sheet)              |
| Colors, transparency                                      | `color`, `rgb` and `transparency`                           | [colors.md](colors.md), [transparency.md](transparency.md) |

### Files, output and checks

| Task                                            | Start with                                      | Page                                                 |
| ----------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------- |
| Raster images, a PDF page under the drawing     | `d.image`, `d.underlay`                         | [images.md](images.md), [underlays.md](underlays.md) |
| Another drawing's DWG as a reference            | `d.xref`, then `d.insert`                       | [xrefs.md](xrefs.md)                                 |
| A building kept out of its setbacks             | `pub fn intent()`                               | [intent.md](intent.md)                               |
| Read a firm's DXF or DWG, or what a sheet shows | `tsdraft shows <file> --sheet <layout>`         | [reading.md](reading.md)                             |
| Change a firm's drawing                         | An edit file and `tsdraft write`                | [editing.md](editing.md)                             |
| Plot to PDF                                     | `render` with `pdf`                             | [plotting.md](plotting.md)                           |
| Every rule the checks hold                      | The diagnostic's `rule`                         | [rules.md](rules.md)                                 |
| The command, the MCP tools and the JSON in full | `tsdraft docs command`                          | [command.md](command.md)                             |

## Setup

The command is one program, `tsdraft`, with its library and these pages beside it. It needs the
Blood compiler to build drawing files, and finds it in `TSDRAFT_BLOOD`, on `PATH`, in `~/.blood/bin`
or in `~/.local/blood`. There is no project to set up: a drawing is one `.blood` file in any folder.

### Connect the MCP server

Connect from your project folder, so the MCP tools take paths from there. In Claude Code, run
`claude mcp add tsdraft -- tsdraft mcp`.

The server provides this page as the skill `draw`. Without MCP, run the same loop from the shell.

## A drawing file

A drawing file has one public function, `drawing()`, which returns the drawing. Save this one as
`plan.blood`.

```blood
// The plan plots at 1" = 10', a ratio of 120, and the drawing is in feet.
const ratio: f64 = 120.0

pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let note = from_paper(0.09375, "in", ratio, "ft")? // text 3/32" high on paper
    let d = create_drawing(units: "ft", linetype_scale: from_paper(0.5, "in", ratio, "ft")?)

    d.on("C-PROP", color: 7, lineweight: 0.5) { d =>
        d.rect((0.0, 0.0), 100.0, 140.0, id: "lot")
        d.text((2.0, -3.0), "LOT 12", height: note)
    }
    d.on("C-SETB", color: 8, linetype: "DASHED") { d =>
        d.rect((7.5, 25.0), 85.0, 95.0, id: "setbacks")
    }
    d.on("A-BLDG", color: 4, lineweight: 0.7) { d =>
        d.polyline([(24.0, 30.0), (76.0, 30.0), (76.0, 74.0), (24.0, 74.0)], closed: true, id: "house")
        d.line((50.0, 30.0), (50.0, 30.0), id: "walk")
    }
    d
}
```

The compiler lets a drawing file draw and print, and refuses it files, the network and other
programs. `dbg(value)` prints a value with its line, and the render shows it.

A longer drawing can be several files. Name the others in comments, such as
`// include lib/border.blood`, or render the folder that holds them all.

### Coordinates, layers and IDs

Use drawing units with Y up. Measure angles in degrees counterclockwise from +X. Use color indices
1–255 and lineweights in millimeters.

What you draw inside `d.on("NAME") { d => ... }` goes on that layer.

Give entities you need to find again a unique `id` within the drawing. Use 1–64 letters, digits,
`.`, `-` or `_`. Diagnostics include the entity's ID.

### Size the annotation

In model space, use `from_paper` with one ratio for every text height, symbol, gap and linetype
scale. Never hardcode drawing units. This keeps plotted sizes constant across scale changes.

On a layout, lengths are already in paper units.

Under a standard, several viewports can show one view, as in a plan split across sheets. Its
annotation appears in each viewport.

- Measure plotted length with `measure_text(TextToMeasure { value: "LOT 12", height: note }).length`.
  Never guess. The `Standard` font, `txt.shx`, has wider capitals than most screen fonts, so notes
  sized by eye run long.
- Use one `d.paragraph` per multiline note. It wraps at its width. Never split it into separate
  single-line text objects.
- Space lines in a column of texts at least one and a half text heights apart.
- Draw dimensions, leaders, tables and repeated symbols as editable objects. Never assemble them
  from lines and text. A drafter must be able to edit each as one.

## The builder's calls

These samples build one drawing in feet without a standard.

Under a [standard](standard.md#what-the-builder-refuses), a text role (`role`) replaces `height`
and `style`, a view replaces `ratio`, and a sheet format replaces `paper`. The builder refuses
style calls.

### Geometry and fills

```blood
let d = create_drawing(units: "ft")
d.on("C-ROAD", color: 1, linetype: "DASHED") { d => d.line((0.0, 0.0), (40.0, 0.0), id: "cl") }
d.polyline([(0.0, 5.0), (10.0, 5.0), (10.0, 15.0)], bulges: [0.4, 0.0], width: 0.2)
d.rect((0.0, 20.0), 20.0, 10.0, radius: 1.0) // from its lower left corner
d.circle((30.0, 25.0), 2.0)
d.arc((30.0, 25.0), 4.0, 0.0, 90.0) // counterclockwise from the start angle
d.ellipse((45.0, 25.0), (4.0, 0.0), 0.5) // by the end of its major axis and the ratio
d.spline([(0.0, 40.0), (5.0, 43.0), (10.0, 40.0)]) // through its points
d.point((12.0, 40.0))
d.donut((14.0, 40.0), 0.5)
d.cloud([(20.0, 40.0), (30.0, 40.0), (30.0, 46.0), (20.0, 46.0)], arc: 1.0) // a revision cloud
d.hatch([(35.0, 40.0), (45.0, 40.0), (45.0, 46.0)]) // draw a fill before the lines over it
d.wipeout([(50.0, 40.0), (55.0, 40.0), (55.0, 44.0)])
```

### Text and blocks

```blood
d.text((0.0, 50.0), "LOT 12", height: 0.9375)
d.paragraph("VERIFY ALL DIMENSIONS IN THE FIELD.", at: (0.0, 60.0), width: 12.0, height: 0.9375)
d.text_style("NOTES", "Arial") // style: "NOTES" uses it
d.linetype("FENCE", [1.0, -0.5]) // linetype: "FENCE" uses it
d.block("TREE") { d => // a symbol in its own coordinates
    d.circle((0.0, 0.0), 1.0)
    d.attribute("TAG", (0.0, 1.2), value: "T-0", height: 0.3)
}
d.insert("TREE", (60.0, 5.0), scale: 5.0, attributes: [("TAG", "T-1")])
d.xref("BASE", "base.dwg") // another DWG, placed as a block
d.insert("BASE", (0.0, 0.0))
```

### Dimensions

```blood
// Sizes on paper, times the scale: from_paper(1.0, "in", 120.0, "ft")? is 10.0.
d.dimension_style("PLAN", text_height: 0.09375, arrow_size: 0.0625, extension_offset: 0.0625,
    extension_beyond: 0.125, text_gap: 0.0625, precision: 1, scale: 10.0)
d.linear_dimension((0.0, 20.0), (20.0, 20.0), (0.0, 17.0), style: "PLAN") // the last point is on its line
d.aligned_dimension((0.0, 20.0), (20.0, 30.0), 3.0, style: "PLAN") // 3 away, along the two points
d.radius_dimension((30.0, 25.0), (32.0, 25.0), style: "PLAN")
d.diameter_dimension((30.0, 25.0), (32.0, 25.0), style: "PLAN")
d.angular_dimension((0.0, 0.0), (10.0, 0.0), (0.0, 10.0), (5.0, 5.0), style: "PLAN") // the vertex first
d.arc_length_dimension((30.0, 25.0), 4.0, 0.0, 90.0, (34.0, 29.0), style: "PLAN")
d.ordinate_dimension((10.0, 5.0), (10.0, -5.0), style: "PLAN", axis: "x")
```

### Leaders, tables and sheets

```blood
d.leader_style("NOTE", text_height: 0.09375, arrow_size: 0.125, landing: 0.125, gap: 0.0625, scale: 10.0)
d.leader("EXISTING TREE\nTO REMAIN", style: "NOTE", at: (70.0, 20.0), to: (60.0, 5.0))
d.table_style("SCHEDULE", text_height: 0.1)
d.layout("A-101", paper: "ARCH D") { d, sheet => // in inches of paper
    d.rect((0.5, 0.5), sheet.width - 1.0, sheet.height - 1.0)
    d.table(style: "SCHEDULE", at: (28.0, 22.0), columns: [0.6, 2.0], rows: [["D1", "SOLID CORE"]])
    d.viewport((1.0, 2.0), 26.0, 21.0, center: (30.0, 30.0), ratio: 120.0)
}
```

Under a standard, lay out [a sheet](#a-sheet) with `d.view(id, scale: ...)`, `d.zone(name)` and
`d.title_block(...)`.

`d.image(path, at, ...)` and `d.underlay(path, at, ...)` place files, by their paths from the drawing's folder.

## The loop

Save the file with your own file tools, render it, read what changed, look at the picture of the change,
and fix. Render after every save. It costs little: the drawing compiles in the background while you think.

### 1. Save and render

Use the `render` tool with `{ "file": "plan.blood" }`, or run `tsdraft render plan.blood`. Both give the
same text. For the example above, the first render says:

```text
plan.blood: drawn in 0.4 s. First render, nothing to compare with

model  100 x 143.3 ft, 5 entities  out/plan.png

problems: 1 new
  new       warning zero-length in model: line "walk": the line has no length  plan.blood:19
```

### 2. Read what changed

Say `walk` now goes to `(50.0, 25.0)` and the lot's text says `LOT 14`. Save and render again.

```text
plan.blood: drawn in 0.1 s. 2 changes since the render of 12:04:10

model
  reworded  text on C-PROP "LOT 14" was "LOT 12"  plan.blood:10
  changed   line "walk" on A-BLDG from 50,30 to 50,25 was 50,30 to 50,30  plan.blood:19
  picture   out/plan.changed.png

problems: 1 fixed
  fixed     warning zero-length in model: line "walk": the line has no length
```

**Compare the list with what you meant to do.** An extra line is a side effect, such as a note that moved
because its anchor did. A missing one means the edit did not reach the drawing. Each line ends in the line
of your file that drew it.

- `unchanged` names the sheets that look the same. You need not look at them again.
- `(guess)` says more than one old entity fits. Give an entity an `id` to follow it for certain.
- `new` problems came with this save. Fix them before you go on.

If the first line says `not built`, the lines under it are the problems, each with its place. Fix those
and render again. Nothing is lost: the next good render compares with the last good one.

### 3. Look at the picture

Open the `picture` under each place, or look at the images that come with the `render` tool. The left half
is before and the right half after, and only the changed area is drawn. On a first render, open each sheet
and then model space.

The text says what the drawing holds. Only the picture shows whether it reads well. Look for text cut by
a viewport's frame, labels upside down and new work on top of old.

To read small text, draw a rectangle around it: `--view x0,y0,x1,y1`, or `view` in the tool, with
`layout` for a sheet. At 1600 pixels wide, 3/32" text on an ARCH D sheet is only 4 pixels high.

### 4. Fix and repeat

Stop when the last render changed only what you meant, no problem is new and the pictures look right.

### When to ask for more

| You need                                                                | Use                                                                      |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Every change, where the text sums them up by layer                      | `tsdraft render plan.blood --json`, under `changed`                      |
| Extents, counts, a viewport's box, an insert's attributes, a dimension's text | [The same JSON](command.md#the-json), with a program such as `jq`  |
| The same through MCP, or to try several edits in one call               | [`execute`](command.md#combine-steps-with-execute)                       |

```blood
pub fn run() -> str needs { Cad } fails { DrawingError } {
    let made = Cad.render("plan.blood")?
    let size = made.at("drawing.extents.max")?
    "${size.num("0")?} by ${size.num("1")?}"
}
```

Don't read the whole report on every turn. It is long, and the text already has what changed.

## Check each change

| Change                     | Check                                                                           | Limits                                                                               |
| -------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Any edit                   | Read what changed and each new problem.                                         | A clean build only establishes validity. Check that the drawing matches your intent. |
| Geometry, sizes, positions | The change lines and the picture                                                | Read measurements from code or with `execute`. Never measure by eye.                 |
| Text, notes, title block   | `text-` warnings, then a full-size `view` of each                               | Check wording yourself.                                                              |
| A sheet                    | Look at the sheet, and at each viewport's `shows` in the JSON.                  | Judge dashes on the sheet. Linetypes can look different in model space.              |
| Drawing contents           | Inspect inserts, attributes, dimensions and layouts with `execute` or the JSON. |                                                                                      |
| Final DXF or DWG           | Write it. A drawing with errors isn't written.                                  | CAD programs can draw it differently beyond the rules tsdraft checks.                |

### Read the warnings

A `text-` warning flags a problem with plotted text. Use `measure_text` to fit it.

- Text overlaps other text or a leader crosses it.
- Text runs beyond its starting border, cell or room, or off the paper.

For an edit, the render checks new and moved text against existing text and leaders and the edit's
own content. It skips conflicts among unchanged objects.

Set the edit source's `ratio` to the plot scale, such as 240.0 for 1" = 20'. This checks 1/32 in of
clearance on paper around notes and leaders.

See [editing.md](editing.md) for checks against text, leaders and linework.

On a crowded sheet, use [`draw_callouts`](editing.md#callouts-placed-clear) to place notes clear of
obstacles by those rules. Keep the default reach of 3 in on paper.

Only raise the reach for an individual callout that returns `.NoRoom`. Never raise it for the
whole call.

For `.WorkLimit`, retry with fewer callouts or increase reach only for those that need it.

A `footprint-` warning says a building crosses a setback.

For small models far from the origin, the build warns `picture-far-from-origin`. Inspect with
`view`, which draws accurately anywhere.

## A sheet

Draw the site and building at real size in **model space**. Keep plan annotation there too,
including dimensions and labels. Size it with `from_paper` for the viewport's ratio.

Draw the **layout** at plotted size in `sheet.units` (inches for ARCH and ANSI, millimeters for ISO).
Include the border, title block, notes, legend, each view's title, north arrow and graphic scale.

Never scale up a sheet around the plan in model space. A drafter would find oversized notes and no
sheet to plot.

Start from `examples/site-plan/site-plan.blood` in the tsdraft repository. It uses a standard.

- Give text a `role` for its style and height.
- Declare each drawing as a view: `let plan = d.view("plan", scale: "1in-10ft")`. Name that view in
  its annotation: `view: plan`.
- Give the layout a `sheet_format`. Place the border and title block with `d.title_block(...)`.

A layer, role or scale that the standard lacks is refused at its call. Add it to the standard. Never
work around it.

Use `d.viewport(corner, across, up, center: ..., ratio: ...)` to show model space on paper. Use the
same ratio as `from_paper`, such as 120.0 for 1" = 10'.

- Put the viewport on a nonplotting layer unless its border should plot.
- Give each view its own area of model space. Space the drawings far enough apart that no viewport
  includes another drawing.
- With a layout, `linetype_scale` is a length on paper.
- Keep the border inside the paper.

See [layouts.md](layouts.md) for papers, viewports and page setup, and [standard.md](standard.md)
for the standard. To make a callout go to another sheet in the PDF, use
[`d.link(id, layout: ...)`](plotting.md#links-between-sheets).

## Hand it over

### DXF and DWG

Run `tsdraft render plan.blood --dxf plan.dxf --dwg plan.dwg`, or set `dxf` and `dwg` in the
`render` tool, which writes only to new paths. Each file is written when the drawing has no errors, and
`dxfError` or `dwgError` says why one isn't.

### PDF sheets

Set `pdf: true` (`--pdf`) for `plan.pdf`, one page per layout in order. You also get each sheet as
`plan.layout-<layout>.pdf` with its TrueType fonts embedded.

### A firm's drawing

Use an edit file in the same loop. `tsdraft write revise.blood --out revised` then writes a checked
copy in the format of the original. It never replaces the firm's file by default.

**`--in-place` overwrites the original** and saves it as `<name>.bak`. See [editing.md](editing.md).

### A person watching

Run `tsdraft dev plan.blood` in the background. Share the address it prints
(`http://127.0.0.1:4610` unless the port is taken). The page redraws on each save.

Use any reference they paste from the page.

| Reference               | What to do                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------ |
| `entities[12]`          | Edit the call that drew it.                                                          |
| `view [x0, y0, x1, y1]` | Give the box to render's `view`. On a sheet, pass `layout "<name>"` to `layout` too. |

### Report the result

Say what you made, which checks ran, what they showed and what no check covered.

## What tsdraft cannot draw yet

- A block read from another file. An xref references a whole DWG. To show the xref in pictures,
  export its drawing in `xrefs()` (see [xrefs.md](xrefs.md)).
- Hidden or constant attributes.
- Nonrectangular viewports.
- Paper outside [the papers](layouts.md#paper) or page setup for another plotter.
- Paragraph character spacing (`\T`) and overlines (`\O`).
- Color book colors.
- A new drawing over a read file. It imports nothing from that file and its pictures omit the file.

To keep notes clear of a read file, use
[`draw_callouts`](editing.md#callouts-placed-clear). For text clearance, use
[`tsdraft render plan.blood --ratio 480 --over survey.dxf`](command.md#notes-over-another-drawing).

To change a firm's DXF or DWG, write an edit file.

If a drawing needs an unsupported feature, say so. Do not imitate it with something that will
mislead whoever opens the file.

If the user enabled [agent feedback](command.md#agent-feedback), report where tsdraft got in your
way with the `feedback` tool or `tsdraft feedback`. Tell the user the report's ID.
