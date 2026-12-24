# The text, dimension and intent checks

Rules for agents who change the text warnings, the dimension warnings, callout placement or the checks
of intent. [README.md](README.md) has the rules that hold for every change. Paths are from `blood/`.

These checks aren't `lint`. Their rules and their results are their own, they give only warnings, and
no writer asks them. They must never fail a build or change an exit code.

## Text

- `inspect_text`, in `inspect*.blood`, warns about text as it plots. A warning's box is the box the
  picture draws, so both take a text's box from the same measure, and both leave out the same layers.
- Boxes are worked out once and found through a grid. Every box the grid looks at, every point a check
  reads, each step of the walk of an insert, a text by its length and each character a warning quotes
  count against one limit. The walk reads blocks and xrefs cut to what the checks keep, so linework
  costs it nothing.
- With a plot scale, `text-over-linework` also holds model space's lines and polylines against
  dimension text and an insert's symbol against texts. The symbol's box is grown by its own diagonal
  first, since a turned symbol may reach past the box of what it draws.
- The text size check holds the original lines, before they are joined, to every scale where they
  print. Clip each candidate to the paper view and respect frozen layers down to nested inserts. Keep
  the worst result for each entity until all layouts have been checked.
- The leader tip check, in `inspect-tips.blood`, grids the tips of top-level leaders by the scale where
  they plot. A model arrow must reach something in each view. A paper arrow may reach through any view.
  Clip the target stroke and keep the leader and its own note out.
- In a read file only the handles an edit added get size warnings. The comparison is the file's own
  visible top-level notes, one for each entity, even for a long paragraph.
- A paper leader's note is clipped to each viewport and the sheet before the view is undone, and the
  polygons are tested in model units. The warning belongs to the paper leader. Its `other` is in model
  space and its bounds stay on paper.
- A drawing checked over a file reads that file's model space before its own entities. A warning is put
  on the drawing's entity and names the file's by handle. Without a scale the file's linework is not
  read. What the file draws on layer 0 is hidden as that layer is.
- Lines on the leader layers are paid for by their points before `inspect-chains.blood` joins them into
  leaders. A polyline with a bulge is no leader.

## Callouts

- `callouts*.blood` places notes and leaders. It holds them to nothing of its own: it reads the
  obstacles through the text checks and runs the checks on what it placed before it returns, so a change
  to a clearance rule changes what it places.
- Each placement is measured, written as an edit writes it and read back. A leader is made by the
  builder, so what the builder refuses is refused here in the same words.
- Notes drawn as plain lines keep the same clearance, are checked again as paragraphs and polylines, and
  no tip or bend may land where another leader's end would join it. A note's own polyline is its own
  linework, so the checks pass over it.
- For a new drawing over a file, a style that both hold gets a name of its own in the previews, so that
  each is measured as the drawing defines it. No such name may be one `AUDIT` takes for another.
- The search has a limit of its own for states and steps. When it runs out it says so, and places
  nothing rather than something unchecked.

## Dimensions

- `inspect_dimensions`, in `inspect-dimensions.blood` and `inspect-distances.blood`, warns of a point a
  dimension measures that lands on nothing drawn. What counts as on what is measured, and how far short
  along its extension line a point may stop, are constants there. They were chosen against real
  drawings and faults planted in them, and a change to one needs that evidence again. A false warning
  on a drawing a person would make and a missed one both count.
- Past its limit, `dimension-check-capped` says where it stopped, and no dimension of that space or a
  later one is judged. A space that shows an xref no drawing is given for is not judged.
- The command never judges a read file's own dimensions: a firm's drawings keep the template's sample
  dimensions, which measure nothing, at the same points in drawing after drawing. An edit's render
  judges only what the edit adds or moves. Leave those samples out when you count false warnings.

## Intent

- `check_intent` in `intent.blood` checks a drawing against the intent given beside it: so far,
  setbacks. It finds entities of model space by id and reads no layer's state.
- It takes any value as the intent. A field it does not know, an id that names nothing or a count that
  does not match is an `intent-unchecked` warning, never a pass with nothing said.
- Unlike `lint`, it measures the points as the drawing holds them, not as written: rounding the points
  and then the distance makes a footprint on its setback line warn, and hides a real shortfall.
- It compares with one tolerance, for the arithmetic alone, never wider than the writers' rounding moves
  a coordinate. `intent_turn` is exact for the doubles held.
- It takes only simple outlines and refuses one that crosses or touches itself, such as a lot with a
  hole. A test of two outlines must hold when no side meets another exactly, as on a turned lot.
- A warning names the part of the intent it is about by `item`, such as `setbacks[0]`, so a later check
  gets a field of its own in the intent and adds no field to the warning.
