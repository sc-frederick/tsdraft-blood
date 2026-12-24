# Notes on the Blood compiler

Measured with Blood 0.0.19 on omabox, a 16-thread x64 Linux machine that other work was also using.
Compare the numbers within a table, not with other machines.

## What a drawing costs to compile

`tsdraft render` compiles a drawing in a workspace of its own, `~/.cache/tsdraft/programs-2/work`,
which holds a copy of the library. Times are in milliseconds for the shower example.

| Change | x64 backend | LLVM, `--dev` |
| --- | --- | --- |
| First build | 6884, 8992 | 4246, 2298 |
| A number | 274 to 811 | 338 to 827 |
| A function added or renamed | 3763 to 6334 | 1846 to 2453 |
| A library call not used before | 3080 | 1426 |

- The x64 backend patches the last program only when the set of functions stays the same. Any other
  change generates all 1,451 functions again. LLVM keeps an object for each group of functions.
- With LLVM the cost of an added function is `fallback_full_stage`: the compiler reads the whole
  workspace again. It has a shorter way for a namespace that declares no types, but a drawing is
  in `tsdraft`, which declares hundreds. A nested namespace doesn't see the names of its parent.
- A library of 80 small functions in place of ours still took 1310 for an added function
  and 397 to 730 for a number, so a prebuilt library could save about a third.
- `--json` more than doubles a build: 820 to 932 against 345 to 394.
- The compiler patches the file it wrote last. If that file has moved, it starts again.
- `BLOOD_DAEMON=1` saved 50 to 100 on the x64 backend. It is refused when `LD_LIBRARY_PATH` is set.
  Only `tsdraft dev` asks for it.
- The compiler links with GNU `ld` when no `ld.lld` is on `PATH`. That took 150 to 250 instead of 60.
- There is no interpreter to run a drawing in. `blood test --engine vm` runs only tests and refuses
  anything that reads or prints.
- An unoptimised x64 program took 400 to build a set of 15 sheets, LLVM `--dev` 120, and
  `--release` 23. `--release` took twice as long to compile.

## From save to answer

Seconds from calling `tsdraft render` to its answer, with pictures, in a release build on a Boat machine
with 4 virtual CPUs. The session starts to compile at the save, so the wait shrinks when an agent takes
some seconds before it calls.

| Drawing and change | At once | 5 s after the save | 15 s after | Without a session |
| --- | --- | --- | --- | --- |
| Shower, first render | 4.8 to 5.2 | | | |
| Shower, nothing changed | 0.04 | | | |
| Shower, a number | 1.95 to 2.0 | 0.25 | 0.20 | 1.8 |
| Shower, a new function | 1.95 | 0.16 | 0.16 | 2.0 |
| Shower, a new library call | 1.1 to 1.2 | 0.16 | 0.16 | 1.1 |
| 15 sheets, first render | 6 to 7 | | | |
| 15 sheets, nothing changed | 0.35 to 0.56 | | | |
| 15 sheets, a number | 1.35 to 1.6 | 0.43 to 0.56 | 0.5 | 1.65 |
| 15 sheets, a new function | 2.5 to 3.3 | 0.64 | 0.69 | 3.6 |
| 15 sheets, a new library call | 2.5 to 3.4 | 0.67 | 0.61 | |

npm's command took 5.1 s for the same 15 sheets on that machine, with nothing to compile.

| Report | Shower | 15 sheets |
| --- | --- | --- |
| One changed number | 1,030 bytes, 406 tokens | 357 bytes, 141 tokens |
| First render | 261 tokens | 744 tokens |
| Full `--json` | 24,559 bytes, 7,000 tokens | 741,111 bytes, 223,000 tokens |

Tokens are counted with `o200k_base`. One compile error took 1.9 s to report. It took 0.7 s when the report
stopped at the first, but five errors now come in one answer after 4.4 s instead of five.

There is no read cache. A DXF of 7 MB with 60,000 entities is read and answered by `shows` in 0.27 s there.
npm, which did keep its reads, took 2.6 s for it and then 1.1 s from its cache on omabox.

What didn't help: a prebuilt library could save about a third at best, by the measurement above, and Blood has
no way to link one.

### A library trimmed to the drawing

The times above were taken with the whole library in the workspace, 740 files and 7.8 MB. It now gets only what a
drawing's words lead to (`command-blood-trim.blood`): 1.7 MB for one line, 2.3 MB for the shower, 2.4 MB for the
shower and the 15 sheets together and 5 MB for an edit file, which needs the readers. Medians of 5 on one Boat
machine, both in turn, called at once, with a DXF:

| Change | Shower, whole | Shower, trimmed | 15 sheets, whole | 15 sheets, trimmed |
| --- | --- | --- | --- | --- |
| First render (once) | 4.79 | 4.13 | 5.76 | 5.30 |
| A number | 2.51 | 1.87 | 1.39 | 1.39 |
| A new function | 2.46 | 1.99 | 3.20 | 2.80 |
| A new library call (3 times) | 2.63 | 2.00 | 3.01 | 2.66 |
| A wrong type | 2.76 | 2.19 | 3.20 | 2.68 |
| An unknown option | 2.74 | 2.20 | 3.13 | 2.86 |
| An unknown variable | 3.36 | 2.74 | 4.08 | 2.94 |
| A misspelt name of the library | 0.78 | 0.45 | 0.84 | 0.50 |

What the command said, the pictures and the DXF were the same each time.

- Leaving out whole files doesn't work. By the names in them 719 of 742 lead to each other, so it goes by
  declaration.
- One fixed set for all drawings was 5.1 MB and saved about half as much.
- The compiler suggests a public name that is one typo away. So when it doesn't know a name, such names are added
  and it is asked again. If a fault is in the library's own files, it gets all of them.
- With the object cache (`~/.cache/blood`) turned off, a first build took about 1 s longer for the shower and 1 to
  2 s for the 15 sheets, trimmed or not. So the very first render on a machine takes that much more than this table.

## Against npm on large files

Seconds in a release build, on one Boat machine with 4 virtual CPUs. It ran Node 24 for tsdraft 0.9.1, with
the session off. Both commands read the same files, twice each, and gave the same pictures and copies byte
for byte.

| Work | Blood | npm 0.9.1 |
| --- | --- | --- |
| `render` a DWG with eight xrefs of 125,000 lines each | 17.9, 17.6 | 57.3, 44.0 |
| The same as DXF | 17.1, 16.6 | 50.9, 42.7 |
| `write` an edit of a DWG of 5 polylines, 90,000 points each | 2.8, 3.1 | 7.0, 4.4 |
| The same as DXF | 2.0, 2.0 | 9.7, 6.6 |
| `write` an edit of a DWG of 300,000 lines | 15.4, 16.1 | 24.6, 15.8 |
| The same as DXF | 12.5, 13.7 | 31.5, 24.3 |

Each `write` also redraws a sheet that shows the edited file. Both files hold more than one read keeps, so
the command reads them several times.

- A debug build is several times slower. It took 62 s for eight large xrefs where npm took 39 s.
- A new edit file is compiled first. That took 13 s more when the compiler's own cache was cold.
- The eight xrefs took 1.1 to 1.5 GB of memory, and 2.3 to 2.5 GB in npm.

## Surprises

- The x64 backend can't emit the CPU's CRC-32 instruction, so one call to `std.hash.crc32` sends the
  whole program to LLVM. `BLOOD_DEV_STRICT=1` prints the reason.
- `blood check` can pass while `blood build` refuses the same source for ownership. Build
  `tsdraft.main` as well.
- A function that returns a builder made by a method of its borrowed argument is refused as
  `BorrowedReturn`, even with `from {}`:

  ```blood
  pub fn start(read: ReadDrawing) -> EditBuilder from {} fails { DrawingError } { read.edit("a")? }
  ```

- The same happens to any function that passes something of its own to a call giving a struct with a `Doc`:
  a local text, or a default value the caller left out. A literal or a parameter is accepted. So
  `ReadDrawing.open` moves its options, and a function that opens a read should take the name as a parameter:

  ```blood
  pub fn load(bytes: [u8]) -> ReadDrawing from {} fails { DrawingError } {
      let name = "plan-${bytes.len()}.dxf"
      ReadDrawing.open(name,bytes.to_vec())?
  }
  ```

- A pattern binds a copy of what an `Option` holds, so changing it is lost, without a word. Take the value out,
  change it and put it back:

  ```blood
  pub struct Count { n: u64 = 0 }
  pub fn Count.up(mut c: Count) { c.n += 1 }
  test "a payload" {
      let held: Option<Count> = .Some(Count {})
      if held is .Some(c) { c.up() }
      if held is .Some(c) { assert c.n == 1 } // fails: 0
  }
  ```

- A workspace may not hold symbolic links, and only `workspace.blood` may name the toolchain.
- A type with a `[u8]` field counts as something that can keep a borrow, and `std.json.Doc` has one. So
  this is refused as `LenderKilled`, though `put` copies the name and no `from` says otherwise:

  ```blood
  pub struct A { list: Vec<str> = [], doc: std.json.Doc }
  pub fn A.put(mut a: A, name: str) { a.list.push(name.clone()) }
  pub fn all(mut a: A) { for x in names() { a.put(x.name) } }
  ```

  `Box<Doc>` and `Vec<Doc>` don't help. A `Vec<u8>` or `str` does, so `EditBuilder` holds its read as text
  and parses it when a call needs it. A type that callers pass borrowed names to can't hold a `Doc`.
- A tuple written as a parameter's default counts as no default, and the call is refused for a missing argument. A
  constant works, which is what `ORIGIN` is for:

  ```blood
  fn f(a: u8, p: (f64, f64) = (1.0, 2.0)) -> f64 { p.0 }
  fn g() -> f64 { f(1) }
  ```

- Numbers in a tuple or a list of tuples kept in a local have no type until one is written:
  `let p: (f64, f64) = (0.0, 0.0)`. As an argument they take the parameter's.
- Labels at a call fill only a last parameter that is a struct. `f(b: 1)` for a plain parameter `b` is refused.
- A plain `false` for a label that takes `Option<bool>` is refused as `type_mismatch` alone when the call is a method's.
  The same call of a plain function says ``expected `std.Option<bool>`, found `bool` ``. `tsdraft` adds what to write.

  ```blood
  pub struct O { pub off: Option<bool> = .None }
  pub struct D { pub n: u64 = 0 }
  pub fn D.layer(mut d: D, name: str, o: O = O {}) { d.n += 1 }
  fn go() { let d = D {}; d.layer("A", off: false) }
  ```

- No option can tell a plain `false` from nothing. A field of a generic type with a default from a function comes close:
  `struct O<A: Flag + Discard = Unsaid> { off: A = left_out() }` works for `layer("A", off: false)` and `layer("A", color: 4)`.
  Then `layer("A")` is refused, because a parameter's own default gives `A` no type.
- A `?` in a closure given to a function that forwards its failures, `(mut D) -> () fails E) fails { E }`, needs a second
  `?` on the call: `d.on("A") { d => d.n = risky(1)? }?`. Without it the compiler says the callee "forwards its caller's
  failures, so `?` lets them escape", and to handle them inside the callback or with `catch`. That reads as if a `?` can't be
  written there at all. `tsdraft` says where the second one goes.

  ```blood
  pub fn D.on(mut d: D, name: str, draw: (mut D) -> () fails E) fails { E } { draw(mut d)? }
  fn go() fails { Bad } { let d = D {}; d.on("A") { d => d.n = risky(1)? } }
  ```

- `std.dbg_site()` as a parameter's default is the place of the call, as a number. Only `std.dbg` turns it into a file and
  line, on stderr, and only in a build with `--dev` or `--symbols`. It has no column.

- Without LLD, GNU `ld` 2.42 (Ubuntu 24.04) refuses some programs. This one is enough, built from
  nothing with `--dev`. A drawing linked, and 4 of the 22 MCP tests didn't.

  ```blood
  namespace tls
  pub fn main() -> u8 { 0 }
  ```

      ld: __blood_heap_allocs: TLS definition in ob8d66….o section .tbss.__blood_heap_allocs
      mismatches non-TLS reference in libblood_std-….a

  An archive member refers to the thread-local symbol as an ordinary one. LLD accepts it, so install
  the package `lld`. Blood's own hint for a missing compiler asks for it, but nothing checks.

- A `--dev` build of the whole library for `wasm32-unknown-unknown` (0.0.19, Clang 20) linked, but the module
  didn't validate: `i64.load[0] expected type i32` in `blood$std.rt.str_block_take…`. The `--release --opt 3`
  build was valid. A function that only appends to a `str` is valid too, so there is no small case yet. Nothing
  here builds for Wasm any more.
