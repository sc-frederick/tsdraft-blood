# Saved runs that fail

TypeScript's answer is saved and Blood's is not the same. `dist/repeat` counts these apart and
fails if one starts to pass. A line is the file of runs, their numbers, a colon and what is wrong.

Blood refuses an edit that TypeScript makes, for track 3:

- `rewrite-dwg` 33: "Degenerate DWG line"
- `rewrite-dwg` 80: "Dependent record in copied picture", since the DWG editor was replaced
- `rewrite-dwg` 81 136: "Missing named block in picture", since the DWG editor was replaced
- `rewrite-dwg` 190: "Invalid DWG edit string"

Blood makes an edit that TypeScript refuses, for track 3:

- `rewrite-scope` 90: the edit erases a record the read leaves out

Both refuse, in other words, for track 3:

- `rewrite-dwg` 86: a block that an edit's additions define and the file holds
- `rewrite-dxf` 26: a header with no $HANDSEED
- `rewrite-dxf` 158: a block that an edit's additions define and the file holds
- `rewrite-dxf` 191 195 196 198 199 201 202: an associative hatch and its boundary
- `rewrite-dxf` 243: a 3D polyline with bulges, whose handle Blood leaves out
- `rewrite-scope` 31: an edit erases a record the read leaves out
- `rewrite-scope` 36 95: an area that is not two corners

Blood refuses a value that is not a drawing without saying why. TypeScript lists the problems. For
track 4, with the other checks of a drawing:

- `write-dwg` 35 36 38: "Native DWG cannot check all of this drawing"
