# The TypeScript 0.9.1 reference

`data/` holds inputs and the output TypeScript 0.9.1 gave for them. Blood tests compare with it.

## Add a case

1. Add a line to your track's file in `capture/`, such as `capture/drawing.mjs`. Any file there runs.

   ```js
   import { drawing, input, refused, save, tsdraft } from "../save.mjs";

   drawing("drawing/arc", (d) => d.arc([0, 0], 5, 0, 90)); // the drawing and all its outputs
   save("drawing/width.json", tsdraft.measureText("Note", 0.25)); // text, bytes, or a value as JSON
   refused("drawing/no-radius.txt", () => tsdraft.createDrawing().circle([0, 0], 0)); // the message
   input("reading/plan.dxf", bytes); // something a test reads back
   ```

2. Run `node blood/reference/capture.mjs drawing`. With no name it runs every file and removes stale
   data. Start names with your track or subject. Commit the data with the test.

3. Compare in a `*_tests.blood` file in `blood/`:

   ```blood
   test "arc" {
       provide { std.sys.Host } {
           let d = DrawingBuilder.new(DrawingOptions { units: "in" })?
           d.arc(xy(0.0,0.0),5.0,0.0,90.0)?
           reference.same_drawing("drawing/arc",d.build()?)
       }
   }
   ```

   Then run `blood test my_tests.blood` from `blood/`. Tests always see the current data. The lint rule
   `unwired_export` is off, since drawings outside this package call the public functions.

## The Blood side

| Function                                   | Use                                                                          |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `reference.same_drawing(folder, json)`     | The drawing's JSON and each output saved in the folder                       |
| `reference.same(name, bytes)`, `same_text` | Every byte                                                                   |
| `reference.same_json(name, text)`          | Values in any key order                                                      |
| `reference.bytes(name)`, `text(name)`      | Read an input                                                                |
| `reference.names(folder)`                  | Loop over the saved names in a folder                                        |
| `reference.compare...`                     | The same comparisons for a check program. They return the message or `.None` |

A failure gives the byte and line, or the JSON path, with both sides. `drawing(...)` in the capture
files writes `drawing.json`, `out.dxf`, `out.dwg`, `out.pdf`, `model.svg`, `layout-1.svg` and on,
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

16 lint answers in `model.zst` and one picture in `live-render.zst` are Blood's own. Each drawing has an
error. TypeScript also warned that a viewport shows none of it, or threw a `TypeError` on a null entity.

Reads are different. The 906 calls to `tsdraft_import_*` hold TypeScript's own answer to the saved
input, with its keys sorted, and the replay sorts Blood's before it compares. A read may list its
keys in another order, never give another value. `node blood/reference/record-reads.mjs NAME` works
them out again, from the inputs alone.

Blood gives nothing for 4,933 of the 127,700 calls, 3.9%. [DECLINED.md](DECLINED.md) has the reason for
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
the whole error text, and the large values among them. [pack.mjs](library-tests/pack.mjs) says how.
[library-replay.blood](../library-replay.blood) makes the same calls in Blood and compares the answers. To see what differs, from the repository root:

```
(cd blood && blood build tsdraft.library_check.main --dev -o /tmp/library-check)
/tmp/library-check drawn leaders/08
```

The replay writes each call as Blood writes it, and compares the whole answer. It takes nothing out of either
to make them agree but these:

- `color` and `transparency` of a table, which can only be `"ByLayer"`, and `flags` of a hatch's outline, which
  TypeScript doesn't read. Blood has neither option.
- The hash of the source in `editDrawing` where the test gave `""`. Blood always fills it in.
- The standard in an edit, the handle and the engine's own marks on an entity of `pictureDrawing`, and a run's font
  file in `layoutParagraph`. TypeScript keeps the first two beside the answer, and Blood names a font by its family.
- The last digits of `extents.extents` and `polylines.polylineBands`, inner functions, to 1 part in 10,000,000,000.

Any other difference is in `by-hand.json`, by the number of its call, with the reason.

TypeScript gave 372 of these calls a time limit. `tsdraft.library_speed.main` holds each to it, one at a
time, and also the drawings in [speed-cases.blood](../speed-cases.blood) and the shape sweep. It has to be
a release build:

```
(cd blood && blood build tsdraft.library_speed.main --release -o /tmp/library-speed)
/tmp/library-speed bounded/26
```

With no name it times them all. A call that Blood takes longer over is in `SPEED_ALLOWED` in
[library-speed.blood](../library-speed.blood) with its time and the reason.

`LIBRARY="drawn" node blood/reference/capture.mjs library` records a file again.
`python3 blood/reference/library-tests/decoder.py` rewrites `library-decode.blood` after a public
builder record gains a field. A new builder call goes in `replay_op` in `library-builder.blood`.

Cases of our own, for what the library's tests leave out, are written the same way in
`library-tests/test/` and named in `own` in `files.mjs`. They are not in the count of the library's.

`data/library/declined-builder/` holds 1,193 requests that the old bridge declined, with odd numbers after them.
They were recorded the same way from a script that read the saved calls, which isn't kept.

## The shape sweep

`data/library/sweep.zst` has what lint, `toSVG` and `toDXF` said of 13,181 drawings, each with one wrong
value. [shape-sweep_tests.blood](../shape-sweep_tests.blood) makes them again, and
`tsdraft.library_speed.main` holds each call to TypeScript's limit of a second. TypeScript's sweep had
3,433 more, with values no JSON holds. The comparison lets this pass:

- `1e999`. JavaScript reads it as Infinity and Blood as no number, so both must refuse it, in any words.
- In a drawing with an error, the warning that a viewport shows none of it.
- In a drawing with an error, 31 lines on how small or large an item plots, for an item the error names.
  The tests count them.
- How `toSVG` fails at a drawing that `toDXF` refuses, and whether it does where npm's throws. It must
  only end in time.
- 278 drawings of that kind whose pictures differ, listed with the reasons in
  [SWEEP-PICTURES.md](SWEEP-PICTURES.md).

`data/library/sweep-pictures.zst` has the checksum of each picture npm drew: 3,796 different ones, of
model space and of each sheet. npm drew the model space of 8,260 of the drawings that `toDXF` refuses.

To list what differs, build `tsdraft.sweep_check.main` and run it with a share, such as `1 7`.
`node blood/reference/capture.mjs sweep` records it again.

## Storage

Names in code have no storage suffix. Up to 2 KB is stored as it is, up to 64 KB packed as `NAME.zst`.
Larger output becomes `NAME.sum`: its length, SHA-256 and 8 digits per 4 KB, which find the first
wrong chunk. Use `input` for data a test reads. The folder must stay under 50 MB.

To see a full output kept as hashes, run the capture line on the `blood` branch, where the
TypeScript stays. `examples/copperleaf` and `examples/copperleaf-titled` have no capture file here: their
TypeScript is deleted, and a full run leaves them alone.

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
