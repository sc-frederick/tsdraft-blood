# Drawing files

A drawing is a `.blood` file with one public function. The command compiles it,
runs it and draws the result. Its helpers can be in other files:

```blood
// lib/border.blood
pub fn border(mut d: DrawingBuilder) {
    d.on("BORDER") { d => d.rect((-1.0, -1.0), 10.0, 6.0) }
}
```

```blood
// A plate with four holes.
// include lib/border.blood

pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing()
    d.on("STEEL", color: 3) { d => d.rect((0.0, 0.0), 8.0, 4.0) }
    border(mut d)
    d
}
```

[BUILDER-STYLE.md](BUILDER-STYLE.md) says how the drawing calls are written.

```sh
tsdraft render plate.blood          # pictures in out/, and what changed since the last render
tsdraft render plate.blood --pdf --dxf plate.dxf --dwg plate.dwg
tsdraft dev plate.blood             # live preview in a browser
```

**A drawing file is a program, and naming one runs it.** The compiler refuses one that
asks for files, the network, other processes, the environment or C code, so it can only draw,
edit and print. That is a check on the source and not a sandbox around the process: a
fault in the compiler or its libraries would run with your rights. A name inside a
drawing, a CAD file or an MCP request never runs anything.

## Rules

- Write no `package.blood` and no `namespace`. Every file is in the namespace
  `tsdraft`, so `create_drawing()`, `DrawingBuilder` and functions from your other files need no
  prefix. tsdraft's public names are taken. Its private ones don't clash with yours.
  With a `namespace` line of your own, write `tsdraft.create_drawing()`.
- The command checks and draws the builder you return. Don't call `build()`.
- Compiling skips a file nobody names. List the others in comments at the start of a line.
  Paths start from the file with the comment, and included files can include more.

  | Comment | Adds |
  | --- | --- |
  | `// include ../lib/border.blood` | that file |
  | `// include sheets/` | every `.blood` file in the folder and its subfolders |

- `tsdraft render house/` draws the one file in `house/` that has `drawing()`,
  with every other file in the folder. Files with a `drawing()` or `edit()` of
  their own, tests, hidden files and `out/` are left out.
- Text the drawing prints with `dbg(...)` comes at the end of the answer, and in `log` with `--json`.

A file can also export these, each beside `drawing()`:

| Function | Gives |
| --- | --- |
| `pub fn xrefs() -> ModelReferences fails { DrawingError }` | The drawings behind its xrefs, each added with `refs.draw("GRID", grid())?` |
| `pub fn standard() -> ModelStandard fails { DrawingError }` | The standard to check it against |
| `pub fn intent() -> Intent` | What the plan has to hold to |

## Edit files

An edit file changes an existing DXF or DWG. `source()` names the file, by its path from
the edit file, and the SHA-256 of the bytes it was planned on. `sha256sum` prints it.

```blood
pub fn source() -> EditSource {
    EditSource { file: "floor.dwg", sha256: "8c5e35fe…", name: "rev-1" }
}

pub fn edit(mut e: EditBuilder, read: ReadDrawing) fails { DrawingError } {
    e.translate(["2F"], xy(12.0, 0.0))?
}
```

```sh
tsdraft render revise.blood                  # the edited sheets, and what changed. --changes also marks it
tsdraft write revise.blood --out revised     # a checked copy. --in-place replaces the original
```

`read` can be left out. A third parameter, `xrefs: ReadReferences`, holds the
reads of the file's xrefs. `EditSource` also takes `units`, `ratio`, `sheets`,
`layouts`, `areas` and `standard`.

## Errors

With `--json` the report's `error` has `name`, `message`, `file`, `line` and `column`.

| `name` | Meaning |
| --- | --- |
| `CompileError` | The compiler refused the file. `stack` has every message |
| `DrawingError` | The builder refused a call, or the file used `fail drawing_error("...")` |
| `Trap` | A bounds, overflow or similar check stopped the program |
| `LoadError` | A missing include or function |
| `Timeout` | It ran past `--timeout`. Compiling doesn't count |

## Setup

`tsdraft` looks for the compiler in `TSDRAFT_BLOOD`, on `PATH`, in `~/.blood/bin`
and in `~/.local/blood`. The library comes from `TSDRAFT_LIBRARY` or from beside the command.
Compiled drawings are kept in `~/.cache/tsdraft` (`TSDRAFT_CACHE`), by the contents of their sources.

On omabox, for the agents of this experiment:

```sh
export TSDRAFT_BLOOD=~/.local/share/tsdraft-all-blood/bin/blood
cd blood && blood build tsdraft.main --dev -o dist/tsdraft && blood run tsdraft.pack.main -- stage
dist/tsdraft render ../examples/shower/shower.blood
```
