# tsdraft docs

Choose what you want to draw, change or check. `tsdraft docs leaders` prints a page, and
`tsdraft docs d.leader` a call with its options.

## Start here

- [Blood for drawings](blood.md) — what to know of the language to write a drawing, on one page.
- [Draw with an agent](guide.md) — write a drawing and inspect the result.
- [Run `tsdraft`](command.md) — choose `render`, `dev`, `write` or the MCP tools.
- [Read a build report](command.md#the-json) — find counts, bounds and diagnostics.
- [The drawing's data](format.md) — read its JSON, and what an entity ID keeps.
- [Look up a rule](rules.md) — find what triggered a warning or stopped a build.

## Drawing

| To draw or place                                            | Open                                  |
| ----------------------------------------------------------- | ------------------------------------- |
| Arcs, rounded corners, wide lines, clouds or donuts         | [Polylines](polylines.md)             |
| Elliptical arcs or a curve through survey shots             | [Ellipses and splines](curves.md)     |
| Benchmarks and survey symbols                               | [Points](points.md)                   |
| A reusable symbol with editable attributes                  | [Blocks and inserts](blocks.md)       |
| Hatches, gradients or clear space behind text               | [Fills, wipeouts and masks](fills.md) |
| An indexed or RGB color, or a block that inherits its color | [Colors](colors.md)                   |
| A partially transparent object                              | [Transparency](transparency.md)       |
| A raster image                                              | [Images](images.md)                   |
| A page from a PDF                                           | [Underlays](underlays.md)             |
| Another drawing as a reference                              | [Xrefs](xrefs.md)                     |

## Text, dimensions and tables

| Task                                                 | Open                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| Measure a label or find overlaps                     | [Text](text.md)                                                           |
| Wrap notes, write a list or set columns              | [Paragraphs](paragraphs.md)                                               |
| Show a length, radius, diameter, angle or coordinate | [Dimensions](dimensions.md)                                               |
| Find a dimension on blank paper                      | [Inspect dimensions](dimensions.md#a-dimension-that-measures-blank-paper) |
| Point to a feature with a note or symbol             | [Leaders](leaders.md)                                                     |
| Lay out a schedule or legend                         | [Tables](tables.md)                                                       |

## Sheets

- [Layouts](layouts.md) — choose paper, place viewports and set their scale.
- [Title blocks](title-blocks.md) — fill in sheet fields or reuse a border from an xref.
- [Plotting](plotting.md) — make a PDF of a sheet or a set.

## Standards and checks

- [Standards](standard.md) — define layers, pens and styles, and check a drawing against them.
- [Layer names](layer-names.md) — check characters and find duplicates reported by `AUDIT`.
- [Checks of intent](intent.md) — check a footprint against its setbacks on every build.

## A firm's files

- [Read a DXF or DWG](reading.md) — see what is on its sheets.
- [Edit an existing drawing](editing.md) — change entities and check a copy with `tsdraft write`.
- [Fit notes around a crowded sheet](editing.md#callouts-placed-clear) — find clear positions for
  callouts.
