# Saved output that has changed

`repeat DIST --accept "why" NAME RUN...` and `reference --accept "why" NAME CALL...` save what those
runs or calls give now and add a line at the end here. Move it to the section it belongs to. The reason
says what the new output is and how that was checked, never just that Blood gives it now.

## Accepted differences from TypeScript 0.9.1

349 runs, 60 of them of npm's own command. The [scoreboard](SCOREBOARD.md) counts these apart from the runs that match.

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
adds, that a viewport shows none of the drawing, until the error is fixed. The SVG, the PDF and the other
warnings of `render` are TypeScript's. A drawing with an error is not written either way:

- calls of `model` 1284 1427

npm could not write a paragraph of over 64 slants as DWG. Blood can, and the text reads back as it was given:

- calls of `dwg` 231

### Runs of npm's own command

The 186 runs in the `npm-*` files are commands that npm's tests in `cli/test` ran. npm 0.9.1 was
recorded first, with each drawing or edit file saved as JSON. The saved output is Blood's, compared
with that recording file by file. All 170 SVG, 60 DXF and DWG files and 8 backups are the same byte for
byte, except in `npm-render` 59 below. PDFs differ in how they are compressed.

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
- A write whose copy fails a check has the check's first problem in its reason. npm lists the problems
  under `checks`: `cli-write` 55 75.
- A refused write gives the reason without npm's "The copy could not be written: ", and doesn't list the
  checks it never ran: `npm-write` 2 3 9 10 14 15, `npm-write-in-place` 1 4, `npm-write-sheets` 10 12 14
  22 30 42 44 45 46.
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
- `dimension-api` 476 2519 2953 3034 3053 3462 3847 3848: a dimension that measures nothing, or a style with too many digits. Every value of each picture is the same
- `live-render` 47 208 217: a block with an entity lint refuses, an image given in two sizes, and an image whose file has other pixels, which gets the same message
- `inspect-live` 66: `inspectText` of a drawing lint refuses

TypeScript 0.9.1 throws on a null entity. The saved answer was Blood's own, an empty picture. Blood now
declines it too:

- `live-render` 150

`lint` declined these and answers them in full now, word for word as TypeScript 0.9.1 does:

- calls of `model` 617 619 621 691 765 842 844 888 890 956 966 1017 1019 1026 1056 1062 1064 1086 1147 1199 1212 1226 1259 1261 1263 1267 1269 1276 1279 1281 1286 1288 1290 1293 1295 1472 1476 1498 1502 1504 1507 1510 1531 1533 1537 1542

A sheet the `pdf` command can't write is refused in the words of `svgToPDF`, where Blood had two sentences for
everything. All 30 were compared with TypeScript 0.9.1 on the same sheets, and are word for word the same:

- `plot` 2 18 21 25 26 27 28 29 30 33 37 38 39 40 43 44 45 46 47 48 49 50 51 54 60 61 62 65 68 69

The paragraph parser declined numbers of over 96 characters, and a font name with a line's end or a Kelvin
sign. The layout declined over 64 slants. All were for TypeScript to answer. TypeScript 0.9.1's own
parser reads these 1,087 the same, piece by piece. It writes the same DXF and SVG for paragraphs of
70 and of 200 slants:

- calls of `paragraph` 812-823 5229-5378 5429-5478 5872 5882 5908 5913 5926 5941 5981 5991 6004 6026 6055 6078 6100 6105 6113 6121 6133 6169 6204 6213 6255 6261 6264 6270 6272 6282 6284 6306 6320 6335 6349 6372 6381 6422 6424 6436 6441 6459 6466 6519 6545 6563 6586 6593 6594 6671 6700 6709 6713 6715 6752 6754 6835 6836 6848 6871 6886 6888 6944 6949 6964 6977 7010 7070 7105 7108 7119 7126 7165 7168 7203 7290 7294 7315 7323 7344 7463 7467 7488 7513 7518 7557 7580 7585 7614 7633 7653 7670 7671 7685 7709 7712 7725 7732 7734 7749 7771 7832 7844 7859 7871 7883 7885 7905 7980 7985 8014 8016 8045 8148 8155 8202 8214 8229 8265 8315 8342 8349 8358 8364 8383 8388 8389 8426 8431 8444 8517 8523 8549 8551 8590 8609 8628 8631 8645 8648 8655 8658 8679 8715 8717 8768 8819 8832 8851 8904 8936 8953 8956 8958 8967 8985 9022 9048 9077 9096 9107 9121 9154 9190 9209 9226 9266 9271 9286 9305 9311 9316 9331 9354 9433 9449 9454 9486 9504 9549 9551 9584 9592 9630 9635 9647 9686 9749 9767 9814 9856 9860 9880 9883 9886 9893 9931 9932 9955 9983 10063 10070 10071 10096 10104 10107 10121 10149 10159 10183 10200 10214 10250 10251 10340 10358 10365 10401 10410 10430 10433 10476 10478 10536 10537 10557 10561 10573 10578 10608 10619 10655 10677 10686 10692 10719 10732 10733 10735 10755 10760 10795 10800 10817 10831 10840 10857 10863 10874 10900 10908 10920 10931 10976 10983 10998 11044 11049 11057 11061 11063 11070 11084 11085 11104 11138 11150 11157 11163 11191 11217 11223 11251 11266 11311 11337 11374 11396 11414 11417 11435 11454 11459 11504 11516 11571 11634 11663 11688 11701 11705 11768 11824 11832 11846 11862 11882 11910 11920 11998 12017 12025 12055 12059 12100 12116 12143 12146 12169 12175 12341 12399 12411 12425 12451 12465 12472 12500 12505 12526 12529 12551 12584 12607 12629 12638 12650 12652 12655 12668 12712 12719 12728 12739 12747 12755 12757 12827 12865 12889 12901 12905 12918 12943 12947 13007 13021 13033 13050 13061 13068 13077 13099 13109 13167 13202 13230 13232 13235 13242 13258 13288 13308 13309 13311 13358 13362 13393 13425 13452 13469 13514 13530 13631 13650 13671 13678 13703 13741 13746 13750 13767 13791 13820 13821 13830 13836 13877 13900 13913 13938 13941 13949 13955 13970 13973 13989 13999 14066 14079 14084 14092 14095 14122 14136 14139 14142 14196 14203 14253 14273 14282 14284 14287 14309 14313 14316 14366 14404 14419 14428 14448 14507 14557 14615 14617 14640 14654 14696 14719 14740 14742 14791 14812 14813 14823 14825 14833 14838 14853 14891 14892 14900 14987 14992 15012 15019 15122 15148 15162 15176 15186 15211 15216 15223 15247 15318 15338 15347 15406 15409 15479 15495 15527 15529 15542 15561 15563 15576 15580 15586 15605 15606 15627 15646 15658 15668 15670 15674 15680 15706 15740 15772 15783 15837 15856 15857 15867 15882 15884 15931 15935 15983 16009 16036 16038 16064 16071 16104 16114 16124 16134 16150 16236 16241 16290 16318 16321 16340 16373 16404 16418 16466 16498 16500 16533 16541 16552 16564 16636 16656 16665 16668 16689 16712 16716 16796 16854 16878 16879 16900 16911 16962 16985 17002 17048 17067 17087 17182 17221 17229 17252 17254 17257 17276 17309 17326 17384 17447 17472 17485 17540 17548 17551 17553 17576 17593 17599 17612 17614 17622 17627 17634 17686 17687 17710 17717 17722 17725 17769 17810 17813 17853 17900 17939 17941 17944 18007 18049 18073 18077 18105 18141 18169 18186 18201 18212 18214 18223 18233 18252 18282 18301 18310 18329 18351 18378 18406 18407 18412 18413 18424 18443 18445 18462 18471-18473 18524 18535 18579 18613 18623 18637 18646 18659 18719 18727 18728 18753 18762 18853 18872 18894 18898 18973 18985 19009 19023 19024 19037 19064 19067 19086 19090 19119 19133 19149 19150 19167 19171 19199 19235 19265 19284 19294 19297 19314 19343 19356 19374 19389 19422 19461 19465 19482 19493 19592 19621 19633 19648 19670 19677 19685 19695 19708 19743 19834 19849 19853 19872 19882 19919 19961 19987 19988 19990 20012 20015 20036 20066 20081 20083 20084 20094 20095 20159 20172 20178 20201 20208 20216 20217 20230 20243 20256 20272 20291 20293 20346 20413 20430 20492 20507 20560 20572 20601 20630 20647 20670 20699 20703 20719 20756 20846 20863 20894 20897 20917 20924 20987 20988 21009 21017 21031 21047 21077 21095 21170 21173 21270 21299 21311 21337 21340 21353 21381 21383 21443 21460 21477 21485 21493 21511 21542 21555 21612 21615 21645 21679 21700 21753 21762 21825 21853 21857 21859 21889 21901 21918 21919 21929 21942 21958 21968 21992 22001 22004 22008 22038 22057 22058 22072 22107 22110 22122 22127 22146 22154 22188 22189 22200 22206 22228 22239 22246 22256 22263 22294 22327 22407 22425 22483 22520 22535 22551 22561 22602 22620 22622 22625 22629 22630 22638 22677 22710 22730 22735 22736 22757 22767 22775 22807 22839 22848 22858 22881 22884 22890 22956 22981 23006 23015 23024 23034 23076 23129 23167 23170 23222 23231 23239 23243 23250 23253 23265 23319 23325 23326 23341 23386 23387 23402 23446 23476 23516 23556 23559 23563 23572 23589 23659 23666 23671 23678 23680 23709 23743 23757 23790 23792 23810 23881 23898 23920 23940 23960 23962 23983 24007 24047 24054 24117 24130 24149 24187 24188 24217 24250
- calls of `mtext-api` 221 222

The PDF writer takes a path with spaces around it, and an arc of any radius. For the picture of call 15 its PDF
is byte for byte the one `svgToPDF` makes. Past 10^15 the page still refuses the arc of call 52, as `svgToPDF`
does:

- calls of `path` 15 52

## Removed runs

- `mcp-skills`, `mcp-modules` and `mcp-execute`, all 7 removed: the MCP server has new tools, tested in mcp-tests.blood
- `mcp-native` 1, removed: the MCP server has new tools, tested in mcp-tests.blood
- `render-png` 3 7, removed: the MCP server has new tools, tested in mcp-tests.blood
- `command-feedback` 24, removed: it depends on the time of day. command-feedback-tests.blood tests the limit of reports in an hour
- `command` 48 49 50 51 52, removed: the pages teach Blood now, and command-docs-tests.blood and docs-loop-tests.blood test them
- `cli-project-fonts` 1 3 5 14, removed: they ran resvg itself. Blood's PNGs are compared with resvg's in data/png
- Calls `picture-api` 0, 10 and 11: a hatch loop has no `flags` in the drawing of a read, as in TypeScript 0.9.1. Its `pictureDrawing` was run on the input of each and gives the same loops
- Calls `table-api` 12 61 67 71 76 82 88 94 99 104 110 116 121 126 132 138 144 150 155 160 166 171 177 183 189 195 201 206 212 217: a measured table also gives its `columns`, as `measureTable` of TypeScript 0.9.1 does. They are the widths the table was given, and nothing else in the answers changed
- Runs `cli-write` 126: the edit is no longer refused for the work its screening takes. `editDXF` of TypeScript 0.9.1 writes the same file, byte for byte
- Runs `plot-pair` 16 17: a sheet's stream may be of any size. `svgToPDF` of TypeScript 0.9.1 makes the same three PDFs, byte for byte
- Runs `rewrite-scope` 36 95: The edit is checked before its file is read, in the words TypeScript 0.9.1's own editDXF and editDWG give for this edit. The saved words came from the comparison script, which read the file first
- Runs `reader-sdk` 118 136 154: A refused schedule row gives the cells of the row and starts with row:, word for word as rowPlan and e.row of TypeScript 0.9.1 do
- Runs `schedule-cli` 3: A refused schedule row gives the cells of the row and starts with row:, word for word as rowPlan and e.row of TypeScript 0.9.1 do
- Runs `plot-pair` 14 15: a set may have any number of layers. `svgToPDF` of TypeScript 0.9.1 makes the same three PDFs, byte for byte
- Runs `import-dwg` 314: The size limit is 1 GB, as in read.ts and write.ts of 0.9.1 (it was 64 MiB); a file of 64 MiB of zeros gets TypeScript's own words
- Runs `cli-write` 23 47: The size limit is 1 GB, as in write.ts of 0.9.1 (it was 64 MiB)
- Runs `reader-sdk` 170: The size limit is 1 GB, as in read.ts of 0.9.1 (it was 64 MiB)
- Runs `cli-project-media` 15 16: Pictures of up to 384 MiB together are read (it was 40 MiB) and any number may be missing (it was 1,024). The npm command and Blood's give the same warnings and the same pictures, byte for byte, for a 100 MB file that is not a picture and for 1,100 missing ones
- Runs `cli-write` 22 46 66 86: A file that holds more than a read keeps is no longer refused. These ask to verify a read that was altered to say so, which the check of the read against the file now refuses
- Runs `cli-write` 119: A file that holds more than a read keeps and has no sheets is read as it is. npm's sheet check reads it the same way and finds nothing to prove
- Runs `job-xrefs` 4: The one sheet has no viewport, so it shows nothing of the two large xrefs. npm reads no xref that no sheet shows, and so doesn't say it holds more than a read keeps
- Runs `npm-write` 10: Each edit is judged by itself without --in-place, as in `writeEdits` of TypeScript 0.9.1: the copy that passes is written and the refused one has its own reason. Copies compared with npm's, byte for byte
- Runs `npm-write-in-place` 1: The edit held back names the one that was refused, as npm 0.9.1 does
- Calls `picture-api` 0 6 12 18 19 20: a read paragraph is given without `align` left, `valign` top, `lineSpacing` 1 and `lineSpacingStyle` at-least, as in TypeScript 0.9.1. Its `pictureDrawing` was run on the input of each and gives the same 23 paragraphs, and nothing else in the answers changed
