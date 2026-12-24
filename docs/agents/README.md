# Rules for changing tsdraft

These rules hold for every change. The rules of one part of the library are in a page of its
own, and each is as binding as these: before you change a part, read its page. A change to
`lint`, to the pictures or to a writer often touches several.

All paths are from `blood/`. `scene*.blood` means every file whose name starts so.

| Part | Its files, among them | Page |
| --- | --- | --- |
| The builder, and what it refuses | `builder*.blood`, `author-*.blood` | [builder.md](../../blood/builder.md), then the page of what it builds |
| Handles from ids and names, blocks, inserts, attributes and xrefs | `rules.blood`, `builder-handles.blood`, `block-walks.blood` | [handles.md](handles.md) |
| The DXF writers: what each kind of thing writes, and which handles must never change | `cad-dxf*.blood`, `dxf-r2018.blood`, `dxf-r12.blood` | [handles.md](handles.md), then the page of each kind written |
| Layouts, viewports, papers, dimensions, leaders and arrowheads | `cad-dxf-layouts.blood`, `cad-dxf-dimensions.blood`, `cad-dxf-leaders.blood` | [sheets.md](sheets.md) |
| The pictures: a view's clip and cull, the measure of a text, paragraphs, fonts, dashes, marks and shapes | `scene*.blood`, `text-measure.blood`, `paragraph-layout.blood`, `shx.blood` | [pictures.md](pictures.md), for a sheet also [pdf.md](pdf.md) |
| The text and dimension warnings, callouts and the checks of intent | `inspect*.blood`, `callouts*.blood`, `intent*.blood` | [checks.md](checks.md) |
| A standard, and what the builder and `lint` do under one | `standard*.blood`, `builder-standard*.blood`, `lint-standard*.blood` | [standard.md](standard.md) |
| Any walk of a drawing, which must stay bounded, and data of the wrong shape | `lint*.blood`, `model-schema.blood`, `scene-boxes.blood` | [bounded.md](bounded.md) |
| The readers | `import-dxf*.blood`, `dwg-read*.blood`, `dwg-decode.blood`, `read-part*.blood` | [reading.md](reading.md) |
| The DWG writer and the editors | `dwg*.blood`, `dxf-edit*.blood`, `edit-additions*.blood` | [reading.md](reading.md#clean-room-rules-for-dwg) |
| Images, PDF underlays, hatches, gradients, wipeouts and masks | `raster.blood`, `scene-hatch.blood`, `scene-gradient.blood`, `scene-figures.blood` | [images-fills.md](images-fills.md) |
| The plot to PDF and the TrueType reader | `plot*.blood`, `page*.blood`, `pdf.blood`, `truetype*.blood` | [pdf.md](pdf.md) |
| The command, its preview server and MCP | `command*.blood`, `cli-*.blood` | [command.md](command.md) |
| What an agent using tsdraft reads: the skill, the guide, `--help` and the words of a refusal | `docs/`, `blood/skills/`, `command-help.blood`, `command-mcp.blood` | [agent-text.md](agent-text.md) |

## Output is fixed

- A drawing makes the JSON, DXF, DWG, SVG and PDF that tsdraft 0.9.1 made from the same calls, and is
  refused by the same rule. Its messages are 0.9.1's, with [Blood](agent-text.md#what-a-message-shows)
  where those showed TypeScript. The answers of 0.9.1 are recorded in
  [blood/reference](../../blood/reference/README.md). Never edit a recorded answer to make a test
  pass. Where 0.9.1 was wrong, fix it, record the new answer and say why in
  [CHANGED.md](../../blood/reference/CHANGED.md).
- Floating point is part of the output. Blood's own `sin`, `cos`, `atan2` and `hypot` differ from the
  reference in the last digit for some arguments, so use the ones in `js-math.blood`. Keep the order
  of a sum: another order gives other bits.
- Before finishing a change, run the commands in
  [Build and verify](../../blood/README.md#build-and-verify). A test that bounds how long something
  takes must allow for a loaded machine.

## Rules for every part

- Model coordinates have Y up and angles in degrees counterclockwise, as DXF has. Only the pictures
  flip Y.
- DXF has one writer for each version: `dxf-r12.blood` for AC1009, and `cad-dxf*.blood` over
  `dxf-r2018.blood` for AC1032, the default. R12 is frozen. A new feature is for R2018 only, and `lint`
  refuses an R12 drawing that uses it. Check that an entity or header variable exists in the version
  before writing it.
- AC1032 needs every handle unique, every owner (330) and pointer (340, 350, 390) to resolve, and
  `$HANDSEED` above the highest handle. The leading CAD app also discards the whole file if a LAYER has
  no 390 plot style pointer.
- A rule the leading CAD app enforces has its words once, in `rules-data.blood`. The builder checks it
  at the call, so the refusal names the caller's line, and `lint` checks it again for a drawing that
  came as JSON. The writers refuse a drawing with a lint error. Test a new rule both ways.
- The writers print numbers with 6 decimals. `lint_written` is that rounding, and `lint` judges sizes,
  points and arc angles as written. A new check on a number must do the same. One exception: a
  paragraph's line-spacing factor is judged as given, from 0.25 to 4, since both ends have 6 decimals
  and no factor in the range rounds out of it.
- The leading CAD app reads two exponent digits from DXF, so no number may be written as 1e100 or
  more. `lint` refuses one in a drawing. A number a writer works out for itself, such as an extent,
  goes through `cad_readable` in `cad-dxf-spaces.blood`.
- `rule_name` in `rules.blood` holds what the leading CAD app does with the characters of a name. It
  gives a `key`, which decides whether two names are the same, an `audit` key, which decides whether
  that app's `AUDIT` calls two names duplicates, and a key for a layout's name. Names of layers,
  linetypes and text styles all go through it. Never compare them with `ascii_lower_str()`.
- The `audit` key follows only the kinds of pair [layer-names.md](../layer-names.md) lists, and must
  never call two names duplicates when `AUDIT` does not. Add a kind only when `AUDIT` reports every pair
  of that kind.
- A text holds its own width factor and oblique angle in the file, so the writers copy them from its
  style.
- Passing ezdxf or another parser proves little: the leading CAD app discards files they accept.
- Every file, font, picture and CAD drawing is untrusted input. Check a count, an offset and a length
  against the bytes before using it, and fail with a `DrawingError` that says what is wrong. Never trap.
- The command draws its own PNGs and needs no program but the Blood toolchain. Add no dependency
  outside Blood's own packages.
- `examples/site-plan` is the sheet an agent copies, so it must read as a model: the site in model
  space at its true size, annotation sized by the view it names, and everything that belongs to the
  paper inside the layout, in paper units. Its border and title block are the standard's, placed by
  `title_block()`. Never draw a sheet in model space there.
- Blood is young. When the compiler is wrong, put the smallest case in
  [COMPILER-NOTES.md](../../blood/COMPILER-NOTES.md) and work around it.
