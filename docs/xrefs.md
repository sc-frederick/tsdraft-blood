# Xrefs

Reference a DWG to share one survey, base plan or border across multiple sheets. An R2018 drawing
stores the path as an external reference (xref). The leading CAD app reloads the referenced model
space each time you open the host.

Name the file with `d.xref`, place it with `d.insert` and
[pass the drawing to the preview](#the-preview).

```ts
import { writeFileSync } from "node:fs";
import { createDrawing, toDWG, toSVG } from "tsdraft";

// Write the base plan once for all the sheets.
const b = createDrawing({ units: "ft" });
b.layer("C-PROP", { color: 2 }, () => b.rect([0, 0], 75, 120));
b.layer("C-BLDG", { color: 1 }, () => b.rect([20, 30], 35, 50, { id: "footprint" }));
const base = b.build();
writeFileSync("base.dwg", toDWG(base));

// Place the base under the notes and save the sheet beside it.
const d = createDrawing({ units: "ft" });
d.xref("BASE", "base.dwg");
d.layer("X-BASE", { color: 8 }, () => d.insert("BASE", [0, 0], { id: "base" }));
d.layer("C-ANNO", { color: 7 }, () => d.text([20, 85], "PROPOSED HOUSE", { height: 2 }));
const sheet = d.build();

writeFileSync("sheet.dwg", toDWG(sheet)); // stores the path and one insert
toSVG(sheet, { xrefs: { BASE: base } }); // draws the base under the notes
```

## Referencing a file

Call `d.xref(name, path)` with a name unique among blocks and xrefs. It can differ from the
filename.

Resolve `path` from your drawing's folder. Keep the same relative locations when moving the files.
The referenced file supplies the entities, base point and attribute definitions.

### Reference a drawing produced by a script

Write `toDWG(base)` directly to `base.dwg` and reference it with `d.xref("BASE", "base.dwg")`.
If you use `toDXF`, open the DXF in CAD and save it as a DWG first.

The referenced DWG controls whether you can edit it in place from the host.

| Source                 | `XEDIT` in the DWG                | `-REFEDIT` in the host                 |
| ---------------------- | --------------------------------- | -------------------------------------- |
| `toDWG`                | 0                                 | Reports that the xref is not editable. |
| R2018 DXF saved as DWG | 0, from `$XEDIT` in the DXF       | Reports that the xref is not editable. |
| R12 DXF saved as DWG   | 1, because the DXF omits `$XEDIT` | Allows in-place editing.               |

**Regenerating a file can overwrite manual changes**, including edits made by opening the DWG
directly. To allow in-place edits after you stop generating a file, set `XEDIT` to 1 in that file
and save it.

### Choose an overlay or attachment

Suppose a sheet references a model, and the model references a survey. Decide who needs to see the
survey.

```ts
d.xref("SURVEY", "survey.dwg"); // an overlay
d.xref("BASE", "base.dwg", { attach: true }); // an attachment
```

| Choice on the model | In the model | On the sheet              |
| ------------------- | ------------ | ------------------------- |
| Overlay (default)   | Visible      | Hidden                    |
| Attachment          | Visible      | Visible through the model |

Attach a base that every sheet must show. Overlay a reference the model alone needs. Two drawings
can overlay each other without forming an attachment cycle.

Only model space comes through. The referenced file keeps its own layouts.

## Placing an xref

Use `d.insert(name, at, options)` on the current layer with `scale`, `rotation` and `id` as for a
block. An xref insert cannot set `attributes`.

Place the reference in model space, a block or a layout as many times as needed. **Place it at
least once.** The leading CAD app purges unplaced references on open and `lint` warns about them.
A [border on a sheet](title-blocks.md) counts.

### Units

Write an explicit scale when units differ. The leading CAD app calculates a conversion when a
drafter attaches a file, then keeps the stored scale on later opens. Here the base uses feet and
the sheet uses inches.

```ts
d.insert("BASE", [0, 0], { scale: 12 });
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

### If the builder or lint refuses a path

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

To change it, use `e.xref(name, { path })`. The editor writes the path as given. See [A new path for
an xref](editing.md#a-new-path-for-an-xref).

## A missing file

**Check the actual file that loaded.** `lint` cannot inspect the filesystem. When the named path
fails, the leading CAD app tries the same filename beside the drawing. It can report a successful
load from there without showing where it looked.

1. Check the folder named in the path.
2. Look for a stray file beside the drawing. For example, a missing `gone\base.dwg` can silently
   load a neighboring `base.dwg`.
3. If both are missing, look for `Xref` and the saved path at each insertion point.

The app reports only the missing filename and still opens the host. `AUDIT` finds no error.

`tsdraft render` and `dev` warn about each reference they could not draw in a DXF or DWG. The
warning gives the xref's name, the file that holds it, its path and the reason. `write` gives the
same warnings for an edit function that takes `xrefs`.

Past 16 warnings, one gives the number left.

## Names

Xrefs share the [block namespace](blocks.md#names). Case-only collisions can invalidate the drawing.

- A block `TREE` conflicts with an xref `tree`.
- Xrefs `BASE` and `base` conflict too.
- The leading CAD app can silently merge names such as `straße` and `strasse`.

### One name for two files

The leading CAD app loads one file for each xref name in a drawing and everything it attaches.
**Give each file its own name across the whole set.**

Suppose a sheet references `survey.dwg` as `BASE`. It also attaches a model whose own `BASE` is
`slab.dwg`. The survey appears in both places and the slab in neither.

1. The sheet's own reference wins over a nested one.
2. Between nested references, the one fewer drawings down wins, then the first listed.
3. If the winning file is missing, the app uses the next file of that name.

The previews follow the same order and warn about each file left out. They also pass over a damaged
file for the next of its name. We have not checked whether the app does.

**Saving in the app can switch the file.** This happens when the sheet lists the model before its
own `BASE`. The app shows `survey.dwg` but stores the model's path. The next time the sheet opens,
both places show `slab.dwg`.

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

Use `blockHandle(name)` for the xref's block record and `idHandle(id)` for an insert with an id. See
[Handles](blocks.md#handles).

With an xref, the drawing's `$HANDSEED` is `20000000000000`.

## Cycles

Two drawings can overlay each other because the app stops at each direct overlay. Two mutual
attachments form a cycle. The app reports it and stops before loading the same drawing again.

Provide the [nested drawings](#nested-xrefs) to `lint` to catch cycles. One drawing alone cannot
establish a cycle across files.

## The preview

Supply the referenced drawing to `toSVG`. The function opens no files.

```ts
toSVG(sheet, { xrefs: { BASE: base } });
```

Each insert produces a `<g data-entity data-layer data-block data-xref>` group with the path in
`data-xref`. The group places the supplied model space at the insert using the layer rules above.

- Elements use the leading CAD app's layer names, for example `data-layer="BASE|C-BLDG"`.
- Extents include the box of each insert's contents, as for a block.
- Without a supplied drawing, the group stays empty and contributes nothing to extents.
- Supplying only the direct reference leaves out its nested xrefs.

### Nested xrefs

Give a drawing as `{ drawing, xrefs }` to draw what it attaches, with the drawings its own xrefs
stand for, and so on down:

```ts
toSVG(sheet, {
  xrefs: { MODEL: { drawing: model, xrefs: { BASE: base, SURVEY: survey } } },
});
```

An attachment appears inside the model group at its inserted position. Layer names use the
attachment name, for example `data-layer="BASE|C-BLDG"`. A model's overlays stay hidden even if
supplied.

#### Where traversal stops

| Condition                                                 | Result                                  |
| --------------------------------------------------------- | --------------------------------------- |
| Drawing already in the chain, including the host          | Stop before drawing it again.           |
| Nested chain reaches `XREF_DEPTH`                         | Draw at most 16 levels down.            |
| More than 4,096 supplied names inside referenced drawings | Draw only the host's direct references. |

#### Find a reference that was skipped

- `lint(sheet, { xrefs })` warns about omitted drawings and gives a chain such as
  `Xref "MODEL" > "SURVEY"`. `xref` holds its first name. Lint each supplied drawing separately.
- `drawnXrefs(sheet, xrefs)` returns just the references drawn, in the same form.
- `findXref(drawing, name)` returns the reference placed by the named insert.
- `toPDF` takes the same `xrefs`. `inspectText` checks direct references only.

### Export references for the CLI

In a drawing file for the `tsdraft` command, export the drawings beside the default export:

```ts
import base from "./base.ts";

export const xrefs = { BASE: base };
export default d.build();
```

Use `{ drawing, xrefs }` here too for nested attachments. In `drawing.xrefs`, look for
`shown: true`, the supplied drawing's `units` and its own `xrefs`.

**`shown` confirms the picture only.** For TypeScript drawings, the CLI trusts your export without
comparing it with the file on disk. It lints each drawn reference at every depth and reports and
omits drawings with errors. See [The tsdraft command](command.md).
