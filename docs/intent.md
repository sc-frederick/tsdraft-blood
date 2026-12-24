# Checks of intent

Write `intent()` beside a drawing to check on every build whether a building footprint stays inside
its property line and clears the setbacks. Setbacks are the only supported intent check.

It gives warnings. They leave the drawing, its file and the exit code unchanged.

## Setbacks

```blood
pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing(units: "ft")
    d.on("C-PROP", color: 7) { d => d.rect((0.0, 0.0), 100.0, 140.0, id: "lot") }
    d.on("C-BLDG", color: 5) { d => d.rect((25.0, 15.0), 50.0, 40.0, id: "house") }
    d
}

pub fn intent() -> Intent {
    Intent { setbacks: [
        Setback { property: "lot", footprints: ["house"], distance: .PerSide([25.0, 7.5, 20.0, 7.5]) },
    ] }
}
```

The house stands in the front setback, so the build warns.

```json
{ "rule": "footprint-in-setback", "side": 0, "required": 25, "provided": 15, "id": "house" }
```

The warning identifies `house` and `side: 0`, the front line. Subtract `provided` (15 ft) from
`required` (25 ft) to see the 10 ft shortfall.

### Describe the lot

1. Give the property line and each footprint an ID. Draw each as a closed model-space polyline
   with `rect` or `polyline(points, closed: true)`.
2. List the IDs in `property` and `footprints`. Matching ignores case. An ID repeated in one
   setback is checked once.
3. Supply `distance` in the same drawing units as the points. The `units` label does not convert
   it. Use `.Uniform(10.0)` for all sides or `.PerSide([...])` for one per side in order.

### Match a distance to a side

Side 0 runs from the first point to the second. The last side closes the outline. Repeated
adjacent points and a repeated closing point make no extra side.

`rect` starts at the corner you give it and runs counterclockwise. Starting at the front left of
this lot, `.PerSide([25.0, 7.5, 20.0, 7.5])` sets the front, right, rear and left setbacks in that
order.

### Interpret the warnings

| Rule                     | What to check                                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `footprint-in-setback`   | The footprint is too close to a side. Expect one warning per affected side. Compare `side`, `required` and unrounded `provided`. |
| `footprint-off-property` | Part of the footprint lies outside the lot. Correct the outline first. The check skips setbacks for this footprint.              |
| `intent-unchecked`       | The message explains which part the check skipped and why. Other checks continue.                                                |

Both footprint warnings give the footprint's model-space index (`entity`), `id`, `layer` and `call`.
Look in `other` for the property line and `item` for the intent path, such as `setbacks[0]`.

For a setback violation, `bounds` encloses the two closest points with the setback added on every
side. For an off-property warning, it encloses the footprint.

For `intent-unchecked`, look for these causes.

- An ID doesn't identify a closed model-space polyline.
- An outline is too complex.
- A distance is negative, or the number of distances doesn't match the side count.
- The check reached a [work limit](#limits-on-a-large-site).

### What counts as inside

The entire footprint outline must stay inside, even on a layer that's off. It may touch or run along
the property line.

Checking vertices alone can miss a violation. A footprint fails if it bridges a notch in an L-shaped
lot or encloses a lot corner, even with every vertex inside.

Use simple outlines. Sides may meet only where one ends and the next begins. Crossings,
self-contact, returning to an earlier corner and holes prevent the check.

Side intersections are exact for the stored double-precision coordinates, so even a very sharp
corner counts.

### How clearance is measured

The check measures from the footprint outline to each finite property segment. Beyond a segment's
end, the nearest point is its corner.

To keep numbers small, the check calculates relative to the first property corner. It uses stored
coordinates before the writers round to six decimals.

#### At the boundary

A gap passes if it measures at least the setback minus the tolerance. This allows exact setbacks at
any angle.

A point within tolerance of the property line counts as being on it. Contact passes when the
required distance is zero.

The tolerance is 2^-44 times the largest coordinate of the two outlines, capped at 0.0000005, half a
unit of the sixth decimal.

#### Far from the origin

Up to 100,000,000 drawing units, compare the shortfall with the tolerance plus twice the spacing
between representable numbers. A larger shortfall triggers a warning even below the sixth decimal.

At that distance, the spacing is 2^-26, about 0.000000015. Farther out, a shortfall just beyond the
tolerance may pass.

### Limits on a large site

Each check reads each distinct outline once and allows 4,000,000 steps. An outline with more than
200,000 points cannot fit.

A round property with about 60,000 points and one rectangular footprint can use the whole budget.
More corners or more footprints reduce that limit.

| Operation                                            | Steps                                               |
| ---------------------------------------------------- | --------------------------------------------------- |
| Read an intent list item                             | 1                                                   |
| Read, check, copy and index one outline point        | 20, keeping memory to a few tens of megabytes       |
| Consider a side or find a possible intersecting pair | 1 each                                              |
| Resolve a candidate pair exactly                     | 64                                                  |
| Check a footprint point against a property point     | 9 per pair                                          |
| Split a footprint side at the property outline       | Twice the property point count per additional piece |

A setback that exceeds the remaining budget gets one `intent-unchecked` warning. It names the
first unchecked part, counts the rest and identifies the largest cost. After 200 warnings the check
adds one final notice and stops.

## In the preview

Select a warning to locate the footprint.

In [`examples/site-plan`](../examples/site-plan/site-plan.blood), the residence clears all the
setbacks of its `intent()` and produces no warning.
