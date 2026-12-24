# The Drawing format

A drawing is plain data. Its JSON holds units, layers, linetypes, text styles and entities. The
builder makes it, and every check and writer works from it.

The field names below are those of the JSON, which are the builder's options in camel case.

`tsdraft render plan.blood --drawing-json` saves it as `out/plan.drawing.json`. `tsdraft render`
draws that file again, and `tsdraft write`, `write-dwg`, `plot`, `svg` and `lint` take it too.

```blood
let d = create_drawing(units: "ft")
d.on("A-WALL", color: 1) { d => d.line((0.0, 0.0), (10.0, 0.0), id: "wall-north") }
```

```json
{"dxf":"R2018","entities":[{"from":[0,0],"id":"wall-north","kind":"line","layer":"A-WALL","to":[10,0]}],"format":0,"layers":[{"color":7,"name":"0"},{"color":1,"name":"A-WALL"}],"linetypeScale":1,"linetypes":[],"units":"ft"}
```

## Format 0

**Keep the code that builds the drawing.** Format 0 can change between releases. A later version of
tsdraft may add, rename or remove fields and fail to read earlier JSON.

Use JSON for same-version copies until a stable format above 0 supports round trips with blocks and
layouts.

| Field       | Meaning                                                     |
| ----------- | ----------------------------------------------------------- |
| `format: 0` | Required shape of the data, even for a hand-written drawing |
| `dxf`       | DXF version for output                                      |

The checks identify invalid values by path. The `format` rule covers unsupported versions, unknown
`kind` values, lists that aren't arrays and missing, unexpected or mistyped fields.

For example, `entities[3]: unknown field "thickness"`. A drawing with an error isn't written.

### Fields omitted at defaults

Empty optional collections and default settings generally have no key. Drawings that use none of a
new feature's settings keep their earlier representation.

| Feature                            | When the field appears                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------- |
| `textStyles`                       | A style besides `Standard` exists.                                            |
| Text `style`, `align` and `valign` | Values differ from `"Standard"`, `"left"` and `"baseline"` respectively.      |
| Linetype `marks`                   | The pattern includes text or a shape.                                         |
| Polyline `linetypeGeneration`      | The value is `true`.                                                          |
| [`color`](colors.md)               | Override with an index 1–255, `"ByBlock"` or true color `[red, green, blue]`. |
| [`transparency`](transparency.md)  | Override with a whole percent 0–90 or `"ByBlock"`.                            |

Color and transparency apply to all entities except tables, including inserts, leaders and
dimensions. ByLayer is the implicit default.

### Blocks and references

See [Blocks](blocks.md) and [Xrefs](xrefs.md) for placement and inheritance.

| Record               | Fields                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------- |
| `blocks` entry       | `name` and `entities`. Nondefault `base` point and `attributes` when present.                |
| Attribute definition | `tag`, `value`, `layer` and text fields. `prompt` appears if different from the tag.         |
| `xrefs` entry        | `name` and `path`. An attachment can also set `attach`.                                      |
| `"insert"` entity    | `layer`, `block` and `at`. Optional `scale` as `[x, y]`, `rotation` and `attributes` by tag. |

An insert names a block or xref in `block`. Look in `drawing.entities`, a block or a sheet.
Inserts have no linetype or lineweight of their own.

### Layouts and viewports

Each entry in [`layouts`](layouts.md) holds `name`, `paper`, `viewports` and sheet `entities`.
`plotStyle` appears when different from `"monochrome.ctb"`, and `bookmark` when the sheet's
[bookmark in the PDF](plotting.md#what-a-page-holds) is not its name.

`links` appears when the sheet has [links to other sheets](plotting.md#links-between-sheets).
Each link holds `at`, a rectangle `[x0, y0, x1, y1]` in paper units or an entity `id`. It also
holds the target `layout`, and can carry a `view` rectangle of that sheet and a `title`.

Each viewport has a `layer`, paper-space `corner`, `width` and `height`, model-space `center` and
a `ratio`. It can also carry an `id`, `frozenLayers` and `twist`.

### Dimension records

See [Dimensions](dimensions.md) for all dimension kinds. The `dimensionStyles` collection stores
these settings.

| Group               | Fields                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| Required            | `name`, `textHeight`, `arrowSize`, `extensionOffset`, `extensionBeyond`, `textGap`, `precision`       |
| Optional appearance | `textStyle`, `arrowhead`, `scale`, `dimensionLineweight`, `extensionLineweight`                       |
| Optional values     | `prefix`, `suffix`, `suppressZeros`, `feetInchZeros`, `measurementScale`, `fraction`, `fractionScale` |
| Optional placement  | `textPlacement`, `textFit`, `textMove`                                                                |

Dimension entities in model space and layouts share `layer` and `style`. They have no entity
linetype or lineweight.

Optional overrides include `text`, `textBelow`, `textAt`, `textMove`, `textPlacement` and `scale`.

| Kind                   | Geometry                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| `"linear-dimension"`   | `from`, `to` and a point `line` on the dimension line. Use `angle` to measure off the X axis. |
| `"aligned-dimension"`  | `from`, `to` and `offset`                                                                     |
| `"ordinate-dimension"` | `axis`, `origin`, `feature` and `leaderEnd`                                                   |

For a linear dimension, `angle` accepts −360° to 360°. The builder normalizes it to at least 0° and
less than 360°.

### Leader records

[Leaders](leaders.md) use `leaderStyles`. Find `"leader"` entities in model space or on layouts.
Like dimensions, they omit their own linetype and lineweight.

| Style group             | Fields                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------- |
| Required                | `name`, `textHeight`, `arrowSize`, `landing`, `gap`                                         |
| Optional note and line  | `textStyle`, `arrowhead`, `attachment`, `direction`, `verticalAttachment`, `frame`, `shaft` |
| Optional block and size | `block`, `blockConnection`, `blockScale`, `scale`                                           |

A leader has `layer`, `style`, `at` where the shafts meet, and `shafts` as lists of points
starting at each tip.

- A note stores `text` as paragraphs from the top. A block leader replaces `text` with `block` and
  optional `attributes`.
- The far root's shafts appear as `farShafts` when set.
- Overrides include `side`, `attachment`, `verticalAttachment`, `width`, `frame`, `mask`, `shaft`,
  `textStyle`, `textHeight`, `arrowSize`, `landing` and `gap`.

### Tables and paragraphs

A [`"table"`](tables.md) belongs to model space or a layout. Blocks cannot hold tables.

| Record                  | Fields                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| Table                   | `layer`, `style`, `at`, `columns` and `rows`                                                            |
| Row                     | One entry per column. String, cell object or `null` for a position covered by a span.                   |
| Optional table settings | `rotation`, `title`, `titleHeight`, `header`, `headerHeight` and `rowHeights`                           |
| `drawing.tableStyles`   | `name` and `textHeight` with optional `textStyle`, margins and cell styles `title`, `header` and `data` |

A [`"paragraph"`](paragraphs.md) can appear in model space, a block or a layout. It stores
`layer`, `at`, `height`, `value` and `rotation`, plus any `linetype` and `lineweight`. Paragraph
breaks in `value` use `\P`.

Optional keys include `width` and `style`, `align` for `"center"` or `"right"`, `valign` for
`"middle"` or `"bottom"`, `lineSpacing` other than 1 and `lineSpacingStyle` set to `"exactly"`.

### Images and underlays

Both carry `layer`, file `path`, lower-left `at` and any frame `linetype` and `lineweight`. Other
placement settings include `rotation`, a `clip` point list and `invertClip`.

| Kind                         | Size and visibility                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| [`"image"`](images.md)       | File `pixels` and drawing `width` and `height`. Optional `transparent` and `invertClip` appear when true. |
| [`"underlay"`](underlays.md) | `pageSize` in inches. Optional `page`, `scale`, `fade`, `contrast`, `monochrome` and `on`.                |

Images can appear in model space, blocks or layouts. `imageFrame: false` on the drawing hides
all image frames. When present, the drawing's `underlayFrame` is `false` or `"screen"`.

### Hatches, wipeouts and masks

A `"hatch"` has `layer`, `loops` and any `linetype` and `lineweight`. Each loop contains
`{ points }` with one entry in `bulges` per side if it has arcs. A nonsolid hatch adds `pattern`
or `gradient`.

| Choice             | Representation                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Named pattern      | `{ name }` with optional `scale`, `angle` and `origin`                                                                         |
| Spaced lines       | `{ spacing }` with optional `angle`, `crossed` and `origin`                                                                    |
| Drawing `patterns` | Each definition has `name`, optional `description` and `lines`. Each line has `angle`, `base`, `offset` and optional `dashes`. |
| Gradient           | `colors` as two RGB triples, or `color` and `tint`, plus `name`, `angle` and `centered` where set                              |

A `"wipeout"` carries `layer` and `points`. `wipeoutFrame: false` hides all wipeout frames.

For text backgrounds, paragraphs can set `mask` and dimension styles can set `textMask`. See [Fills,
wipeouts and masks](fills.md).

### Curves and points

These entities carry `layer` and can have `linetype` and `lineweight`. See
[Ellipses and splines](curves.md) and [Points](points.md).

| Kind                      | Geometry                                                                         |
| ------------------------- | -------------------------------------------------------------------------------- |
| `"ellipse"`               | `center`, `majorAxis`, `ratio`. An arc adds `startParameter` and `endParameter`. |
| `"spline"` through points | `fitPoints` with optional `startTangent`, `endTangent` and `closed`              |
| `"spline"` by controls    | `controlPoints`, `degree` and `knots`, with optional `weights` and `closed`      |
| `"point"`                 | `at` and optional `rotation`. The drawing's `pointStyle` applies to all points.  |

## Ids

To name an entity, pass `id` to the call that draws it.

```blood
d.circle((5.0, 5.0), 2.0, id: "column-A1")
```

An id stays with the entity even if edits change its index in `drawing.entities`. Diagnostics
include the id. In SVG, look for `data-id` beside `data-entity` on the entity's element.

- Use 1 to 64 characters from A–Z, a–z, digits, `.`, `-` and `_`.
- Choose a unique id across the drawing. The builder preserves case but treats `Door-1` and `door-1`
  as the same id.
- If you omit the id, the builder leaves it unset.

The rules `id` and `duplicate-id` report a problem with one. DXF writers omit ids.

### An id gives a handle

The leading CAD app identifies each object in an R2018 DXF by its handle, a hexadecimal number
unique to the drawing.

Suppose another drawing attaches yours as an xref. A dimension in that drawing stores only the
handle of the entity it measures in yours.

#### What stays linked

With an id, the entity's handle depends on that id alone. For `column-A1` it is always
`1C53484D4C9BAB`.

The entity keeps its handle even when you change the entity itself. Adding, removing or reordering
other entities, layers, linetypes or text styles also leaves the handle unchanged.

| Change               | Effect on the handle                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| Rename the id        | The entity gets a new handle.                                                                        |
| Change only the case | `Door-1` and `door-1` give the same handle.                                                          |
| Assign the first id  | The id replaces the counted handle with a stable one. Other drawings lose their links to the entity. |

The leading CAD app decides where to place linked dimensions after an xref reload. Dimensions on
line ends or circle quadrants follow the entity when it moves.

A dimension may lose its target if the entity changes kind or a polyline gains, loses or reorders
vertices.

**Without an id**, the entity gets the next handle in a sequence that starts at 1 and counts the
tables first. Adding a layer or an earlier entity changes that handle.

The app may leave a dimension in place or attach it to the new owner of the old handle. Neither case
triggers a warning.

If no entity has an id, the writer counts every handle and sets `$HANDSEED` to the next one.

#### Derive a stable handle

To work out an id's handle, start with the lowercase id.

1. Hash its ASCII bytes with 64-bit FNV-1a. Use `cbf29ce484222325` as the offset basis and
   `100000001b3` as the prime.
2. Substitute the hash `h` into this formula for the handle.

```text
2^52 + ((h AND (2^52 - 1)) XOR (h >> 52))
```

For `column-A1`, `h` is the hash of `column-a1` and the handle is `1C53484D4C9BAB`.

Future versions of tsdraft will keep giving the same handle because other drawings may depend on it.

These objects also derive stable handles from names.

| Reference                           | Objects                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| [Blocks](blocks.md#handles)         | A block's own objects, its attribute definitions and the attributes of an insert with an id |
| [Dimensions](dimensions.md#handles) | Dimension styles and the blocks that hold dimension pictures                                |
| [Leaders](leaders.md#handles)       | Leader styles and arrowhead blocks                                                          |

#### Handle ranges and collisions

Handles from ids range from `10000000000000` to `1FFFFFFFFFFFFF`, well above counted handles.
Drawings with ids use `20000000000000` as `$HANDSEED`. The leading CAD app assigns new handles from
that seed upward.

Among a million ids, the chance of two sharing a handle is about 1 in 10,000. The app discards
drawings with duplicate handles.

The builder refuses the second id. For `id-handle`, change one of the two ids it
names.

The R12 writer writes no handles. The rule holds for a drawing made for R12 all the same, because
any drawing can be written as R2018.

## Canonical JSON

The JSON of equal drawings is the same text. `tsdraft canonical drawing.json` puts a file in this
form.

- No whitespace between tokens.
- Object keys sorted by UTF-16 code unit.
- The shortest number that reads back the same, except negative zero stays `-0`.
- Nothing written for a field at its default.

A drawing read back from its JSON gives the same DXF. Of a repeated key, the last value counts.

## What a diagnostic carries

Every diagnostic has a `rule`, a `severity` and a `message`. Entity diagnostics also identify the
affected entity.

A message names a field as Blood's calls do: `text_height` is `textHeight` in the JSON. A key in quotes
is a key of a standard's JSON.

| Field    | Meaning                                                                    |
| -------- | -------------------------------------------------------------------------- |
| `entity` | Index in `drawing.entities` or the containing block's or layout's entities |
| `block`  | Name of the containing block, if any                                       |
| `layout` | Name of the containing layout, if any                                      |
| `id`     | Entity id, if set                                                          |
| `call`   | The file and line of the call that drew or defined it, where known         |

```json
{"rule":"zero-length","severity":"warning","message":"line #1: the line has no length","entity":1,"id":"stub"}
```

| Problem location     | Diagnostic fields                          |
| -------------------- | ------------------------------------------ |
| Block definition     | `block`                                    |
| Attribute definition | `block` and `attribute` tag                |
| Layout               | `layout`                                   |
| Viewport             | `layout`, `viewport` index and `id` if set |

### Trace a failed call

When a drawing call breaks a rule, the build fails with one diagnostic: its `rule`, a message and
the file and line of the call.

That is the first call that was refused. Nothing after it was drawn,
so other problems can follow once it is fixed.
