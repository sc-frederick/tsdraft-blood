# Bounded walks, and data of any shape

Rules for agents who change `lint`, the text and dimension checks, the extents or any walk of a
drawing, or what they do with data of the wrong shape. [README.md](README.md) has the rules that hold
for every change. Paths are from `blood/`.

## Work stays in proportion

A drawing can be small and ask for endless work: blocks that insert blocks, one long string named by a
thousand entities, arrays of arrays. So every walk is bounded by construction.

- **Pay before the work.** A walk that does something again, for another place or another reference,
  takes its cost off a limit before it does it: `lint_spend`, `inspect_spend`, `scene_check_cost`,
  `intent_pay`. What a drawing repeats is paid for. What it holds is not: reading it once is work in
  proportion to the drawing.
- **Say where it stopped.** Past its limit `lint` ends with `check-capped`, which the writers refuse.
  The text checks end with `text-check-capped`, the dimension checks with `dimension-check-capped` and
  the intent checks with `intent-unchecked`. A picture fails with a `DrawingError`. A capped check is
  never a pass, and a partial result never lets a file be written.
- **Keep what is read twice.** A block's box, a text's measure, the outline of a long list of points and
  a paragraph's layout are worked out once a call and kept by what they are made from.
- **Use a stack of your own** for blocks and xrefs, never recursion as deep as the data. Bound the depth
  of anything that does recurse.
- **Bound lengths before allocating.** That holds for a list in JSON as well as a count in a DWG.
- **A long name is a cost.** `lint_text_key` keys a string longer than `LINT_KEYED` bytes by its length
  and a sample of it. A message that quotes a long value pays for its length.

The limits, and what each covers:

| Limit | Where | Covers |
| --- | --- | --- |
| 500,000 units and 16 for each item the drawing holds | `walk_limit`, `block-walks.blood` | What `lint` and the extents repeat |
| 2,000,000 | `SCENE_BOX_WALKS`, `scene-boxes.blood` | Blocks and entities a picture walks that draw nothing |
| 500,000,000 characters | `scene_check_size`, `scene.blood` | One SVG |
| 4,000,000 | `SCENE_WORK_LIMIT`, `scene-cost.blood` | The work a picture's inserts ask for |
| 4,000,000 | `INTENT_LIMIT`, `intent-outlines.blood` | Points and sides the intent checks look at |
| 1,000,000 | `FIRM_WORK`, `lint-standard-walk.blood` | The walk of inserts under a standard |

- The writers work the extents out within `lint`'s limit, so a writer stops on nothing `lint` passed.
- A dashed polyline's sides are found once a picture for each list of points: drawing an entity may
  cost only in proportion to what it writes.
- `library-bounded_tests.blood` holds these. Add the case that would have run forever, with a time
  limit that a loaded machine keeps.

## Data of any shape

- `lint` takes any JSON and never traps, since a drawing can be written by hand. `model-schema.blood`
  holds the fields of each object and their types, once, for the readers of drawing JSON and for `lint`.
  `lint` checks an object's shape there before a rule reads it, and skips the rules for an object that
  fails, but still records its name, so that nothing that names it gets a second error.
- An error about a value of the wrong type carries `item`, the path of what a reader has to leave out.
  `cli-omit.blood` draws the rest of a drawing with those paths left out.
- With equal keys in one JSON object the last counts, as in the reference.
- Test a new field with a value of every other type, alone in the smallest drawing that holds it and
  once in a full one: a fault may show only past a limit that a big drawing reaches.
