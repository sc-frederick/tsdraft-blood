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
  name, `block NAME` or `definitions` (layers, styles and the like). A line ends with the source line
  that drew it. Sheets that only show a change made elsewhere say so: `A-101, S-101: show changes of
  the model`.
- **Pictures.** A `changed` picture is only the changed areas, with before on the left and after on the
  right at one scale. At most four, the places with the most changes first. The model's shows its three
  busiest areas and says how many there are. The rest of the pictures are
  where they always were: `out/set.svg`, `out/set.png` and one of each per sheet. A PNG that would come
  out the same isn't drawn again.
- **Identity.** An entity with an `id` or a handle keeps it. Without one, equal entities pair first, then
  the same shape moved, the same text place reworded, one of its kind in the same place, and last one
  redrawn between the same neighbours. `(guess)` marks that last kind, and any pair that more than one
  entity could have made. Give an entity an `id` for a certain answer.
- **Problems.** New and fixed ones are listed, and errors every time until they are gone. The same
  problem with other numbers in it counts as before. More than 10 warnings are counted by rule.
- **Length.** A place with more than 12 changes is summed up by layer. After 40 lines a place gets one
  line. `--json` has every change under `changed`, and all problems.
- **A first render** says `First render, nothing to compare with`, then one line for the model and each
  sheet with its size, entities and picture. The first render of an edit file compares with the
  drawing it edits.
- **No change** is one line, `drawn in 0.1 s. Nothing changed since the last render, 5 s ago`, and the
  problems that remain.
- `--pdf`, `--dxf` and `--dwg` add `wrote out/set.pdf`, or `no DXF:` with the reason.

A build that fails gives the problem with its place, and exit code 1. `--check` has the compiler look at
every function and gives all of its errors. Nothing is compared, and the next
good render compares with the last good one.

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
- **It finds drawings** by the notes `render` leaves in `session/` in the cache, a folder only its
  user may open. A folder that belongs to another user, or that others may write, isn't used.
- **It ends** 15 minutes after the last render or save, on `tsdraft session stop`, or when the command
  or its cache is replaced or removed. A lock held for its life means there is never a second one.
- `TSDRAFT_SESSION=off` keeps `render` from starting it. Nothing else changes.

`tsdraft mcp` uses the same session, and its `render` tool gives the same text with the pictures as images.

## What reads badly

Notes from track 6, the first reader, after about 25 renders of a small plan and the site plan. The
settled loop is good: 0.1 s for a render after a save, against 0.8 s without the session, and the
report named each side effect.

1. **The session makes the first minutes slower.** On starting it compiles every drawing that has a note
   in the cache, one at a time, whatever its age. With eight old files there, a one-line save waited
   17.2 s, then 4.9 s and 4.1 s, against 0.8 s with `TSDRAFT_SESSION=off`. Leave out notes older than the
   15 minutes, and don't start on another drawing while one that is being edited waits.
2. **`(guess)` where nothing else fits.** The only rectangle on `C-SETB` changed its size, and its line
   says `(guess)`. An agent learns to skip the word.
3. **A text that moved and was reworded** takes a line of coordinates: `changed text on A-BLDG at 40,41:
   at 40,41 was 34,41, value RESIDENCE, 2 STORY was PROPOSED RESIDENCE`. Better: `reworded text on A-BLDG
   "RESIDENCE, 2 STORY" was "PROPOSED RESIDENCE", and moved by 6,0`.
4. **Layer 0 in a sum** is `0: 30 added`, which reads as a count of nothing. `layer 0: 30 added`.
5. **Two kinds of `#`.** `#walk` in the changes is an `id`, and `line #4` in the problem on the same line
   is a number no one can look up. The problem could say `line #walk`.
6. **The pictures don't say where to look.** The halves have no `before` and `after`, and nothing marks
   the change. On the site plan `25.0'` became `30.0'` in a picture of nine rows of figures. A thin box
   around each change would do.
7. **`changed.png` goes on the next render.** An agent that renders twice before it looks has lost the
   picture, and the report says only that nothing changed.
8. **One compile error at a time.** Two misspelled options in two calls took two rounds. `--check` found
   one of them too, and printed it twice: under the first line and again under `check: 1 problem`.
