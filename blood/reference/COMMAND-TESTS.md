# The tests of the command, case by case

The 16 files of `cli/test` that tested `render`, `dev`, `shows` and `write`. The other files there are
track 6's and track 8's. Each case is in one of these places:

- **Runs**: npm 0.9.1 ran what the test ran, and `runs/NAME.zst` holds the files and the answer. `repeat`
  runs it again. Where Blood differs on purpose, [CHANGED.md](CHANGED.md) says so.
- **Tests**: a Blood test in `blood/`, by hand.
- **Live**: a check of the built command with other processes, in `command-live-check` or `session-live-check`,
  which CI runs. They cover signals, races, `dev` and closed pipes.
- **Dropped**: with the reason in [DROPPED.md](DROPPED.md#5-command).

| File | Cases | Runs | Tests | Live | Dropped |
| ---- | ----- | ---- | ----- | ---- | ------- |
| render | 87 | 45 | 7 | 13 | 22 |
| edit | 43 | 18 | 16 | 2 | 7 |
| write-sheets | 29 | 25 | 2 | 2 | 0 |
| read | 29 | 3 | 1 | 0 | 25 |
| write | 21 | 9 | 4 | 1 | 7 |
| warm | 19 | 0 | 0 | 0 | 19 |
| read-cache | 12 | 0 | 0 | 0 | 12 |
| xref-reads | 7 | 1 | 1 | 0 | 5 |
| write-in-place | 7 | 4 | 2 | 1 | 0 |
| xref-areas | 4 | 0 | 0 | 0 | 4 |
| sheet-preview | 4 | 0 | 0 | 0 | 4 |
| fields | 4 | 3 | 0 | 0 | 1 |
| coverage | 4 | 0 | 4 | 0 | 0 |
| xref-file | 3 | 0 | 3 | 0 | 0 |
| write-whole | 2 | 0 | 2 | 0 | 0 |
| write-mirror | 1 | 1 | 0 | 0 | 0 |
| **All** | 276 | 109 | 42 | 19 | 106 |

## Where each ported case is

### render

| Case | Where |
| ---- | ----- |
| render draws a static OLE picture in the main drawing and on its sheet | run `npm-render` 0 |
| render writes the example's SVG and PNG and prints its state | run `npm-render` 1 |
| a file that throws gives the error, its file and line, and a non-zero exit | "a call that is refused gives the error, its file and line, and a non-zero exit" in `command-render-cases-tests.blood` |
| a build that fails leaves no picture from an earlier run in the default folder | by name in `command-render-cases-tests.blood` |
| the state says which blocks a drawing has and where each is inserted | run `npm-render` 2 |
| the state lists each xref, and the pictures draw the ones the file gives a drawing for | run `npm-render` 3 4 5 6 7 |
| the pictures draw an attachment inside a drawing the file gives with its xrefs, and no overlay there | run `npm-render` 8 9 10 11 |
| SIGKILL of the command ends a build's helper, busy or idle | live: "a drawing that never ends goes with the command, however that goes" |
| SIGHUP ends a build's helper in render and dev | live: "a drawing that never ends goes with the command, however that goes" |
| a timeout longer than Node's timers keep is misuse | run `npm-render` 12 |
| a port past 65535, a second file and a flag of the other command are misuse | by name in `command-render-cases-tests.blood` |
| a build that answered is drawn, though its process never ends on its own | run `npm-render` 13 |
| a diagnostic gives the entity's id and the call that drew it | run `npm-render` 14 |
| a rejected lineweight names the helper and the call that supplied it | run `npm-render` 15 |
| a throw in an imported helper is placed in the helper | "a refused call in an included file is placed in that file" in `command-render-cases-tests.blood` |
| dev answers /state.json?after=<n> with the first build newer than n | live: "dev answers with the build after n, the calls of it, and no other build's" |
| dev serves the call that drew each entity of the build on screen, and no other build's | live: "dev answers with the build after n, the calls of it, and no other build's" |
| dev rebuilds when a file outside the project that the drawing imports changes | live: "dev builds an include in a folder it can't list" |
| dev builds a drawing that imports a file from a folder it cannot watch | live: "dev builds an include in a folder it can't list" |
| a drawing with a layout gets a picture of its sheet, and the state says what each viewport shows | run `npm-render` 16 17 |
| the state lists each dimension with the number it measures and the text the leading CAD app draws | run `npm-render` 18 |
| a malformed layout is reported and left out, and the rest of the drawing is drawn | run `npm-render` 19 |
| render warns of text that plots badly, after lint's diagnostics and with exit 0 | run `npm-render` 20 |
| render warns where the drawing breaks the file's export intent, with exit 0 | run `npm-render` 21 |
| lint holds the drawing to the file's export `standard`, whose errors exit 2 | run `npm-render` 22 23 24 25 26 |
| the pictures draw a title block's preview for its border, unless `xrefs` gives the border | run `npm-render` 27 28 |
| render --drawing-json writes the drawing, which fromJSON reads back as the same drawing | run `npm-render` 29 |
| render --drawing-json writes no JSON for a build with an error, and removes an earlier one | run `npm-render` 30 |
| render --brief prints the brief, and --dxf writes the drawing as toDXF does | run `npm-render` 31 |
| render --brief gives the PNG dimensions of each picture after fitting it | run `npm-render` 32 |
| render --brief reports a missing PDF when there is no layout | run `npm-render` 33 |
| render --brief reports a PNG failure even when the SVG was written | run `npm-render` 34 |
| render --brief --check distinguishes a clean run from a failed build | run `npm-render` 35 |
| render --brief --ratio reports a grid through a dimension in source and DXF | run `npm-render` 36 37 38 39 |
| render --check accepts a literal RGB palette and writes the same DXF as an annotated Rgb | run `npm-render` 40 41 |
| render --check gives tsc's error on a drawing that builds, and exits 2 | "render --check has the compiler check what nothing calls" in `command-render-cases-tests.blood` |
| render --dxf writes no DXF for a build with an error, and removes an earlier one | run `npm-render` 42 |
| render --dxf never names the input or a file that is not a DXF, and leaves it as it was | by name in `command-render-cases-tests.blood` |
| render --dxf leaves the path alone when the build fails, and refuses a link to the input | by name in `command-render-cases-tests.blood` |
| a render cancelled while a PNG is drawn plots nothing more, and leaves the --dxf path and the out folder whole | live: "a render that is ended keeps a DXF that is there whole" |
| render --check without a tsconfig.json says why and keeps the build's exit code | run `npm-render` 43 |
| render --check whose tsc ends on a signal says so, and keeps the build's exit code | run `npm-render` 44 45 |
| render --drawing-json writes no JSON for a drawing that names a file by an absolute path | run `npm-render` 46 |
| render --drawing-json into an out folder that is a file says why, and still prints the JSON | run `npm-render` 47 |
| render --drawing-json refuses a path whose .. comes after a link out of the project | run `npm-render` 48 |
| render --drawing-json where the default out folder is a file says why, and still prints the JSON | run `npm-render` 49 |
| render --view draws one rectangle of model space or of a layout, and nothing else | run `npm-render` 50 51 52 |
| in the default folder a view leaves the whole pictures, and they replace it | run `npm-render` 53 54 55 56 |
| a DXF beside a drawing file of its name has pictures of its own | run `npm-render` 57 58 |
| render replaces a link at a picture's path, and leaves the file it named as it was | run `npm-render` 59 |
| a picture render cannot write whole leaves the file at its path as it was, and no file of its own | live: "a picture that can't be written whole leaves the old one and nothing else" |
| dev plots the set and a sheet on request, and no picture that draws what does not plot | live: "dev plots the set, and not a drawing that draws what doesn't plot" |
| render reads each image's file beside its drawing, an xref's beside the xref's file | run `npm-render` 60 |
| render looks up a PDF and its PNG beside each file, even with the same name | run `npm-render` 61 62 63 |
| render reads no file a drawing names that is a pipe | run `npm-render` 64 |
| render checks each underlay's page size against its PDF, and draws no page the PDF lacks | run `npm-render` 65 |
| render draws a DXF as the file holds it: model space and each layout as it plots | run `npm-render` 66 |
| render fails when stdout cannot take its JSON, and ends quietly when its reader has gone | live: "only stdout that fails changes a render's exit code" |
| render warns when model space reaches far from the origin, and not for a view | run `npm-render` 67 68 69 |
| the far-from-origin warning weighs the distance against the size of a pixel | run `npm-render` 70 71 72 73 74 |
| only a failed write to stdout changes the exit code | live: "only stdout that fails changes a render's exit code" |
| dev ends quietly when its reader has gone, fails when stdout cannot be written, and outlives stderr | live: "dev ends when its reader goes, fails on a full disk and outlives stderr" |
| render keeps its JSON when a warning finds stderr's reader gone | live: "only stdout that fails changes a render's exit code" |
| render names the paper leader and viewport when its note covers model ink | run `npm-render` 75 76 |
| render holds a drawing's text to a file it is drawn over, under --ratio, with lines of --leader-layers as leaders | run `npm-render` 77 78 79 |

### edit

| Case | Where |
| ---- | ----- |
| render draws an edit file's source after the edit, and a picture of what it changes | run `npm-edit` 0, and by name in `command-edit-cases-tests.blood` |
| edit.moved counts a text whose value changes, which moves nothing | run `npm-edit` 1, and by name in `command-edit-cases-tests.blood` |
| an edit planned on other bytes is an error, and the pictures draw the file as it is | run `npm-edit` 2, and by name in `command-edit-cases-tests.blood` |
| lintEdit's errors come with their calls, and write refuses the edit, naming them | run `npm-edit` 3 4, and by name in `command-edit-cases-tests.blood` |
| dev serves the picture of an edit's changes at ?changes=1, drawn when asked for | live: "dev draws an xref once its file is there, and an edit's changes when asked" |
| an edit that gives an xref a new path has no picture of changes in render or dev | run `npm-edit` 5, and by name in `command-edit-write-tests.blood` |
| an edit's function that takes the xrefs is given the render's reads of them, in render and in write | run `npm-edit` 6, and by name in `command-edit-write-tests.blood` |
| write reads an edit's xrefs cold within a time limit under the default read's, and a function of two parameters reads none | run `npm-edit` 7 8, and by name in `command-edit-write-tests.blood` |
| write skips an xref over its file size limit | by name in `command-edit-write-tests.blood` |
| an edit's function with a default among its parameters is told to name all three, in render and in write | "an edit with other parameters is told which to take, in render and in write" in `command-write-cases-tests.blood` |
| dev draws an xref whose file appears after a build that found none, as the edit's function is given it | live: "dev draws an xref once its file is there, and an edit's changes when asked" |
| render --dxf of an edit file of a DXF writes the copy tsdraft write makes, and exits 0 | run `npm-edit` 9, and by name in `command-edit-write-tests.blood` |
| render --dxf of an edit file never replaces a file a write did not make, nor the source | by name in `command-edit-write-tests.blood` |
| render --dxf of an edit file whose source changed writes nothing, and exits 2 | by name in `command-edit-write-tests.blood` |
| render --dxf of an edit file gives a failure to set up the write as dxfError, and exits 1 | by name in `command-edit-write-tests.blood` |
| render --dxf of an edit file never replaces a project's own file at the record's path | by name in `command-edit-write-tests.blood` |
| render --dxf of an edit file never replaces a file at the path it cannot read | by name in `command-edit-write-tests.blood` |
| a write to a path of its own keeps its copy when the record beside it cannot be saved | "a copy stays when the record beside it can't be saved, and the reason says no later write replaces it" in `command-write-cases-tests.blood` |
| render --dxf of an edit file takes no link, nor a record whose copies or pictures are not of a write, for a write's | by name in `command-edit-write-tests.blood` |
| render of a DWG with --dxf says to change it with an edit file and tsdraft write | by name in `command-edit-write-tests.blood` |
| render --dxf of an edit file of a DWG names the tsdraft write that writes its copy, and exits 1 | by name in `command-edit-write-tests.blood` |
| render --dxf of an edit file whose build fails leaves the source as it was, and exits 1 | by name in `command-edit-write-tests.blood` |
| render warns of text an edit adds that lands on the file's text, and never of the file's own | run `npm-edit` 10 |
| render finds a project's plot style by file name and warns if the file cannot be used | run `npm-edit` 11 12 13 14 |
| table lookup stays in the project and declines ambiguous or oversized files | "a table beside the source wins over the project's own and one elsewhere" in `cli-plot-styles.blood` |
| render checks an added arrow against its named switch, even on a nearby circle | run `npm-edit` 15 |
| render names only the new notes below the read viewport, paper or file heights | run `npm-edit` 16 |
| an edit file's ratio holds the text it adds 1/32 in on paper clear of the file's | run `npm-edit` 17 18 |
| an edit that fills in a title block's attribute hears nothing of the block's own touching text | run `npm-edit` 19 20 |
| an edit that moves an insert hears nothing of its block's own overlaps, and one that moves a text in a block's definition hears of where it lands | run `npm-edit` 21 22 |
| an edit's own insert hears of its block's overlaps, a moved firm insert of none of them, and a change of color of nothing | run `npm-edit` 23 24 25 |
| a block's definition edited: a line moved hears nothing of what its text already touched, a text moved onto its sibling does, and so does a hidden text made to plot | run `npm-edit` 26 27 28 |
| render warns of a dimension an edit adds that measures blank paper, and never of the file's own | run `npm-edit` 29 |
| an edit's build that reads its source has as long as the build of a drawing file read | "an edit's function that never returns is ended at --timeout once the reads are done" in `command-edit-write-tests.blood` |
| an edit's function that never returns is ended at --timeout once the reads are done | by name in `command-edit-write-tests.blood` |
| an edit with an xref that never returns is ended at --timeout once the reads are done | by name in `command-edit-write-tests.blood` |

### write-sheets

| Case | Where |
| ---- | ----- |
| render and the changed sheets check use the project's TrueType file for labels and paragraphs | run `npm-write-sheets` 0 1 2 |
| an edit's standard gives the preview, writer and changed sheet the same TrueType file | run `npm-write-sheets` 3 4 5 |
| an edit preview and the changed sheet load the image and PDF page the edit adds | run `npm-write-sheets` 6 7 |
| a workbook paste gets its own labelled crop, even on an unchanged sheet | run `npm-write-sheets` 8 9 10 |
| an embedded workbook has no link, an ordinary picture gets no answer, and a missed frame is reported | run `npm-write-sheets` 11 12 13 14 |
| a host can show two workbooks with the same handle, with only one answered | run `npm-write-sheets` 15 |
| write draws a layout an edit changes as a PNG and a PDF, and takes it away once it does not | run `npm-write-sheets` 16 17 |
| write plots a read layout on a paper size in its units with its medium turned | run `npm-write-sheets` 18 19 20 |
| write draws two files when their multiplied sheets deadline reaches Node's cap | run `npm-write-sheets` 21 |
| write fails a sheet it cannot draw, and writes no copy | run `npm-write-sheets` 22 |
| a write takes away only its own files' pictures, though another file's name starts as theirs | run `npm-write-sheets` 23 24 |
| a write takes away nothing outside its out folder, whatever its record names | run `npm-write-sheets` 25 26 |
| a write takes away no recorded picture through a link, at its name or at a folder's | run `npm-write-sheets` 27 28 |
| a write names its pictures apart from another job's file of the same name | run `npm-write-sheets` 29 30 31 32 33 |
| a write's pictures keep their names once its project folder is moved | run `npm-write-sheets` 34 35 |
| a moved project keeps its picture names with a legacy record | run `npm-write-sheets` 36 |
| a copied project folder's pictures keep their names in the copy | run `npm-write-sheets` 37 38 |
| two jobs whose out folders link to one folder name their pictures apart | run `npm-write-sheets` 39 40 |
| a record that names a sheet by its absolute path still reads | run `npm-write-sheets` 41 |
| a folder at the record's path is refused before writing pictures | run `npm-write-sheets` 42 |
| a named sheet shows an edit through a nested attachment with no paper of its own | run `npm-write-sheets` 43 |
| write names a layout with no page setup and asks for a paper size | run `npm-write-sheets` 44 |
| a sheet an edit names that attaches no xref of its file fails the sheets' check | run `npm-write-sheets` 45 |
| write draws no pictures through a link below out | run `npm-write-sheets` 46 |
| a failed copy does not clean up pictures through a folder link | live: "a source saved during an update undoes it" |
| a write never saves its record over a link made there as it ran | live: "a record changed during an update undoes it" |
| a sheet whose PDF cannot be written leaves no PNG of it, on the disk or in the record | "a sheet whose PDF cannot be written leaves no PNG of it and no copy" in `command-write-cases-tests.blood` |
| a sheet whose recorded PDF fails part way through its write leaves no file a later write refuses | run `npm-write-sheets` 47 48 |
| a sheet whose picture cannot be written whole leaves no part of it, and no file of its own | "a sheet whose PDF cannot be written leaves no PNG of it and no copy" in `command-write-cases-tests.blood` |

### read

| Case | Where |
| ---- | ----- |
| a read that fails is skipped with the reason, and the next file is read | "xrefs whose drawing is missing or can't be read are counted, and shows gives the reason" in `command-render-cases-tests.blood` |
| shows identifies a linked workbook by its frame on paper without an available source | run `npm-read` 1 |
| shows says when an xref given lies deeper than it follows | run `cli-shows` 16 |
| shows prints the whole of a long answer into a pipe | run `npm-read` 0 |

### write

| Case | Where |
| ---- | ----- |
| write makes the edited copy of a DXF under out, at its path from the root, and leaves the source | run `npm-write` 0 1 2 3 4 |
| write gives lintEdit's warnings in the diagnostics of a copy it made | run `npm-write` 5 |
| write keeps lintEdit's warnings in the diagnostics of a copy the writer refused after lint passed | run `npm-write` 6 |
| write refuses a stale hash and writes nothing, and a lock is a warning | run `npm-write` 7 |
| write refuses an edit file that is not one, a second edit of a file, and a file no package edits | "write refuses an edit file that is not one, a second edit of a file, and a file it does not edit" in `command-write-cases-tests.blood` |
| write edits a DWG with the core's own editor when no package reads DWG files | run `npm-write` 8 |
| write never replaces the source through a link to its folder, and edits many files in turn | run `npm-write` 9 10 11 |
| write needs an edit file, and its options go with it | "a port past 65535, a second file and a flag of the other command are misuse" in `command-render-cases-tests.blood` |
| two writes into one out folder at once each keep their copy in its record | run `npm-write` 12 13 |
| write takes no link at its record's path for a record | run `npm-write` 14 |
| write edits the bytes of the file its process found, though another takes its path as it reads | live: "a source saved during an update undoes it" |
| readRecord keeps only picture entries with a hash and a sheet | "write record counts both sections before filtering unsafe keys" in `cli-record.blood` |
| the record read takes no link for a record, and the files kept hold the one a build found | "render --dxf of an edit file takes no link, nor a record whose copies or pictures are not of a write, for a write's" in `command-edit-write-tests.blood` |
| write and render --dxf refuse a FIFO at the record's path | run `npm-write` 15 |

### xref-reads

| Case | Where |
| ---- | ----- |
| a chain of xrefs is read as far down as the pictures and placeCallouts follow one | run `cli-shows` 16 |
| walkXrefs reads a host's overlays and stops at an xref's own | "project xrefs skip nested overlays, retain direct overlays and bound the work list" in `cli-project-xrefs-tests.blood` |

### write-in-place

| Case | Where |
| ---- | ----- |
| --in-place writes the edited file into the firm's own, and keeps the firm's as its .bak | run `npm-write-in-place` 0 |
| --in-place refuses a source with a lock beside it, and a changed one, and writes nothing | by name in `command-write-cases-tests.blood` |
| --in-place checks the lock and the file again before the rename, and refuses either | live: "a lock that comes during a write in place undoes it" |
| --in-place writes every file of a job or none, and a failed check leaves the firm's file | run `npm-write-in-place` 1 2 |
| --in-place refuses a path a rename would not write as the firm's file | run `npm-write-in-place` 3, and by name in `command-write-cases-tests.blood` |
| --in-place goes with write | "a port past 65535, a second file and a flag of the other command are misuse" in `command-render-cases-tests.blood` |
| --in-place takes no link at its record's path for a record, and writes nothing | run `npm-write-in-place` 4 |

### fields

| Case | Where |
| ---- | ----- |
| render draws each layout with its own name and the host's file name in its title block | run `npm-fields` 0 |
| the preview of an edit of the host draws its sheets with the host's names | run `npm-fields` 1 |
| a model addition on a named sheet keeps each layout's fields beside the new text | run `npm-fields` 2 |

### coverage

| Case | Where |
| ---- | ----- |
| count touched cells, not pixels, and measure clear paper from the lower left | "coverage counts touched cells, not pixels, and gives large empty rectangles from the lower left" in `command-render-cases-tests.blood` |
| choose large empty rectangles on either side of a stroke, without overlap | "coverage counts touched cells, not pixels, and gives large empty rectangles from the lower left" in `command-render-cases-tests.blood` |
| the edge of a blank page never counts as ink, even at fractional pixel heights | "the edge of a blank page never counts as ink, at any width" in `command-render-cases-tests.blood` |
| render gives a sheet and the reopened DXF the same coverage, omitted without the PNG | by name in `command-render-cases-tests.blood` |

### xref-file

| Case | Where |
| ---- | ----- |
| a relative path is found from the host's folder, and any other path by its file name there | "an xref is found by a relative path from its drawing, and by its file name there from any other" in `command-render-cases-tests.blood` |
| a hard link to the host is the host | "an xref of a file to itself draws nothing, by a link or a hard link too" in `command-write-cases-tests.blood` |
| a bare name is looked for once, and a link to the host is the host | "an xref of a file to itself draws nothing, by a link or a hard link too" in `command-write-cases-tests.blood` |

### write-whole

| Case | Where |
| ---- | ----- |
| writeWhole writes a file whose name has no room for its own file's | "a picture keeps the mode of the file it replaces, and a name may be as long as a name can be" in `command-render-cases-tests.blood` |
| writeWhole keeps the mode of the file it replaces, and a mode given wins | "a picture keeps the mode of the file it replaces, and a name may be as long as a name can be" in `command-render-cases-tests.blood` |

### write-mirror

| Case | Where |
| ---- | ----- |
| write mirrors a door in place and copies another's mirror, with all five checks passed | run `npm-write-mirror` 0 |
