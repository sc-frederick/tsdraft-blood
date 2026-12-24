# The pictures: views, text and linetypes

Rules for agents who change what an SVG or PNG shows: a view's clip and cull, the measure of a text,
paragraphs, fonts or dashes. [README.md](README.md) has the rules that hold for every change. Paths are
from `blood/`. `scene*.blood` draws a drawing's data, and `read-picture*.blood` turns a read file into
the same kind of data first.

## Views

- A view is drawn only where it can be seen. The clip, the hidden rectangle and the cull all use one
  rectangle: the viewport, cut to the paper, cut to the picture's `viewBox`, with every number as it will
  be written. If that rectangle has no width or height as written, or its two sides are one number in
  single precision, the view is the empty group with no clip.
- The first element of every clipped group is that rectangle, hidden. Never write a clipped group
  without it. Some renderers stop on a group whose content lies wholly far outside the picture.
- A picture writes numbers near 0 wherever it is seen. Browsers keep a number in single precision, which
  at 3.7e7 steps by 4. So a view of model space is written from its lower-left corner, and model space in
  a viewport from the view's center. Place a point in double precision, round it in the drawing's own
  coordinates, and only then take the origin off. Never round after the origin is off. Never write a far
  point beside a transform that moves it back.
- The whole of model space keeps the drawing's own coordinates, because the report's extents, every
  diagnostic's `bounds` and the preview page's cursor use them. The command warns
  `picture-far-from-origin` when the step at the farthest coordinate is over half a pixel of the PNG.
- Leaving out of a view what cannot show must never leave out what shows. The cull keeps an entity whose
  box reaches the rectangle once the box is made larger by the widest lineweight and, for a text or an
  insert, by the larger side of the box, since a letter may reach past the box of its text.
- The box holds the lean of an oblique text. The leading CAD app slants a text after it widens it, so the
  lean is the height times the tangent of the angle, and `skewX` is written before `scale`.
- A viewport `lint` refuses is drawn as its border alone.

## Text

- `measure_text` in `text-measure.blood` is the one measure of a text: its length from the font tables,
  where its justification puts it, and its baseline. `measure.blood` holds the widths of the TrueType and
  SHX fonts for a text of height 1. They are data: never edit a number by hand. Never work a text's
  length or place out anywhere else.
- `layout_paragraph` is the one layout of a paragraph, and `parse_paragraph` the one reader of its codes.
  The rules of where a line goes are in `paragraph-layout.blood`. A code it does not lay out is refused
  by `lint`, never drawn as a guess.
- A text has no `text-anchor`. `textLength` with `lengthAdjust="spacingAndGlyphs"` holds it to its length,
  so every renderer draws it as long in whatever typeface it has. A TrueType text starts at its first
  point and is held to its characters' advances. An SHX text, which plots as strokes, is held to the
  length it plots. `xml:space="preserve"` keeps its spaces.
- `data-height` follows `font-family` directly, and `font-size` comes before both: the PNG and PDF writers
  read the three together to size a text for the typeface they draw.
- `RULE_FONTS` in `rules-data.blood` lists the fonts a style may have. `cap_height_of` gives a TrueType font's: the
  top of its capital `A` over its units per em, since the leading CAD app makes that `A` as tall as the
  text's height. It is not the cap height the font states. Add a font only when the 2025 release of
  that app or Windows installs it.

## Dashes, marks and shapes

- The leading CAD app sizes dashes on the paper in a viewport, so a pattern is scaled by the linetype
  scale over the viewport's scale there. `scene-dashes.blood` is the one place that cuts a line.
- The app fits a pattern to each line, side of a polyline and arc. The stretch holds as many whole
  patterns as fit, its first and last dash share what is left over, and a stretch shorter than its
  pattern is solid. A circle holds the whole number of patterns nearest its length, from a dash at angle
  0. A polyline with `linetypeGeneration` cuts its sides as one course, from its second point when it is
  closed.
- A linetype's texts and shapes sit in the frame of the side they land on. `shx.blood` reads a shape
  file and shares the cost of its subshapes across a picture.

## Marks the other parts read

- `data-entity` is the entity's index. The preview page and the change pictures find an element by it.
  Position is no guide, since entities on layers that are off or frozen are left out.
- A picture of an edit is drawn from the read before and after it. A new kind of read entity is drawn from
  the kinds a drawing has, in `read-picture*.blood`, never with code of its own in `scene*.blood`.
- `raster.blood` and `pixels.blood` draw the PNG from the SVG. They read only the elements and attributes
  the pictures write and refuse any other, so teach them a new one in the same change. A PNG's ink is
  what an agent judges fit by, so a test measures it against `measure_text`.
