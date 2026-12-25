# Who answers each public call

`createEngine` in [engine.mjs](engine.mjs) sends 19 public calls to Blood. TypeScript answers the rest,
including `createDrawing`, `DrawingBuilder` and `editDrawing`. `checkEditedCopy` goes to Blood for
a DXF and to TypeScript for a DWG, which it tells apart by the editor it is given.

A call goes to Blood when it does enough work at once to repay packing the drawing, and it is
part of linting, reading or writing a file, or plotting. Loading the engine costs time too,
as the last table shows.

Times are median milliseconds for one call in a warm process, on a default Boat VM with Node
26.15.1, measured 2026-12-23. The arguments were recorded while the permit set and a small drawing
of four entities were built, linted, plotted, written, read back and edited. A star means the
small drawing never makes the call, so the arguments came from a drawing with every kind of entity
or from the library's tests.

## Blood

| Call                   | Small: TypeScript |  Wasm | Native | Permit set: TypeScript | Wasm | Native |
| ---------------------- | ----------------: | ----: | -----: | ---------------------: | ---: | -----: |
| `checkEditedCopy`, DXF |               3.1 |   1.9 |    1.0 |                   1660 |  746 |    503 |
| `drawCallouts`         |               110 |    20 |     17 |                    523 |  354 |    302 |
| `dxfStructure`         |               0.6 |   0.3 |  0.099 |                    325 |   63 |     37 |
| `editDWG`              |                46 |    24 |     36 |                    574 |  393 |    441 |
| `editDXF`†             |               0.2 |  0.09 |   0.06 |                    156 |   39 |     25 |
| `fromJSON`             |               0.4 |   0.2 |  0.066 |                    283 |   27 |     23 |
| `lint`                 |             0.045 | 0.067 |  0.059 |                    128 |  111 |    107 |
| `lintDWG`              |               0.2 |   0.3 |  0.041 |                    106 |   83 |     74 |
| `placeCallouts`        |                72 |    20 |     15 |                    437 |  254 |    217 |
| `readDWG`‡             |               6.8 |   6.5 |    5.8 |                    340 |  236 |    238 |
| `readDXF`              |               1.2 |   0.5 |    0.5 |                    416 |  151 |    145 |
| `readPicture`          |               0.9 |   0.7 |    0.4 |                   1211 |  914 |    956 |
| `svgToPDF`\*           |               1.2 |   1.1 |        |                        |      |        |
| `toDWG`                |               8.5 |   2.5 |    0.9 |                   2011 |  274 |    215 |
| `toDXF`                |               0.2 |   0.2 |    0.1 |                    111 |   31 |     40 |
| `toPDF`                |               2.1 |   0.7 |    0.3 |                    953 |  157 |    118 |

`lint` and `lintDWG` leave most drawings with an odd value to TypeScript: one that JSON has no form
for, such as a field set to `undefined`, a getter or an inherited field. The same goes for a long
list that several places share, unless the drawing is small. TypeScript is quicker at those. Its
linter stays for the builders and `lintEdit` anyway, so the lint lines in
[fallbacks.txt](fallbacks.txt) stay too. TypeScript also gives a report again when it has an error
and Blood could be wrong: about a record in two places, a number of 1e100 or more, or a view that
looks empty.

`toDWG` checks a drawing that has a field set to `undefined` with TypeScript's linter, and Blood
then writes it: 0.22 s native and 0.27 s on Wasm for the permit set, against 0.42 s when TypeScript
wrote it.
TypeScript still writes a drawing with a getter, a hidden field or another value that JSON has no
form for, a drawing past Blood's size limits, a paragraph with more than 64 different slants, and
any drawing once a caller has changed `FONT_METRICS`, because Blood has its own copy of those
widths. Blood compresses the pages of those files: about 0.6 s for the permit set, against 1.1 s in
TypeScript alone. A test does the last, so the `toDWG` line stays in [fallbacks.txt](fallbacks.txt).

`toDXF` writes every plain drawing in Blood, also one made for R12 that is saved as R2018. It leaves
the same odd values, and a drawing with an error, to TypeScript's writer, with the errors from the
engine's own `lint`. In the library's tests that is 417 drawings that are refused and two files of
images with a field set to `undefined`. A `version` that no DXF is written for goes there too. Those
are the three `toDXF` lines in [fallbacks.txt](fallbacks.txt). An adapter used to walk such a drawing in TypeScript and
write it in Blood. It took 1,285 lines and changes to `src/`, for drawings this rare. Milliseconds for
the first call in a new process, for the permit set with one such value on Wasm, measured 2026-12-24:

| Permit set with                   | Adapter | Now | TypeScript |
| --------------------------------- | ------: | --: | ---------: |
| a field set to `undefined`        |     177 | 209 |        221 |
| a getter                          |     183 | 227 |        225 |
| a long list in two places         |     218 | 264 |        226 |
| an unknown layer, so an error     |     103 | 107 |        111 |
| a number that is NaN, so an error |     151 | 154 |        113 |

Checking an undefined field in TypeScript and writing the rest in Blood, as `toDWG` does, took 240 ms.

The callout rows place five labels. `dxfEditor` and `dwgEditor` also belong to Blood and read and
edit the same way as the calls above. So does `OlePictures`, which only the readers use. The package
keeps TypeScript's, as a class can't wait for the engine to load.

† One line moved, measured 2026-12-24. The two languages share this call. TypeScript has the only
editor. Blood hashes the file and lists where its records are, which was nine tenths of an edit's
time, and `dxfEditor.records`, `links`, `headerWithoutSeed` and `xrefPathsWritten` use the same list.
A whole editor in Blood took 138 to 161 ms on Wasm for the same edit. The standalone command
still has its own.

‡ With geometry, measured 2026-12-24. The small drawing is the site plan example. The two languages
share this call too. TypeScript's reader answers it and `dwgEditor`. Blood unpacks the file, hashes
it and decodes its records in batches. Blood also has a whole reader, which
answers the standalone command and `readDWGJSON`. For `readDWG` it would take 4.1 ms on Wasm and 3.9
native for the small drawing, and 408 and 323 for the permit set, but it refuses most broken files.
Without geometry it is quicker at every size: 114 ms against 128 on Wasm for the permit set, and 87
against 115 native.

## TypeScript, over 1 ms in either language

| Call                    | Small: TypeScript |  Wasm | Native | Permit set: TypeScript | Wasm | Native |
| ----------------------- | ----------------: | ----: | -----: | ---------------------: | ---: | -----: |
| `addedBlocks`           |            <0.001 | 0.011 |  0.014 |                    2.5 |  3.0 |    0.4 |
| `addedOf`               |               2.7 |   6.3 |    4.2 |                    4.3 |  6.6 |    7.2 |
| `checkDrawingRead`      |               0.1 |   0.1 |    0.1 |                    224 |  297 |    229 |
| `checkEditedCopy`, DWG  |               1.7 |   4.9 |    4.1 |                    235 |  795 |    653 |
| `checkIntent`           |                   |       |        |                    1.0 |  149 |     70 |
| `copyPlanOf`            |             0.028 | 0.049 |  0.025 |                    2.9 |  8.2 |    9.3 |
| `drawingImages`         |            <0.001 | 0.020 |  0.010 |                    0.5 |  9.4 |    7.7 |
| `drawingTables`         |            <0.001 | 0.006 |  0.006 |                    6.6 |   13 |     16 |
| `drawingUnderlays`      |            <0.001 | 0.013 |  0.010 |                    1.0 |  9.8 |     11 |
| `editedRead`            |               4.8 |   1.7 |    0.8 |                     23 |  422 |    304 |
| `editPreview`           |                11 |   3.5 |    1.8 |                     38 |  309 |    293 |
| `fieldReachOf`\*        |               3.8 |   171 |        |                        |      |        |
| `inspectDimensions`     |             0.005 | 0.062 |  0.056 |                     33 |  112 |    104 |
| `inspectReadDimensions` |               0.2 |   0.9 |    0.3 |                    101 |  327 |    280 |
| `inspectReadText`       |               0.5 |   0.8 |    0.3 |                    162 |  291 |    268 |
| `inspectText`           |               0.1 |   0.4 |  0.090 |                    114 |  127 |    131 |
| `joinPicture`           |             0.002 | 0.050 |  0.027 |                  0.013 |   13 |    2.8 |
| `leaderCount`\*         |             0.002 |   0.2 |    0.2 |                    0.3 |   68 |     86 |
| `leaderPlacesBlock`     |            <0.001 | 0.020 |  0.020 |                    0.1 |   23 |     20 |
| `lintEdit`              |                11 |   1.7 |    0.3 |                     39 |  223 |    254 |
| `pictureDrawing`        |             0.030 |   0.2 |    0.2 |                     57 |  418 |    260 |
| `planAdditions`         |               9.5 |   7.8 |     14 |                    2.5 |  4.3 |    5.6 |
| `readAdditionsFile`     |             0.012 | 0.058 |  0.041 |                    5.9 |   17 |     16 |
| `sheetShows`            |               0.1 |   0.4 |    0.3 |                    5.5 |  300 |    256 |
| `tableBox`\*            |             0.044 | 0.078 |  0.067 |                    0.8 |  1.1 |    1.3 |
| `tablePicture`\*        |             0.052 |   0.1 |    0.1 |                    0.8 |  2.0 |    1.5 |
| `toJSON`                |             0.015 | 0.027 |  0.022 |                    6.3 |   24 |     23 |
| `toSVG`                 |               0.1 |   0.2 |    0.2 |                     17 |  101 |    104 |

`toSVG` draws one picture, and TypeScript is quicker for each of the permit set's 15 sheets. Blood is
quicker at a set of pictures, and at the whole model space of a large drawing. The command gets both
from Blood's `drawingPictures`. On a laptop, the permit set's model takes 91 ms there and 168 ms in `toSVG`, and with
all 15 sheets 123 ms against 550. Pictures it needs one at a time, such as a `--view`, come from `toSVG`.

`lintEdit` is quicker in Blood for a tiny drawing, or for an edit that adds thousands of entities to
one. The standalone command and Blood's own edits keep Blood's copies of these checks.

`lintEditJSON` and `editPreviewJSON` parse their text and ask TypeScript too, so one set of checks
answers for an edit. Blood missed that a DWG can't hold some added texts, such as a centered "ДX".
TypeScript is slower at `lintEditJSON` for an edit that adds a lot, and quicker or about even at the
rest. Milliseconds for the permit set, with parsing its 3.1 MB of JSON, measured 2026-12-24. The
first call in a new process is in brackets. "Adds" is the same move and 100 added texts:

| Call and edit                | Blood, Wasm | Blood, native | TypeScript |
| ---------------------------- | ----------: | ------------: | ---------: |
| `lintEditJSON`, DXF, move    |     37 (64) |       26 (26) |    26 (34) |
| `lintEditJSON`, DXF, adds    |     39 (76) |       30 (28) |   49 (106) |
| `lintEditJSON`, DWG, move    |     38 (64) |       25 (26) |    26 (34) |
| `lintEditJSON`, DWG, adds    |     40 (75) |       27 (32) |   59 (148) |
| `editPreviewJSON`, DXF, move |    93 (181) |      75 (116) |    33 (45) |
| `editPreviewJSON`, DXF, adds |   102 (219) |      92 (115) |   40 (101) |
| `editPreviewJSON`, DWG, move |   130 (160) |      86 (116) |    32 (50) |
| `editPreviewJSON`, DWG, adds |   110 (223) |      93 (123) |   53 (141) |

[check-json.mjs](check-json.mjs) compares every call that takes or gives JSON text with its plain
version. Two differences stay. `readDXFJSON` and `readDWGJSON` list some keys in another order. And
`plotJSON`, `svgJSON`, `dwgJSON`, `inspectTextJSON`, `inspectDimensionsJSON` and `checkIntentJSON`
can refuse a drawing that has an error, as `fromJSON` does, where the plain call takes it.

## The installed command

`tsdraft render` starts a process for the build, one for the PNGs and one for the PDFs. Each used to
load the library and the engine, for 200 to 260 ms, and to compile the Wasm at its first call. Now
[pack.mjs](pack.mjs) gives each process only the modules it uses, and Blood only the steps it wins.
Milliseconds for the permit set's `render`, and for a render of its DXF from `readSet` down, both on
Wasm, measured 2026-12-24:

| Step                                     | Blood | TypeScript |
| ---------------------------------------- | ----: | ---------: |
| `drawingPictures`                        |   231 |      1,296 |
| `textWarnings`                           |   268 |        759 |
| `dimensionWarnings`                      |    49 |         91 |
| `drawingSummaries`                       |    23 |         47 |
| Parse the options, which loaded Blood    |    76 |          1 |
| `exportedXrefs`                          |    57 |          4 |
| Fonts for 16 PNGs                        |    85 |         16 |
| `intentWarnings`                         |    35 |          7 |
| `farFromOrigin`                          |    18 |        0.3 |
| `readSet`                                | 1,324 |      4,295 |
| Prepare 16 pictures for the PNG renderer |   269 |        103 |
| Look for blank sheets in 15 PNGs         |    89 |         78 |

TypeScript does the steps it wins, and Blood no longer exports its versions of them. The standalone
command has its own Blood code for the same steps. [check-command-parts.mjs](check-command-parts.mjs)
compares that code with TypeScript.

`inOneRun` takes 105 ms in Blood and 31 in TypeScript, and stays in Blood because the steps above it
share its snapshot of the drawing.

Blood takes about a tenth of a second to load, and packs the drawing's JSON for each of these steps,
which takes longer than TypeScript takes to check plain lines and texts.
[quickest.mjs](quickest.mjs) decides for each job, from a count of the drawing's entities. The rule
is for the first call of a process, since a command's build, one in `tsdraft dev` and one in the MCP
server each have their own. Milliseconds for that call on Wasm, with loading Blood, measured
2026-12-25. Each side is Blood, then TypeScript. A table's entities are its rows, of 5 cells each:

| Entities            | `lint`, 0 viewports | 12 viewports | `toDXF`, 0 viewports | 12 viewports |
| ------------------- | ------------------: | -----------: | -------------------: | -----------: |
| 1,000 dimensions    |           89 or 103 |   153 or 121 |           181 or 202 |   224 or 259 |
| 2,000               |          109 or 208 |   222 or 241 |           341 or 443 |   427 or 565 |
| 4,000               |          180 or 450 |   382 or 433 |           650 or 844 |              |
| 500 leaders         |            98 or 71 |     91 or 53 |           135 or 138 |   150 or 110 |
| 1,000               |            70 or 75 |    104 or 78 |           130 or 158 |   142 or 171 |
| 2,000               |           89 or 131 |   119 or 123 |           153 or 272 |   170 or 262 |
| 400 rows of a table |            52 or 85 |    88 or 103 |           110 or 208 |   134 or 220 |
| 1,000               |           61 or 186 |   113 or 172 |           155 or 361 |   212 or 543 |

| The step's pictures   | 1 viewport |    4 viewports | 12 viewports |
| --------------------- | ---------: | -------------: | -----------: |
| 3,000 lines           |   76 or 29 |       78 or 55 |   123 or 121 |
| 10,000                |  114 or 54 |      100 or 94 |   162 or 243 |
| 30,000                | 230 or 144 |     213 or 200 |   195 or 348 |
| 10,000 texts          | 137 or 116 |     163 or 166 |   331 or 324 |
| 30,000                | 255 or 217 |     288 or 307 |   374 or 766 |
| 10,000 inserts        | 323 or 263 |     540 or 657 | 909 or 1,392 |
| 10,000 solid hatches  | 235 or 132 |     252 or 227 |   485 or 448 |
| 10,000 patterned ones | 257 or 342 |     637 or 707 |              |
| 1,000 dimensions      | 158 or 105 |     179 or 198 |   242 or 394 |
| 10,000                | 905 or 507 | 1,193 or 1,073 |              |

- `lint` and `toDXF` are Blood's for a drawing with text to lay out. `toDXF` takes 1,000 dimensions,
  leaders and table cells between them, where a leader counts for one and a half, and one more for
  every 50 entities.
- `lint` goes with the pictures. Where those are Blood's it takes 1,750 dimensions, 2,050 leaders or
  2,000 table cells, or half as many without viewports, which cost Blood 20 ms however many there are.
  A drawing with some of each needs fewer, since TypeScript compiles the code for each kind at its
  first. The permit set's 144 dimensions, 189 leaders and 1,389 cells are enough: its first `lint`
  takes Blood 106 ms and TypeScript 120, and a later one 28 and 52.
- Where TypeScript draws the pictures, it does so sooner after its own `lint`, which has compiled the
  code for text. So `lint` is Blood's there from 2,250 dimensions, and from 8,000 with a viewport. A
  save in `tsdraft dev` with 6,000 dimensions in one viewport took 1,370 ms with Blood's `lint` and
  1,319 with TypeScript's, and with 10,000 it took 1,980 and 2,028. A script that calls `lint` again
  and again on such a drawing would be quicker in Blood.
- Pictures and summaries are Blood's where it saves more on them than it takes to load and to pack the
  drawing. Each viewport draws the model again, also where it shows a small part: TypeScript looks at
  every entity for each. Loading takes as long as Blood saves on 30,000 lines. The weights of the other
  kinds are in `saved` and `cost`.
- A hatch's pattern counts for the lines and dashes it draws, going by the hatch's box and the corners
  each line is cut at. 50 hatches with outlines of 400 points take Blood 100 ms and TypeScript 383, and
  1,000 small ones with 12 lines each take it 103 and 64.
- The text and dimension checks are Blood's where the pictures are, leaders and table cells are at
  least one in 50 entities, and dimensions are at most one in 10.
- What an xref holds isn't known here. The pictures of a drawing with one are Blood's from 9 viewports.
- A drawing whose JSON is over 16 MB, about 240,000 lines, is TypeScript's. Blood declines it after
  packing it.
- `toPDF` has weights of its own, since its first call takes Blood longer for dimensions at any size
  and wins on 1,200 inserts. For 8,000 lines in one viewport it takes 75 ms in Blood and 60 in
  TypeScript, and for 3,000 inserts 159 and 203.
- `readDXF` is TypeScript's for up to 1.5 MB and `readDWG` for up to 128 KB. A first call takes Blood 61
  ms and TypeScript 45 for a DXF of 885 KB, and 102 and 82 for a DWG of 118 KB.

A process that has Blood loaded already would win sooner. A second `lint` of 1,000 dimensions takes 5 ms
in Blood and 69 in TypeScript, as it does in the published package.

In `tsdraft dev` each build runs in a new process, which waits with the library loaded and not with
Blood. Loading Blood there too saved 80 ms of 465 for 1,000 rows of a table and nothing for leaders or
dimensions.

## TypeScript, small answers

In TypeScript each of these takes under 1 ms. The median one takes 12 times as long through Wasm.
Blood is quicker for 18 of them, by 0.4 ms at most: `blockHandle`, `dimensionPictureHandles`, `indexRead`, `layoutCellText`, `layoutDimensionText`, `layoutMtext`, `layoutParagraph`, `markHash`, `matchedIndex`, `measureDimensionText`, `measureMtext`, `measureParagraph`, `measureTable`, `paragraphColumnsHeld`, `pdfFace`, `pdfPageSize`, `readTextFont`, `sabEdges`.

`additionIds`, `addsNothing`, `angleNumber`, `applied`, `arcLengthArc`, `arrowheadHandles`, `attachmentCode`, `attachmentPlace`, `attributeDefinitionHandle`, `attributeHandle`, `attributeNamed`, `attributeParagraph`, `attributesEndHandle`, `attributeTextStart`, `blockHandle`, `bold`, `boldFontKey`, `bulgeThrough`, `canonicalHandle`, `capHeightOf`, `cellStyleOf`, `changedEntity`, `changedLayer`, `changedParagraph`, `changedViewport`, `changesPicture`, `checkEdit`, `clamped`, `copies`, `copyKey`, `copyPlan`, `decipherSat`, `defineStandard`, `dimensionAngle`, `dimensionArcPoints`, `dimensionFileText`, `dimensionMask`, `dimensionMeasure`, `dimensionPicture`, `dimensionPictureHandles`, `dimensionStyleHandle`, `dimensionTextMove`, `dimensionTextParts`, `dimensionTexts`, `drawingLayers`, `drawnRecords`, `drawnXrefs`, `edgesInPlan`, `editedPicture`, `editReach`, `ellipseBox`, `ellipsePoint`, `fifteenDigits`, `fileKind`, `findBlock`, `findDimensionStyle`, `findLayout`, `findLeaderStyle`, `findXref`, `fitSpline`, `fromImagePixels`, `fromPage`, `fromPaper`, `gradientDegrees`, `gradientPicture`, `gradientWritten`, `gridCells`, `handleText`, `hatchLines`, `hatchPatternOf`, `heldByBlock`, `heldColor`, `idHandle`, `imageClip`, `imageCorners`, `imageDefinitionHandle`, `imageDefinitions`, `imageDictionaryHandle`, `imageFrame`, `imagePathKey`, `imageReactorHandle`, `imageVectors`, `indexRead`, `isContext`, `isFitSpline`, `layerKey`, `layerNamed`, `layoutCellText`, `layoutDimensionText`, `layoutHandles`, `layoutMtext`, `layoutParagraph`, `leaderArrowheadHandles`, `leaderArrowheadInfo`, `leaderAttachment`, `leaderOwnFlags`, `leaderPicture`, `leaderSide`, `leaderSizes`, `leaderStyleDictionaryHandle`, `leaderStyleHandle`, `leaderVerticalAttachment`, `lineSpacing`, `lineSpacingStyleCode`, `linetypeNamed`, `list`, `loopBulged`, `markGroups`, `markHash`, `markOf`, `markUnchanged`, `maskOf`, `matchedIndex`, `measureDimensionText`, `measureMtext`, `measureParagraph`, `measureTable`, `measureText`, `mirroredAttachment`, `mirroredText`, `missingLines`, `movedEntity`, `mtextOfLabel`, `nearPoint`, `noteAttachmentPoint`, `notePlacement`, `ownBlocks`, `pageOf`, `paragraphAttachment`, `paragraphColumnsHeld`, `paragraphDirection`, `paragraphFormat`, `paragraphGutter`, `paragraphInStyle`, `paragraphReads`, `parseLinetypes`, `parseParagraph`, `parsePatterns`, `parseShx`, `partFilter`, `patternFinder`, `pdfFace`, `pdfPageSize`, `pictureTexts`, `placeAttribute`, `placedText`, `placeId`, `placer`, `plain`, `planRecord`, `pointStyleOf`, `polylineBox`, `rasterSize`, `rasterVariablesHandle`, `reachOf`, `readAlpha`, `readColor`, `readSchedule`, `readTextFont`, `recordAdditions`, `rectangleRoute`, `refersBy`, `replacement`, `reverses`, `rgbNumber`, `sabEdges`, `sameRun`, `satEdges`, `seenFromBelow`, `shxFileKey`, `spaceShows`, `splineBox`, `splinePoint`, `stack`, `statementPlace`, `storedColor`, `storedLength`, `storedStartProblem`, `storedTransparency`, `stretchApplied`, `stretchedEntity`, `stretchPlan`, `subscript`, `superscript`, `sweep`, `tableInserts`, `tableMargins`, `tableMatrix`, `tableMeasures`, `tableParagraph`, `tablePictureHandle`, `tableRows`, `tableStyleDictionaryHandle`, `textStartOffset`, `tintColor`, `toImagePixels`, `toPage`, `transformOf`, `transformProblem`, `underlayClip`, `underlayColor`, `underlayCorners`, `underlayDefinitionHandle`, `underlayDefinitions`, `underlayDictionaryHandle`, `underlayFlags`, `underlayFrame`, `underlayFrameValue`, `underlayFrameVariableHandle`, `underlayPathKey`, `underlayVectors`, `underline`, `uprightTurns`, `validTableStyleHandle`, `variableDictionaryHandle`, `verticalAttachmentCode`, `viewportView`, `viewportWindow`, `wholeImageClip`, `wipeoutClip`, `wipeoutCount`, `wipeoutFrameVariableHandle`, `wipeoutPicture`, `wipeoutVariablesHandle`, `withReplacement`, `withTextFonts`, `writesAdditions`, `writtenImagePath`, `xrefAreas`, `xrefOf`, `xrefPathsHeld`.

## The first call in a fresh process

Milliseconds for the first call, median of five processes on the same VM. Loading the engine is extra:
about 130 ms for Wasm, 89 ms for the native library and 83 ms for the Node addon.

| Call      | Small: TypeScript | Wasm | Native | Addon | Permit set: TypeScript | Wasm | Native | Addon |
| --------- | ----------------: | ---: | -----: | ----: | ---------------------: | ---: | -----: | ----: |
| `lint`    |                12 |   20 |    2.3 |   3.0 |                    386 |  222 |    137 |   132 |
| `readDWG` |                27 |   36 |    4.9 |   4.8 |                   1030 |  876 |    497 |   508 |
| `readDXF` |                13 |   28 |    3.0 |   2.6 |                    543 |  334 |    135 |   131 |
| `toDWG`   |               100 |   36 |    3.1 |   3.0 |                   2249 |  506 |    194 |   206 |
| `toDXF`   |                19 |   30 |    3.0 |   3.3 |                    730 |  329 |    153 |   144 |
| `toPDF`   |                28 |   38 |    3.2 |   3.2 |                   1418 |  370 |    136 |   160 |

For one small drawing in a fresh process, TypeScript finishes before the engine has loaded. `toDWG`
is the exception, and about even.
