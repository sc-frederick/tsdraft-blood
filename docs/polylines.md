# Polylines

Use a polyline for connected sides that a drafter should select, move and edit together.
`closed: true` adds the side from the last point to the first. The R2018 file stores one
`LWPOLYLINE`.

Choose [arcs](#arcs) for curved sides, [a radius](#round-the-corners) for rounded corners,
[a cloud](#revision-clouds) to mark a revision or [widths](#widths) for filled strokes. Arcs and
widths require R2018.

## Arcs

Give `bulges` one value per side. An open polyline has one fewer side than points. A closed
polyline has as many sides as points.

| Bulge    | Side from the current point to the next                                 |
| -------- | ----------------------------------------------------------------------- |
| `0`      | Straight                                                                |
| `1`      | Counterclockwise semicircle                                             |
| Positive | Counterclockwise arc, bulging to the right as you travel along the side |
| Negative | Clockwise arc, bulging to the left                                      |

The bulge is the tangent of a quarter of the arc's turning angle.

```blood
// A straight side, then a half circle that bulges below its chord.
d.polyline([(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)], bulges: [0.0, 1.0])
```

### Pass through a known point

Use `bulge_through(from, through, to)?` when you know a third point on the arc. It returns the bulge
for the side from `from` to `to` through that point.

```blood
let bulge = bulge_through((0.0, 0.0), (5.0, 2.0), (10.0, 0.0))?
d.polyline([(0.0, 0.0), (10.0, 0.0)], bulges: [bulge])
```

### Round the corners

Set `radius` to replace each corner with the ends of a tangent arc. An open polyline keeps both
endpoints.

- For a polyline, use a positive radius.
- For `rect`, use a positive radius to round the corners or 0 to keep them square.
- If the arcs need more length than a side provides, reduce the radius.

```blood
// A bar's hook: a leg, the bend, and the tail, as one polyline as wide as the bar.
d.polyline([(0.0, 0.0), (0.0, 12.0), (4.0, 12.0)], radius: 1.5, width: 0.625)
d.rect((0.0, 0.0), 24.0, 12.0, radius: 2.0)
```

## Revision clouds

`d.cloud(outline, arc: ...)` outlines a change with one closed polyline. Supply the corners of a
rectangle or another closed outline with at least three points and nonzero area.

Choose `arc` in drawing units. In model space under a standard, use `plan.paper(0.375)` for arcs
about 3/8 in long on paper.

```blood
d.cloud([(40.0, -15.0), (85.0, -15.0), (85.0, 28.0), (40.0, 28.0)], arc: plan.paper(0.375))
```

Each side gets its length divided by `arc`, rounded to at least one arc. Each arc turns 110° and
bulges out. It stays alongside its own stretch of the side so the cloud clears the enclosed
content at corners.

**If a cloud fails in a narrow notch**, shorten `arc`. No arc may reach the opposite wall. Arcs on
opposite walls can overlap as long as neither crosses the outline.

A cloud can contain at most 10,000 arcs.

## Widths

Use `width` for a uniform stroke in drawing units. To taper a side, use `widths` with a start and
end width pair for each side. Choose one option per polyline.

```blood
// A duct heavier than any pen.
d.polyline([(0.0, 0.0), (30.0, 0.0), (30.0, 20.0)], width: 2.0)
// An arrowhead: one side that widens from nothing at its tip.
d.polyline([(0.0, 0.0), (0.0, -1.0)], widths: [(0.0, 0.3)])
```

### Draw a ring or filled dot

`d.donut(center, outside, inside: ...)` draws a closed polyline of two wide semicircles. Both sizes
are diameters. Omit `inside` for a solid dot, such as a bar cut in section.

## How it plots

Pictures and PDFs follow the leading CAD app's rules for each side.

- With zero width at both ends, the side uses its pen.
- With width at either end, the side fills to the specified width regardless of the pen.

Width varies along straight and curved sides. Inserts and viewports scale it with the drawing.

### Joins and dashes

Wide sides end square unless they form a join.

| Sides meeting | Join                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Two lines     | Miter to the intersection of the edges. Above 151.04° the tip would extend more than twice the width, so both ends stay square. |
| Line and arc  | Along the radius through the join unless the tangent of the turn exceeds 4                                                      |
| Two arcs      | Each ends square on its own radius                                                                                              |

Dashes are filled and square at both ends, with no joins. A wide arc fits the dash pattern along
the outside edge at the larger of its two widths.

The extents and the view a file opens on hold a polyline's arcs and its wide sides with their joins.

## Checks

For a `geometry` error, check these conditions.

- Count one entry per side, including the closing side when present.
- Use finite bulges and widths below the 1e100 limit.
- Keep widths nonnegative. The leading CAD app treats a negative constant width as 0 but can keep
  a negative per-side width without an `AUDIT` error.
- Choose either `width` or `widths` and use R2018 for arcs or widths.

The check of an [intent](intent.md) takes only outlines of straight sides, and leaves a property
line or a footprint with an arc unchecked, with an `intent-unchecked` warning.
