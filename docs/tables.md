# Tables

Use `d.table` in an R2018 drawing for a schedule, legend or calculation. A drafter can edit cells,
resize columns and add rows with CAD table commands.

This door schedule has four columns. The SIZE header spans two columns, D2 spans two rows and the
last cell holds a block.

```blood
let d = create_drawing(units: "in")
d.layer("A-ANNO-SCHD", color: 7)
d.text_style("NOTES", "Arial")
d.block("SWATCH-CONC") { d => d.rect((0.0, 0.0), 1.0, 0.5) }

d.table_style("SCHEDULE", text_style: "NOTES", text_height: 0.1,
    title: CellStyle { text_height: 0.15 },
    header: CellStyle { lineweight: 0.35 },
    data: CellStyle { align: "left", valign: "middle" })

d.layout("A-601", paper: "ARCH D") { d, _ =>
    d.on("A-ANNO-SCHD") { d =>
        d.table(style: "SCHEDULE", at: (1.0, 22.0), columns: [0.6, 0.8, 0.8, 2.4],
            title: "DOOR SCHEDULE",
            header_cells: [cell("MARK"), cell("SIZE", columns: 2), covered(), cell("NOTES")],
            cells: [
                [cell("D1"), cell("3'-0\""), cell("7'-0\""), cell("SOLID CORE, 20 MIN. RATED, CLOSER")],
                [cell("D2", rows: 2), cell("2'-8\""), cell("6'-8\""), cell("HOLLOW CORE")],
                [covered(), cell("2'-6\""), cell("6'-8\""), cell("", block: "SWATCH-CONC")],
            ])
    }
}
```

**Check the sheet.** In A-601, the two size columns sit beneath one heading. The second D2 row
starts with `covered()` so the widths still line up.

When every cell is plain text, give `header` and `rows` as texts: `rows: [["D1", "SOLID CORE"]]`.

## A table style

Define a named style with `d.table_style(name, ...)` before the first table that uses it. Each
name must be unique. The leading CAD app reserves `"Standard"`. tsdraft writes that style
alongside yours, but you cannot define or use it.

| Option              | What it sets                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| `name`              | The style's name, held to the rules of a dimension style's name.                                 |
| `text_style`        | The text style of its cells. `"Standard"` unless given.                                          |
| `text_height`       | The height of its cells' capitals, for each kind of row that gives none. Greater than 0.         |
| `horizontal_margin` | The room between a cell's sides and its content. A third of `text_height` unless given.          |
| `vertical_margin`   | The room between a cell's top and bottom and its content. A third of `text_height` unless given. |
| `title`             | The cell style of the title row.                                                                 |
| `header`            | The cell style of the header row.                                                                |
| `data`              | The cell style of the data rows.                                                                 |

### Set cell defaults

Title and header cells center their contents both ways. Data cells start at the top center.
Override them separately in `title`, `header` or `data`, each a `CellStyle { ... }`.

| Cell setting                | Options                           |
| --------------------------- | --------------------------------- |
| `text_style`, `text_height` | Typeface style and text size      |
| `align`                     | `"left"`, `"center"` or `"right"` |
| `valign`                    | `"top"`, `"middle"` or `"bottom"` |
| `color`, `fill`             | Color index from 1 to 255         |
| `lineweight`                | Border thickness in millimetres   |

## A table

`d.table(...)` draws a table on the current layer, its upper left corner at `at`.

| Field           | What it sets                                                                     |
| --------------- | -------------------------------------------------------------------------------- |
| `style`         | A table style of the drawing.                                                    |
| `at`            | Its upper left corner.                                                           |
| `rotation`      | Degrees counterclockwise. 0 unless given.                                        |
| `columns`       | The width of each column, from the left.                                         |
| `title`         | The title, in one cell across every column. Missing, the table has no title row. |
| `header`        | The header row, a text for each column. Missing, the table has no header row.    |
| `header_cells`  | The header row as cells.                                                         |
| `title_cell`    | The title as a list of one cell.                                                 |
| `rows`          | The data rows, from the top, each a text for each column.                        |
| `cells`         | Data rows of [cells](#fill-a-cell-or-span), below any `rows`.                    |
| `title_height`  | The least height of the title row.                                               |
| `header_height` | The least height of the header row.                                              |
| `row_heights`   | The least height of each data row, or 0.0 for as tall as its cells need.         |

### Fill a cell or span

Each row holds a cell for each column. `cell("TEXT")` is a cell. It takes these options.

| Option            | What it sets                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `block`           | A block of the drawing in place of a text: `cell("", block: "SWATCH")`. It takes no attribute values. |
| `block_scale`     | The block's scale. Missing, the block is scaled to fit the cell, less its margins.                    |
| `columns`         | How many columns it spans, to the right. 1 unless given.                                              |
| `rows`            | How many rows it spans, down. 1 unless given.                                                         |
| `align`, `valign` | Where its content sits in it, in place of its row's cell style.                                       |
| `text_height`     | The height of its text's capitals.                                                                    |
| `color`           | The color index of its text.                                                                          |
| `fill`            | The color index it is filled with, as a swatch.                                                       |

Keep one entry per column, even across a span. Put `covered()` in each covered position so
the cells after it stay in their columns.

Keep each span entirely within the header or entirely within the data rows.

## How a table is laid out

To place something beneath the table, look at how low it comes in the picture, and leave room. An
edit in the leading CAD app lays the table out again, following these rules.

### Text and row height

- Text wraps at the column width minus two horizontal margins. A long word breaks before the first
  character whose ink would cross the boundary.
- Allow the greater of the text box and four thirds of the text height, plus two vertical margins.
  For a block, allow the scaled block height plus those margins.
- The tallest cell sets the row height, subject to its specified minimum. Extra height from a
  spanning cell goes into the last covered row.

### Blocks and borders

- `align` and `valign` place a block by its box. Scaling to fit includes its geometry on
  nonplotting layers.
- Tables in referenced drawings also show the blocks in their cells.
- A shared border uses the lineweight of the row below it. Adjacent pieces join while the
  lineweight matches.

## What is refused

| Rule                    | What it reports                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------- |
| `table-style`           | A table style that cannot be written, or one in an R12 drawing.                       |
| `duplicate-table-style` | A second table style of a name the drawing has, compared as the leading CAD app does. |
| `undefined-table-style` | A table whose style the drawing does not have, or that names `"Standard"`.            |
| `table`                 | Invalid rows, spans or block cells, or a table inside a block or an R12 drawing.      |

For a `table` error, check the rows and cells.

- Give each row one cell per column.
- Keep spans inside the table and clear of other spans.
- Use `covered()` only where a span covers the cell.
- Check that each block cell names a defined block and that fitting it leaves a nonzero scale.
