# The readers, the DWG writer and the editors

Rules for agents who change how a DXF or DWG file is read, written or edited. [README.md](README.md)
has the rules that hold for every change. Paths are from `blood/`.

## Clean-room rules for DWG

These rules apply to `dwg*.blood`, `import-dwg*.blood`, `legacy-dwg*.blood`, `rewrite-dwg*.blood`,
`object-read*.blood`, `read-container*.blood`, their callers, documentation and tests.

- Use the ODA's published _Open Design Specification for .dwg files_, the DXF Reference and independent
  experiments with drawings created for that purpose. Use the published MS-CFB and MS-OLEDS
  specifications only for the payload of an OLE frame.
- Never consult the source of another DWG reader or writer, regardless of its licence. Never copy code,
  tables or text from a specification or another implementation. Describe a field in your own words and
  record the section or independent observation behind it.
- Use only original, synthetic drawings in this repository. Never commit someone else's file, extracted
  bytes, names or drawing contents. Keep format research and reference files out of the package.
- The library has no dependency on a filesystem or a CAD program. Bound counts, offsets and lengths
  before allocating, decompressing or iterating. Preserve the limits on section sizes, decoded records,
  handles and references.
- The writer reads no file. It checks the drawing with `lint` first. The same drawing always gives the
  same bytes: dates are fixed and the drawing's GUIDs come from a hash of the drawing.
- Copy no bytes of another program's file into the writer: no template drawing, and no section or object
  kept as an opaque block. Every byte it writes comes from code that knows the field. An edit copies the
  records it does not change from the file it edits, and from no other.

## The read model

- Both formats give one read model, which is not a drawing and is never written back.
  [reading.md](../reading.md) describes every field, and `guard-read.blood` checks one that comes from
  outside. Change the three together.
- `import-dxf.blood` makes two passes: the first keeps the tables and objects, the second the blocks and
  entities in the order of the file, one record at a time. A read never keeps a list that grows with
  entities past its limits, and drops a record's binary groups as they come.
- A read fails only for a file it cannot read at all. What it does not understand it counts under
  `unread`. What it leaves out for a limit it counts as `past the limit`. Nothing is dropped silently.
- A group's default, such as the text style `Standard`, is filled in, since the leading CAD app leaves a
  default out. A string holds what that app holds after it reads the file.
- `read-part-cost.blood` has what each entity costs against the budgets. Both formats use the same costs,
  field rules and filters.
- A read by area or layer takes the whole census and leaves out entities only. A box used to choose is
  never smaller than what the picture draws, and an entity it cannot box is kept.
- A text's fields are attached last, after the entities to keep are chosen, so they never take an entity
  away. A text whose fields were not kept says so, and the edit rules refuse its copy.

## The editors

- `rewrite-dxf*.blood` and `rewrite-dwg*.blood` change only the source they are given. Each checks the
  source's SHA-256 and every condition on it before the first byte is returned, and refuses the whole
  edit rather than write part of it.
- Every byte the edit does not name stays as it was. `edit-audit*.blood` reads the written file again with
  the same scope and compares: the changed entities, the structure and the untouched spans.
- The path in an edit describes the plan. It never gives permission to open a file.
