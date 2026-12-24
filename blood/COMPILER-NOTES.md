# Notes on the Blood compiler

Measured with Blood 0.0.19 on omabox, a 16-thread x64 Linux machine that other work was also using.
Compare the numbers within a table, not with other machines.

## What a drawing costs to compile

`tsdraft render` compiles a drawing in a workspace of its own, `~/.cache/tsdraft/programs-1/work`,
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
