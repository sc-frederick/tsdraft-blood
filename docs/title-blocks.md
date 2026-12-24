# Title blocks

A title block identifies a sheet by number, title, project, date, scale, drafter and checker. In
R2018, place a [block](blocks.md) on a [layout](layouts.md) and use attributes for editable
fields.

| Starting point             | Approach                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Building a reusable border | [Draw the border and fields together](#a-title-block-drawn-in-code).                                                 |
| Existing DWG border        | [Reference the border](#a-firms-border-under-a-sheet) as an [xref](xrefs.md) and put the sheet's own fields over it. |
| Drawing under a standard   | [Choose a sheet format](#the-title-block-of-a-standard) and fill its fields with `d.title_block()`.                  |

**Before re-exporting**, put changes back in the code. A field edited in CAD with `-ATTEDIT`
survives a save, but the next export restores the values from the code.

## A title block drawn in code

Draw the block in paper units and insert it at `(0.0, 0.0)` on the layout. Define each field once,
then give it a value per insert. This example produces sheet C-101.

```blood
pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing(units: "ft")
    d.text_style("TITLE", "Arial")
    d.layer("G-ANNO-TTLB", color: 7, lineweight: 0.35)
    d.layer("G-ANNO-NPLT", color: 8, plot: .Some(false))
    d.on("C-PROP", color: 2, lineweight: 0.5) { d => d.rect((0.0, 0.0), 100.0, 140.0) }

    // An ARCH D sheet is 36 by 24 inches. The border is half an inch inside the paper.
    d.block("TITLE BLOCK") { d =>
        d.rect((0.5, 0.5), 35.0, 23.0, lineweight: 0.7)
        d.rect((29.5, 0.5), 6.0, 2.0, lineweight: 0.7)
        d.line((29.5, 1.5), (35.5, 1.5))
        d.text((29.6, 2.3), "SHEET TITLE", height: 0.0625, style: "TITLE")
        d.attribute("TITLE", (29.6, 1.7), value: "-", prompt: "Sheet title", height: 0.1875, style: "TITLE")
        d.text((29.6, 1.3), "SHEET", height: 0.0625, style: "TITLE")
        d.attribute("SHEET", (35.3, 0.7), value: "-", prompt: "Sheet number", height: 0.375, style: "TITLE",
            align: "right")
    }

    d.layout("C-101", paper: "ARCH D") { d, sheet =>
        d.on("G-ANNO-TTLB") { d =>
            d.insert("TITLE BLOCK", (0.0, 0.0), id: "title-block",
                attributes: [("TITLE", "SITE PLAN"), ("SHEET", sheet.name.clone())])
        }
        d.on("G-ANNO-NPLT") { d =>
            d.viewport((1.0, 3.0), 34.0, 20.0, center: (50.0, 70.0), ratio: 120.0, id: "plan")
        }
    }
    d
}
```

### Check the fields on C-101

- **Missing value.** An omitted field uses its definition's `value`. Set a visible placeholder
  such as `-` to flag blanks.
- **Alignment.** For a field that ends at the right edge, set `align: "right"` at that edge.
  Longer text then grows leftward.
- **Linework.** Layer `0` follows the insert layer's color and lineweight. An explicit entity
  lineweight survives.
- **Identity.** Give the insert an `id` to preserve [attribute handles](blocks.md#handles).
- **Tags.** Reuse a tag for the same purpose across the drawing. If two blocks both use `TITLE`,
  only the block name distinguishes the fields.

For a border, seven fields, a revision table and seal space, see the built-in `plain` title block
in [`examples/site-plan`](../examples/site-plan/site-plan.blood). It uses
[a standard](#the-title-block-of-a-standard).

### The edge of the paper

Keep the border inside the full-bleed paper. The leading CAD app clips half a stroke on the left,
bottom and right edges and drops a line on the top edge entirely. This example leaves half an inch
on every side.

## A firm's border under a sheet

Keep the firm's existing title block as a DWG border. Reference it on the sheet's layout. Put the
sheet's attribute definitions in a separate block, aligning each field with its box on the border.

```blood
// Stands for the firm's border, border.dwg, in the pictures. The file itself is drawn in model
// space, in inches, with its lower-left corner at 0, 0.
fn border() -> DrawingBuilder {
    let b = create_drawing(units: "in")
    b.text_style("FIRM", "Arial")
    b.on("TB-HEAVY", color: 1, lineweight: 0.7) { b =>
        b.rect((0.5, 0.5), 35.0, 23.0)
        b.rect((29.5, 0.5), 6.0, 2.0)
        b.line((29.5, 1.5), (35.5, 1.5))
    }
    b.text((29.6, 2.2), "FIRM NAME", height: 0.2, style: "FIRM")
    b
}

pub fn xrefs() -> ModelReferences fails { DrawingError } {
    let refs = ModelReferences.new()
    refs.draw("BORDER", border())?
    refs
}

// A sheet in the folder of border.dwg.
pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing(units: "ft")
    d.text_style("TITLE", "Arial")
    d.layer("X-BORD", color: 7, lineweight: 0.35)
    d.layer("G-ANNO-NPLT", color: 8, plot: .Some(false))
    d.on("C-PROP", color: 2, lineweight: 0.5) { d => d.rect((0.0, 0.0), 100.0, 140.0) }

    d.xref("BORDER", "border.dwg")
    // The sheet's fields, each where the border has a box for it.
    d.block("SHEET FIELDS") { d =>
        d.attribute("TITLE", (29.6, 1.7), value: "-", height: 0.1875, style: "TITLE")
        d.attribute("SHEET", (35.3, 0.7), value: "-", height: 0.375, style: "TITLE", align: "right")
    }

    d.layout("C-101", paper: "ARCH D") { d, sheet =>
        // The border, on the paper at a scale of 1: an inch of the border is an inch of paper.
        d.on("X-BORD") { d => d.insert("BORDER", (0.0, 0.0), id: "border") }
        d.on("G-ANNO-TTLB", color: 7) { d =>
            d.insert("SHEET FIELDS", (0.0, 0.0), id: "fields",
                attributes: [("TITLE", "SITE PLAN"), ("SHEET", sheet.name.clone())])
        }
        d.on("G-ANNO-NPLT") { d =>
            d.viewport((1.0, 3.0), 34.0, 20.0, center: (50.0, 70.0), ratio: 120.0, id: "plan")
        }
    }
    d
}
```

The leading CAD app loads `border.dwg` each time it opens the sheet, draws it on the layout under
the fields, and plots both. The fields stay attributes of the sheet. An xref that only a layout
places is placed: that app does not purge it.

### What the border's file may hold

Keep `border.dwg` at a relative path from the sheet. See [Xrefs](xrefs.md) for path rules and
missing files.

| Check           | How to prepare the border                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Geometry        | Put the border in model space. If it lives on a template layout, export it once to a separate DWG. Only model space comes through. |
| Origin          | Put the lower-left corner at `0, 0` for an insert at `(0.0, 0.0)`.                                                                 |
| Size            | For inch sheets, use paper inches and insert at scale 1, even for models in feet.                                                  |
| Unit conversion | If border and paper units differ, apply the conversion on the insert.                                                              |
| Layers          | Layer `0` follows the insert. Other layers keep their file properties and appear with names like `BORDER\|TB-HEAVY`.               |
| Text            | Keep shared text and attributes in the border. Put everything that changes between sheets in the sheet's own fields.               |
| Logo            | Include it in the border itself. A nested overlay stays behind when the sheet loads the border.                                    |
| Fonts           | Install the named fonts on the plotting machine to avoid substitution.                                                             |

### What a drafter meets in CAD

**A manually attached border may be too small.** The leading CAD app converts inches to feet when
attaching by hand. The border can arrive at 1/12 size and need a factor of 12. A saved insert
keeps the scale the code supplies, 1 by default.

Edit the attributes in the sheet with `-ATTEDIT`. Update the source values before exporting again.

## The title block of a standard

A standard's sheet format supplies paper, plot style, title block and zones. In this example,
`d.title_block()` fills the title, the layout supplies the sheet number and the viewport
supplies the scale.

```blood
pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let standard = ModelStandard.named("tsdraft/standard.json")?
    let d = standard.drawing(units: "ft", fields: [
        ("project", "RESIDENCE AT LOT 12"), ("date", "2026-11-13"), ("drawnBy", "AB"), ("checkedBy", "CD"),
    ])
    let plan = d.view("plan", scale: "1in-10ft")
    d.on("C-PROP") { d => d.rect((0.0, 0.0), 100.0, 140.0) }

    d.layout("C-101", sheet_format: "arch-d") { d, _ =>
        d.title_block(title: "SITE PLAN")
        let views = d.zone("views")
        d.on("G-ANNO-NPLT") { d =>
            d.viewport((views.left, views.bottom), views.width, views.height, view: plan, center: (50.0, 70.0))
        }
    }
    d
}
```

### Position the sheet contents

| Call or field                         | Use                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `d.layout(name, sheet_format: "...")` | Select an explicit format. Omit `paper` and `plot_style`.                                                            |
| `d.layout(name)`                      | Use `"defaultSheetFormat"`.                                                                                          |
| `sheet.drawing_area`                  | Box inside the border                                                                                                |
| `d.zone(name)`                        | A named part such as `views`. Both boxes have `left`, `bottom`, `right`, `top`, `width` and `height` in paper units. |
| `d.title_block(...)`                  | Place the title block once on its specified layer.                                                                   |

A generated block goes at `(0.0, 0.0)`. An xref uses its insertion point, with any field block over
it.

The builder assigns `<layout name>.title-block` and `<layout name>.border` when valid as IDs. An
insert whose name would produce an invalid ID gets none.

### Resolve a field value

Check these sources in order. The options of `d.title_block()` name the purposes, such as `title` or
`drawn_by`. In `fields`, use the purpose as the standard spells it, such as `"drawn_by"`, or the tag
for a field without a purpose.

1. What `d.title_block()` gives on the sheet.
2. Drawing-wide `fields` given to `standard.drawing()`.
3. Builder defaults. The numbering rule depends on
   [how you keep the sheets](#one-drawing-or-a-file-per-sheet). The scale is the single viewport
   scale label or `AS NOTED` for several scales.

The scale is written when the layout ends. You can place the title block before the
viewports.

A field's `source` identifies who fills it. tsdraft writes block attributes. The leading CAD app
handles fields based on a filename, layout name or opening or plotting date.

### Resolve a name collision

The title block, nested blocks and text styles enter the drawing once under their original names.
Layers use `0` for inheritance or the standard's named properties.

A different definition under the same name or a later `d.block()` with that name is refused.
Renaming would change handles used by referencing drawings. A refusal adds none of the conflicting
set and leaves the sheet without the attempted placement.

### One drawing, or a file per sheet

Set `sheetFiles` on the standard.

| Mode                      | Sheet number                                       | Layouts                                                        |
| ------------------------- | -------------------------------------------------- | -------------------------------------------------------------- |
| `"one-drawing"` (default) | Unique layout name                                 | One tab per sheet in the set                                   |
| `"sheet-per-file"`        | Set in the drawing's `fields` or `d.title_block()` | One for a sheet, none for a model. A second layout is refused. |

#### A set in one drawing

Leave `number` out of drawing-wide `fields`. If you supply it to `d.title_block()` it must match the
layout name. Sheet fields are attributes placed over the firm's drawing.

Avoid filename and layout-name sources here. The filename is identical on every sheet. `CTAB`
resolves separately for each layout in `-PLOT` and `-PUBLISH`, but would put the sheet number in a
title field.

#### A file per sheet

Reference the border and models as xrefs. **Save as `<number>.dwg` or `<number>.dxf`.** A
filename-based field silently shows the actual filename if it differs.

Check the sheet number before saving.

- Use 1–64 characters with no trailing space or dot. Windows drops those endings.
- Omit `< > : " / \ | ? *`, control characters and characters above U+FFFF.
- Avoid Windows device names in any case and with any extension, including `CON`, `PRN`, `AUX`,
  `NUL`, `COM1` through `COM9` and `LPT1` through `LPT9`.

A layout-name field must match the tab. `d.title_block()` refuses any other value. Leave opening and
plotting date fields for the CAD app.

### A firm's title block as an xref

Use a relative path from each sheet and follow
[the border file requirements](#what-the-borders-file-may-hold).

The title block's `preview` is a
drawing that stands in for the referenced file. For a file that exports its standard, the command
uses this preview if `xrefs()` supplies no replacement. See [Standards](standard.md#the-command).

## The preview

A render draws each sheet insert with its attribute values. For an xref border, supply the
referenced drawing as in the example above. Otherwise the preview omits the border.

To read title block fields without a picture, check `drawing.layouts` in the [report's
JSON](command.md#the-json). It lists each layout's inserts and every attribute value.

For pictures, the command gets the border from the drawing file's [`xrefs()`](xrefs.md#the-preview).

### Catch a field that runs past its box

1. Work out the plotted length with [`measure_text`](text.md#how-long-a-text-is). A value that fits
   in the PNG fits on paper.
2. Draw a closed field boundary, for example with `rect`. A `text-leaves-boundary` warning
   identifies the insert and attribute tag.
3. Inspect the title block with `tsdraft render <file> --layout <name> --view x0,y0,x1,y1`. See
   [A closer look](command.md#a-closer-look).
