---
name: draw
description: Draw, check and hand over a 2D CAD drawing with tsdraft, in TypeScript, as DXF, DWG and PDF, and change a firm's DXF or DWG through an edit file. Use before writing or editing a tsdraft drawing file, or when a brief from render is unclear. Not for 3D models.
---

# Draw with tsdraft

Use Node.js 22.18 or later. Drawing files run as code. Open a trusted project in
the client, and keep its installed version and module settings. Start a new
project in an empty folder.

```sh
npm init -y
npm pkg set type=module
npm install --save-dev --save-exact tsdraft@0.9.3 typescript @types/node
```

Read `node_modules/tsdraft/docs/guide.md` for the drawing and check loop. The plugin
starts `tsdraft@0.9.3` as an MCP server. Skip the guide's installation and server
registration steps. If the project uses a different version, run the project's
`npx tsdraft` commands from its own guide.

Use `render` with `check: true`. Check the exit code and TypeScript diagnostics even
when the brief says `ok: true`. Inspect the sheet and close-ups before handoff.
