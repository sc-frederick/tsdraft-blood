# Copperleaf Bungalow

Copperleaf is a demonstration drawing set made with tsdraft. Its 29 sheets show a
one-story, three-bedroom house on a sample lot in Port Charlotte, Florida: site, grading,
drainage, architecture, structure, mechanical, electrical and plumbing.

The set is unsealed. It is a software demonstration and is never for construction,
permitting, procurement or staking. No engineer or architect has signed or approved it.

## Render

```sh
tsdraft render examples/copperleaf/copperleaf.blood --pdf --dxf copperleaf.dxf
```

It writes a picture of model space and of each sheet, a 29-page PDF at 36 × 24 in. with links between
sheets, and a DXF with model space in feet and 29 layouts in inches. The first render takes about 14
seconds and later ones about 6.

The DXF has the SHA-256 hash it had when the set was written in TypeScript:

```text
5824b473b5d9b2d7ca7b3af9043e5758332e2b3ab7ebc0f5a9fa88cabca55238  copperleaf.dxf
```

## What tsdraft does

tsdraft draws every sheet: linework, hatches, text, dimensions, leaders, tables, title
blocks, viewports and the two maps on G-1 and C-2. It writes the DXF and the PDF, with the
PDF's links between sheets, its bookmarks and its page labels.

`render` checks the drawing first. On this set `lint` finds nothing, and the text check lists 128
places to look at, as it did for the TypeScript set. A test in `blood/example_tests.blood` holds the
drawing, its DXF, DWG and PDF and all the pictures to what the TypeScript set gave.

The set stops with an `assert` when its parts no longer agree. Move the kitchen island and the sheets
follow. Raise the roof and the dormer's framing refuses, because its blocking has to be designed again.

Each sheet draws its links with `link_area` as the last thing it draws. `links.blood` lists them: the
sheet index on every page, the cover list, detail and section callouts, zoom windows on the civil
sheets and the sheet numbers printed in the notes, 1,282 in all. Most of those numbers sit inside a
longer line of text, so `data/text-references.blood` lists the box each one plots in, and the link
covers just those characters.

## What was computed elsewhere

The engineering numbers on the sheets come from separate calculations. They are not part of
this example. Their results are constants the drawing reads:

| File | Contents |
| --- | --- |
| `data/design.blood` | Finished grade, sections, contours, earthwork and drainage results |
| `data/approach.blood` | Driveway culvert and street water profiles |
| `data/footprint.blood` | Lot corners, yard offsets and drain clearances |
| `data/survey.blood` | Existing ground grid from public LiDAR, and nearby parcels |
| `data/map-features.blood` | Roads, canals and flood zones for the two maps |
| `data/obstructions.blood` | Culvert blockage cases for the backwater check |
| `structure/results-data.blood` | Frame, foundation, lateral and connection results |
| `services/results-data.blood` | Water, drainage, air and power sizing results |
| `structure/basis-data.blood`, `services/basis-data.blood` | Design inputs the calculations used |
| `services/lines-data.blood`, `services/risers-data.blood` | Service routes and riser positions |

The calculations held every finished earth slope to 4 horizontal to 1 vertical or flatter
and checked the drainage, the culvert, the structural members and the service sizes. The
example does not repeat those checks. If you change a data file, the sheets show your values
but nothing rechecks the engineering.

## Files

- `copperleaf.blood` composes the set: symbols and full-size models, then the sheets in order.
- `site/civil.blood` draws the cover and the civil sheets.
- `house/` draws the plans, elevations, interiors and details.
- `structure/` draws the structural sheets.
- `services/` draws the mechanical, electrical and plumbing sheets.
- `links.blood` lists the links between sheets.
- `types.blood` holds the records the data and the sheets use, and `support.blood` the small tools they share.

## Limits

- The lot, ground surface, flood zone and agency criteria are study inputs. They are not a
  survey, a geotechnical report or an agency decision.
- Coordinates are in US survey feet from the southwest lot corner. Elevations are NAVD 88.
- Street names are invented.
- The model has the room, service and sheet counts of this set built into its checks. Do
  not reuse them for another project.
- No font files are included. The DXF names Arial, Times New Roman and Courier New text
  styles. The PDF uses the standard Helvetica and Times faces that PDF viewers supply.
  Other CAD programs and viewers may set the text slightly differently.
