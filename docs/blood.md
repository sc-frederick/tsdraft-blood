# Blood for a drawing

What you need of Blood to write a drawing file, if you have never seen it. This file has all of it.

```blood
const width: f64 = 12.0 // feet
const marks: [str; 3] = ["A", "B", "C"]

// A helper takes the drawing as mut d, and options have defaults.
fn post(mut d: DrawingBuilder, at: (f64, f64), size: f64 = 0.5) {
    d.rect((at.0 - size / 2.0, at.1 - size / 2.0), size, size)
}

pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let note = from_paper(0.125, "in", 48.0, "ft")? // a call that can fail takes ?
    let d = create_drawing(units: "ft")
    d.block("TAG") { d => d.circle((0.0, 0.0), 0.75) }

    let ends: Vec<(f64, f64)> = [(0.0, 0.0), (width, 0.0), (width, 8.0)]
    d.on("WALL", color: 1, lineweight: 0.5) { d =>
        d.polyline(ends, closed: true)
        for at in ends { post(mut d, at) }
    }
    d.on("NOTE", color: 2) { d =>
        for i in 0..marks.len() {
            let x = i.to_f64() * width / 2.0
            d.insert("TAG", (x, -2.0))
            d.text((x, -2.0), marks[i], height: note, align: "center", valign: "middle")
        }
        let area = width * 8.0 / 2.0
        let size = if area > 40.0 { "LARGE" } else { "SMALL" }
        d.text((0.0, 9.0), "$size: ${area} SF", height: note)
    }
    d
}
```

## The rules

- **The file** has `pub fn drawing()`, which returns `d` on its last line. It needs no imports, and no `namespace`.
- **Numbers.** Lengths, angles and scales are `f64` and need a decimal point: `12.0`. Colors and counts are whole: `3`. `i.to_f64()`
  turns a count into a length.
- **Numbers in text.** `12.0` reads "12.0". `std.text.fmt_f64_fixed(x, 0)` gives "12".
- **Math.** Use `x.sqrt()`, `x.abs()`, `std.num.max(a, b)`, `std.f64.PI`, and `sin`, `cos`, `tan`, `atan2` and `hypot` in radians.
- **Points** are `(x, y)`, with parts `p.0` and `p.1`. `ORIGIN` is `(0.0, 0.0)`.
- **Options** follow the arguments as `name: value`, in any order, in snake case. There are no `{ }` or `.Some()` around them.
- **Variables** are `let x = 1.0`, and can change: `x += 1.0`. A `const` at the top of the file needs its type.
- **Lists** are `Vec<f64>`: `list.push(x)`, `list.len()`, `list[i]`. Records are `struct Door { at: (f64, f64), mark: str }`, made with
  `Door { at: (1.0, 2.0), mark: "D1" }`.
- **Loops**: `for x in list`, `for i in 0..5`, which stops at 4, and `while x < 9.0`.
- **Choices**: `if a { b } else { c }`, also as a value. There is no `? :`.
- **Text**: `"$name"` or `"${a * b}"` puts in a value. Write `$$` for a dollar sign, `\"` for an inch mark and `\n` for a new line.
- **Blocks of code** given to a call name what they take: `d.on("WALL") { d => ... }`, `d.layout("A-1", paper: "ARCH D") { d, sheet => ... }`.
- **Errors.** Drawing calls take no `?`. The first one refused ends the drawing, and the render gives its line and
  reason.
- **`?`** goes after a call that can fail: `from_paper(...)?`. Each block of code around it takes one too:
  `d.on("NOTE") { d => post(mut d, at, from_paper(...)?) }?`.
- **Your own refusal.** Stop with `fail drawing_error("The stair does not fit")`. A block of code around it takes a `?` too.

## The five errors you are likeliest to see

| The message | Write |
| --- | --- |
| ``expected `f64`, found `u64` `` | `12.0`, not `12`. For a count, `i.to_f64()` |
| `This needs a type`, or `the float literal has no type from its slot` | `let a: (f64, f64) = (0.0, 0.0)`, `let p: Vec<(f64, f64)> = [...]`, or `for x in [0.5f64, 7.5]`. A point has round brackets |
| `use of moved value` or `borrowed view` | `.clone()` on a text used twice or taken from a loop: `style: style.clone()`, `id: mark.clone()`, `sheet.name.clone()` |
| `can fail, so write ?` | `?` after the call, and after each `{ d => ... }` around it. A helper is `fn grid(...) fails { DrawingError }` |
| ``takes argument 1 by `mut` `` | `post(mut d, at)`, and `mut d: DrawingBuilder` in the helper |

## The loop

Save, then `tsdraft render plan.blood` or the `render` tool. It says what changed since the last render and
which problems are new, with the line of each. Look at the before-and-after picture it names, fix, and
render again.

`not built` lists compile errors: fix those first. Ask for `--json` only for a number the text leaves out.

`tsdraft docs <call>` lists the options of a call, such as `tsdraft docs leader`.
