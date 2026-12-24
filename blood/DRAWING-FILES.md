# Drawing files

A drawing is a `.blood` file with one public function. The command compiles it,
runs it and draws the result.

```blood
// A plate with four holes.
// include lib/border.blood

pub fn drawing() -> tsdraft.DrawingBuilder fails { tsdraft.DrawingError } {
    let d = tsdraft.DrawingBuilder.new()?
    d.layer("STEEL", tsdraft.LayerOptions { color: .Some(3) })?
    d.use_layer("STEEL")?
    d.rect(tsdraft.xy(0.0, 0.0), 8.0, 4.0)?
    border(mut d)?
    d
}
```

```sh
tsdraft render plate.blood          # pictures and a JSON report in out/
tsdraft render plate.blood --pdf --dxf plate.dxf --dwg plate.dwg
tsdraft dev plate.blood             # live preview in a browser
```

**A drawing file is a program and runs with your rights.** Naming one on the
command line runs it. Only render files you trust. A name inside a drawing, a
CAD file or an MCP request never runs anything.

## Rules

- Write no `package.blood` and no `namespace`. Every file is in one namespace, so
  call a function from another file by its name. A `namespace` line is allowed.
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
- Text the drawing prints with `dbg(...)` goes in the report's `log`.

A file can also export these. Leave out the ones you don't need.

```blood
pub fn xrefs() -> tsdraft.ModelReferences fails { tsdraft.DrawingError }   // refs.draw("GRID", grid()?)?
pub fn standard() -> tsdraft.ModelStandard fails { tsdraft.DrawingError }
pub fn intent() -> tsdraft.Intent
```

## Edit files

An edit file changes an existing DXF or DWG. `source()` names the file, by its path from
the edit file, and the SHA-256 of the bytes it was planned on. `sha256sum` prints it.

```blood
pub fn source() -> tsdraft.EditSource {
    tsdraft.EditSource { file: "floor.dwg", sha256: "8c5e35fe…", name: "rev-1" }
}

pub fn edit(mut e: tsdraft.EditBuilder, read: tsdraft.ReadDrawing) fails { tsdraft.DrawingError } {
    e.translate(["2F"], tsdraft.xy(12.0, 0.0))?
}
```

```sh
tsdraft render revise.blood                  # the edited sheets, with the changes marked
tsdraft write revise.blood --out revised     # a checked copy. --in-place replaces the original
```

`read` can be left out. A third parameter, `xrefs: tsdraft.ReadReferences`, holds the
reads of the file's xrefs. `EditSource` also takes `units`, `ratio`, `sheets`,
`layouts`, `areas` and `standard`.

## Errors

The report's `error` has `name`, `message`, `file`, `line` and `column`.

| `name` | Meaning |
| --- | --- |
| `CompileError` | The compiler refused the file. `stack` has every message |
| `DrawingError` | The builder refused a call, or the file used `fail tsdraft.drawing_error("...")` |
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
cd blood && ./build.sh command && dist/tsdraft render ../examples/plate.blood
```
