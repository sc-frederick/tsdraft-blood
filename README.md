> **tsdraft-blood** is a port of [tsdraft](https://github.com/Surfside-Software/tsdraft) to
> [Blood](https://github.com/anomalyco/blood). This branch is an experiment: the library, the command
> and the drawings themselves are all Blood, with no Node and no npm.
>
> Blood is early pre-alpha and its ownership checker still accepts some unsafe programs, so
> don't rely on this fork in production or feed it files you don't trust. Nothing here is published.
> For the TypeScript library, use the original.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Surfside-Software/tsdraft/main/docs/assets/tsdraft-logo-dark.svg">
  <img src="https://raw.githubusercontent.com/Surfside-Software/tsdraft/main/docs/assets/tsdraft-logo-light.svg" alt="tsdraft" width="292" height="64">
</picture>

**tsdraft makes 2D CAD drawings as code.** Create drawings, read and edit DWG and DXF files locally, and
plot sheets to PDF. A render says what changed since the last one, with a picture of before and after. You
need no CAD program, no account and no upload.

- **Create a drawing.** Write a `.blood` file and run [`tsdraft render`](docs/command.md#render-a-drawing).
  Add `--dxf plan.dxf` or `--dwg plan.dwg` for CAD and `--pdf` for the plotted sheets.
- **Inspect an existing file** with `tsdraft shows plan.dwg --sheet A-101`. The
  [reader](docs/reading.md#dwg) takes DWG formats from 2000 through 2018 and ASCII DXF.
- **Save edits** to a copy of a DXF or DWG of the 2018 format with [`tsdraft write`](docs/editing.md).

[Install tsdraft](blood/README.md#install), then [connect your agent](#agents) or draw by hand.

[![CI](https://github.com/sc-frederick/tsdraft-blood/actions/workflows/all-blood.yml/badge.svg?branch=experiment/all-blood)](https://github.com/sc-frederick/tsdraft-blood/actions/workflows/all-blood.yml)
[![License](https://img.shields.io/badge/license-MIT-1aafc8)](LICENSE)

<a href="https://github.com/Surfside-Software/tsdraft/tree/main/examples">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Surfside-Software/tsdraft/main/docs/assets/outdoor-kitchen-dark.svg">
    <img src="https://raw.githubusercontent.com/Surfside-Software/tsdraft/main/docs/assets/outdoor-kitchen-light.svg" alt="An outdoor kitchen drawn by tsdraft at 3/8 inch to the foot. On the left, an elevation of a stucco wall with an undercounter refrigerator, a built-in gas grill under a vent hood, a sink below a window and two shelves, with dimension strings and notes. On the right, a wall section through the grill from the footing to the attic: the reinforced masonry wall on its footing, the patio slab, the cabinet, the grill, the hood and its duct, and the ceilings with insulation." width="100%">
  </picture>
</a>

The picture is the SVG of
[`outdoor-kitchen.blood`](examples/outdoor-kitchen/outdoor-kitchen.blood), with a color for each layer.
Its dimensions are real dimensions, in feet and inches, and its notes are leaders. Every size comes from a
few constants at the top of the file. [`examples`](examples) has the drawings and how to render them.

## A drawing

Save this as `lot.blood`.

```blood
const width: f64 = 120.0 // ft
const depth: f64 = 80.0
const front: f64 = 20.0
const side: f64 = 10.0
const rear: f64 = 15.0

pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let across = 56.0
    let up = 32.0
    let x = (width - across) / 2.0
    let y = front + 5.0

    // Linetype patterns are in drawing units. At a scale of 4, DASHED draws dashes of 2 ft.
    let d = create_drawing(units: "ft", linetype_scale: 4.0)
    d.on("C-PROP", color: 3, linetype: "PHANTOM", lineweight: 0.5) { d =>
        d.rect((0.0, 0.0), width, depth)
        let size = "${std.text.fmt_f64_fixed(width, 0)}' x ${std.text.fmt_f64_fixed(depth, 0)}'"
        d.text((2.0, -6.0), "LOT $size", height: 3.0)
    }
    d.on("C-SETB", color: 4, linetype: "DASHED", lineweight: 0.25) { d =>
        d.rect((side, front), width - side * 2.0, depth - front - rear)
    }
    d.on("A-BLDG", color: 1, lineweight: 0.7) { d =>
        d.rect((x, y), across, up, id: "house")
        d.text((x + 2.0, y + up / 2.0), "PROPOSED RESIDENCE", height: 3.0)
    }
    d.on("C-PAVE", color: 8, lineweight: 0.25) { d =>
        d.line((x + 40.0, y), (x + 40.0, -12.0))
        d.line((x + 52.0, y), (x + 52.0, -12.0))
    }
    d.on("V-TREE", color: 3, lineweight: 0.18) { d =>
        for i in 0..6 { d.circle((15.0 + i.to_f64() * 18.0, 72.0), 5.0) }
    }
    d
}
```

```sh
tsdraft render lot.blood --dxf lot.dxf   # pictures in out/, and a file for CAD
tsdraft dev lot.blood                    # a live preview that redraws on save
```

Coordinates are in drawing units with Y pointing up. Angles are in degrees, counterclockwise from +X.
Colors are numbers from the index CAD programs share, and lineweights are in millimeters.

A drawing is a program, so dimensions can come from constants, drawings can share code, and changes show up
as diffs. [Copperleaf](examples/copperleaf) draws a bungalow on 29 sheets. Open the
[floor plan](https://tsdraft.com/drawings/copperleaf.pdf#page=9) and follow the B-5 callout to see the porch
in elevation.

[![Copperleaf B-5, east and west elevations with porch columns, dormers and roof pitches](https://raw.githubusercontent.com/Surfside-Software/tsdraft/main/docs/assets/copperleaf-b5.png)](https://tsdraft.com/drawings/copperleaf.pdf#page=13)

[One shower model](examples/shower/shower.blood) draws two waterproofing systems. Compare the
[PVC liner](https://tsdraft.com/drawings/shower-pvc.pdf#page=2) with the
[bonded membrane](https://tsdraft.com/drawings/shower-bonded.pdf#page=2).

These drawings demonstrate the library. Do not use them for construction.

## What it draws

| To draw                                                | Read                                                                                             |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Your first Blood file                                  | [Blood for a drawing](docs/blood.md), one page                                                   |
| Lines, arcs, clouds, ellipses, splines, points         | [Polylines](docs/polylines.md), [curves](docs/curves.md), [points](docs/points.md)               |
| Text, paragraphs, lists                                | [Text](docs/text.md), [paragraphs](docs/paragraphs.md)                                           |
| Dimensions, callouts, schedules                        | [Dimensions](docs/dimensions.md), [leaders](docs/leaders.md), [tables](docs/tables.md)           |
| Symbols with attributes, and other drawings            | [Blocks](docs/blocks.md), [xrefs](docs/xrefs.md)                                                 |
| Hatches, gradients, masks                              | [Fills](docs/fills.md), [colors](docs/colors.md), [transparency](docs/transparency.md)           |
| Photos and PDF pages                                   | [Images](docs/images.md), [underlays](docs/underlays.md)                                         |
| Sheets at a scale, with borders and title blocks       | [Layouts](docs/layouts.md), [title blocks](docs/title-blocks.md), [plotting](docs/plotting.md)   |
| To a firm's layers, scales and text sizes              | [Standards](docs/standard.md)                                                                    |

[Every builder call](blood/builder.md) is on one page. `tsdraft docs leader` prints one of them offline.

## Checks

tsdraft refuses a drawing that a CAD program would not open, or would open to something else, and gives the
line of your file at fault. It also warns of what is valid but reads badly on paper: text under 3/32 in,
notes over other notes, leaders that cross, a dimension that measures blank paper, a building over its
setback. [Rules](docs/rules.md) lists them.

A clean render says the file is valid. It does not say that the drawing is what you meant. Look at the
picture.

## Agents

An agent writes the file, renders it, reads what changed and looks at one picture of the change. The
[guide for agents](docs/guide.md) teaches that, and `tsdraft mcp` serves it together with the tools
`render`, `shows` and `execute`.

### Claude Code and Codex

[Install the command](blood/README.md#install) first. The plugin adds the `draw` skill and starts
`tsdraft mcp`.

```sh
# Claude Code
claude plugin install tsdraft --marketplace sc-frederick/tsdraft-blood

# Codex
codex plugin marketplace add sc-frederick/tsdraft-blood
codex plugin add tsdraft@surfside-software
```

### Another client

Start `tsdraft mcp` in the project's folder. In Claude Code without the plugin:

```sh
claude mcp add tsdraft -- tsdraft mcp
```

`execute` runs programs that the agent writes. [Read what it can reach](docs/command.md#combine-steps-with-execute),
and start the server with `--no-execute` for a client you don't trust.

## Files

| Format | Reads                         | Writes                                                                     |
| ------ | ----------------------------- | -------------------------------------------------------------------------- |
| DXF    | Any ASCII version             | R2018 and R12, and edits of an R2018 file that keep its other bytes        |
| DWG    | 2000 through 2018             | 2018, and edits of a 2018 file                                             |
| PDF    |                               | The plotted sheets, with fonts embedded, links and bookmarks               |
| SVG, PNG |                             | Pictures of model space and each sheet                                     |

[The format](docs/format.md) has what an R12 file can't hold. tsdraft makes 2D drawings only.

## This repository

| Folder                         | What it holds                                                                     |
| ------------------------------ | --------------------------------------------------------------------------------- |
| [`blood/`](blood/README.md)    | The library, the command and their tests. Start there to build it                 |
| [`docs/`](docs/README.md)      | The guide and a page for each kind of entity                                      |
| [`examples/`](examples)        | Drawings to read and render                                                       |
| [`plugins/`](plugins/tsdraft)  | The plugin for Claude Code and Codex                                              |

To change something, read [CONTRIBUTING.md](CONTRIBUTING.md). [PORT.md](PORT.md) has the rules the move
from TypeScript followed.

## License

MIT. See [LICENSE](LICENSE). The font files and the code from others are listed in
[THIRD-PARTY-NOTICES.txt](blood/THIRD-PARTY-NOTICES.txt).
