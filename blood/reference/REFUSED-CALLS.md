# Calls the Blood compiler refuses

The TypeScript tests make 616 calls that tsdraft 0.9.1 refuses while it runs, and that Blood can't be given at all. The
replay leaves them out and counts them as `untyped`. It only checks that TypeScript refused each. Nothing
there compiles them.

614 of them are of the kinds below, each with one call of its kind and what the compiler says of it.
`refused-calls_tests.blood` compiles every one, and fails when one is taken or the compiler gives another
reason. The other 2 are at the end. `dist/library-check --notes` lists every call with its test and its kind.

## A number of another type, 222 calls

```blood
d.linear_dimension((true, 0.0), (50.0, 30.0), (0.0, 5.0), style: "PLAN")
```

The compiler says ``expected `(f64, f64)`, found `(bool, f64)```.

## A point left out or of another type, 172 calls

```blood
d.radius_dimension((0.0, 0.0), 42.0, style: "PLAN")
```

The compiler says ``expected `(f64, f64)`, found `f64```.

## Text, 52 calls

```blood
d.line((0.0, 0.0), (1.0, 1.0), pen: 4)
```

The compiler says ``expected `str`, found `u64```.

## An option the call lacks, 41 calls

```blood
d.line((0.0, 0.0), (1.0, 0.0), bulges: [0.0])
```

The compiler says `extra_struct_field: bulges`.

## True or false, 36 calls

```blood
d.layer("Pipe", plot: .Some("true"))
```

The compiler says ``expected `bool`, found `str```.

## Options that aren't options, 31 calls

```blood
d.radius_dimension((0.0, 0.0), (30.0, 40.0), 42)
```

The compiler says `type_mismatch`.

## An option left out, 14 calls

```blood
d.ordinate_dimension((3.0, 2.0), (3.0, 12.0), style: "PLAN")
```

The compiler says `missing_struct_field: axis`.

## A list of points, 10 calls

```blood
d.spline(4.0)
```

The compiler says ``expected `[(f64, f64)]`, found `f64```.

## A whole number, 9 calls

```blood
d.paragraph("A", at: (0.0, 2.0), width: 1.0, column_height: 1.0, column_count: 2.5)
```

The compiler says ``expected `i64`, found `f64```.

## A definition where a name goes, 4 calls

```blood
d.line((0.0, 0.0), (4.0, 0.0), linetype: tsdraft.LinetypeOptions {})
```

The compiler says ``expected `str`, found `tsdraft.LinetypeOptions```.

## Something after the drawing function, 4 calls

```blood
d.layout("A", paper: "A4") { d, sheet => } { d, sheet => }
```

The compiler says `syntax_error: expected a newline`.

## A list of numbers, 2 calls

```blood
d.polyline([(0.0, 0.0), (1.0, 0.0)], bulges: true)
```

The compiler says `type_mismatch`.

## A list of loops, 2 calls

```blood
d.hatch(3)
```

The compiler says ``expected `[(f64, f64)]`, found `u64```.

## A list of shafts, 2 calls

```blood
d.leader("A", at: (10.0, 5.0), to: true)
```

The compiler says ``expected `(f64, f64)`, found `bool```.

## Named values, 2 calls

```blood
d.insert("BASE", (0.0, 0.0), attributes: 3)
```

The compiler says `type_mismatch`.

## A color or a transparency, 2 calls

```blood
d.line((0.0, 0.0), (1.0, 1.0), transparency: "50%")
```

The compiler says ``expected `i64`, found `str```.

## A list of linetypes, 2 calls

```blood
let d = create_drawing(linetypes: [])
d.line((0.0, 0.0), (1.0, 1.0))
```

The compiler says `extra_struct_field: linetypes`.

## A way to draw callouts, 2 calls

```blood
let o = CalloutOptions { mode: .Multileader, leader_layer: "E-LEAD" }
d.line((0.0, 0.0), (1.0, 1.0))
```

The compiler says `extra_struct_field: leader_layer`.

## A row of cells, 1 call

```blood
d.table(style: "S", at: (0.0, 0.0), columns: [4.0], rows: [3])
```

The compiler says `type_mismatch`.

## A rectangle, 1 call

```blood
d.link_area((0.0, 0.0, 1.0), layout: "B")
```

The compiler says `untyped_literal`.

## A lineweight, 1 call

```blood
d.line((0.0, 0.0), (1.0, 1.0), lineweight: "BYBLOCK")
```

The compiler says ``expected `f64`, found `str```.

## Two colors, 1 call

```blood
d.hatch([(0.0, 0.0), (8.0, 0.0), (8.0, 4.0)], gradient: "linear", colors: [(0, 0, 0)])
```

The compiler says `extra_struct_field: colors`.

## Two points, 1 call

```blood
e.mirror(["1a"])?
```

The compiler says `argument_arity_mismatch: expected 4 arguments, got 2`.

## Calls Blood takes

- `line` with `transparency: -1`, in `rules/15` call 8. TypeScript refuses the number. In Blood -1 is
  `BY_LAYER`, so the line takes its layer's transparency.
- `polyline` with `closed: true`, in `polylines/04` call 2. TypeScript refuses it because `closed` is its
  second argument there. In Blood it is an option, so this is how to write it.
