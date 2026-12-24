# Layouts, dimensions and leaders

Rules for agents who change layouts, viewports, papers, dimensions or leaders.
[README.md](README.md) has the rules that hold for every change. Paths are from `blood/`. The keys of
their handles are in [handles.md](handles.md): never change one.

## Layouts

- A layout is a sheet: its paper, its viewports and the entities drawn on it in paper units.
  `cad-dxf-data.blood` has the papers with the name the leading CAD app stores for each. Add a paper only
  when `DWG To PDF.pc3` has it, and with the name the plotter gives it.
- That app compares layout names by a table of its own, the `layout` key of `rule_name`, which is not the
  key of a layer.
- The DXF holds the first layout in `*Paper_Space`, with its entities among model space's and marked
  with group 67, and every other in a block `*Paper_Space0` and on.
- A viewport holds the height of its view and no scale. The scale is worked out from the numbers as they
  are written.

## Dimensions

- A dimension holds its two points, its style and its text. The writers add the block of its picture,
  which the leading CAD app shows and which an xref or an insert of the file needs. That app draws
  nothing for a dimension inside another drawing's block, so one is refused there.
- `cad_picture` in `cad-dxf-dimensions.blood` is the one place that says what that app draws, and
  `cad_measure` what string it writes. The writers, the pictures, the extents and the checks all read
  them, from the numbers as they are written.
- What a dimension reads (group 42) and the direction of its text are written with 15 significant digits:
  near enough to that app's own, and few enough that the double it reads from them can be worked out
  exactly. Every number of a picture must stay under 1e100, which `dimension-problem.blood` checks for
  the builder and `lint` alike.
- A style's sizes are paper sizes and its `scale` is that app's overall scale.
- A linear or aligned dimension can move tight text outside along the line, on a leader or free of the
  line. The first and last can also turn closed arrows out. For other placements `lint_arrow_room`
  refuses closed filled arrows that may not fit.
- Text placed by hand keeps the saved point (group 11) apart from the middle the picture uses. Group 70
  bit 128 records it. Write the dimension's own text movement in `DSTYLE` group 279, a zero too, beside
  its scale.
- A style in architectural units writes feet and inches with the fraction on the line. The dimension
  holds no text of its own, so that app measures it again when its points move.

## Leaders

- A leader holds its note, its point, its shafts and its own sizes, and is written as a multileader with
  no picture. The note is a paragraph, laid out by `layout_paragraph` and held where the multileader
  holds it, so its lines follow every rule of a paragraph's.
- A mask is drawn first in the leader's group, so it hides what is drawn before the leader and none of
  the leader.
- A block in place of the note is placed from its own outline, read once and cut at a limit.
- A style's sizes are paper sizes times its `scale`, and the file holds them multiplied out with a scale
  of 1. The writers add the app's own `Standard` and its dictionary with the first style.
- A leader is refused inside a block.
