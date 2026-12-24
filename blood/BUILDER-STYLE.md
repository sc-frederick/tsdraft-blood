# How to write a drawing in Blood

This is the settled style. Copy it in examples and docs.

```blood
pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing()
    d.layer("STEEL", color: 3, lineweight: 0.35)
    d.dimension_style("SHOP", text_height: 0.125, arrow_size: 0.1, extension_offset: 0.04, extension_beyond: 0.08,
        text_gap: 0.04, precision: 3)
    d.block("BORE") { d => d.circle((0.0, 0.0), 0.125) }

    d.on("STEEL") { d =>
        d.rect((0.0, 0.0), 8.0, 4.0, radius: 0.25)
        for x in [0.5f64, 7.5] { d.insert("BORE", (x, 0.5)) }
    }
    d.layout("M-01", paper: "ANSI A") { d, sheet =>
        d.rect((0.25, 0.25), sheet.width - 0.5, sheet.height - 0.5)
        d.viewport((0.5, 1.25), 10.0, 6.75, center: (4.0, 2.0), ratio: 1.0)
    }
    d
}
```

## Rules

- **A point is a tuple**, `(x, y)`, typed `(f64, f64)`. Its parts are `p.0` and `p.1`.
- **Options are labels** after the positional arguments. Values are plain: `color: 3`, `rgb: (128, 128, 128)`,
  `lineweight: 0.35`, `align: "center"`. No struct names. Names are TypeScript's in snake case. Only a layer's `off`,
  `frozen`, `locked` and `plot` need `.Some(true)` or `.Some(false)`.
- **No `?` on a drawing call.** The first refused call stays in the drawing with its message, rule and place, later calls
  do nothing, and `build()` or `into_model()` fails with it. `d.problem()` returns it earlier. Calls that return a
  value of their own, such as `ModelStandard.define(...)?` and `bulge_through(...)?`, still need `?`. Inside
  `{ d => ... }` one more goes after the closing brace, since a block, a layer or a layout fails with what is in it.
- **One way to say a thing in a call.** Two options for the same thing, such as `scale` and `scale_xy`, are refused
  together, with both named, and so is an option that does nothing without another.
- **`{ d => ... }` for a block, a layer or a layout.** `on` draws on a layer and goes back. `use_layer` stays on it.
  `begin_block`, `end_block`, `begin_layout` and `end_layout` are for a drawing split over functions.
- A helper takes `mut d: DrawingBuilder` and needs no `fails`. Call it with `mut d`.

## Forms that differ from TypeScript

| TypeScript | Blood |
| --- | --- |
| `createDrawing({ units: "ft" })` | `create_drawing(units: "ft")` |
| `createDrawing({ standard, units })` | `standard.drawing(units: "ft")`, from `ModelStandard.named("tsdraft/standard.json")?` or `.define(json)?` |
| `color: [128, 0, 0]`, `"ByBlock"` | `rgb: (128, 0, 0)`, `color: BY_BLOCK` |
| `lineweight: "Default"` | `lineweight: LINEWEIGHT_DEFAULT` |
| `layer("A", { off: false })` | `layer("A", off: .Some(false))`. A state left out stays as it was |
| `rowHeights: [0.5, null]` | `row_heights: [0.5, FIT_HEIGHT]` |
| `leader(["A", "B"], { to: [p, q] })` | `leader("A\nB", to_all: [p, q])`. One point is `to: p`, paths are `shafts: [[...]]` |
| `leader({ block, attributes }, ...)` | `leader_block("TAG", attributes: [("NO", "3")], ...)` |
| `insert(name, at, { scale: [2, 1] })` | `insert(name, at, scale_xy: (2.0, 1.0))` |
| `hatch(outline, { pattern: { name, scale } })` | `hatch(outline, pattern: "ANSI31", scale: 2.0)`, or `spacing: 0.25` |
| `hatch([outer, hole])` | `hatch_loops([outline(outer), outline(hole)])` |
| `linearDimension(a, b, c, { along: 30 })` | `linear_dimension(a, b, c, angle: 30.0)`. `along: "y"` is the same in both |
| `table({ rows: [["A", { text, color }]] })` | `rows:` for text alone, or `cells: [[cell("A"), cell("B", color: 5)]]`, `block_cell("FAN")` for a symbol, `covered()` for `null` |
| `titleBlock({ title })` | `title_block(title: "PLAN", fields: [("sheetOf", "3")])` |
| `plan.label` | `d.scale_label(plan)` |

Pass the view itself, `view: plan`. `plan.paper(0.125)` and `d.text_role("note").height` don't fail either.

## What the compiler needs

- Lengths need a decimal point: `12.0`.
- A tuple or list kept in a local needs its type: `let a: (f64, f64) = (0.0, 0.0)`, `let row: Vec<(f64, f64)> = [...]`.
  `ORIGIN` is `(0.0, 0.0)`. The first number of a list you loop over needs a suffix: `[0.5f64, 7.5]`.
- A `str` parameter passed on as an option needs `.clone()`: `style: style.clone()`. A positional one doesn't.
- A helper that passes an option on defaults it to `UNSET`, `UNSET_TEXT`, `UNSET_POINT`, `UNSET_RGB`, `BY_LAYER` or `NO_VIEW`.
- An empty list is a list somebody gave: `clip: []` is refused, as in TypeScript. Leave the option out for none.

## Size

The mounting plate, without comments or the last `build()`: `examples/author/main.blood` before and after, and
the same plate through the TypeScript library.

| | Lines | Characters | Tokens |
| --- | ---: | ---: | ---: |
| Blood before | 39 | 2,012 | 558 |
| Blood now | 24 | 1,223 | 354 |
| TypeScript | 31 | 1,241 | 416 |
