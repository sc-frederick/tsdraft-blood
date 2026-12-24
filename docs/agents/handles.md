# Handles, blocks and xrefs

Rules for agents who change handles from ids and names, blocks, inserts, attributes or xrefs.
[README.md](README.md) has the rules that hold for every change. Paths are from `blood/`.

## Handles

- An entity with an id takes the handle `id_handle` gives the id, from 2^52 up to 2^53, and a drawing
  that has ids has a `$HANDSEED` of 2^53. Every other object is counted up from 1. Another drawing that
  dimensions the entity through an xref holds that handle, so never change what `id_handle` returns:
  every such dimension would come loose, and the leading CAD app would report nothing.
- The range from 2^52 to 2^53 is for every handle that comes from a name, not only an entity's id.
  Another kind of object hashes its key with a prefix that no id can contain, such as `block:NAME`,
  since an id cannot hold `:` or `/`. Two keys that give one handle are refused as two ids are. A key
  is hashed as its UTF-8 bytes. A counted handle cannot reach 2^52, because a drawing cannot hold that
  many objects. Nothing uses the handles from 2^32 up to 2^52. Keep them for a later scheme.
- `cad_hash` in `cad-dxf.blood` makes these handles for the DXF, `dwg_key` in `dwg-plan.blood` for the
  DWG, and `rule_key_handle` in `rules.blood` for `lint`. The three must agree: one drawing has one
  handle for each thing in both files. `builder-handles.blood` holds the handles of what the builder
  adds, so that a clash is refused at the call.
- Never change a key, or the hash. The keys are:

| What | Key |
| --- | --- |
| A block's record and the two objects of its definition | `block:` and the two prefixes beside it in `BLOCK_HANDLE_PREFIXES` |
| An attribute's definition | Its block and its tag |
| The attributes of an insert that has an id | The insert's id and each tag |
| A layout and its four objects | `LAYOUT_HANDLE_PREFIXES`, such as `layout:NAME` |
| A dimension style | `dimension-style:NAME` |
| The strokes in an arrowhead's block | `arrowhead:NAME`, and `arrowhead:NAME/N` for `_Open`, `_Dot` and `_None` |
| The block of a dimension's picture and what it holds | `dimension-picture:WHO/PART`, with the parts in `DIMENSION_HANDLE_PARTS`. WHO is the dimension's id, or `@LAYOUT/INDEX` without one |
| A leader style, and the dictionary of them | `leader-style:NAME`, `dictionary:acad_mleaderstyle` |

- A key holds a name or an id with A to Z in lower case, and a tag as written. The `key` of
  `rule_name`, or any table that can grow, may never be part of a handle's key, because a change to the
  table would move every handle it touches. An insert without an id and its attributes are counted.

## Blocks

- The leading CAD app takes two block names for one wherever its `AUDIT` would call two layer names
  duplicates, and merges the two blocks without a word. So a second block is refused by the `audit`
  key of `rule_name`, and an insert finds its block by the `key`.
- An entity on layer `0` of a block draws as its insert's layer does. The walk of an insert keeps its
  own stack, so a chain of any depth is walked, does not enter an insert on a frozen layer, and pays
  before each block it enters and each item it reads. The pictures walk in `scene-walk.blood` and the
  text checks in `inspect-blocks.blood`: what one leaves out the other must leave out too.
- The extents never walk an entity of a block. `block-walks.blood` keeps the box of each block's own
  entities in the block's coordinates, worked out once. A placement walks the blocks it inserts, with
  their matrices composed, and maps the corners of each block's own box. For a turned insert the box
  may be larger than the walk's, and it is never smaller. The first `WALK_FREE` blocks of a walk are
  free. Past the limit a placement maps the corners of the box of all its block draws, widened by what
  rounding can move a number on the way.
- `lint` boxes model space and then each layout as the writer does, within the same limit, so the
  writer stops on nothing `lint` passed.
- An insert's attributes are written as texts in the insert's own coordinates, worked out from the
  numbers as they are written. An uneven scale lays a paragraph attribute out again and does not
  stretch it. An attribute is stored on its definition's layer, and one on layer `0` draws as its
  insert's layer does. An insert on a frozen layer, or in a plot on a layer that does not plot, draws
  nothing of its block.

## Xrefs

- An xref is a block record with a path, and an insert places one by its name. It shares the blocks'
  names and the keys of their handles, and is written as an overlay unless `attach` is true. The
  leading CAD app decodes the path of a BLOCK once, so the DXF writes it escaped once.
- The library opens no file. A picture draws only the drawings it is given for the xrefs, and the
  report says which ones are missing. An overlay of an xref is never drawn through it, and an
  attachment is. A drawing that comes again on the chain above it is cut, and so is one past 16 levels.
  `lint` says why.
- `inspect_text` reads the drawings given for the drawing's own xrefs alone, once each, and checks no
  text of their attachments.
