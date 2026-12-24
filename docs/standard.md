# Standards

Use a standard to share a firm's layer settings, pens, linetypes, text roles, scales, dimension
styles, title blocks and sheet formats. Each drawing selects entries by name and inherits their
properties.

**Write `standard()` beside the drawing** so the [command](#the-command) can check it. The builder
checks calls while you draw.

CAD file rules always apply. A firm's extra rules can fail even when the file is written and the
leading CAD app opens it.

## A standard of your own

Extend the built-in standard with the entries your drawing needs.

```blood
pub fn standard() -> ModelStandard fails { DrawingError } {
    ModelStandard.define("""
        {
        "id": "acme",
        "version": "2026.1",
        "extends": "tsdraft/standard.json",
        "disciplines": { "A": { "title": "Architectural" } },
        "layers": {
            "A-WALL": { "color": 2, "pen": "bold", "discipline": "A" },
            "C-ROAD-CNTR": null
        },
        "textRoles": { "note": { "font": "romans.shx", "height": 0.1 } }
        }
    """)?
}

pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = standard()?.drawing(units: "ft")
    d.on("A-WALL") { d => d.rect((24.0, 30.0), 52.0, 44.0) }
    d
}
```

A child can add entries, replace an **entire** entry by reusing its name or remove it with `null`.
`standard()` gives it to [the command](#the-command) to check.

For a complete sheet, [`examples/site-plan`](../examples/site-plan/site-plan.blood) adds `V-TREE`
and `C-ANNO-REVS` to the built-in standard.

## `ModelStandard.define`

`ModelStandard.define(json)?` checks a standard's JSON against its parent and resolves it.
`ModelStandard.named("tsdraft/standard.json")?` is the built-in one. `tsdraft standard acme.json`
checks a standard kept in a file of its own, and `--resolved` prints it without its parent.

### Diagnose a definition error

Look for `DrawingError` diagnostics with rule `standard`. Each `item` identifies a path such as
`layers["A-WALL"].pen`. The message lists the first ten problems.

A layer's name is found whatever its case, like in the leading CAD app, and keeps the declared
spelling.

### Supply referenced files

A document that extends the built-in standard needs nothing else. For other references, give the
files' contents as a second argument, `ModelStandard.define(json, files)?`: JSON keyed by the
**exact string** in the document.

| Reference                                                               | Value to supply     |
| ----------------------------------------------------------------------- | ------------------- |
| `extends`                                                               | The resolved parent |
| Title block `block` or `preview`                                        | The drawing's JSON  |
| `"tsdraft/standard.json"` or `"tsdraft/title-blocks/plain-arch-d.json"` | Already supplied    |

### Compare standards by hash

`hash` is the SHA-256 of the values used in checks. It excludes `id`, `version`, `title`,
discipline titles and descriptions on pens, layers, text roles and dimension styles.

A linetype's `description` counts because the CAD `LINETYPE` command displays it.

### Get completions in a JSON editor

`standard.schema.json` in the package describes an unresolved document, for an editor's `$schema`.
`tsdraft standard` also checks cross-references, names that collide in CAD and whether one box fits
inside another.

## The document

Write a standard as one JSON object. Use `paperUnits` for paper lengths and a plain number for each
ratio, such as `120` for 1" = 10'.

Always choose a lineweight from the leading CAD app's millimetre values, even when the standard uses
inches.

| Field                   | What it holds                                                                  | Default                    |
| ----------------------- | ------------------------------------------------------------------------------ | -------------------------- |
| `$schema`               | The JSON Schema of the document                                                | none                       |
| `id`                    | 1 to 128 letters, digits, `.`, `-`, `_`, `@` and `/`, so a package name is one | required                   |
| `version`               | 1 to 64 characters                                                             | required                   |
| `title`                 | For people                                                                     | the `id`                   |
| `extends`               | The parent                                                                     | none                       |
| `paperUnits`            | `"in"` or `"mm"`. A child keeps its parent's                                   | required without `extends` |
| `minTextHeight`         | The general minimum text height on the full-size sheet, in paper units         | required without `extends` |
| `issueSize`             | `"full"` or `"half"` for the issued set                                        | optional                   |
| `fontFiles`             | Paths to regular TrueType files in the project, in lookup order                | optional                   |
| `linetypeScale`         | A dash plots its pattern's length times this, at every scale                   | `1`                        |
| `plotStyle`             | The [plot style table](layouts.md#the-page-setup) of each layout               | `"monochrome.ctb"`         |
| `sheetFiles`            | `"one-drawing"` or `"sheet-per-file"`                                          | `"one-drawing"`            |
| `defaultSheetFormat`    | The sheet format of a layout that names none                                   | none                       |
| `defaultDimensionStyle` | The dimension style of a dimension that names none                             | none                       |
| `disciplines` and on    | The sections below, each an object of entries by name                          | `{}`                       |

### Supply project fonts

List up to 64 `fontFiles` paths relative to the project root. Use `/` between folders and at most
512 characters per path, for example `"type/Notes.ttf"`.

The [command](command.md#supplying-a-projects-fonts) tries these paths after the project's `fonts/`
folder. Definitions store no font bytes. Roles still select from the
[fonts](text.md#styles-and-fonts).

A child inherits or replaces the entire list. Use `[]` to clear it.

### Validate names and comments

Unknown fields cause errors at every level. Resolution removes the optional `$comment` string. Omit
it from maps such as `layers`, where every key names an entry.

- Keep control characters and characters above U+FFFF out of `id` and `version`.
- Discipline, pen, role, scale, dimension style, title block, format and zone IDs take 1–64
  letters, digits, `.`, `-` or `_`. Case-only differences within a section conflict.
- Layer and linetype names follow R2018 layer naming rules. Avoid pairs `AUDIT` would merge. Layer
  `0` cannot belong to a standard.

### Sections

#### Disciplines, pens and linetypes

| Section       | Example                                                                | Meaning                                                                                   |
| ------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `disciplines` | `"C": { "title": "Civil" }`                                            | Groups entries by drawing type. Omit `discipline` for shared entries.                     |
| `pens`        | `"heavy": { "lineweight": 0.7 }`                                       | Named lineweight with optional `description`                                              |
| `linetypes`   | `"DASHED": { "description": "Dashed __ __", "pattern": [0.5, -0.25] }` | Multiply lengths by `linetypeScale` on paper in every viewport. `Continuous` is implicit. |

#### Layers

For example, `"C-PROP": { "color": 7, "linetype": "PHANTOM", "pen": "heavy", "discipline": "C" }`
is an entry in `layers`.

- `color` is a required index from 1 to 255.
- `linetype` defaults to `Continuous`. Omitting `pen` gives the CAD application's `Default`
  lineweight.
- `plot` defaults to `true`. Set off, frozen and locked states in the drawing.

#### Text roles and minimum sizes

In `textRoles`, define an entry such as `"note": { "font": "Arial", "height": 0.09375 }`. Choose one
of the [fonts](text.md#styles-and-fonts) and optionally set `widthFactor` and `obliqueAngle`.

A capital prints at `height`, at least `minTextHeight`. The role ID becomes an uppercase style
name such as `NOTE`. Avoid `standard` because every drawing already has `Standard`.

To allow smaller revision entries, set `minTextHeight` on that role alone. For example,
`"revision": { "font": "Arial", "height": 0.0625, "minTextHeight": 0.0625 }` permits 1/16 in entries
under a 3/32 in minimum.

The main minimum still applies elsewhere, including fixed title block captions. Each discipline's
height must meet the minimum it inherits or sets.

Record a half-size issue with `issueSize: "half"`. A 3/32 in note prints at 3/64 in on that set. Run
`tsdraft docs text-sizes report.json` to see both heights.

Specify all heights at full size. The drawing, exported PDF and checks stay at full size.

#### Scales and dimension styles

A `scales` entry such as `"1in-10ft": { "label": "1\" = 10'", "ratio": 120 }` needs a positive
`ratio` and a `label` of at most 64 characters.

For `dimensionStyles`, select the text role and settings below.

| Setting                                                 | Fields                                                                                                                        |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Text and marks                                          | `role`, `arrowhead` and paper lengths `arrowSize`, `extensionOffset`, `extensionBeyond` and `textGap`                         |
| [Text position](dimensions.md#a-text-that-does-not-fit) | `textPlacement`, `textFit`, `textMove`                                                                                        |
| Pens                                                    | `dimensionLineweight`, `extensionLineweight`                                                                                  |
| `writing` per drawing unit                              | `precision`, `prefix`, `suffix`, `suppressZeros`, `measurementScale` and, for feet and inches, `fraction` and `fractionScale` |

A style only works with drawing units listed in `writing`.

On layouts, the style name is its uppercase ID, such as `DIMS`. Model-space names add the scale, as
in `DIMS-1in-10ft`. Reserve `standard` and avoid collisions across styles and scales.

#### Title blocks and sheet formats

Each entry in `titleBlocks` describes a generated block or a referenced drawing, the fields to
fill, `drawingArea` and `box`. See [Title blocks](title-blocks.md#the-title-block-of-a-standard).

An entry in `sheetFormats` selects paper, a title block, optional `plotStyle` and named zones. Use
`[left, bottom, right, top]` boxes inside the drawing area.

Choose a [paper](layouts.md#paper) that matches the standard's `paperUnits`. Use ANSI or
ARCH for `"in"` and ISO for `"mm"`. A title block and its sheet format may use different
names for the same size and orientation, such as `"ANSI B"` and `"Tabloid"`.

For example,
`"arch-d": { "paper": "ARCH D", "titleBlock": "plain", "zones": { "views": [0.5, 2, 27.5, 23.5] } }`
reserves a zone for viewports.

#### Overrides by discipline

With `sheetFiles: "sheet-per-file"`, `layers`, `textRoles` and `dimensionStyles` can set
`byDiscipline` overrides. Each discipline has a drawing attached by xref and keeps its own layers.

With `"one-drawing"` a layer has one set of properties, and `byDiscipline` is refused.

### `extends` and `null`

Use `extends` for a single parent: a path relative to the document or `"tsdraft/standard.json"`.

Cycles in `extends` cause an error.

| Child definition             | Result                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Entry with an inherited name | Replaces the whole entry and keeps the parent's spelling. A child's `c-prop` replaces `C-PROP` and keeps `C-PROP`. |
| Field outside a section      | Replaces the parent's value, except that the child keeps the parent's `paperUnits`.                                |
| `null` entry                 | Removes the inherited entry. Removing a nonexistent entry causes an error.                                         |

After removing an entry, update any references to it. For example, a layer that names a removed pen
causes an error.

If you remove the parent's default sheet format or dimension style, set your own
`defaultSheetFormat` or `defaultDimensionStyle`.

## The built-in standard

`ModelStandard.named("tsdraft/standard.json")?` has the id `tsdraft` and the version `4`. Its
version goes up when what it states changes, and the CHANGELOG says so. Its layer names follow the
layer name format of the National CAD Standard.

| Setting                 | Value                              |
| ----------------------- | ---------------------------------- |
| `paperUnits`            | `in`                               |
| `minTextHeight`         | 0.09375 (3/32 in)                  |
| `linetypeScale`         | 0.5                                |
| `plotStyle`             | `monochrome.ctb`                   |
| `defaultSheetFormat`    | `arch-d`                           |
| `defaultDimensionStyle` | `dims`                             |
| `disciplines`           | `G` General, `C` Civil, `V` Survey |

### Built-in pens

| Pen      | Lineweight, mm |
| -------- | -------------- |
| `heavy`  | 0.7            |
| `bold`   | 0.5            |
| `medium` | 0.35           |
| `light`  | 0.25           |
| `fine`   | 0.18           |

### Built-in layers

| Layer         | Color | Linetype   | Pen      | Plots |
| ------------- | ----- | ---------- | -------- | ----- |
| `C-PROP`      | 7     | PHANTOM    | `heavy`  | yes   |
| `C-PROP-ADJC` | 8     | PHANTOM    | `fine`   | yes   |
| `C-PROP-MONU` | 7     | Continuous | `light`  | yes   |
| `C-SETB`      | 1     | DASHED     | `light`  | yes   |
| `C-BLDG`      | 5     | Continuous | `heavy`  | yes   |
| `C-PAVE`      | 8     | Continuous | `medium` | yes   |
| `C-ROAD-CNTR` | 8     | CENTER     | `fine`   | yes   |
| `C-ANNO-DIMS` | 8     | Continuous | `fine`   | yes   |
| `C-ANNO-TEXT` | 7     | Continuous | `light`  | yes   |
| `C-ANNO-SYMB` | 7     | Continuous | `medium` | yes   |
| `C-ANNO-TITL` | 7     | Continuous | `bold`   | yes   |
| `G-ANNO-TTLB` | 7     | Continuous | `medium` | yes   |
| `G-ANNO-NPLT` | 8     | Continuous | none     | no    |

The `C-` layers belong to `C` and `G-` to `G`. Its linetypes are `DASHED`,
`HIDDEN`, `CENTER`, `PHANTOM`, `DASHDOT` and `DOT`.

### Built-in text and scales

| Arial role          | Printed height |
| ------------------- | -------------- |
| `note`, `dimension` | 3/32 in        |
| `label`             | 1/8 in         |
| `heading`           | 3/16 in        |
| `title`             | 1/4 in         |

Scales range from `1in-10ft` to `1in-100ft` (labels such as `1" = 10'`) and `1-8in-1ft` to
`3in-1ft` (such as `1/8" = 1'-0"`).

### Built-in dimensions and sheets

| Style                     | Result                                                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `dims`                    | Tenths of feet with `'`, whole inches with `"`, whole millimetres. Architectural ticks with text above the line. |
| `feet-inches`             | Feet and inches to the nearest 1/16 in                                                                           |
| `arrows` (from version 2) | Hundredths of feet. Closed filled arrows and text centered in a break in the line.                               |

For ARCH D, see the
[`plain` title block and `arch-d` sheet format](title-blocks.md#the-title-block-of-a-standard).

## Drawing to a standard

Use `standard.drawing(units: "ft")` for an R2018 drawing with the standard's linetype scale.

- Set `fields` for title block values shared across sheets.
- Under `"sheet-per-file"`, set `discipline` to the drawing's discipline for entries with
  `byDiscipline`.

### Layers and pens

Call `d.on(name) { d => ... }` to use a standard layer. The builder adds it on first use with the
standard's color, linetype, pen and plot flag.

Set drawing-specific states with `off`, `frozen` and `locked`.

On an entity, use `pen` to name a standard pen. The only allowed `lineweight` is
`LINEWEIGHT_BY_BLOCK`.

### Text

Every text needs a `role`. Pass it to `text()` and `attribute()` in place of `height` and `style`.

| Location        | How the builder sizes text                                                      |
| --------------- | ------------------------------------------------------------------------------- |
| Layout or block | Uses the role's height directly.                                                |
| Model space     | Also requires a `view`. Scales text to print at the role's height in that view. |

For the plotted length of a label, use `d.text_role("label").length("LOT 12")`.

### Views and annotation

Name a view at a standard scale with `let plan = d.view("plan", scale: "1in-10ft")`.

Use `plan.paper(length)` to convert paper lengths to model units.

| Situation                           | What to do                                                                                                                               |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Several viewports at the same scale | Reuse the view. One viewport can omit `id` to take the view's ID. Give each additional viewport its own ID.                              |
| Plan split at a match line          | Use [one view on two sheets](layouts.md#one-plan-on-two-sheets). Freeze side-specific notes in the other viewport where windows overlap. |
| Two elevations at one scale         | Give each a view and its own model area. Viewports show everything inside their windows.                                                 |

Viewports and annotation store the view ID in `view`. Writers omit it. A warning,
`viewport-shows-other-view`, says if a viewport shows annotation for another view at the same scale.

### Linework and symbols

To reserve linework for one view, use `d.line(from, to, view: south)`. This records intent
without changing model coordinates.

If another view shows that wall, `viewport-shows-other-view` says so even at a different
scale. Omit `view` for shared geometry. Freeze its layer to hide it in a viewport.

### Inserts

For a block in paper units, such as a symbol with text roles, name the view when inserting it in
model space.

Use `d.insert(name, at, view: plan)` to preserve its plotted size. For other blocks, use
`scale`.

### Dimensions

Name a standard dimension style by ID or use `defaultDimensionStyle`. In model space, name the view
too.

On first use, the builder creates the drawing's dimension style from these settings.

- The standard's sizes and the role's text style and height
- The `writing` settings for the drawing's units
- The view's scale in model space

### Layouts

Use `d.layout(name, sheet_format: "arch-d") { d, sheet => ... }` for a named sheet format, or leave
it out for `defaultSheetFormat`.

Get a zone with `d.zone(name)`. Place and fill the
[title block](title-blocks.md#the-title-block-of-a-standard) with `d.title_block(...)`.

### What the builder refuses

The build reports the first refused call with its line. For a missing name, the message explains how
to add it.

| Call                                                                                       | Rule                               |
| ------------------------------------------------------------------------------------------ | ---------------------------------- |
| `d.layer()` with a name the standard lacks, or `d.layer("0")`                              | `layer-outside-standard`           |
| `d.layer()` with `color`, `linetype`, `lineweight` or `plot`                               | `layer-differs-from-standard`      |
| `d.linetype()`, or a linetype the standard lacks                                           | `linetype-outside-standard`        |
| A numeric `lineweight`, or a pen the standard lacks                                        | `pen-outside-standard`             |
| `d.text_style()`, a text's `height` or `style`, or a text without a `role`                 | `text-style-outside-standard`      |
| A role the standard lacks, a text of model space with no view, or one elsewhere with one   | `role`                             |
| An insert in model space of a block whose texts have roles without `view`, or with `scale` | `role`                             |
| `d.view()` at a scale the standard lacks                                                   | `scale-outside-standard`           |
| A viewport with `ratio`, or with a view this drawing did not declare                       | `viewport`                         |
| `d.dimension_style()`, or a dimension style the standard lacks                             | `dimension-style-outside-standard` |
| A dimension in a unit its style's `writing` lacks                                          | `dimension-style`                  |
| A layout with `paper` or `plot_style`, or a sheet format the standard lacks                | `sheet-format-outside-standard`    |
| A layout whose name the leading CAD app's `AUDIT` takes for another layout's               | `duplicate-layout`                 |
| A title block's block or text style the drawing has with another definition                | `duplicate-block`                  |
| A discipline under `"one-drawing"`                                                         | `standard`                         |
| A second layout, or a sheet without a number, under `"sheet-per-file"`                     | `sheet-per-file`                   |

Outside `d.on()`, entities go on layer `0`. The builder allows that because blocks use layer `0`.
In model space or on a layout, the checks report it.

## Checks against the standard

The checks of a standard come after the CAD file rules, and hold for data from any source, including
JSON. A drawing can be written despite them.

- Without a standard, they do not run.
- Give `standard.drawing()` a `discipline` for `byDiscipline` entries. Without it, all their forms
  are skipped and `discipline-unknown` says so.

See [Rules](rules.md#a-drawings-standard) for the full diagnostic list.

## The command

Write `pub fn standard() -> ModelStandard fails { DrawingError }` beside `drawing()` to enable the
checks of every build.


The file's drawing can use it: `let d = standard()?.drawing(units: "ft")`. Standard errors give exit
code 2. Warnings leave it unchanged.

Without `standard()`, the command skips standard checks even if you built the drawing with one. In
the JSON, `drawing.standard` gives its `id`, `version`, `hash` and `checked`, or `null` without one.
The preview page shows the ID and version beside the filename.

### Preview a title block

For an xref title block, the command leaves the firm's file unopened. If `xrefs()` supplies
a drawing under any capitalization of the xref name, pictures use that drawing.

Otherwise, if the standard passed its check and the title block supplies a `preview`, pictures use
that preview. The xref's `shown` is then true.
