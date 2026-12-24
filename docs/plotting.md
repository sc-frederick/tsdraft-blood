# Plotting

To write the whole set and a PDF for each sheet, run
[`tsdraft render plan.blood --pdf`](#the-command). It needs a drawing with at least one layout and
no CAD program. A drawing on layouts plots with every sheet in tab order.

## What a page holds

A page is the sheet as its picture shows it. Each PDF page has its layout name as its page label
and its bookmark. PDF layers use the picture's names, including `XREF|LAYER`, so you can hide them
individually in a viewer.

`bookmark` gives a sheet's bookmark words of its own. The page label stays the layout name:

```blood
d.layout("C-3", paper: "ARCH D", bookmark: "C-3   DRAINAGE & GRADING") { d, sheet =>
    d.text((1.0, 1.0), "DRAINAGE & GRADING", height: 0.25)
}
```

DXF and DWG don't store it, so a PDF plotted from one of those has the layout names.

### Paper and viewports

ARCH D measures 36 × 24 in. ARCH E uses a 36 × 48 in page with `/Rotate 270`, so it displays 48 in
wide.

| Feature                               | What plots                                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Viewport                              | Scaled model space clipped to the viewport rectangle and the paper, with the viewport's [frozen layers and twist](layouts.md#frozen-layers-and-a-twist) |
| Border                                | The printer's thinnest line when the border layer is on, thawed and set to plot                                                                         |
| Layers                                | Off, frozen and nonplotting layers drop out, including content placed by inserts and xrefs on those layers.                                             |
| [Nested xrefs](xrefs.md#nested-xrefs) | A referenced drawing plots its supplied attachments. Its own overlays stay with that drawing.                                                           |

### Pens and geometry

Lines use their paper lineweight with round ends and joins. A zero lineweight uses the thinnest
printable line.

- `monochrome.ctb` plots indexed colors in black.
- `DWF Virtual Pens.ctb` sets every line to 0.254 mm.

| Feature                                     | What to expect                                                                                        |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [Dashes](layouts.md#linetypes-on-a-sheet)   | Sized on paper. Fitted per line, polyline side, arc or circle, and along the whole ellipse or spline. |
| [Curves](curves.md#how-it-plots)            | Arcs stay within 1/1000 in on paper. Ellipses and elliptical arcs draw exactly.                       |
| Splines                                     | Nonrational splines through degree 3 draw exactly. Other splines use 32 steps per knot span.          |
| [Points](points.md#how-it-plots)            | Solid point-style figure with the thinnest pen                                                        |
| [Wide polylines](polylines.md#how-it-plots) | Filled to their specified width, independent of the pen, with joins and dashes                        |

### Backgrounds and fills

- [Images](images.md#plotting) use their files' bytes. The PDF keeps each file once,
  applies the clip and draws the frame in its pen.
- [Underlays](underlays.md#plotting) take pictures of their pages. They keep their own
  colors under any plot style, with fade, contrast, monochrome, clip and `underlay_frame` settings.
- [Fills, wipeouts and masks](fills.md) cover earlier content. Wipeouts and masks use paper white or
  the mask's own color.
- Hatches use loop parity or clip pattern lines and dashes to the loops.

## Links between sheets

Call `d.link(id, layout: ...)` inside a layout to make an entity of the sheet clickable in the PDF,
or `d.link_area(area, layout: ...)` for a part of the sheet.

A click goes to the sheet `layout`
names, or zooms to the `view` rectangle of that sheet's paper, such as a detail's panel.

```blood
d.layout("G-001", paper: "ARCH D") { d, _ =>
    d.text((2.0, 20.0), "3 / S-6", height: 0.125, id: "ref-s6-3")
    // The box where the text plots, to the detail's panel on S-6.
    d.link("ref-s6-3", layout: "S-6", view: (24.0, 12.0, 35.0, 23.0), title: "3 / S-6  Connections")
    // A rectangle of the sheet, in paper units, to the whole of S-6.
    d.link_area((1.0, 1.0, 4.0, 1.5), layout: "S-6")
}
d.layout("S-6", paper: "ARCH D") { d, _ =>
    d.text((24.0, 11.0), "3  CONNECTIONS", height: 0.25)
}
```

| Argument | What to give                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------- |
| `id`     | The `id` of an entity already drawn on this sheet.                                                       |
| `area`   | `(left, bottom, right, top)` in paper units.                                                             |
| `layout` | The target sheet's name. It may be this sheet or one drawn later.                                        |
| `view`   | Optional. `(left, bottom, right, top)` on the target's paper. Without it, the link shows the whole page. |
| `title`  | Optional. The text a viewer shows for the link.                                                          |

For a text the box covers the plotted length and the part below the baseline. An entity on a layer
that does not plot has no box and gets no link.

The PDF writes each link as a borderless link annotation. The same drawing gives the same bytes,
and a drawing with no links plots exactly as it did before links existed.

- **A sheet the PDF lacks.** A link to a sheet outside the PDF is left out. So a single sheet's PDF
  has none to other sheets.
- **DXF and DWG.** The links stay out of both files.

The rule `link` is about each of these:

- a target sheet it doesn't know
- an `id` that names no entity on the sheet
- a rectangle that is empty or reaches past its paper

## Text

Text plots at the position and length given by `measure_text`. Capital letters reach the specified
text height.

The command finds the TrueType files of the drawing's fonts on the system and in
[the project](command.md#supplying-a-projects-fonts). For bold paragraph runs it looks for the bold
file beside the regular one, such as `arialbd.ttf`.

### Embed a font

The set embeds each font once, limited to the glyphs on its pages. This keeps symbols such as `°`,
`±`, `½` and `≥` when the file includes them.

- Supply a TrueType file with `glyf` outlines and license bits permitting embedding and
  subsetting.
- PostScript outlines, collections, truncated files and cyclic glyph definitions fall back to a
  standard face.
- Missing glyphs and control characters print as `?` and go to `pdfMissing`.

The plotter stretches both original and substitute fonts to the plotted length. The font determines
how the plotter measures capital height.

| Font                                                           | Height used                                |
| -------------------------------------------------------------- | ------------------------------------------ |
| Original                                                       | Height of its capital `A`                  |
| Width-compatible substitute, such as Liberation Sans for Arial | Stated cap height, as in the command's PNG |

### If the font is missing

For SHX or a TrueType font without an embeddable file, the viewer supplies one of three unembedded
faces.

| A style's font                                                                        | The face    |
| ------------------------------------------------------------------------------------- | ----------- |
| Arial, Calibri, Segoe UI, Tahoma, Trebuchet MS, Verdana, and the sans-serif SHX fonts | Helvetica   |
| Times New Roman, Georgia, `romanc.shx`, `romant.shx` and `complex.shx`                | Times-Roman |
| Courier New, Consolas, `txt.shx` and `monotxt.shx`                                    | Courier     |

Helvetica, Times and Courier match the widths of Arial, Times New Roman and Courier New
respectively. Other known fonts use the face of their kind, scaled to the capital height and text
length. An unknown font uses Courier, like the picture's `Standard` style.

### Diagnose a question mark

The built-in faces replace characters outside Windows-1252, such as `≥`, with `?` and `pdfMissing`
reports them. Windows-1252 characters in 0x80–0x9F, such as `–` and `“`, retain their shapes. Both
cases use the width `measure_text` assigns to `?`.

`pdfFonts` in the report names the face each font plotted in: an embedded one's PostScript name,
such as `ArialMT`, or `Helvetica`, `Times-Roman` or `Courier`.

## The command

Run `tsdraft render plan.blood --pdf`. Look beside the pictures for these outputs.

| File or report field       | Contents                                       |
| -------------------------- | ---------------------------------------------- |
| `plan.pdf`                 | Whole set. Path in `outputs.pdf`.              |
| `plan.layout-<layout>.pdf` | Single sheet. Path in `outputs.layouts[].pdf`. |
| `pdfFonts`                 | Actual faces used for the sheet                |
| `pdfMissing`               | Characters the faces lack                      |

The command uses the PNG's TrueType files from the operating system or Liberation Sans, Serif or
Mono for Arial, Times New Roman and Courier New. If no file is available, check `pdfFonts` for the
standard face used.

In `tsdraft dev`, open `/drawing.pdf` for the set or `/drawing.pdf?layout=<name>` for a sheet.
Both are linked from the preview.

**If there is no PDF**, check for `--draw-no-plot` or a build with errors. If one sheet can't be
plotted, the other sheets still get their own PDFs, but the set isn't made. See
[The command](command.md).
