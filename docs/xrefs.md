# Xrefs

Reference a DWG to share one survey, base plan or border across multiple sheets. An R2018 drawing
stores the path as an external reference (xref). The leading CAD app reloads the referenced model
space each time you open the host.

Name the file with `d.xref`, place it with `d.insert` and
[give the drawing to the preview](#the-preview). Here a base plan is drawn once for all the sheets,
and kept in a file of its own.

```blood
// base.blood
pub fn base() -> DrawingBuilder {
    let b = create_drawing(units: "ft")
    b.on("C-PROP", color: 2) { b => b.rect((0.0, 0.0), 75.0, 120.0) }
    b.on("C-BLDG", color: 1) { b => b.rect((20.0, 30.0), 35.0, 50.0, id: "footprint") }
    b
}

pub fn drawing() -> DrawingBuilder fails { DrawingError } { base() }
```

The sheet places the base under its notes. `tsdraft render base.blood --dwg base.dwg` writes the
file it names. `xrefs()` gives the same drawing to the pictures.

```blood
// sheet.blood
// include base.blood

pub fn xrefs() -> ModelReferences fails { DrawingError } {
    let refs = ModelReferences.new()
    refs.draw("BASE", base())?
    refs
}

pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing(units: "ft")
    d.xref("BASE", "base.dwg")
    d.on("X-BASE", color: 8) { d => d.insert("BASE", (0.0, 0.0), id: "base") }
    d.on("C-ANNO", color: 7) { d => d.text((20.0, 85.0), "PROPOSED HOUSE", height: 2.0) }
    d
}
```

## Referencing a file

Call `d.xref(name, path)` with a name unique among blocks and xrefs. It can differ from the
filename.

Resolve `path` from your drawing's folder. Keep the same relative locations when moving the files.
The referenced file supplies the entities, base point and attribute definitions.

### Reference a drawing file of your own

Write it with `tsdraft render base.blood --dwg base.dwg` and reference it with
`d.xref("BASE", "base.dwg")`. An xref can't be a DXF. If you only have a DXF, open it in CAD and
save it as a DWG first.

The referenced DWG controls whether you can edit it in place from the host.

| Source                 | `XEDIT` in the DWG                | `-REFEDIT` in the host                 |
| ---------------------- | --------------------------------- | -------------------------------------- |
| A DWG tsdraft wrote    | 0                                 | Reports that the xref is not editable. |
| R2018 DXF saved as DWG | 0, from `$XEDIT` in the DXF       | Reports that the xref is not editable. |
| R12 DXF saved as DWG   | 1, because the DXF omits `$XEDIT` | Allows in-place editing.               |

**Regenerating a file can overwrite manual changes**, including edits made by opening the DWG
directly. To allow in-place edits after you stop generating a file, set `XEDIT` to 1 in that file
and save it.

### Choose an overlay or attachment

Suppose a sheet references a model, and the model references a survey. Decide who needs to see the
survey.

```blood
d.xref("SURVEY", "survey.dwg") // an overlay
d.xref("BASE", "base.dwg", attach: true) // an attachment
d.insert("SURVEY", (0.0, 0.0))
d.insert("BASE", (0.0, 0.0))
```

| Choice on the model | In the model | On the sheet              |
| ------------------- | ------------ | ------------------------- |
| Overlay (default)   | Visible      | Hidden                    |
| Attachment          | Visible      | Visible through the model |

Attach a base that every sheet must show. Overlay a reference the model alone needs. Two drawings
can overlay each other without forming an attachment cycle.

Only model space comes through. The referenced file keeps its own layouts.

## Placing an xref

Use `d.insert(name, at, ...)` on the current layer with `scale`, `rotation` and `id` as for a
block. An xref insert cannot set `attributes`.

Place the reference in model space, a block or a layout as many times as needed. **Place it at
least once.** The leading CAD app purges unplaced references on open, and a warning says so.
A [border on a sheet](title-blocks.md) counts.

### Units

Write an explicit scale when units differ. The leading CAD app calculates a conversion when a
drafter attaches a file, then keeps the stored scale on later opens. Here the base uses feet and
the sheet uses inches.

```blood
d.xref("PLAN", "plan.dwg")
d.insert("PLAN", (0.0, 0.0), scale: 12.0)
```

## The path

### Accepted paths

| Form               | Examples and behavior                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| Relative           | `base.dwg`, `./base.dwg`, `sub/base.dwg`, `../survey/base.dwg`. Use `/` or `\`. Windows ignores case. |
| Spaces and Unicode | `ref dir/é 図.dwg`                                                                                    |
| Without extension  | `base` resolves to `base.dwg`                                                                         |
| Trailing dot       | Allowed immediately after `.dwg`                                                                      |
| Long path          | Can exceed 260 characters. Keep the supplied path within 32,000.                                      |

### If a path is refused

| Problem           | What to change                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Empty path or DXF | Give an explicit DWG path. The CAD app guesses the xref name for an empty path and cannot load a DXF.                     |
| Absolute location | Remove a leading `/`, `\` or drive such as `C:`. The builder requires portable paths even when CAD accepts absolute ones. |
| Punctuation       | Omit `* ? < > \| :` and `"`. Supply the inner path even though CAD strips paired quotes.                                  |
| Trailing dot      | Check the extension. For example, `base.` would resolve to `base..dwg`.                                                   |
| Multibyte escape  | Use `/` before `M+` followed by a digit from 1 to 5 and four hex digits.                                                  |
| Characters        | Omit controls, private-use U+E800–U+E8FF and characters above U+FFFF.                                                     |
| Length            | Keep the supplied path within 32,000 characters and the resolved path within 32,767, including the drawing folder.        |

Tabs break lookup, private-use characters change on save and CAD cannot read higher characters from
DXF.

After a save, CAD can read `sub\M+10041` as a different path with a single escaped character. If a
valid path fails to load, see [A missing file](#a-missing-file).

### The path of an xref in a firm's file

These rules apply when tsdraft writes a new drawing. An existing file can contain any path the
leading CAD app accepted, including an absolute path on another drive.

To change it, use `e.xref(name, path: ...)`. The editor writes the path as given. See
[A new path for an xref](editing.md#a-new-path-for-an-xref).

## A missing file

**Check the actual file that loaded.** The checks of a drawing don't look at its files. When the
named path fails, the leading CAD app tries the same filename beside the drawing. It can report a
successful load from there without showing where it looked.

1. Check the folder named in the path.
2. Look for a stray file beside the drawing. For example, a missing `gone\base.dwg` can silently
   load a neighboring `base.dwg`.
3. If both are missing, look for `Xref` and the saved path at each insertion point.

The app reports only the missing filename and still opens the host. `AUDIT` finds no error.

## Names

Xrefs share the [block namespace](blocks.md#names). Case-only collisions can invalidate the drawing.

- A block `TREE` conflicts with an xref `tree`.
- Xrefs `BASE` and `base` conflict too.
- The leading CAD app can silently merge names such as `straße` and `strasse`.

The app joins the xref and layer names with a bar, as in `BASE|C-BLDG`. Neither block names nor xref
names can contain a bar.

## Layers

The leading CAD app applies the same layer rules to xref inserts and block inserts.

- Entities on layer `0` inherit the insert layer's color, linetype and lineweight.
- Other layers keep their properties from the referenced file, including off, frozen and nonplotting
  states.
- The host drawing's linetype scale controls dashes, regardless of the referenced file's scale.

| Insert layer | Effect on the xref                  |
| ------------ | ----------------------------------- |
| Off          | Hides entities on layer `0`         |
| Frozen       | Hides the entire xref               |
| Nonplotting  | Omits the entire xref from the plot |

## Handles

The xref's block record has a handle from its name, and an insert with an id one from the id. See
[Handles](blocks.md#handles).

With an xref, the drawing's `$HANDSEED` is `20000000000000`.

## Cycles

Two drawings can overlay each other because the app stops at each direct overlay. Two mutual
attachments form a cycle. The app reports it and stops before loading the same drawing again.

Provide the [nested drawings](#nested-xrefs) to catch cycles. One drawing alone cannot
establish a cycle across files.

## The preview

Write `xrefs()` beside `drawing()` to give the drawings that the pictures show, as in the sheet
above. For a DXF, a DWG or an edit file, a render finds them from their paths, and
`tsdraft render --xref BASE=base.dwg` takes one from another place.

Each insert produces a `<g data-entity data-layer data-block data-xref>` group with the path in
`data-xref`. The group places the supplied model space at the insert using the layer rules above.

- Elements use the leading CAD app's layer names, for example `data-layer="BASE|C-BLDG"`.
- Extents include the box of each insert's contents, as for a block.
- Without a supplied drawing, the group stays empty and contributes nothing to extents.
- Supplying only the direct reference leaves out its nested xrefs.

### Nested xrefs

To draw what a drawing attaches, give the drawings its own xrefs stand for as a third argument, and
so on down.

```blood
let inside = ModelReferences.new()
inside.draw("SURVEY", create_drawing(units: "ft"))?
let refs = ModelReferences.new()
refs.draw("MODEL", create_drawing(units: "ft"), inside)?
```

An attachment appears inside the model group at its inserted position. Layer names use the
attachment name, for example `data-layer="BASE|C-BLDG"`. A model's overlays stay hidden even if
supplied.

#### Where traversal stops

| Condition                                                 | Result                                  |
| --------------------------------------------------------- | --------------------------------------- |
| Drawing already in the chain, including the host          | Stop before drawing it again.           |
| Nested chain is 16 deep                                   | Draw at most 16 levels down.            |
| More than 4,096 supplied names inside referenced drawings | Draw only the host's direct references. |

#### Find a reference that was skipped

The report warns about omitted drawings and gives a chain such as `Xref "MODEL" > "SURVEY"`. `xref`
holds its first name. In `drawing.xrefs`, look for `shown: true`, the supplied drawing's `units` and
its own `xrefs`.

**`shown` confirms the picture only.** The command trusts your `xrefs()` without
comparing it with the file on disk. It checks each drawn reference at every depth and reports and
omits drawings with errors. See [The tsdraft command](command.md).
