# The agent loop

How an agent works on a drawing: save the file, run `tsdraft render`, read what changed, look at one
picture.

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

Plain text on stdout. The first line always starts with the file and one of `drawn` or `not built`. This
is the 15-sheet set after its second-floor window heads went from 86 to 85 inches:

```text
set.blood: drawn in 2.5 s. 104 changes since the last render, 38 s ago
model: 102 changes, by layer
  A-ELEV-FINE: 54 moved
  A-GLAZ: 36 moved
  A-ANNO-TAGS: 12 moved
  picture   out/set.changed.png  (3 of 11 areas)
A-201
  reworded  text on G-ANNO-TEXT "...SECOND FLOOR 7'-1" A.F.F.; GARAGE WINDOW" was "...SECOND FLOOR 7'-2" A.F.F.; GARAGE WINDOW"  lib/kit.blood:103
  picture   out/set.layout-A-201.changed.png
A-202
  reworded  text on G-ANNO-TEXT "...SECOND FLOOR 7'-1"" was "...SECOND FLOOR 7'-2""  lib/kit.blood:103
  picture   out/set.layout-A-202.changed.png
unchanged: G-001, C-101, A-101, A-102, A-103, A-301, A-601, S-101 and 5 more sheets
problems: 0 new, 0 fixed, 722 as before
```

- **Places.** `added`, `removed`, `moved`, `reworded` and `changed` lines sit under `model`, a sheet's
  name, `block NAME` or `definitions` (layers, styles, units and the like). A line ends with the source line
  that drew it. Sheets that only show a change made elsewhere say so: `A-101, S-101: show changes of
  the model`.
- **Every field.** The comparison goes over whatever the two drawings hold, not over a list of fields. A
  field it has no words for is named by its path: `changed   sheet paper ANSI D was ANSI B`. An entity shows three
  values and then names the rest: `also rotation, view`. Entities drawn in another order get a `draw order`
  line. So `Nothing changed` and `The same data` mean that the two are equal in every field. A test changes
  each field of the format in turn, taken from the tables that check it.
- **Pictures.** A `changed` picture is only the changed areas, headed `before` on the left and `after` on
  the right, at one scale, with an orange box around each change. At most four, the places with the most
  changes first. The model's shows its three busiest areas and says how many there are. More than 12 boxes,
  or one around the whole picture, are left out. The rest of the pictures are where they always were:
  `out/set.svg`, `out/set.png` and one of each per sheet. A PNG that would come out the same isn't drawn
  again.
- **Identity.** An entity with an `id` or a handle keeps it. Without one, equal entities pair first, then
  the same shape moved, the same text place reworded, one of its kind in the same place, and last one
  redrawn between the same neighbours. `(guess)` marks that last kind, and any pair that more than one
  entity could have made. The only one of its kind on its layer, before and after, is no guess. Give an entity an `id` for a certain answer.
- **Problems.** New and fixed ones are listed, and errors every time until they are gone. The same
  problem with other numbers in it counts as before. More than 10 warnings are counted by rule.
- **Length.** A place with more than 12 changes is summed up by layer with the fields that differ, such
  as `A-GLAZ: 36 changed (color, linetype)`. What changed about the sheet itself still has its line. After
  40 lines a place gets one line. `--json` has every change with every value under `changed`, and all problems.
- **A read** of a DXF or DWG file also holds its own hash and counts. They are named only when nothing
  else differs, as any other change alters them.
- **A first render** says `First render, nothing to compare with`, then one line for the model and each
  sheet with its size, entities and picture. The first render of an edit file compares with the
  drawing it edits.
- **No change** is one line, `drawn in 0.1 s. Nothing changed since the last render, 5 s ago`, and the
  problems that remain. The pictures of the change before stay in place, and the line names them.
- `--pdf`, `--dxf` and `--dwg` add `wrote out/set.pdf`, or `no DXF:` with the reason.

A build that fails gives its problems with their places, and exit code 1. The compiler stops at the first
error of a function. So the refused call is left out of a copy and the rest compiled again, up to 8
times and for about 4 seconds. If that ends early, a last line says there may be more. `--check` also
looks at functions that nothing calls. Nothing is compared, and the next good render compares with the
last good one.

```text
lot.blood: not built, 1 problem
  error geometry: radius: This value must be greater than 0  lib/house.blood:4
```

"The last render" is the last one that this command answered for that file, not a build in the
background, so an agent never misses a change between two saves. It is kept in the user's cache, in a
folder only they can open, and holds the drawing's data and pictures. A `--view` shows one part and is not
compared.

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
- **It never keeps a render waiting.** On starting it compiles only the drawing rendered last. Others say
  `watched, and compiled once saved` in `tsdraft session`. A `render` of another drawing ends the compile
  in progress, and a note older than 15 minutes is removed.
- **It finds drawings** by the notes `render` leaves in `session/` in the cache, a folder only its
  user may open. A folder that belongs to another user, or that others may write, isn't used.
- **It ends** 15 minutes after the last render or save, on `tsdraft session stop`, or when the command
  or its cache is replaced or removed. A lock held for its life means there is never a second one.
- **Nothing outlives the command that started it**, even after `kill -9` or a closed terminal. That holds for a
  drawing, a program of `execute`, one given with `--input program`, and a compiler with its helpers. All run
  through `tsdraft hold`, in [command-hold.blood](command-hold.blood). On macOS a drawing gets a CPU limit
  in its place, and a compiler's helpers finish by themselves. Nobody has tested macOS.
- `TSDRAFT_SESSION=off` keeps `render` from starting it. Nothing else changes.

From save to answer took 0.04 to 0.7 s once the session had 5 s to compile, and 1.4 to 2.8 s when `render` was
called at once. The change report of one changed number was 141 tokens for a set of 15 sheets, where the full
`--json` report was 223,000. [COMPILER-NOTES.md](COMPILER-NOTES.md#from-save-to-answer) has each time.

`tsdraft dev` doesn't need the session. It compiles by itself, serves the pictures and prints one line for
each build, `build 3  ok` or the first error.

`tsdraft mcp` uses the same session, and its `render` tool gives the same text with the pictures as images.

## Notes from the first reader

Track 6 left eight notes after about 25 renders. All are acted on.

1. A session compiled every old drawing before the one asked for. Now the one asked for comes first.
2. `(guess)` stood where nothing else fitted. The only one of its kind on its layer is certain.
3. A text both moved and reworded is one `reworded` line that ends in `, and moved by 6,0`.
4. Layer 0 in a sum is `layer 0: 30 added`.
5. A problem names its entity by `id` where it has one: `line #walk`, not `line #4`. Without an `id` it
   is still a number, and the line of the file at the end is what to follow.
6. The pictures have `before` and `after` headings and a box around each change.
7. `changed.png` stays until the drawing changes again, and the report names it.
8. A failed build lists every compile error it finds, and `--check` doesn't repeat them.
