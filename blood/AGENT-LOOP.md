# The agent loop

How an agent works on a drawing: save the file, run `tsdraft render`, read what changed, look at one
picture. Names and output below are settled. The session and the change report are being built, and this
line goes when they work.

## What to type

```sh
tsdraft render plan.blood           # draw it, and say what changed since the last render
tsdraft render plan.blood --json    # the full report instead, as one JSON document
tsdraft session                     # which drawings are compiled in the background
tsdraft session stop                # end that now
```

`render` takes the same options as before (`--out`, `--pdf`, `--dxf`, `--dwg`, `--view`, `--check` and
the rest). Exit codes: 0 drawn, 1 not built, 2 drawn with errors, 64 wrong use of the command.

## What comes back

Plain text on stdout. The first line always starts with the file and one of `drawn` or `not built`.

```text
lot.blood: drawn in 0.3 s. 4 changes since the render of 12:04:10

model
  moved     rect on A-BLDG by 6,0  lot.blood:24
  reworded  text on A-BLDG "RESIDENCE, 2 STORY" was "PROPOSED RESIDENCE"  lot.blood:25
  changed   line on C-PAVE from 86,30 to 86,-12 was 80,30 to 80,-12 (guess)  lot.blood:30
  added     circle on L-PLNT at 12,40 radius 3  lot.blood:35
  picture   out/lot.changed.png
C-101
  shows changes of the model
  picture   out/lot.layout-C-101.changed.png
unchanged: C-102, C-103 and 12 more sheets

problems: 1 new, 1 fixed, 2 as before
  new       warning text-overlap on C-101: "RESIDENCE, 2 STORY" overlaps "SETBACK"  lot.blood:25
  fixed     error undefined-block: Block "TREE" is not defined
```

- **Places.** `added`, `removed`, `moved`, `reworded` and `changed` lines sit under `model`, a sheet's
  name, or `block NAME`. The end of a line is the source line that drew it.
- **Pictures.** A `changed` picture is only the changed area, with before on the left and after on the
  right at one scale. At most four, the largest changes first. The rest of the pictures are where they
  always were: `out/lot.svg`, `out/lot.png` and one of each per sheet. A PNG of a sheet that looks the
  same isn't drawn again.
- **Identity.** An entity with an `id` or a handle keeps it. Without one, equal entities pair first, then
  the same shape moved, the same text place reworded, and last the same source line. `(guess)` marks a
  pair that more than one entity could have made. Give an entity an `id` for a certain answer.
- **Length.** A place with more than 12 changes is summed up by layer, such as `A-WALL: 14 moved, 3
  added`, and the report says so. `--json` has every change under `changed`.
- **A first render** says `First render, nothing to compare with`, then one line for the model and each
  sheet with its size, entities and picture. The first render of an edit file compares with the
  drawing it edits.
- **No change** is one line: `drawn in 0.1 s. Nothing changed since the render of 12:04:10`, then the
  problems that remain.

A build that fails gives every problem with its place, and exit code 1. Nothing is compared, and the next
good render compares with the last good one.

```text
lot.blood: not built, 2 problems
  lot.blood:12:9  type_mismatch: expected `f64`, found `u64`. write 4.0
  lib/house.blood:4  geometry: radius: This value must be greater than 0
```

"The last render" is the last one that this command answered for that file, not a build in the
background, so an agent never misses a change between two saves.

## The session

Compiling takes 0.5 to 2 seconds after an edit and drawing a small file takes 0.1. So the first `render` of
a `.blood` file starts one background process per user, `tsdraft session run`. It looks at the files of each
drawing the user has rendered and compiles on save. By the time `render` is called the program is
usually there.

- **It answers nothing.** There is no port or socket. Programs lie in the user's cache under a hash of
  every source, the library and the compiler. `render` hashes the files as they are now and takes the
  program with that name, waits for the compile in progress, or compiles itself. So an old program can't
  be returned, and a dead session only costs time. Images, xrefs and DXF or DWG files are read when the
  drawing runs, never kept.
- **It never runs a drawing.** It only compiles. A drawing runs when its user renders it.
- **It gives up a stale compile.** A save during a compile stops it and starts on the new text.
- **It finds drawings** by the notes `render` leaves in `session/` in the cache, a folder only its
  user may open. A folder that belongs to another user, or that others may write, isn't used.
- **It ends** 15 minutes after the last render or save, on `tsdraft session stop`, or when the command
  or its cache is replaced or removed. A lock held for its life means there is never a second one.
- `TSDRAFT_SESSION=off` keeps `render` from starting it. Nothing else changes.

`tsdraft mcp` uses the same session, and its `render` tool gives the same text with the pictures as images.
