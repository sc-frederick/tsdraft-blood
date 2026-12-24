---
name: draw
description: Draw, check and hand over a 2D CAD drawing with tsdraft, in Blood, as DXF, DWG and PDF, and change a firm's DXF or DWG through an edit file. Use before writing or editing a tsdraft drawing file, or when what a render says is unclear. Not for 3D models.
---

# Draw with tsdraft

A drawing is one `.blood` file, in any folder. It needs no project and no install.

1. Read the primer: `tsdraft docs blood`. It is one page with all the Blood a drawing needs.
2. Read the guide: `tsdraft docs guide`. It has the builder's calls, the loop and the page to read for
   each task.
3. Write the file, then call the `render` tool. Read what changed, look at the picture and fix.

If there is no `render` tool, run `tsdraft render plan.blood` in the shell. It says the same.

If `tsdraft` is not found, tell the user to install it and the Blood compiler. Don't look for it on npm:
that package draws from TypeScript.
