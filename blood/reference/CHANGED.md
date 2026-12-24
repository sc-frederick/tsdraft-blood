# Saved output that has changed

`repeat DIST --accept "why" NAME RUN...` and `reference --accept "why" NAME CALL...` save what those
runs or calls give now and add a line at the end here. Move it to the section it belongs to. The reason
says what the new output is and how that was checked, never just that Blood gives it now.

## Accepted differences from TypeScript 0.9.1

347 runs, 60 of them of npm's own command. The [scoreboard](SCOREBOARD.md) counts these apart from the runs that match.

The command follows npm's options, exit code 64 and hint for bad usage, PNGs by default, `pngSize` and `coverage`. It adds what npm does not have: what changed since the last render, with a picture of it, and compressed PDFs. The 23 PDFs saved whole hold the same streams once inflated:

- `cli-given` 0 1 2 3 4 5 6 7 8 9 10 11 12 15 16 17 18 19 20 21 22
- `cli-media-ready` 0 1 2 3 4 5 6
- `cli-render-xrefs` 0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43
- `command` 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 34 35 36 46 47 48 54 55 64
- `dev-command` 0 1 2 3 4 6 7 8 9 10 11 12 13
- `edit-module` 0 1 2
- `mcp-native` 0 1 2 4
- `project-xrefs` 0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 27 28 29 30 31
- `render-command` 0 3 4 5 9 10 11 12 13 14 15 16 18 20
- `render-edit` 0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23
- `render-png` 0 1 2 3 4 5
- `render-program` 0 1 2 3 4 6 7 8 9 10 11 12
- `render-project` 0 1 2 4 5 6 7 8 9 10 11 12 13 14 15
- `render-read` 0 1 2 3 4 5 6 7 8 9 10 11 12
- `render-review` 0 1 2 3 4 5 6 8 10 11 12

Blood draws the PNG itself, not resvg. pixels_tests.blood compares 13 pictures with resvg's:

- `cli-project-fonts` 0 2 4 13
- `dev-command` 0 4
- `render-png` 1 2 3 4 5 6
- `render-project` 13 15
- `write-job` 13
- `write-update` 0 1 2

A module is now a Blood file, so `--check` and the refusal of a JSON or DWG file name what it must export. The exit code for bad usage is npm's 64:

- `render-typescript` 0 1 2 3 4

The command reads at most 64 MiB of a file and says so. readDWG has no such limit:

- `import-dwg` 314

A render that fails gives its report on standard output with exit code 1, as npm's does (`cli/src/state.ts`),
where Blood gave a line on standard error. npm took no JSON drawing, so the report itself is Blood's. As
in npm, a drawing with no sheet is drawn with the reason in `pdfError`, and an `--over` file that can't
be read is a warning:

- `cli-given` 13 14
- `project-xrefs` 26
- `render-command` 6 7 8 17 19
- `render-edit` 21
- `render-program` 5
- `render-project` 3
- `render-review` 7 9

A missing file is named with the system's reason. npm's `write` took no JSON:

- `command` 73

A link to a file inside the project is read, as `cli/src/xref-file.ts` reads any link. One that leads
out of the project is still not:

- `job-xrefs` 14

Runs that were in the first list and changed again, each looked at:

- The picture of a change has headings and a box around each change. `render-edit` 0 to 3, 7 to 11, 15 to
  18 and 20, `edit-module` 0 to 2, `dev-command` 2 and 3.
- An image, a PDF page or an xref is found in the drawing's folder without `--project-dir`, as
  `cli/src/xref-file.ts` and `docs/images.md` say. `render-edit` 17, `cli-media-ready` 1, `project-xrefs`
  22 24 27, `render-project` 2.
- `--dwg` and `--dxf` remove the older file when the drawing has errors, as `cli/src/render.ts` does with
  a DXF. `render-review` 11 12.

A write that finds a link, a folder or a second name in a file's place says which file and which of
these it is, as `cli/src/write.ts` does. The rest of the report is as it was:

- `write-update` 13 14 15 16 17 18 19 20
- `write-job` 10

There is no `--reader`, as Blood reads DXF and DWG files itself. The help leaves it out, and a run that gives
it is refused:

- `cli-shows` 31
- `command` 13 14 15 16 17 18 19 20 21 22 23 24

`lint` declined two calls and gives TypeScript's error for them now. It leaves out the warning TypeScript
adds, that a viewport shows none of the drawing, until the error is fixed. A drawing with an error is
not written either way:

- calls of `model` 1284 1427

### Runs of npm's own command

The 186 runs in the `npm-*` files are commands that npm's tests in `cli/test` ran. npm 0.9.1 was
recorded first, with each drawing or edit file saved as JSON. The saved output is Blood's, compared
with that recording file by file. All 170 SVG, 60 DXF and DWG files and 8 backups are the same byte for
byte, except in `npm-render` 59 and `npm-write` 10 below. PDFs differ in how they are compressed.

In 126 runs the JSON report has the same values too. These 60 differ:

- `--brief` is Blood's own report of what changed: 16 runs.
- `coverage` counts a few cells differently, as Blood draws the PNG itself: `npm-render` 16 17 19 26 29 66,
  `npm-edit` 0 1 2 3 5 16, `npm-write-sheets` 1 4 6.
- npm's PNG of a model far from the origin has the wrong height, as its renderer loses digits there.
  Blood's has the height of the same model near the origin: `npm-render` 67 73.
- A refusal of `--view` has the name `DrawingError`, not `RangeError`: `npm-render` 52.
- An output folder that is a file gives a report without the drawing: `npm-render` 47 49.
- A view adds a warning when it has no PNG: `npm-render` 55.
- A missing file is named in the system's words: `npm-render` 79.
- Blood refuses to draw over a link at a picture's path. npm replaced the link: `npm-render` 59.
- A drawing given as JSON has no line of source for a refusal to name: `npm-edit` 4.
- A refused write gives the reason without npm's "The copy could not be written: ", and doesn't list the
  checks it never ran: `npm-write` 2 3 9 10 14 15, `npm-write-in-place` 1 4, `npm-write-sheets` 10 12 14
  22 30 42 44 45 46. In `npm-write` 10 one refused file stops the whole job, so its other copy isn't
  written.
- An output folder that is a link is named by the folder it leads to: `npm-write-sheets` 39 40.
- A bad `$HANDSEED` stops the edit's named sheets, with a warning: `npm-fields` 2.

## Changes that match TypeScript

The saved output was Blood's own words or order. These still match, so they are not differences.

The refusal is TypeScript's text now. It was asked for each: `defineStandard` for `standard`, `toDWG` for
the two `attributes` files, and the source of the library for the others, such as `src/edit/revision.ts`:

- `callouts` 12 21
- `cli-shows` 15 31 32 33
- `cli-write` 14 16 38 40 97 110
- `command` 73 74 75 76
- `dwg-attributes` 1 12 19 20 22 25 34 35 37 38 40 42 46 52 63 71 74 75 81 83 87 91 95 96 98 111 112 114 121
- `job-xrefs` 9
- `many-attributes` 15 17
- `plot` 6
- `reader-sdk` 42 46 89 93 115 116 117 133 134 135 151 152 153 171
- `standard` 14 19 21 22 24 26 27 28 29 30 31 32 33 38 39 40 41 42 43 62 64 65 66 67 68 70 71 72 73 74 75 76 77 78 79 80 81 82 83 84 85 86 87 88 89 90 91 92 93 94 95 96 97 98 99 100 101
- `write-dwg` 39

A write over its own source is refused in the words of `cli/src/write.ts`:

- `command-write` 1 2 31 32

`shows` names the package version, 0.9.1, as npm's recorded run does. It said 0.1.0:

- `cli-shows` 0 1 2 3 4 5 6 7 8 9 10 12 13 15 16 32
- `mcp-native` 3 5
- `reader-host` 0

The report has its keys in another order. The values are the ones saved before, compared as JSON:

- `cli-write` 89 90 100 102 103 113 114 115 116 117 118
- `job-xrefs` 0 1 2 3 4 5
- `reader-sdk` 0 24 47 71 95 99 156
- calls of `preview` 77 78 79 80 123 124 155 156 157 158 200 201, compared with the library of commit 0ed4842

Only the command's name in a message changed, from `tsdraft-blood` to npm's `tsdraft`:

- `callouts` 12 21 22
- `cli-given` 13 14
- `cli-shows` 0 1 2 3 4 5 6 7 8 9 10 12 13 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 32
- `command` 4 5 9 31 32 33 37 38 39 40 41 42 43 44 45 46 54 55 58 59 60 61 62 63 72 73 74 75 76 78 79 80 81 82 83 84 85 86 87 88 89 90 91 92 93 94 95 96 101 102 103 104 105 106 107 108 109 110 111 112 113 114 115 116
- `command-feedback` 12
- `command-write` 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 22 23 24 25 26 27 28 29 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 52 53 54 55 56 57 58 59
- `data` 10 11 12 13 14 15
- `dev-command` 5
- `edit-audit-cli` 14
- `embed` 20 21 22
- `inspect` 2 3 70 71 72 73
- `inspect-read` 78 79
- `lint-context-cli` 133 134 135 136
- `many-attributes` 18 19 20 21 22 23 24 25
- `mcp-native` 3 5
- `plot` 2 6 7 8 9 10 11 12 13 14 18 21 25 26 27 28 29 30 33 37 38 39 40 43 44 45 46 47 48 49 50 51 54 60 61 62 65 66 67 68 69
- `project-xrefs` 26
- `questions-cli` 5 6 7
- `reader-host` 0
- `render-command` 6 7 8 17 19
- `render-program` 5
- `render-project` 3
- `render-review` 7 9
- `scene-options` 2 3 4 5 6 7
- `schedule-cli` 2 3
- `shx` 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 59 60 61 62 63 64 65 66 67 68 69 70 71 78
- `standard` 14 19 21 22 24 26 27 28 29 30 31 32 33 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 59 60 61 62 63 64 65 66 67 68 69 70 71 72 73 74 75 76 77 78 79 80 81 82 83 84 85 86 87 88 89 90 91 92 93 94 95 96 97 98 99 100 101
- `write-dwg` 33 34 35 36 37 38
- `write-job` 1 2 3 4 5 6 7 8 9 10 11 12 17 22 23 28 29
- `write-update` 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22

Saved library calls that Blood declined, and now answers as TypeScript 0.9.1 does. Each answer was compared
with TypeScript's: the same bytes for the pictures and PDFs, and the same length for `output`, which gives
only that:

- `live-render` 264 265 266 267 268 269 270 271 272 273: paragraphs lint refuses, which toSVG and toPDF still draw
- `output` 163 164: a picture of 14,122,237 bytes, with a list or a drawing that holds nothing in place of its xrefs

`lint` declined these and answers them in full now, word for word as TypeScript 0.9.1 does:

- calls of `model` 617 619 621 691 765 842 844 888 890 956 966 1017 1019 1026 1056 1062 1064 1086 1147 1199 1212 1226 1259 1261 1263 1267 1269 1276 1279 1281 1286 1288 1290 1293 1295 1472 1476 1498 1502 1504 1507 1510 1531 1533 1537 1542

A sheet the `pdf` command can't write is refused in the words of `svgToPDF`, where Blood had two sentences for
everything. All 29 were compared with TypeScript 0.9.1 on the same sheets:

- `plot` 2 18 21 25 26 27 28 29 30 33 37 38 39 43 44 45 46 47 48 49 50 51 54 60 61 62 65 68 69

## Removed runs

- `mcp-skills`, `mcp-modules` and `mcp-execute`, all 7 removed: the MCP server has new tools, tested in mcp-tests.blood
- `mcp-native` 1, removed: the MCP server has new tools, tested in mcp-tests.blood
- `render-png` 3 7, removed: the MCP server has new tools, tested in mcp-tests.blood
- `command-feedback` 24, removed: it depends on the time of day. command-feedback-tests.blood tests the limit of reports in an hour
- `command` 48 49 50 51 52, removed: the pages teach Blood now, and command-docs-tests.blood and docs-loop-tests.blood test them
- `cli-project-fonts` 1 3 5 14, removed: they ran resvg itself. Blood's PNGs are compared with resvg's in data/png
- Calls `picture-api` 0 and 10: a hatch loop has no `flags` in the drawing of a read, as in TypeScript 0.9.1. Its `pictureDrawing` was run on the input of both and gives the same loops
