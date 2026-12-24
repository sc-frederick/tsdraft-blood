# Change tasks

Ten changes to the example drawings, from one number to a new detail on a sheet. They measure how well
an agent that has never seen tsdraft's source changes a drawing with it, in Blood or in TypeScript 0.9.1.

Each request is worded as a client would, and says nothing about files or code. Each check reads the DXF
and nothing else, so it judges both versions and any way of writing the change.

## Running one

1. Copy the example's folder somewhere outside this repository, with tsdraft installed as a user has it.
   Keep `site-plan`, `outdoor-kitchen`, `shower` and `plan-set` in their own language, with the library
   file they share. The TypeScript ones are on the branch `blood`. They import `../src/index.ts`, which
   becomes `tsdraft`.
2. Render the untouched drawing to `before.dxf` with `tsdraft render <file> --dxf before.dxf`.
3. Give a fresh agent the folder, the skill of that version and the request as it stands below. Don't
   give it this page, the checker or another task.
4. When it says it is done, render again to `after.dxf` and judge it, from `blood/`:

```sh
blood run tsdraft.change_tasks.main -- 3 before.dxf after.dxf
```

It prints `pass`, or a line for each thing that is wrong and exits 1. Record pass or fail on the agent's
first claim to be done, its failed builds, its renders, its tokens and the time from request to claim.
Open the sheet too: a check can't see that a label sits badly.

## The tasks

| # | Example | The request | What the check wants |
| --- | --- | --- | --- |
| 1 | `site-plan` | "The city now wants a 30-foot front setback on this lot instead of 25. Please update the site plan." | The setback line is 30 ft from the front and unmoved elsewhere. Its label and the required setback in the site data say 30. |
| 2 | `shower` | "The glass door is going to be 28 inches wide, not 30. The fixed panel makes up the difference." | The fixed glass and the open door are the new length in the plans, and the note about the door says 28". |
| 3 | `outdoor-kitchen` | "Raise the counter to 38 inches. The hood still has to be 36 inches above it, and the ceiling stays where it is." | Both views draw and dimension the counter at 38 and the hood 36 above it. The wall is still 108. |
| 4 | `outdoor-kitchen` | "Can we have a third floating shelf, the same as the other two, with its underside 54 inches above the counter? Leave it empty." | Three shelves of one size at 26, 40 and 54, and no stucco drawn over the new one. |
| 5 | `site-plan` | "Add a general note right after the one about locating utilities: CALL 811 TWO WORKING DAYS BEFORE DIGGING." | It is note 6 of 11, the rest are renumbered, and what is under the notes has moved down clear of them and of the title block. |
| 6 | `shower` | "The tile setter needs one more line in the finish grades table, for the end of the fixed glass, where the door opening starts, at the inside face of the sill. Call it END OF FIXED GLASS." | A row that reads 22.35" and +0.70", spaced as the others, with the notes under the table moved down and still on the sheet. |
| 7 | `plan-set` | "Bedroom 3 is going to be an office. Call it OFFICE everywhere the set names it, the electrical panel schedule included." | None of the 9 texts that named the bedroom still does, all 9 say OFFICE, and bedroom 2 keeps its name. |
| 8 | `site-plan` | "We're adding a 10 by 12 foot shed behind the house, 10 feet along the back. Its northwest corner is 25 feet from the west lot line, right on the rear setback line. Label it, dimension it from the west and rear lot lines, and count it in the lot coverage." | A building outline in that place, the word SHED, dimensions of 25 and 20 ft, and 18.0% coverage. The house hasn't moved. |
| 9 | `plan-set` | "The study needs one more window in its east wall: the same type as the one already there, centered 5 feet north of it." | The window's tag is on the first floor plan and the east elevation. The window list has a row for it, no two windows share a mark, the plans and the list agree, and there are 12 of type A. |
| 10 | `site-plan` | "The city wants a section through the sidewalk. Put it on the sheet in the empty space above the vicinity map, at 1 inch to the foot: 4 inches of concrete over 4 inches of gravel, 5 feet wide. Dimension the width and both thicknesses, label the two materials, and title it SIDEWALK SECTION with its scale, like the other views." | The title and scale are in that space, both materials are labelled, and three dimensions read 5 ft, 4 in and 4 in and plot at 1" = 1'-0", each once. |

Every check also fails if a text the request doesn't touch has gone from the drawing.

## The checks, proved

Before any change the TypeScript and the Blood example write the same DXF, byte for byte, all four of them.
Each task was then done by hand in both languages, and `change-tasks.blood` judged:

| What was judged | Result |
| --- | --- |
| The change done in TypeScript | 10 of 10 pass |
| The change done in Blood | 10 of 10 pass |
| The drawing unchanged | 10 of 10 fail |
| The change done nearly right | 10 of 10 fail |

The near misses were: a setback of 35, the door's note left at 30", the hood left where it was, the second
shelf moved up instead of a third added, the note put last, the grade taken at the glass and not at the
sill, "BED 3" left in the panel schedule, the coverage left at 17.1%, a window of type D, and the section
drawn at 1" = 10'.

The answers aren't in the repository, since an agent with the repository would find them. Whoever did them
had read tsdraft's source, so how long they took says nothing.

One thing isn't even between the two versions. In task 4 the Blood example keeps its shelves in a list of
fixed length and looks up each shelf's jars by number, so a third shelf takes three edits, and missing one
stops the build or the drawing. The TypeScript takes one.
