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
