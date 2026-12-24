# The TypeScript 0.9.1 reference

`data/` holds inputs and the output TypeScript 0.9.1 gave for them. Blood tests compare with it.

The TypeScript and the scripts that recorded it are gone, so these answers stay as they are. A new test
either works out what is right by hand, or keeps output of Blood's own that somebody checked.

## Add a case

1. Write the test in a `*_tests.blood` file in `blood/`:

   ```blood
   test "arc" {
       provide { std.sys.Host } {
           let d = DrawingBuilder.new(DrawingOptions { units: "in" })?
           d.arc(xy(0.0,0.0),5.0,0.0,90.0)?
           reference.same_drawing("drawing/arc",d.build()?)
       }
   }
   ```

2. Make each output with the command, look at it, and save it. The program picks how to store it:

   ```sh
   blood build tsdraft.reference.main --dev -o dist/reference
   dist/reference --save drawing/arc/out.dxf /tmp/arc.dxf
   ```

3. Run `blood test my_tests.blood` from `blood/`. Tests always see the current data. The lint rule
   `unwired_export` is off, since drawings outside this package call the public functions.

To change a saved answer on purpose, save the new one the same way, with `--accept` for
[calls](#library-calls) and [runs](#program-runs), and give the reason in [CHANGED.md](CHANGED.md). An
answer in the [recordings of the TypeScript's tests](#the-typescript-librarys-own-tests) stays. List the
call in the test's `but` with the reason in `library-tests/by-hand.json`. Where npm's message showed
TypeScript, `replay_words` in [library-words.blood](../library-words.blood) says it as Blood does, and
the replay takes either. Add the words there when you change such a message.

## Record more of 0.9.1

Commit `fd9287ed` is the last with the TypeScript and the recorders beside this folder. It needs Node 24
and pnpm, on a machine of your choice. No check here does.

```sh
git worktree add ../tsdraft-0.9.1 fd9287ed
cd ../tsdraft-0.9.1 && pnpm install
node blood/reference/capture.mjs drawing     # runs capture/drawing.mjs. Its README there says how to write one
```

Copy the new files of its `blood/reference/data/` here.

## The Blood side

| Function                                   | Use                                                                          |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `reference.same_drawing(folder, json)`     | The drawing's JSON and each output saved in the folder                       |
| `reference.same(name, bytes)`, `same_text` | Every byte                                                                   |
| `reference.same_json(name, text)`          | Values in any key order                                                      |
| `reference.bytes(name)`, `text(name)`      | Read an input                                                                |
| `reference.names(folder)`                  | Loop over the saved names in a folder                                        |
| `reference.compare...`                     | The same comparisons for a check program. They return the message or `.None` |

A failure gives the byte and line, or the JSON path, with both sides. `same_drawing` compares with
each of `drawing.json`, `out.dxf`, `out.dwg`, `out.pdf`, `model.svg`, `layout-1.svg` and on,
`lint.json`, `text.json` and `dimensions.json`. A refused output has its message in `NAME.error`.

## Library calls

`calls/` has the bytes in and out of each library call the old comparison scripts made, one file per
script. A script saved its calls only after every comparison with TypeScript had passed, so the
output is Blood's own where the two agreed. `reference-calls_tests.blood` replays them.

A call that gave nothing was declined, and TypeScript answered or refused in its place. Those stay
in the files too. When you teach Blood to answer one, check the answer against TypeScript and take the
call out of [DECLINED.md](DECLINED.md).

```sh
blood test reference-calls_tests.blood -k "calls schedule"
blood build tsdraft.reference.main --dev -o dist/reference
dist/reference schedule 12 out   # writes out.input, out.want and out.got
```

16 lint answers in `model.zst` are Blood's own. Each drawing has an error, and TypeScript also warned
that a viewport shows none of it.

Reads are different. The 906 calls to `tsdraft_import_*` hold TypeScript's own answer to the saved
input, with its keys sorted, and the replay sorts Blood's before it compares. A read may list its
keys in another order, never give another value.

Blood gives nothing for 4,924 of the 127,700 calls, 3.9%. [DECLINED.md](DECLINED.md) has the reason for
each, and a test holds that page to the calls.

## Program runs

`runs/` has whole runs of `tsdraft-blood` and the `*-check` programs: arguments, input and files, then
the exit status, output and files made. Folders, times and sessions are replaced by fixed names. The
runs were saved after the old comparison with TypeScript had passed. Reads, edits and DWG writes hold
TypeScript's own answer.

```sh
blood build tsdraft.reference.repeat.main --dev -o dist/repeat
sh reference/programs.sh                 # builds the other programs into dist/
dist/repeat dist                         # every file, or add 1/4 for a share
dist/repeat dist inspect 12              # one run, keeping its folder to look at
dist/repeat dist --accept "why" inspect 12   # take what Blood gives now as the wanted output
dist/repeat dist --drop "why" inspect 12     # remove the run
```

An input that several files of runs use is once in `shared/`, named by its SHA-256.

`--accept` needs a line in [CHANGED.md](CHANGED.md) with the reason the new output is right. Use it only
for a change you meant to make. A run that should pass and doesn't goes in [FAILING.md](FAILING.md),
which `repeat` counts apart, and it fails when a run listed there starts to pass.

## The TypeScript library's own tests

`data/library/FILE/NN.zst` is one test of `test/FILE.test.ts`: every call it made, with the answer or
the whole error text, and the large values among them.
[library-replay.blood](../library-replay.blood) makes the same calls in Blood and compares the answers. To see what differs, from the repository root:

```
(cd blood && blood build tsdraft.library_check.main --dev -o /tmp/library-check)
/tmp/library-check drawn leaders/08
```

The replay writes each call as Blood writes it, and compares the whole answer.
[What the comparisons let pass](#what-the-comparisons-let-pass) lists what it takes out first. `--notes` prints
every call it makes no comparison of, with the reason. [DRAWING-TESTS.md](DRAWING-TESTS.md) has them by test.

TypeScript gave 372 of these calls a time limit. `tsdraft.library_speed.main` holds each to it, one at a
time, and also the drawings in [speed-cases.blood](../speed-cases.blood) and the shape sweep. It has to be
a release build:

```
(cd blood && blood build tsdraft.library_speed.main --release -o /tmp/library-speed)
/tmp/library-speed bounded/26
```

With no name it times them all. A call that Blood takes longer over is in `SPEED_ALLOWED` in
[library-speed.blood](../library-speed.blood) with its time and the reason.

`python3 blood/reference/library-tests/decoder.py` rewrites `library-decode.blood` after a public
builder record gains a field. A new builder call goes in `replay_op` in `library-builder.blood`.

Cases of our own, for what the library's tests leave out, were recorded the same way in
`data/library/edit-standard/`. They are not in the count of the library's.

`data/library/declined-builder/` holds 1,193 requests that the old bridge declined, with odd numbers after them.
They were recorded the same way from a script that read the saved calls, which isn't kept.

## The shape sweep

`data/library/sweep.zst` has what lint, `toSVG` and `toDXF` said of 13,181 drawings, each with one wrong
value. [shape-sweep_tests.blood](../shape-sweep_tests.blood) makes them again, and
`tsdraft.library_speed.main` holds each call to TypeScript's limit of a second. TypeScript's sweep had
3,433 more, with values no JSON holds. What the comparison lets pass is
[below](#what-the-comparisons-let-pass).

`data/library/sweep-pictures.zst` has the checksum of each picture npm drew: 3,796 different ones, of
model space and of each sheet. npm drew the model space of 8,260 of the drawings that `toDXF` refuses.
The test compares Blood's with them.

To list what differs, build `tsdraft.sweep_check.main` and run it with a share, such as `1 7`.

## What the comparisons let pass

Every place where a comparison changes, drops, sorts or rounds a value before it compares, with how often. A
difference that isn't here fails. In JSON, key order is free and numbers are compared as doubles, everywhere.

The library's own tests, 174,198 calls in `data/library/`:

| What | Calls |
| ---- | ----: |
| `color` and `transparency` of a table, which can only be `"ByLayer"`. Blood has no such option | 2 |
| `flags` of a hatch's outline, which TypeScript doesn't read. Blood has no such option | 4 |
| The hash in `editDrawing` where the test gave `""`. Blood fills it in, and the replay empties it again | 3 |
| The standard in an edit. Blood keeps it there, and TypeScript's command takes it from the edit file | 36 |
| A run's font file in `layoutParagraph` and `layoutMtext`. Blood names the family, and the replay puts the file it was given beside it | 4 |
| `pictureDrawing`: an entity's handle and fields that start with `_`, the engine's marks. `sources` has the handles, and is compared | 9 |
| `pictureDrawing`: `handles`, an object of TypeScript's own that JSON shows as `{}` | 9 |
| Last digits of `extents.extents` and `polylines.polylineBands`, to 1 part in 10,000,000,000 | 13 |
| A call TypeScript refused that the Blood compiler refuses too. [REFUSED-CALLS.md](REFUSED-CALLS.md) has each kind | 615 |
| A value the recording doesn't hold | 539 |
| A function inside the TypeScript library | 1,089 |
| A stop at a small limit the test set. `limits/` compares each again without it | 164 |
| A listed call in `library-tests/by-hand.json`, with its reason | 176 |

The reading and editing tests, 4,914 calls in `data/reading/`:

| What | Calls |
| ---- | ----: |
| `pictureDrawing`: a viewport's `twist` of 0 and empty `frozenLayers`, an image's `rotation` of 0 and an attribute's `kind` of `"text"`. Blood writes them out and TypeScript leaves them unsaid | 30 |
| `pictureDrawing`: the marks and `handles`, as above, and the name of an OLE object's picture. TypeScript gives them all one name | 34 |
| `fileFonts`, in any order. Fonts are asked for in another order | 20 |
| `editDrawing`, not replayed. The edit it built is given to the next call as recorded | 214 |
| A function inside the TypeScript library, named in [DROPPED.md](DROPPED.md#3-reading-tests) | 369 |
| A listed call in the test, with its reason in DROPPED.md | 15 |

The shape sweep, 13,181 drawings with five lint answers each:

| What | Count |
| ---- | ----: |
| `1e999` in a drawing both refuse: JavaScript reads Infinity and Blood no number, so the words differ. `toDXF` too, in 593 | 1,549 answers |
| The warning that a viewport shows none of the drawing, in a drawing with an error, where only one gives it | 20 answers |
| Lines on how small or large an item plots, for an item an error names. The tests count them | 31 lines |
| Whether `toSVG` draws a drawing that lint refuses. The tests count them: only TypeScript draws 129, only Blood draws 824 where TypeScript threw a `TypeError` or `RangeError`, and 4,667 where each refuses in its own words | 5,620 pictures |
| Drawings that lint refuses and TypeScript draws, whose pictures differ. [SWEEP-PICTURES.md](SWEEP-PICTURES.md) lists each with its reason | 273 drawings |

Drawings that lint refuses were also drawn by both commands and compared, in
[DECLINED.md](DECLINED.md#drawings-that-lint-refuses).

The saved library calls, 127,700 in `calls/`:

| What | Calls |
| ---- | ----: |
| `tsdraft_import_*`, compared with keys sorted | 906 |
| Outputs over 8 KB, compared by SHA-256, which lets nothing pass | 1,405 |
| Calls Blood gives nothing for, by [reason](DECLINED.md) | 4,924 |
| Messages in Blood's words where npm's showed TypeScript, by [reason](CHANGED.md#accepted-differences-from-typescript-091) | 1,752 |

The saved runs, 5,323 in `runs/`:

| What | Runs |
| ---- | ---: |
| Folders of the run and of the programs, replaced by a name | 602 |
| The name of a session, replaced | 304 |
| Times, durations and process ids, replaced | 376 |
| JSON compared with its keys sorted | 1,235 |
| `--json` added to `render`, which now prints lines to read without it | 341 |
| Outputs compared by SHA-256, which lets nothing pass | 1,039 |
| Accepted runs that differ from npm, by [reason](CHANGED.md#accepted-differences-from-typescript-091) | 369 |

## Storage

Names in code have no storage suffix. Up to 2 KB is stored as it is, up to 64 KB packed as `NAME.zst`.
Larger output becomes `NAME.sum`: its length, SHA-256 and 8 digits per 4 KB, which find the first
wrong chunk. Use `input` for data a test reads. The folder must stay under 50 MB.

To see a full output kept as hashes, [record it again](#record-more-of-091). The TypeScript of
`examples/copperleaf` and `examples/copperleaf-titled` went earlier. It is on the branch `blood`.

`examples/copperleaf-changed` is that set with the kitchen island and the primary bed moved, drawn by the
TypeScript at commit `c4cd68fa`. In `examples/copperleaf` there, set `island` under `assumptions` in both
`services/basis.json` and `services/results.json` to `x` 20.75, `y` 24.5, `w` 8.75 and `h` 3.625, and the
`y` of the primary bed in `ref/Copperleaf/bedrooms.mts` from 28.875 to 28.625. The test compares with the
`.sum`. The whole drawing JSON is kept as its difference from the unchanged one:

```
cd blood/reference/data/examples
zstd -d copperleaf/drawing.json.zst -o /tmp/drawing.json
zstd -d --long=27 --patch-from=/tmp/drawing.json copperleaf-changed/drawing.json.patch -o /tmp/changed.json
```
