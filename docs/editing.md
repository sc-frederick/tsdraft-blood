# Editing a firm's drawing

**`tsdraft write` edits a copy by default.** Use
[`--in-place`](#writing-into-the-firms-file---in-place) to replace the source and save a backup. A
SHA-256 check ensures edits apply only to the bytes you reviewed.

**DXF and DWG.** An edit can change a DXF or a DWG of the 2018 format. You can also
[read and preview](reading.md#dwg) a DWG of 2000 through 2018.

## Choose an operation

| Goal                                | Start with                                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| Remove, move, scale or turn objects | [`e.erase`, `e.translate` or `e.transform`](#erase-and-move)                                    |
| Repeat or reflect a detail          | [`e.duplicate`](#copy) or [`e.mirror`](#mirror)                                                 |
| Reshape a boundary                  | [`e.stretch` or `e.vertices`](#stretch-and-vertices)                                            |
| Change a label, pen, layer or view  | [`e.change`, `e.layer` or `e.viewport`](#change-a-text-a-pen-a-layer-and-a-viewport)            |
| Relink a file                       | [`e.xref`](#a-new-path-for-an-xref)                                                             |
| Add geometry or labels              | [`e.model` or `e.layout`, then `e.append`](#additions)                                          |
| Extend a schedule                   | [`e.row`](#a-row-added-to-a-schedule)                                                           |
| Mark a revision                     | [`e.revision`, `e.cloud`, `e.delta` and `e.revision_row`](#a-revision-clouds-a-delta-and-a-row) |

Start with [an edit file](#the-edit-file), [preview the result](#the-preview), then
[write and check the copy](#tsdraft-write).

## The edit file

An edit file has two functions. `source()` names the file to change and `edit()` changes it.
**Replace `9c1f…` in these examples with the hash that `sha256sum` prints for your file.**
[`tsdraft shows`](reading.md#what-a-sheet-shows) and [a geometry read](reading.md#the-read-model)
give the handles.

A handle is text, and a point in an edit is `xy(x, y)`. Each call on `e` can fail, so it ends in
`?`.

```blood
// rev-1.blood
pub fn source() -> EditSource {
    EditSource {
        file: "../1_Model/FLOOR PLAN.dxf",
        sha256: "9c1f…", // what `sha256sum` prints for the file
        name: "rev-1"
    }
}

pub fn edit(mut e: EditBuilder) fails { DrawingError } {
    e.erase(["436D8"])?
}
```

| Field                 | What to supply                                                             |
| --------------------- | -------------------------------------------------------------------------- |
| `file`                | Path relative to the edit file                                             |
| `sha256`              | Hash of the original file bytes                                            |
| `name`                | 1–64 letters, digits, `-` or `_`                                           |
| `sheets`              | Paths from the edit file to sheets that show this model as an xref         |
| `layouts`, `areas`    | [The part of a large file](reading.md#reading-what-a-layout-shows) to read |
| `units: .Some("ft")`  | Drawing units if `$INSUNITS` is 0                                          |
| `standard: .Some(s)`  | [Standard](standard.md) for additions                                      |
| `ratio: .Some(240.0)` | Plot ratio, 0.01–1,000,000. 240 is 1" = 20'.                               |

With `ratio`, the render checks new or moved text and leaders for
[1/32 in clearance on paper](text.md#clear-on-paper-under-a-plot-scale) from existing and edited
content.

### What `edit()` can take

- `edit(mut e: EditBuilder)` uses handles you already know.
- `edit(mut e: EditBuilder, read: ReadDrawing)` also gets
  [the source's geometry](reading.md#read-in-blood).
- `edit(mut e: EditBuilder, read: ReadDrawing, xrefs: ReadReferences)` also gets the reads of the
  files it attaches. Pass them to [`draw_callouts`](#callouts-placed-clear).

Every render and write runs the file again, so make the same edit each time.

## Erase and move

```blood
pub fn source() -> EditSource {
    EditSource { file: "../1_Model/FLOOR PLAN.dxf", sha256: "9c1f…", name: "rev-1" }
}

pub fn edit(mut e: EditBuilder) fails { DrawingError } {
    e.erase(["436D8", "436D9"])?
    e.translate(["4360A", "4360C"], xy(0.0, -14.25))?
    e.transform(["4361E"], EditTransform { about: .Some(xy(1204.0, 880.0)), rotate: .Some(90.0), scale: .Some(0.5) })?
}
```

Handles are the hexadecimal strings from the read, in either case. The example removes two
entities, shifts two down by 14.25 units and turns another 90° at half size around `(1204, 880)`.

### What erasing removes

`e.erase(handles)` removes owned records, including insert attributes, polyline vertices,
extension dictionaries, image reactors and text fields. Dimension and table pictures survive if
another record names their block.

Erasure clears references from groups, sort tables, reactors, block insert lists and field lists.
Empty groups remain.

Among unread objects, you can erase only an unplaceable or rejected `OLE2FRAME` in the space's
`unread`.

### How a move works

`e.translate(handles, by)` moves. `e.transform(handles, EditTransform { ... })` can do all of these.

1. Set `about` if you specify `scale` or `rotate`.
2. Scale and turn counterclockwise in degrees around that point.
3. Translate by `by`.

| Object                | What moves together                                                   |
| --------------------- | --------------------------------------------------------------------- |
| Insert or 2D polyline | Attributes or vertices                                                |
| Hatch or multileader  | Loops and pattern, or the full leader                                 |
| Image or wipeout      | Placement and vectors                                                 |
| Dimension             | Its own picture. Translation only.                                    |
| OLE frame             | Data corners and groups 10 and 11. Scaling allowed, rotation refused. |
| Viewport              | Paper rectangle and clip entity. Translation only.                    |

### Check before moving or erasing

A render or write gives these diagnostics, with the line of the call.

| Diagnostic              | What to check                                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `edit-twice`            | Name each handle once.                                                                                            |
| `edit-part`             | Select the owner of the attribute or picture entity. Leave shared dimension pictures in place.                    |
| `edit-only`             | Include source and destination in the partial read.                                                               |
| `edit-block-definition` | For a named block inserted once or unused, this warning means you're editing its definition in block coordinates. |
| `edit-block`            | Include every insert in the read. Exclude repeated, anonymous, xref and nested blocks.                            |
| `edit-leader-note`      | Translate legacy leaders with their notes.                                                                        |
| `edit-transform`        | Avoid scaling tables, insert arrays and paragraphs with absolute height codes.                                    |
| `edit-modeler`          | Leave 3D solids, regions and bodies in place.                                                                     |
| `edit-locked-layer`     | This warning leaves the layer locked. Verify you intend to move or erase the object.                              |

The block check treats names containing `|` and case variants of xref names as references.

Keep associative hatches and dimensions with their targets. Erasing a measured target also requires
erasing its associative dimension.

The writer checks original records for unhandled references to erased objects, dynamic block
definitions and duplicate handles.

## Copy

```blood
// The sheet's design as it is, kept beside it before the client's revisions.
e.duplicate(["4360A", "4360C", "4368F"], EditTransform { by: .Some(xy(2400.0, 0.0)) })?
```

`e.duplicate` applies the [move transform](#how-a-move-works) and appends copies in the original
space, here 2,400 units to the right. Copied inserts join their blocks' insert lists.

### What a copy keeps

| Source                   | What the copy contains                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------ |
| Insert or 2D polyline    | Attributes or vertices with `SEQEND`, extension dictionary and owned records                     |
| Dimension                | Independent picture block with the next available `*D` number                                    |
| Anonymous block insert   | Fresh `*U` block and fresh nested anonymous blocks with their sort order and internal references |
| Associative array        | Independent block insert that keeps its appearance as the source array changes                   |
| Associative hatch        | Association only if the same statement copies every handle in every loop's `boundaries`          |
| Dimension or multileader | Measurement or callout without its association, even if the targets are copied                   |

Even two copies of one anonymous insert get separate blocks listing only their own inserts.
References within a statement point to corresponding copies. Other layer, style and block references
stay unchanged.

Copies lose external reactors and join no groups. They retain extended data except an addition's
edit mark.

### Predict copied handles

Start at `$HANDSEED`. Process statements, then handles in each statement, in the given order.

1. Allocate the copy, its attributes, then the picture block and its entities.
2. Allocate anonymous blocks in file order. Each block's attribute definitions follow its entities
   and their attributes.
3. Allocate edit additions and the edit record.
4. Allocate remaining records hidden from the read, including `SEQEND`, polyline vertices, owned
   dictionaries, `BLOCK` and `ENDBLK`.

Handles cannot exceed `FFFFFFFFFFFFFFFF`.

### Fix a refused copy

| Diagnostic             | Check                                                                                                                                                          |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `edit-copy`            | Use model space or layout paper. Exclude definition contents, viewports, images, underlays, tables, field text and inserts with field attributes.              |
| `edit-copy` on a block | Avoid dynamic states (`stateOf`), including nested ones. Limit new anonymous blocks to 1,000 per insert and 10,000 across copies. Refused copies do not count. |
| `edit-part`            | Check whether another record also names the dimension picture.                                                                                                 |
| `edit-twice`           | Remove duplicate handles and overlaps with erase, move, stretch, vertices or change. Avoid earlier additions the same edit name replaces.                      |
| `edit-unread-object`   | Choose an entity the reader supports.                                                                                                                          |
| `edit-leader-note`     | Copy old leaders with their notes.                                                                                                                             |
| `edit-only`            | Include the destination in the read.                                                                                                                           |

[Move restrictions](#check-before-moving-or-erasing) still apply. Writers check each statement
against actual records.

- Exclude fields, annotative scale contexts and undecodable data.
- Exclude associative network members except inserts whose anonymous blocks the writer rebuilds.
- In DXF, keep copied sort tables within the reader's table and entry limits.

## Mirror

```blood
// The door at 4371C hung on its other side, then swung out of the room: its wall runs along X.
e.mirror(["4371C"], (xy(1204.5, 880.0), xy(1204.5, 881.0)))?
e.mirror(["4372A"], (xy(1180.0, 902.25), xy(1181.0, 902.25)))?
// A plan's restroom drawn again as its mirror beside it, the source kept.
e.duplicate(["4380B", "4380C", "4380D"], EditTransform { mirror: .Some((xy(1300.0, 0.0), xy(1300.0, 1.0))) })?
```

Pick two distinct points on the mirror line. The first two calls reverse doors in place. The last
keeps the restroom and adds a reflected copy.

| Intent                                               | Call                                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------- |
| Keep the handles, including insert attribute handles | `e.mirror(handles, (a, b))`                                               |
| Keep both versions                                   | `e.duplicate(handles, EditTransform { mirror: .Some((a, b)) })`           |
| Translate after reflection                           | `e.transform` with `mirror` and `by`. Omit `about`, `rotate` and `scale`. |

This matches `MIRROR` with `MIRRTEXT` 0. The edit refuses nearly identical endpoints.

### What changes under reflection

- **Insert.** X scale changes sign and rotation follows the reflection. A second reflection reverses
  a negative X scale.
- **Dynamic insert.** The state block (`*U`), dictionary, grips, block data, attributes and values
  stay intact.
- **Geometry.** Reflect lines, lightweight and 2D polylines, circles, arcs, ellipses and
  parameters, splines, points, 2D solids and traces. Reverse bulges and swap arc endpoints.
- **Label.** Text and attributes remain readable. Justification, style and backward or upside-down
  settings stay. Paragraphs retain their anchor and exchange left and right or top and bottom
  attachment.

When reflection reverses baseline direction along X (Y for vertical text), place the label around
the baseline end. Right-baseline, aligned and fitted text swap their two points in this case.
Otherwise reflect over the baseline.

### Check reflected text

[The measured fonts](text.md) provide widths along the baseline. Only SHX also gives vertical ink
placement here. TrueType estimates stay between baseline and capital top.

For `edit-mirror-text`, check for small shifts in text or attribute placement, especially TrueType
across the baseline and unavailable fonts.

### Resolve `edit-mirror`

| Group                | Unsupported for mirroring                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Annotation           | Dimensions, multileaders, old leaders, tables, slanted text, paragraph columns and justified text with no stored or reliable computed start |
| Fills and references | Hatches (CAD can retain the pattern with `MIRRHATCH` 0), wipeouts, images, underlays, OLE frames and viewports                              |
| Inserts              | Xrefs, clipped inserts, row and column arrays and inserts with paragraph attributes                                                         |

The ordinary move checks still apply. Writers also refuse annotative entities with scale contexts.

## Stretch and vertices

```blood
e.stretch(["4361F", "4360A"], xy(82960.0, 156080.0), xy(83660.0, 156100.0), xy(0.0, -14.25))?
e.vertices("1035F0F", [xy(24297.0, 98179.4), xy(24297.0, 97720.5), xy(23658.2, 97720.5)])?
```

### Move points in a crossing window

`e.stretch(handles, a, b, by)` acts only on the named entities. `a` and `b` are opposite
corners of the window, edges included. Here the selected points move down 14.25 units.

| Selection                                           | Result                                                                                                                        |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| All eligible points inside                          | The entity moves as with `e.translate`, including a dimension's picture.                                                      |
| No points inside                                    | No change. Check `edit-stretch-unchanged`.                                                                                    |
| Line, lightweight or 2D polyline, 2D solid or trace | Move each selected point. Preserve polyline widths. If one side endpoint moves, recalculate the bulge to preserve arc height. |
| Arc with one end inside                             | Move that end and keep arc height. Trigonometric rounding at the edge counts as on the edge.                                  |
| Insert with attributes, paragraph, circle or point  | Move the whole entity when its placement point falls inside.                                                                  |
| Single-line text                                    | Test alignment point for justified text, start for left text or either point for aligned and fitted text.                     |

**Hatches.** Stretch an associative hatch and its affected polyline boundary together in one
statement. An untouched hole can stay fixed. For a hatch without linked boundaries, move the loop
points directly.

#### Resolve `edit-stretch`

- **Partial dimension.** If label, overrides and inherited pen can be preserved, the refusal
  offers a replacement dimension.
- **Partial hatch.** Look for nonlinear `edges` (arcs, ellipses or splines) or stored lines that
  fail to join end to start. Move the whole hatch or erase and redraw it.
- **Degenerate geometry.** Keep arc midpoints out of the window if an end stays outside. Avoid
  collapsing polyline sides, hatch loops or 2D solids.
- **Unsupported objects.** Exclude ellipses, splines, both leader kinds, tables, images, wipeouts,
  underlays, viewports and OLE frames.

CAD's `STRETCH` resizes an OLE frame from its upper left regardless of the selection.

The writer refuses a partial stretch of a measured object unless you erase the associative
dimension. Partial arcs, hatches and 2D solids require a view from above.

### Replace polyline vertices

`e.vertices(handle, points, bulges)` sets world-coordinate points on a lightweight or 2D
polyline. Omit `bulges` to keep existing ones. Widths stay unchanged.

| If you see `edit-vertices`                   | Correction                                                          |
| -------------------------------------------- | ------------------------------------------------------------------- |
| Wrong type or count                          | Use a polyline. Only lightweight polylines can change point count.  |
| Different count with arcs or per-side widths | Supply new bulges for arcs. Keep the count for per-side widths.     |
| Repeated closing point                       | Drop the final copy of the first point.                             |
| Bulge count mismatch                         | Give one per side. An open polyline has one fewer side than points. |

The writer refuses fitted 2D polylines and boundaries or targets of associative hatches or
dimensions unless the edit also erases the dependent object.

Stretch and vertex changes affect the same owned records as moves. Use each handle in one statement
only. For `edit-part` on a clip, move it with its viewport.

## Change a text, a pen, a layer and a viewport

```blood
pub fn source() -> EditSource {
    EditSource { file: "../2_Sheets/TITLE BLOCK.dwg", sha256: "9c1f…", name: "rev-1" }
}

pub fn edit(mut e: EditBuilder) fails { DrawingError } {
    e.change("126DD", EntityChange { text: .Some(.Replace("2021", "2026")) })?
    e.change("126CA", EntityChange { text: .Some(.Value("100 MAIN STREET\\PSPRINGFIELD")), width: .Some(2.7) })?
    e.change("1270A", EntityChange { text: .Some(.Value("11.19.2026")) })?
    e.change("4361E", EntityChange { layer: .Some("A-GLAZ-IDEN"), color: .Some(.Index(1)), lineweight: .Some(.Mm(0.35)) })?
    e.change("436A0", EntityChange { attributes: [("SHEET", .Value("C-3")), ("ADDRESS", .Replace("NORTH", "SOUTH"))] })?
    e.layer("SURVEY|TOPO", LayerChange { frozen: .Some(true) })?
    e.layer("SURVEY|EOP", LayerChange { color: .Some(.Index(250)) })?
    e.viewport("2C41", ViewportChange {
        center: .Some(xy(1204.5, 880.0)),
        ratio: .Some(1.0 / 240.0),
        freeze: .Some(["SURVEY|TEXT"])
    })?
}
```

`e.change(handle, EntityChange { ... })` keeps the entity's handle, record, style and any formatting
you leave alone. The first call changes one occurrence of `2021`. The second replaces the entire
address, including the paragraph break.

### Replace a word or the whole value

For `text`, supply a complete value including codes as `.Value(text)`, or `.Replace(from, to)`. Use
`attributes` to make the same edits by tag on an insert.

| Input                            | How `from` must match                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Single-line text or attribute    | Once in the stored value, with `%%` codes as written                                                   |
| Paragraph or multiline attribute | Once in the visible characters, ignoring formatting. Treat `\P` and stored line feeds as line endings. |
| Text that displays a field       | Replace the whole value. This removes the field and its objects, leaving ordinary text.                |

For paragraph replacements, `to` inherits the first replaced character's formatting. The edit
escapes `\`, `{` and `}` and writes line endings as `\P`. A group or stack inside the replaced
part disappears with it.

The edit refuses a code that would change later characters, a column break (`\N`) inside the match
or a split surrogate pair. A whole paragraph value must follow [the paragraph codes](paragraphs.md),
with the exceptions below.

#### Keep existing paragraph codes

To retain an unrecognized `\p` code like `\pxi-3,l3,q*;` in a full value, copy it exactly from the
**same paragraph**.

- Count paragraphs at `\P`, `\N` and stored line feeds. A refusal can identify the original
  paragraph.
- Limit the content between `\p` and `;` to 256 characters.

With `edit-paragraph-code`, the copy keeps the code but the picture applies only the recognized
part. One warning per statement lists up to four codes truncated to 64 characters each and counts
the rest.

#### Keep or replace line endings

In paragraphs, a line feed acts like `\P` except inside stacks, which ignore it. A carriage return
plus line feed makes one break.

Paragraph layout drops other controls in U+0000–U+001F except tab, plus U+007F. Single-line text
keeps them.

**Substring edits preserve stored controls.** For example,
`.Replace("NOTE\nSECOND", "NOTE SECOND")` works across `\P` but fails across a stored line
feed. Replace the words on either side separately.

A complete value replaces all old controls. Exclude U+0000–U+001F except tab, and U+007F. If the
message names form feed U+000C, look for `\f` where you intended `\\f`.

#### Keep a file's font codes

For fonts outside [the measured ones](text.md), edit the stored words or reuse an existing `\f` or
`\F` code in a full replacement.

- Match letter, name, case, folder, extension and options like `|b0|i0|c0|p34` exactly. Aliases and
  empty `\f;` fail.
- If only a style names the font, use that style without a code. New drawings require a measured
  font.
- If refused, also check for names over 255 characters or an incomplete scan.

The scan covers paragraph text, attributes, multileader notes, table cells and dimension text in
retained spaces and blocks.

- It skips stacks (where `\F` is literal) and content outside what was read or beyond read limits.
- Strings of 256 or more characters share a 64 Mi character limit. Repeats count once.

**`edit-font`** names fonts and preview substitutes once per statement. The copy keeps the exact
code. Only drawing and measurement use substitutes.

- `\f` uses the nearest face.
- `\F` uses the surrounding SHX font or `simplex.shx`.

### Resize text and columns

Use `height` for single-line or paragraph text and `width` for paragraph wrapping. Both preserve
point and attachment. Aligned text takes its height from its two endpoints.

For one column, `width` sets the column width. Avoid changing the width of multiple columns or
forcing content into a second column.

#### Preserve dynamic column breaks

For columns stored as a `height`, a replacement of text alone may leave existing `\N` codes
elsewhere in the note.

- Keep each break outside the replaced part. Preserve the original stored count, even if fewer
  columns are needed afterward.
- If more columns are needed, the refusal gives the old and new counts. Either layout hitting
  1,000 columns also fails because the check cannot compare them reliably.
- For a single dynamic column with a remaining break, avoid whole-value changes, sizing and
  combinations with replacement. A list of one height does not qualify for the exception.

A complete value without a break uses the ordinary height check. Counted columns and lists of two
or more heights keep their normal rules.

### Check justified labels in DXF and DWG

Changing text or height can shift a justified label's start. Aligned and fitted labels adjust height
or width factor to stay between the original points.

Measuring needs a measured font or a [supplied TrueType file](text.md#using-a-truetype-file).
[Middle](reading.md) also needs ink heights.

Check for these causes of an uncertain start.

- Missing measurements or unmeasured characters
- Leading or trailing spaces on centered or right-justified text
- `%%` codes, backward text or upside-down text

| Format | If the start is uncertain                                                                      |
| ------ | ---------------------------------------------------------------------------------------------- |
| DXF    | Write the computed start when available. Otherwise keep the stored one for CAD to recalculate. |
| DWG    | CAD uses stored start and size, so the edit gets `edit-change`.                                |

For `edit-change`, check the style, font and reason in the message. Replace a standalone label by
erasing it and adding left-justified text at an explicit point. Erasing an attribute requires
erasing its entire insert.

**DWG length.** A stored text has at most 65,534 characters. This covers new text, notes and
attributes, plus paragraph values the copy stores again, even unchanged.

A `\M+` escape counts as eight characters when a digit from 1 to 5 and four hex digits follow it.

**Writer-only refusal.** A downward extrusion plus a backward flag can cancel in the read. Even
after a clean render, the writer can refuse a change that would move this label's start or
change its width factor.

### Change a multileader note

Use `text`, `height` and `width` as for a paragraph. Preserve `\L` at the start of a whole
replacement underlined line by line. The new height becomes the multileader's own.

| Note position                | What stays anchored                                                                   |
| ---------------------------- | ------------------------------------------------------------------------------------- |
| Right or left of the landing | The side nearest the landing. Vertical position adjusts for attachment and new lines. |
| Above or below               | The middle and the side meeting the landing                                           |
| No leader lines              | The original position                                                                 |

The edit keeps style, font, lines, arrowheads, landing, attachments, mask and frame. It fits the
note box and drops the stale compatibility picture so CAD can redraw it.

#### Clear a mask that hides too much

For a non-annotative leader without columns, inspect `boxHeight` on the read. If the mask hides
geometry below the note, set `fit_note_box: true` to fit the mask to the text.

**Check in CAD.** The preview already fits the mask, so a box-only change produces no changed-sheet
picture.

#### Diagnose `edit-multileader`

- **Warning.** An unmeasured font or approximate code leaves the note at the stored position.
- **Refusal.** Exclude block content, missing notes, landings on both sides and turned landings.
- **Writer checks.** Avoid annotative notes, columns and rotated notes without leader lines. Use
  line spacing 1.
- **Length.** Stay within 65,534 characters per note and 5,000 per line. An overlong line can
  prevent CAD from opening the drawing.

### Set an entity's pen

A 2D polyline carries the pen changes to its vertices.

| Field            | Value                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------- |
| `layer`          | `.Some("NAME")`, an existing layer                                                          |
| `color`          | `.Some(.Index(1))` to 255, `.Some(.ByLayer)`, `.Some(.ByBlock)` or `.Some(.TrueColor(rgb))` |
| `linetype`       | `.Some("DASHED")`, an existing linetype, or `"ByLayer"` or `"ByBlock"`                      |
| `lineweight`     | `.Some(.Mm(0.35))`, `.Some(.ByLayer)`, `.Some(.ByBlock)` or `.Some(.Default)`               |
| `linetype_scale` | `.Some(0.5)`, the entity's scale for the pattern (group 48)                                 |

### Edit a layer or viewport

`e.layer(name, LayerChange { ... })` modifies a layer table record. Set `on`, `frozen`, `locked`,
`plot`, `color`, `linetype` or `lineweight`.

For `XREF|LAYER`, the host stores the override and sets `$VISRETAIN` to 1 to preserve it on reload.
Use a host linetype or one it holds from the xref, such as `SURVEY|PHANTOM2`.

For `edit-layer`, check that the host has a layer record. A DWG host with `VISRETAIN` 0 lacks xref
layer records and refuses the change.

**Viewport.** Use `e.viewport(handle, ViewportChange { ... })` to modify only that viewport.

| Goal                    | Fields                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------ |
| Aim or scale the view   | Model `center`, `ratio` in paper units per drawing unit, `twist` in degrees          |
| Change visibility       | `on`, and layer lists `freeze` and `thaw`                                            |
| Move or resize on paper | Lower-left `corner`, `width` and `height` in paper units. Omitted fields stay fixed. |

A larger frame shows more of the model at the same center and ratio. On a clipped viewport,
`e.viewport` refuses a frame change because it would leave the outline behind.

A new `twist` can leave model text upside down. `read.upright_turns` gives a half turn for each text the
viewport would show so.

```blood
e.viewport("2F", ViewportChange { twist: .Some(180.0) })?
for turn in read.upright_turns("2F", .Some(180.0))? {
    e.transform([turn.handle.clone()], turn.transform)?
}
```

If an edit puts the frame past the paper edge, it gets an `edit-viewport` warning. You can save the
edit, but only the part on paper plots.

### Before retrying a change

- **`edit-change`.** Check that the property exists, `from` matches once and the file defines the
  layer, linetype or tag.
- **`edit-viewport`.** Fit the new view inside one area or layout window covered by `layouts` and
  `areas`.
- **`edit-block`.** Avoid repeated blocks. For `edit-block-definition`, verify the singly inserted
  block's coordinates.
- **`edit-locked-layer`.** Confirm the change to the object on the locked layer.

## A new path for an xref

```blood
pub fn source() -> EditSource {
    EditSource { file: "./2_Sheets/A-101.dwg", sha256: "9c1f…", name: "repath" }
}

pub fn edit(mut e: EditBuilder) fails { DrawingError } {
    // The sheet's model was moved into a folder of its own.
    e.xref("FLOOR PLAN", "../1_Model/FLOOR PLAN.dwg")?
}
```

Find the block name and path in `read.xrefs()`. `e.xref(name, path)` uses CAD name matching and
preserves inserts, layer overrides, clips and attachment or overlay mode.

**Resolve relative paths from the host drawing's folder.** The edit file can live elsewhere. The
writer preserves absolute or relative paths and slash direction.

### Verify a path change

Run `e.xref` statements in a separate job without `sheets`. The `before-after` check verifies the
stored path.

| Format | What can change                                                                                                                                                       |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DXF    | Only group 1 in each named `BLOCK`. Line endings and bytes after `EOF` stay identical.                                                                                |
| DWG    | Only the path in each named block record. Other drawing records retain their bytes. The enclosing sections are rewritten and last-saved application sections omitted. |

If all paths already match, the copy is byte-identical to the source. CAD uses the block record even
if a DWG dependency list shows the old path.

**For `edit-xref`, render the written copy.** `render` and `dev` preview the source. The
changed-sheet check passes without a new picture.

Keep relative paths valid by choosing a sibling output folder or
[writing in place](#writing-into-the-firms-file---in-place).

### Repath several sheets

1. Create an edit per host, for example `A-101-repath.blood`.
2. Set each `sha256` from `sha256sum` on that host or `edit.read` in the JSON from `render`.
3. From the job folder beside `1_Model` and `2_Sheets`, run the job and check a copy.

```sh
tsdraft write A-101-repath.blood A-102-repath.blood … A-110-repath.blood --out 2_Sheets-repathed
tsdraft render 2_Sheets-repathed/A-101.dwg
```

A shell expands `*-repath.blood` to the edit filenames. From either `2_Sheets` or
`2_Sheets-repathed`, `../1_Model/FLOOR PLAN.dwg` still points to the same model.

A failed sheet does not block independent copies. With `--in-place`, all sheets must succeed
before any original is replaced.

Mixing repaths with other edits stops both (`edit-xref`). Split the job. Files rejected before
construction, including hash mismatches and read failures, don't count.

### Select xrefs from the read

```blood
pub fn source() -> EditSource {
    EditSource { file: "./2_Sheets/A-102.dwg", sha256: "4b7e…", name: "repath" }
}

pub fn edit(mut e: EditBuilder, read: ReadDrawing) fails { DrawingError } {
    for x in read.xrefs() {
        // A name with `|` is nested in another xref, whose file holds its path.
        if x.name.contains("|") || !x.path.starts_with("..\\MODEL\\") { continue }
        let file = x.path["..\\MODEL\\".len()..x.path.len()]
        e.xref(x.name, "../1_Model/$file")?
    }
}
```

### Resolve `edit-xref`

- **Job.** Remove `sheets` and unrelated statements, including revisions and additions. Avoid names
  that replace previous additions.
- **Ownership.** For `BASE|SITE`, edit the drawing attaching `SITE`. Exclude ordinary blocks.
- **Identity.** Match exactly one xref with an unshared block record and one existing path.

Check the replacement path against these limits.

| Check               | Requirement                                                                                                            |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Filename            | Nonempty, ending in `.dwg`. Trim leading and trailing spaces.                                                          |
| Reserved characters | Avoid `* ? < > \| "`. Use `:` only after a drive letter.                                                               |
| Escapes             | Avoid a backslash followed by `M+`, a digit from 1 to 5 and four hex digits. CAD can convert it to a single character. |
| Character range     | Exclude U+0000–U+001F, U+007F, unpaired surrogates, characters above U+FFFF and U+E800–U+E8FF.                         |
| Length              | At most 32,000 characters. Longer paths are refused.                                                                   |

Use one statement per xref to avoid `edit-twice`. For an existing file, an edit permits
absolute paths and relative paths outside the project, such as `../../other job/plan.dwg`.

### Find a missing reference

`tsdraft write` resolves it the same way the preview does.

1. Try a relative path from the host's folder.
2. If missing, try just its filename in that folder.
3. For absolute, drive or network paths, try only the local filename. This includes paths starting
   with `/` or `\`, `C:\Jobs\plan.dwg`, `C:plan.dwg` and `\\server\jobs\plan.dwg`.

A missing file or a link back to the host produces a JSON `warnings` entry. You can still write
the drawing. Until the model arrives, CAD shows the path at each insert.

**Preview limitation.** Names in a picture are case-insensitive across attachments. If two hosts
use the same xref name for different files, the preview shows one file in both places.

## Additions

```blood
pub fn source() -> EditSource {
    EditSource { file: "../1_Model/FLOOR PLAN.dxf", sha256: "9c1f…", name: "rev-1" }
}

pub fn edit(mut e: EditBuilder) fails { DrawingError } {
    let model = e.model()?
    model.drawing.on("NOTES") { d =>
        d.text((1204.5, 880.0), "NEW WINDOW G", height: 4.5, style: "ROMANS")
    }
    model.drawing.on("DIMENSIONS") { d =>
        d.linear_dimension((1200.0, 860.0), (1236.0, 860.0), (0.0, 850.0), style: "DETAILS", id: "g-width")
    }
    e.append(model)?

    let sheet = e.layout("FLOOR PLAN")?
    sheet.drawing.on("REV-1", color: 6) { d => d.rect((20.0, 2.0), 3.0, 2.0) }
    e.append(sheet)?
}
```

### Choose where to draw

| Call              | Coordinates and scale                                              |
| ----------------- | ------------------------------------------------------------------ |
| `e.model()?`      | Use `$INSUNITS` or the edit's `units` for a unitless file.         |
| `e.layout(name)?` | Use the paper units of an existing layout. Check its `plot_scale`. |

Each gives a batch. Draw on its `drawing` with [the calls of a new drawing](../blood/builder.md),
then add it with `e.append(batch)?`. **Without `append`, nothing is added.**

Name a layer on every addition. You can add entities to existing spaces. You cannot add layouts or
viewports here.

Reuse the source file's layers, linetypes, blocks and styles. For `file-definition`, remove the
conflicting options or define a missing name.

A layer name alone reuses the file's definition, and
so do the properties the layer has in the file. Any other property is refused.

With a `standard`, additions take their layers, pens, roles and styles from it. Where the file has a
layer of the standard, the two must agree.

Text, leaders and dimensions need a view in every space, a sheet too. Use
`let paper = batch.drawing.view("sheet", scale: "full")`, if the standard's scale `full` has a ratio
of 1. A view stays declared for later batches of its space.

`cloud` and `delta` need the
revision layer in the standard. `row` can't copy a row with text, since a copied text has no role.

Use `Standard` for the file's standard multileader, dimension or table style. A standard's text
role or leader `style_name` can select an existing style. A new drawing refuses `style_name` set to
`Standard`.

### Match the file's font

When the file's style uses an unmeasured font, stick to left-justified text or a single-column
paragraph. Other justifications, attributes that need measurements, columns, multileaders,
dimensions and tables require reliable widths.

A [regular TrueType file](text.md#using-a-truetype-file) enables justified labels, columns and
multileaders in a named file style except `Standard`. It also helps an edited note stay against
its landing.

If a glyph or format prevents measurement, new multileaders and column layouts fail. Existing notes
keep their position with a warning. Check line breaks on the plot because glyph boxes can extend
beyond the ink.

### Fit a dimension to an existing style

Set `scale` to override `DIMSCALE` through `ACAD`, `DSTYLE` extended data. For ticks,
`DIMDLE` controls how far the line continues past each extension line and defaults to arrow size.

Linear or aligned text can move outside when `DIMTIX` is 0, `DIMTOFL` is 1 and `DIMATFIT` is 3.
[The file's choice of movement](dimensions.md#a-text-that-does-not-fit) comes from `DIMTMOVE`.

| `DIMTMOVE`   | When the text moves out     |
| ------------ | --------------------------- |
| Missing or 0 | Extend the dimension line   |
| 1            | Draw a leader               |
| 2            | Move clear without a leader |

Text stays inside in the cases below. A render warns if text needs to move under these or other
unsupported settings.

- `DIMSOXD` is 1.
- Arrows are at least twice the text height.
- An angled dimension uses level outside text (`DIMTOH` 1).
- A leader combines centered text with closed filled arrows.

**Set placement explicitly**

- **Move one label.** Set [`text_at` and `text_move`](dimensions.md#placing-the-text-yourself). Copy
  the read's `textAt` only for `placed: true`. Otherwise let the measurement follow the endpoints.
- **Override placement.** Use `text_placement: "centered"` or `text_placement: "above"` for `DIMTAD`
  outside 0 or 1. Both `text_placement` and `text_move` are `DSTYLE` overrides.
- **Horizontal alignment.** Choose a style with `DIMJUST` 0. Other values fail lint.

### Track additions across edits

On the same source, rerunning an edit repeats the handle sequence from `$HANDSEED`. Entities come
first, then blocks, table records and objects.

Each new entity, table record or named block gets a `TSDRAFT` mark. Readers return `mark` only for
format 1's five strings, including a handle.

- **Fields.** Format, edit name, addition ID, original handle and `markHash`.
- **IDs.** Keep IDs unique regardless of case. Reserve `@` for generated names like `@model/3` and
  `@layout/Sheet1/3` for fourth items.
- **Handles.** `edits` lists uppercase handles without leading zeros.

In the named object dictionary, `TSDRAFT` holds one `XRECORD` per edit. Groups 70, 1 and 2 give
format, ID and handle respectively.

An addition counts as unchanged with its original handle and a matching hash. Moving changes the
hash, while `COPY`, `MIRROR` and `ARRAY` keep the original object's handle in the mark. Saving alone
preserves marks in either format.

### Adding an image or PDF page

Use [`image`](images.md) and [`underlay`](underlays.md) in model space, on a layout or inside a
new block. Give each placement its own id so a later revision can replace it.

```blood
let model = e.model()?
model.drawing.on("MAPS") { d =>
    d.image("maps/site.png", (10.0, 10.0), pixels: (800.0, 600.0), width: 40.0, id: "site")
    d.underlay("details.pdf", (60.0, 10.0), page: "2", page_size: (11.0, 8.5), id: "section")
}
e.append(model)?
```

The example uses the existing `MAPS` layer. Give image dimensions in pixels and PDF page dimensions
in inches.

Placements across sheets can share definitions, but each PDF page needs its own. Different folders
can hold same-named files.

The drawing links to these files. Resolve relative paths from the source for previews and from the
written copy for delivery.

- To preview page 2, place `details.pdf.page2.png` beside the PDF as [underlays](underlays.md)
  describes.
- Through xrefs, even nested attachments, sheets use files beside the drawing that places the page.

### A later edit of the same name

Reuse the edit name to replace its earlier additions. A render says which it replaces.

| Existing addition           | Result or next step                                                           |
| --------------------------- | ----------------------------------------------------------------------------- |
| Same ID and kind, unchanged | Replace in place with the same handle.                                        |
| Same ID, different kind     | Erase and assign a new handle. Expect `edit-id-kind-changed`.                 |
| ID omitted                  | Erase the unchanged addition. Adding nothing removes all unchanged additions. |
| Someone modified it         | For `edit-mark-changed`, explicitly erase by handle or use another ID.        |
| Someone deleted it          | For `edit-mark-erased`, use another ID.                                       |
| Outside the read            | For `edit-only`, include its area in the read.                                |

A differently named edit leaves the additions alone unless it explicitly moves or erases them by
handle.

#### Resolve an addition refusal

For `edit-addition`, check the drawing first, then the styles and placement.

- **Drawing.** Check the drawing shape, the 100,000-item limit, a `$HANDSEED` above every handle,
  unique IDs across spaces and matching definitions.
- **Style.** Check for an unsupported arrowhead or justified text in `Standard` when the font
  differs from the one tsdraft measures.
- **Placement.** A style with level text can refuse an angled linear or aligned dimension or a
  radial dimension with text along the radius.

For `edit-addition-layer`, check for off, frozen or nonplotting layers, `Defpoints`, `0` and layers
frozen in a viewport.

#### Will the addition plot too lightly?

A yellow stamp that looks clear on screen can plot at gray 225 on white under `Grayscale.ctb`.
`edit-addition-layer` warns above the default 204 on a scale of 0 (black) to 255 (white). That
threshold leaves at least 20% black ink.

Check the addition, layer, layout and table named in the warning. An insert uses its lightest
stroke, including inherited colors. Model additions count only in views that show them.


A table file in the project takes precedence over a built-in one. True color plots as given.

The check recognizes the four named plot styles used in pictures plus `Screening 25%.ctb`,
`Screening 50%.ctb` and `Screening 75%.ctb`.

An unknown or unreadable table leaves screening unchecked. The picture still uses the drawing
colors for an unknown table. This check covers only the edited file's layouts and excludes printer
behavior, lineweights, transparency and image pixels.

### Callouts placed clear

`draw_callouts` fits notes around a crowded model. It draws each successful placement as a
multileader on the current layer, so choose it first with `use_layer`. The edit's `source()` and the
options both need the `ratio`.

```blood
pub fn source() -> EditSource {
    EditSource { file: "../1_Model/FLOOR PLAN.dxf", sha256: "9c1f…", name: "e-2", ratio: .Some(48.0) }
}

pub fn edit(mut e: EditBuilder, read: ReadDrawing) fails { DrawingError } {
    let model = e.model()?
    model.drawing.use_layer("E-ANNO")
    let gfci = Callout { id: "gfci", text: ["GFCI RECEPTACLE 20A"], target: .To(xy(312.0, 96.0)), style: "NOTES" }
    let run = Callout {
        id: "run",
        text: ["3/4\" EMT TO PANEL A"],
        target: .Along([xy(300.0, 40.0), xy(420.0, 40.0)]),
        style: "NOTES",
        max_lines: .Some(2)
    }
    let placed = model.drawing.draw_callouts(read, [.Callout(gfci), .Callout(run)], CalloutOptions { ratio: 48.0 })?
    for note in placed.items() {
        if note.outcome is .Unplaced(_, reason) { fail drawing_error("${note.id}: $reason") }
    }
    e.append(model)?
}
```

#### Choose a tip and a reach

Supply an `id`, `text` (a list of lines), a `target` and a leader `style` from the file, edit or
standard, as for `d.leader`. A field below that a callout leaves out takes `.Some(value)` when set.

| Field                                | Use it to                                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `target: .To(p)`                     | Point at a specific location.                                                                                                               |
| `target: .Within(p, d)`              | Point within `d` drawing units of it, up to 1 in on paper.                                                                                  |
| `target: .Along(points)`             | Allow any point on a path, tried from the middle out.                                                                                       |
| `side`                               | Prefer one side for the note.                                                                                                               |
| `reach_inches`                       | Limit paper length from tip through bends to the end of the landing. Range 1/16–12 in, default 3 in. `length_inches` reports actual length. |
| `max_lines`                          | Wrap a one-line note between words. Default 1, maximum 4.                                                                                   |
| `text_style`, `text_height`, `width` | Style and size the text in drawing units.                                                                                                   |
| `arrow_size`, `landing`, `gap`       | Size the leader in drawing units.                                                                                                           |
| `view`, `role`                       | Preserve the standard's leader options.                                                                                                     |

Raise the 3 in default only where needed. Choose straight leaders because the search cannot measure
curved styles or file styles without leader lines.

#### Retry an unplaced note

Unplaced callouts are omitted from the drawing. The report lists one outcome per request:
`.Leader(placed)`, `.Label(placed)` or `.Unplaced(code, reason)`.

| Code         | Cause and next step                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| `.BadInput`  | Fix the shape or the `d.leader` error in the message.                                                   |
| `.TipOnText` | Every candidate is within 5/128 in of text. Move the tip, or use `.Within` or `.Along`.                 |
| `.NoRoom`    | Increase reach for that note or allow wrapping.                                                         |
| `.WorkLimit` | The search or final checks exhausted their budget. Submit fewer callouts or increase reach selectively. |
| `.Warned`    | A check still flagged the placement. For a conflict between two, only the later item is removed.        |

#### How much room to leave

Compare clearances **on paper**, using the edit's `ratio`. The search includes the file and
geometry the builder has drawn so far.

- Leave 1/32 in between each note and text, symbols, lines or leaders.
- Leave 1/32 in between each leader and text other than its own note.
- Avoid leader crossings more than 1/64 in from their ends.

The search adds a quarter of the gap as margin. It rechecks each placement as the file's styles
and written leaders will render.

#### How placement works

The search keeps notes level and away from the tip. Placement cost starts at the leader's paper
length.

1. **Search.** Try fixed points before paths. Prioritize crowded locations.
   Use a 1/8 in grid, finer for short reaches and 1/4 in beyond 1½ in.
2. **Route.** Try a straight leader, then one bend, then up to three. Add 1/4 in per bend or wrapped
   line and 1/2 in for the opposite side.
3. **Retry.** Move a failed callout to the front and retry the set up to four times. Keep the result
   with the fewest failures.
4. **Swap.** If the remaining budget covers three more first passes, protect unplaced tips with
   only one possible position. Try swaps with the six nearest placements.

Without an explicit `landing`, the search tries the shorter of 1/16 in and half the style length,
then no landing. These add 1/8 in and 1/4 in respectively. Inspect the returned `landing`.

With `try_longer_reaches: true`, notes without explicit reaches retry alone at 6 in, then 8 in. If
needed, the whole set retries at each distance.

The search favors more placements, then lower cost. Lengthened results report `reach_inches`.

Placement is deterministic and work is bounded per callout. Expect a few tenths of a second for
about 15 notes over 400 entities. Longer retries can take up to three times as long.

#### Include visible xrefs

Pass the third parameter of `edit`, `xrefs`, to keep notes clear of the attached files too. It holds
the reads that rendering uses.

Call from model space with the edit's `ratio`. Calls on a layout or
with a missing or mismatched ratio are refused.

Attachments can extend 16 drawings deep, with 32 total reads. Missing or unreadable files are left
out.

```blood
pub fn source() -> EditSource {
    EditSource { file: "../1_Model/FLOOR PLAN.dwg", sha256: "9c1f…", name: "e-2", ratio: .Some(48.0) }
}

pub fn edit(mut e: EditBuilder, read: ReadDrawing, xrefs: ReadReferences) fails { DrawingError } {
    let model = e.model()?
    model.drawing.use_layer("E-ANNO")
    let gfci = Callout { id: "gfci", text: ["GFCI RECEPTACLE 20A"], target: .To(xy(312.0, 96.0)), style: "NOTES" }
    let _ = model.drawing.draw_callouts(read, [.Callout(gfci)], CalloutOptions { ratio: 48.0 }, xrefs)?
    e.append(model)?
}
```

#### Return placements without drawing

`model.drawing.place_callouts(read, requests, options)?` gives the same report without drawing.
Draw a placement with `d.leader(note, placed.leader)`.

Both functions accept at most 1,000 callouts. They see the original file before any erasures, moves
or changes, and what the batch has drawn so far.

#### Draw plain leader lines

Use the mode `.Lines(.Some("LAYER"))` for a recipient that reads lines instead of multileaders.

Each note becomes a paragraph in the same box. An open polyline without an arrowhead runs from the
tip through the bend to the landing end. Both use the current layer unless the mode names one for
the polyline.

Clearance checks treat these polylines as leaders. Lines meeting end to end look like one leader, so
tips cannot coincide. For `.NoRoom` at a shared tip, use `.Within`.

```blood
let model = e.model()?
model.drawing.leader_style("LABEL", text_height: 3.75, arrow_size: 5.0, landing: 5.0, gap: 2.5)
model.drawing.on("C-SSWR-PIPE") { d => d.polyline([(20120.0, 8100.0), (20358.0, 8132.0)]) }
model.drawing.use_layer("C-SSWR-ANNO")
let manhole = Callout {
    id: "mh-1",
    text: ["MH-1", "STA 2+40.14", "RIM 15.42"],
    target: .To(xy(20358.0, 8132.0)),
    style: "LABEL"
}
let lines = CalloutOptions { ratio: 480.0, mode: .Lines(.Some("C-SSWR-LEAD")) }
let placed = model.drawing.draw_callouts(read, [.Callout(manhole)], lines)?
e.append(model)?
```

A placed callout has the `path` of the leader and a `note` with its `paragraph` and the `low` and
`high` corners of its box.

#### Retry without crossing existing leaders

A second call treats lines on the mode's layer and each layer in `leader_layers` as leaders to
avoid. So call again with only the requests that were not placed.

For `.TipOnText`, check the distance to the nearest clear point and give it to `.Within`.

The search tries the point first, then nearby points at a cost of twice the offset. Check `path` for
the actual tip.

```blood
// tip-on-text: "… the nearest point clear of them is about 0.63 drawing units away, …"
let crossing = Callout {
    id: "wm-x",
    text: ["EX 8\" WM CROSSING"],
    target: .Within(xy(20367.05, 8151.9), 1.9),
    style: "LABEL"
}
```

Use `.Along` if any point on a line works. Retry every unplaced note with a larger tolerance,
`max_lines`, a manual split or its own `reach_inches`.

#### Include labels without leaders

Use a `Label` for a run's length and slope or a station beside a tick. Submit all text
together. The search places labels first so leaders can route around them with up to three bends.

| Field                      | Effect                                                                                  |
| -------------------------- | --------------------------------------------------------------------------------------- |
| `anchor: .Near(p)`         | Keep the label box within `within` of a point.                                          |
| `anchor: .Rotated(p, a)`   | The same, turned `a` degrees.                                                           |
| `anchor: .Along(path)`     | Keep the box center within `within` of a path. Rotate with the path or stay level.      |
| `nearest` of a `LabelPath` | Keep the center closer to its own path than to other labels' paths.                     |
| `on_path` of a `LabelPath` | Let its path approach without crossing the label. Other lines still keep 1/32 in clear. |
| `max_lines`, `layer`       | Wrap between words or choose a drawing layer.                                           |

```blood
let model = e.model()?
let pipe = [xy(20120.0, 8100.0), xy(20358.0, 8132.0), xy(20398.0, 8220.0)]
model.drawing.on("C-SSWR-STAN") { d => d.line((20380.04, 8187.74), (20385.5, 8185.26)) }
model.drawing.use_layer("C-SSWR-ANNO")

let requests: Vec<Placeable> = [
    .Label(Label {
        id: "sta-3", text: ["3+00"], text_height: 3.75, layer: .Some("C-SSWR-STAN"),
        anchor: .Near(xy(20382.77, 8186.5)), within: 13.0
    })
]
let runs = ["240 LF 8\" PVC @ 0.80%", "97 LF 8\" PVC @ 1.00%"]
for i in 0..runs.len() {
    let path = LabelPath { points: [pipe[i], pipe[i + 1]], nearest: true, on_path: true }
    requests.push(.Label(Label {
        id: "run-$i", text: [runs[i].clone()], text_height: 3.75, max_lines: .Some(2),
        anchor: .Along(path), within: 45.0
    }))
}
let options = CalloutOptions { ratio: 480.0, mode: .Lines(.Some("C-SSWR-LEAD")) }
let placed = model.drawing.draw_callouts(read, requests, options)?
e.append(model)?
```

A placed label has its `text`, `note` and `corners`. Retry unplaced labels with a larger `within`,
more lines or a manual split.

**Check the whole plan.** The render checks the notes against the whole file, and `--leader-layers`
names the layer of the leader lines.

```sh
tsdraft render notes.blood --leader-layers C-SSWR-LEAD
```

## A row added to a schedule

To add a window type G below F, first read the lines, polyline cells and labels as a grid. Pick a
window that encloses the entire schedule.

```blood
pub fn source() -> EditSource {
    EditSource { file: "../1_Model/FLOOR PLAN.dwg", sha256: "6d6f…", name: "rev-1" }
}

pub fn edit(mut e: EditBuilder, read: ReadDrawing) fails { DrawingError } {
    let schedule = ScheduleWhere { window: (xy(1200.0, 860.0), xy(1900.0, 1110.0)) }
    let below = 0
    for cell in read.schedule(schedule)?.cells {
        if cell.text == "F" { below = cell.row }
    }
    let cells = ["G", "SINGLE HUNG", "3'-0\"", "2'-4\"", "NO", "YES", "ALUMINUM"]
    let row = ScheduleChange { row: .After(below), cells: [] }
    for text in cells { row.cells.push(.Some(text.clone())) }
    e.row(schedule, [row])?
}
```

### Read the original grid

Call `read.schedule(ScheduleWhere { window: (a, b) })?` in model space, or on a layout with
`layout: .Some(name)`. `columns` and `rows` come from straight cell edges. Each entry in `cells`
gives starting row and column, spans, box, plain text from top to bottom and content handles.

- A merged cell appears once. Edges closer than 1/20 of the smallest text count as one.
- An edge must close a cell and connect to the outside grid. Interior tags, rules and dashes
  remain cell content.
- Text and arcs belong to the cell containing their middle. The text check accounts for font and
  rotation.

### Insert before or after a row

A `ScheduleChange` with `.After(row)` grows the grid downward by the template row's height. Use
`.Before(row)` to grow upward. Crossing frames and merged cells stretch, and the edit fills
missing bottom edges using the original pen.

The new row copies boxes, lines, circles, text and paragraphs with their layers, styles, heights,
justification and pens. Give one value per cell, left to right.

| Cell value  | Result                                                                |
| ----------- | --------------------------------------------------------------------- |
| `.Some(s)`  | Replace the visible text and keep opening codes such as color.        |
| `.Some("")` | Leave the cell empty.                                                 |
| `.None`     | Retain the original text. Required for a cell spanning multiple rows. |

A spanning cell grows with the row. Its content stays at the top, middle or bottom according to
the third containing its center. Inserting after the bottom row of a merged cell or before its top
row is ambiguous and fails.

### Insert and revise together

Give every insertion for a schedule in one call. Here B and C go below row 1. The second cell of
the original row 2 changes as it moves down.

```blood
let schedule = ScheduleWhere { window: (xy(1200.0, 860.0), xy(1900.0, 1110.0)) }
e.row(schedule, [
    ScheduleChange { row: .After(1), cells: [.Some("B"), .Some("OFFICE")] },
    ScheduleChange { row: .After(1), cells: [.Some("C"), .Some("HALL")] },
    ScheduleChange { row: .Revise(2), cells: [.None, .Some("LOBBY")] }
])?
```

Count from 0 in the **original grid**.

1. Pick one direction per edge. List rows top to bottom even with `.Before`.
2. Take formats and `.None` cells from the original template.
3. In `.Revise`, give each cell a value once. Use `.None` to leave it alone and `.Some("")` to clear
   it. Revised text that moves is erased and redrawn.

### Resolve a refused schedule row

| Check          | What to do                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Window         | Include the grid. Check for text at row height outside the columns.                                                      |
| Interior grids | Look for disconnected groups of two or more cells.                                                                       |
| Row            | Check the row index and cell count. Look for entities ending inside the row or unsupported copies.                       |
| Replacement    | Choose a cell containing exactly one text.                                                                               |
| Text           | Check for aligned, fitted or mirrored text, or justified text in `Standard` with a font different from the measured one. |
| Other content  | Look for a paragraph with a true-color mask or a partial ellipse.                                                        |

Middle justification needs measurements for the new letters. Single-line text keeps underline and
overline.

Stay within 20,000 entities, 200,000 sides and 250,000 cells in the window, and 10,000,000 points
in the surrounding space.

## A revision: clouds, a delta and a row

Call `e.revision` once per edit. Then `e.cloud` marks changes, `e.delta` places the revision number
and `e.revision_row` updates the title block.

```blood
pub fn source() -> EditSource {
    EditSource { file: "./M-101.dwg", sha256: "9c1f…", name: "rev-2" }
}

pub fn edit(mut e: EditBuilder) fails { DrawingError } {
    e.revision(RevisionRecord {
        number: "2",
        date: .Some("12/01/26"),
        description: .Some("MEP COORDINATION"),
        by: .Some("AI")
    })?
    e.change("4361E", EntityChange { text: .Some(.Value("NEW RTU-2 ON 14\" CURB")) })?
    let cloud = e.cloud(.Handles(["4361E"]))?
    e.delta(.Cloud(cloud))?
    e.revision_row(.Layout("M-101", []))?
}
```

### Place clouds around the change

Call `e.cloud` with `.Handles([...])` or `.Window(a, b)`, and a `CloudPlacement` when it needs one.

| Target                                            | Choose a space                                        |
| ------------------------------------------------- | ----------------------------------------------------- |
| Handles on one layout or shown by just one layout | Let the revision infer the sheet.                     |
| Handles visible on several layouts                | `CloudPlacement { space: .Layout("M-101") }`          |
| Window                                            | `.Layout(name)` for paper or `.Model` for model space |
| Geometry in the model itself                      | `CloudPlacement { space: .Model }`                    |

Clouds use the final positions, including moves, new text lengths and new viewport positions.
Erased objects use the old position. A move from one sheet to another puts the cloud on the
destination.

For paper, each viewport and the paper itself can get separate clouds. Even in a twisted view the
cloud follows the visible portion of a line, arc, circle or polyline. A diagonal just clipping a
corner gets a cloud in that corner.

#### Size and route

Clouds are closed revision-layer polylines with outward 110° arcs, as in `REVCLOUD`. Stay within the
paper drawing including its border. Whole-sheet clouds fail.

- **Plotted size.** `arc` defaults to 3/8 in or 10 mm, `offset` to 1/8 in or 3 mm.
- **Model scale.** Use the first visible viewport or `$DIMSCALE`.
- **Route.** The default rectangle shifts outward to clear text, including through viewports. If
  blocked within bounds, it stays put and warns. `route: .Rectangle` keeps the rectangle in place.

For a shape of your own, ask `e.cloud_targets` for the box, offset and bounds of each cloud, then give one
list of points for each. The points go around the target, outside its offset and inside its bounds.

```blood
let target = e.cloud_targets(.Handles(["4361E"]))?[0].clone()
let gap = target.offset
let (low, high) = (target.low, target.high)
let outline: Vec<Point> = [
    xy(low.x - gap, low.y - gap), xy(high.x + gap, low.y - gap),
    xy(high.x + gap, high.y + gap), xy(low.x - gap, high.y + gap)
]
let cloud = e.cloud(.Handles(["4361E"]), CloudPlacement { route: .Outlines([outline]) })?
```

### Place the delta

`e.delta(at, placement)` inserts the file's delta block on the revision layer and
writes the revision number into its attribute. A missing block fails.

Pass `.Cloud(cloud)` to place the delta just outside the cloud's upper right corner, or `.At(point)`
with a `DeltaPlacement { space: ... }`.

Existing inserts in that space determine scale. Otherwise use 1 on paper or the cloud's scale in the
model.

### Fill the revision row

Choose a form for `e.revision_row`.

| Form                                             | Behavior                                                                                                   |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `.Grid(ScheduleWhere { ... }, [])`               | Fill the empty row next to the last filled one or add one with `e.row`.                                    |
| `.TitleBlock(handle, [])` or `.Layout(name, [])` | Use `e.change` to fill attributes after the last numbered row, such as `REV1`, `DATE1`, `DESC1` and `BY1`. |

The grid grows upward if numbered rows sit above the heading. Match headings like `NO.`, `DATE`,
`DESCRIPTION` and `BY` or list the columns, as in `[(.Number, 0), (.Date, 1)]`. A merged cell with
text counts as filled on every row it spans.

For attribute rows, list the tags, as in `[(.Number, "REVNO")]`, or use numbered prefixes `REV`,
`REV_NO`, `DATE`, `REV_DATE`, `DESC`, `DESCRIPTION`, `BY` or `INITIALS`. A match must start at the
beginning. `NOTE1`, `SHEETNO1` and `ISSUE_DATE1` are excluded.

### Resolve layer and block names

For a partial read, set `layer` explicitly. For numbered layers, use the current revision's
number. Cloud shape alone is ambiguous because shrubs can look identical.

| Setting       | How the edit infers it                                                                               |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `layer`       | Revision-named layer with existing clouds (like `G-ANNO-REVS`), delta layer or unique revision layer |
| `delta_block` | Attributed block named for a delta or revision                                                       |
| `delta_tag`   | Sole attribute or number prefix like `REV` or `DELTA`. `SHEET_NO` doesn't qualify.                   |

### Resolve `edit-revision-cloud`

Check each sheet, viewport and paper space showing the change. If no sheet shows it, check its own
space. Clouds on off, frozen or nonplotting layers enclose nothing.

| Change                          | Where coverage is needed                                                                                                            |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Addition, move or copy          | Final location. For an addition, use the reported ID or position and draw a window with `e.cloud`.                                  |
| Erasure                         | Original location                                                                                                                   |
| Change, stretch or reshape      | Both locations                                                                                                                      |
| Revision clouds, deltas and row | No further cloud. A hand-drawn cloud on a revision layer also needs none, but only this revision's own clouds cover other geometry. |

### Diagnose a refused revision

- **Order.** Declare one revision before its cloud, delta or row.
- **Visibility.** Check for missing handles, mixed layouts or invisible targets.
- **Cloud.** Give the window an area and a space. Check for too many arcs or an entire sheet inside
  the cloud.
- **Definitions.** Resolve missing or ambiguous layers, blocks and number or row tags. Check for
  deltas on a different layer from the named revision layer.
- **Grid.** Check for an unfilled grid above its heading or an unnumbered continuation after the
  last numbered row. Avoid cells spanning multiple rows or fields.
- **Capacity.** Use at most one row per grid or title block. Check for a title block with all
  revision rows filled.

## Workbook review

When an edit affects a pasted workbook, flag it for the person issuing the sheets.

1. Run `tsdraft shows plan.dxf --sheet A` and look for `object.kind === "workbook"`.
2. Record the frame handle **and** its drawing path relative to the edit file. Use the
   attachment's path for an attached frame. Different drawings can reuse a handle.

```blood
e.stale(WorkbookFrame { file: "./plan.dxf", handle: "1A3" }, "Update the total in row 5")?
e.unchanged(WorkbookFrame { file: "./notes.dxf", handle: "1A3" })?
```

After `tsdraft write`, inspect `workbooks` in each edit's JSON. The report covers the edited
layouts and specified `sheets`, once per visible appearance on a changed sheet.

| `status`     | What to do                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------------ |
| `stale`      | Read `note` and inspect the outlined `png`. Update the workbook and paste it back in CAD before issue. |
| `unchanged`  | Check the recorded answer for that frame.                                                              |
| `unanswered` | Review it even if the write passed.                                                                    |

Find frames by `file` and `handle`. Each entry gives `sheet`, `layout` and paper `box` as
`[left, bottom, right, top]`. Viewport indices start at zero.

For links, `source` can show the stored path. The command never follows it.

Even if the picture stays unchanged, the report keeps explicit answers and stale crops. An answer
without a visible frame warns. Neither call modifies or recalculates a workbook.

## The preview

Run `tsdraft render` or `tsdraft dev` with the edit file. The normal picture shows the drawing with
the edit made, its own pens and local xrefs.

### Compare the pictures

In `dev`, press **C** or choose **Changes**. The changes SVG is available at
`/drawing.svg?changes=1`.

| Appearance                     | Meaning                                    |
| ------------------------------ | ------------------------------------------ |
| Faint                          | Unaffected entity                          |
| Dashed red                     | Erased at the old location                 |
| Dashed amber and full strength | Before and after a move, stretch or change |
| Full strength only             | Addition or copy                           |

The changes view covers model space and layouts. A layer change redraws every picture.

A SHA-256 mismatch shows the original. The preview skips statements with lint errors.

### Find a change on a sheet

List host files in `sheets`. Their layouts determine which areas to read. The preview substitutes
the edited model wherever referenced.

In `outputs.layouts`, find `<sheet's file name>/<layout>` and `file`. Same-named sheets use their
supplied paths.

The JSON `edit` lists calls, handles and boxes in model and sheet coordinates. Diagnostics identify
the statement's call.

- **Block members.** For one insert, the box follows its base point, scale and rotation and covers
  both positions. Move in block coordinates. Editing the insert covers the whole block.
- **Multiple inserts.** The definition stays protected even if only one insert appears in the
  read.

### Check labels at plot size

On paper, a new or changed text gets `text-over-linework` within 1/32 in of layout
linework. Both that gap and the paper edges use the layout's `plotScale`, the paper units per
layout unit.

For example, a layout drawn in inches on millimetre paper at 25.4 keeps 1/32 of a layout unit
clear. A paper multileader note also checks text and linework
[visible through a viewport](text.md#text-as-it-plots).

## The copy

A DXF copy is a text DXF in 2018 format (`AC1032`). Unchanged records retain their original bytes
and line endings. A no-op returns an identical file.

A DWG copy is in 2018 format (`AC1032`). Records the edit does not change keep their bytes, and the
sections around them are written anew.

When an edit is refused, check the source hash, format, binary encoding, record limits and
diagnostics. The file's records can also reject an operation.

### What the DXF writer changes

| Operation | Result                                                                                                                                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Add       | Write at six decimals, each space as its own drawing. Reuse named definitions or add new ones.                                        |
| Copy      | Assign new handles, redirect references and transform points, angles and sizes.                                                       |
| Erase     | Omit the record and its line endings.                                                                                                 |
| Move      | Update only point, angle and size values. Use the shortest round-tripping numbers. Add omitted defaults such as rotation when needed. |

The writer advances `$HANDSEED` past all new handles.

- Entities append to their space. Inserts join the block's list.
- New definitions append to `BLOCKS` as `BLOCK`, members and `ENDBLK`. Block and table records
  increase table counts.
- Objects append to `OBJECTS` with dictionary entries, classes to `CLASSES`.

## The checks of every job

`tsdraft write` compares each copy with its own source, which separates existing defects from new
ones. It checks sheets after it has copies for the whole job.

| Check          | Passing condition                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `read-back`    | The file reads without increasing `unread.malformed`.                                                                                       |
| `structure`    | No new structural defects. `own` counts preexisting ones.                                                                                   |
| `before-after` | The records and read agree with the intended edit.                                                                                          |
| `lint`         | No errors in the edit, including additions.                                                                                                 |
| `sheets`       | All affected sheets can be drawn with the passing copies in place. Changed layouts produce PNG and PDF files. Repaths use byte checks only. |

### What `before-after` compares

- Unaffected records keep their bytes and position. Removals, moves and reference changes must
  follow the edit or ownership of affected records.
  [Repaths have stricter checks](#a-new-path-for-an-xref).
- New handles start at the original `$HANDSEED`. Only that seed changes in the header.
- The read matches the planned result to nine digits. Counts of unrecognized object kinds stay
  within source plus added records.
- Blocks over the read limit must match the expected entity count and appear in `notCompared`.

### When the first difference is a read limit

A partial read takes entities in file order when they fit the remaining budget. Changing text
length, erasing or adding an entity can change which later entities fit. The check names the first
difference and flags this possible cause.

Give `areas` or `layouts` around the edit in `source()`. If the difference is inside a block,
narrowing the window won't help. The read still takes whole blocks.

### What `structure` checks

Look for the same kinds of broken references that `AUDIT` reports in CAD.

- Each handle is unique and below `$HANDSEED`. Owners and pointers in groups 330–369, 390–399, 480
  and 481 resolve to records.
- Each layer names a plot style. Entity layer, linetype, text style and dimension style references
  resolve in their tables.
- A stored block insert list names every insert.

Defects identify handles and names so source and copy can be compared even at different offsets.
Unreadable groups produce one `unreadable` defect.

## `tsdraft write`

Use a separate output directory for edited copies. `tsdraft write` prints one JSON report per job.

```sh
tsdraft write rev-1.blood --out revised
```

For a single DXF, `tsdraft render <edit file> --dxf <path>` runs the same job after a clean build.
See [`--dxf`](command.md#commands) for the output record.

### Follow a write through the checks

1. **Load.** Supply one edit per source. The writer locates each source from its edit file.
2. **Check access.** A neighboring `.dwl` or `.dwl2` lock in any case warns for ordinary copies and
   stops in-place writes.
3. **Verify identity.** For `refusedBy: "sha256"`, plan the edit again against the current source
   hash.
4. **Lint.** Read `diagnostics`. Errors come first and block the edit. Warnings like `edit-font`
   identify the call without changing the exit code.
5. **Build.** A separate process creates each copy and runs the first four checks. The temporary
   file in the destination folder must match the passing bytes.
6. **Compare sheets.** Draw the job using passing copies. For each failed file, show the source
   instead and report its `sheets` check as skipped.
7. **Finish.** The writer renames only copies passing all five checks. The JSON identifies failed
   checks and their causes.

### Review changed sheets

Compare each edited layout and named sheet before and after substituting passing copies. Xref lookup
follows stored project paths.

- **Model references.** Use areas visible through layouts. Follow nested attachments and combine
  areas when several inserts reach the same reference.
- **Paper and block references.** Read the entire reference. For oversized files use layout reads.
  Keep added blocks and otherwise omitted blocks needed by retained entities separate.
- **Failures.** Check for an undrawable layout, a named sheet without the expected model reference
  or a read that omits visible model content.
- **Missing page setup.** If a changed layout has zero width and height and no medium,
  set its paper size in the source before retrying.
- **Repaths.** These pass the sheet check without pictures and give `edit-xref`. Keep them in a
  [separate job](#a-new-path-for-an-xref).

Each affected edit's checks list `file`, `layout`, `png` and `pdf` per difference. The
1,600-pixel-wide PNG and plotted PDF use `<name>.layout-<layout>` under the relative path, numbered
for collisions.

For [a paper size of its own](layouts.md), the PDF uses the read's units and medium rotation.

### Locate and rerun the output

`--out` defaults to `out/` beside the edits. Paths below it mirror `--root`, which defaults to the
deepest folder containing all sources and sheets. This preserves relative paths between edited
models and sheets.

- Without `--in-place`, the writer refuses any path to a source or sheet. If another source
  already owns a destination, choose a different root or output folder.
- `.tsdraft-write.json` tracks written copies and pictures by SHA-256 and records the sheet for
  each picture relative to the output folder. A link cannot stand in for this record.
- A rerun replaces its own files only when their bytes still match. It preserves unrelated entries,
  user edits and links.
- Unless reached through a link, the writer removes unreferenced pictures and recorded pictures of
  layouts that no longer change.

**Several edits in one job.** Each copy is written or refused by itself, so read `written` and
`reason` for each file. One refused edit doesn't stop the others.

**Exit status.** Expect 0 when every copy was written and 2 otherwise.

### Writing into the firm's file: `--in-place`

**This replaces the originals and overwrites older backups.** Each source moves to a sibling
`<name>.bak`.

Only here does a job write every file or none: if one edit is refused, the others are held back, and
the `reason` of each names the file that stopped it.

| `refusedBy`          | What to check                                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `lock`               | Someone may have the drawing open. A neighboring lock stops the edit.                                                                  |
| `path`               | Check links, multiple names for one file, read-only sources and unwritable folders. Check for a non-file or job file at a backup path. |
| `path` for two edits | Avoid shared sources or backups. `PLAN.dwg` and `PLAN.dxf` would both need `PLAN.bak`.                                                 |
| `sha256`             | The source changed. Plan a fresh edit against the current bytes.                                                                       |
| `job`                | The file that `reason` names was refused. No source changed.                                                                           |

The writer tests temporary files beside each source. After all five checks pass, it rechecks locks
and hashes.

1. Delete the old backup and rename the source to `.bak`.
2. Install the copy with the original permissions.
3. If this second rename fails, restore the backup and roll back earlier replacements.

Check `backup` for the old file and `copy` for the source path. Pictures still go to `--out`. You
cannot repeat the plan in place because the backup now holds the original hash.

Keep drawings closed during the write. On a shared folder someone could open a file between the
last check and the rename. The backup keeps the file they opened.

