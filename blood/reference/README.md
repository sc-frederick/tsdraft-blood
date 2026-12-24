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
in the files too. When you teach Blood to answer one, check the answer against TypeScript.

```sh
blood test reference-calls_tests.blood -k "calls schedule"
blood build tsdraft.reference.main --dev -o dist/reference
dist/reference schedule 12 out   # writes out.input, out.want and out.got
```

Reads are different. The 906 calls to `tsdraft_import_*` hold TypeScript's own answer to the saved
input, with its keys sorted, and the replay sorts Blood's before it compares. A read may list its
keys in another order, never give another value. `node blood/reference/record-reads.mjs NAME` works
them out again, from the inputs alone.

Blood declined 6,095 of the 127,700 calls, 4.8%, and TypeScript is no longer there to answer them.
The [scoreboard](SCOREBOARD.md#calls-blood-declined) says which.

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
the whole error text, and the large values among them. [pack.mjs](library-tests/pack.mjs) says how. [library-replay.blood](../library-replay.blood) makes the same calls in Blood.
To see what differs, from the repository root:

```
(cd blood && blood build tsdraft.library_check.main --dev -o /tmp/library-check)
/tmp/library-check drawn leaders/08
```

`LIBRARY="drawn" node blood/reference/capture.mjs library` records a file again.
`python3 blood/reference/library-tests/decoder.py` rewrites `library-decode.blood` after a public
builder record gains a field. A new builder call goes in `replay_op` in `library-builder.blood`.

Cases of our own, for what the library's tests leave out, are written the same way in
`library-tests/test/` and named in `own` in `files.mjs`. They are not in the count of the library's.

`data/library/declined-builder/` holds 1,193 requests that the old bridge declined, with odd numbers after them.
They were recorded the same way from a script that read the saved calls, which isn't kept.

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
