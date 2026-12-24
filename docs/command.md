# The `tsdraft` command

| I want to                        | Start with                                                            |
| -------------------------------- | --------------------------------------------------------------------- |
| Draw a file and see what changed | [`tsdraft render`](#render-a-drawing)                                 |
| Watch a drawing in the browser   | [`tsdraft dev`](#the-live-preview)                                    |
| Find what appears on one sheet   | [`tsdraft shows`](#inspect-a-dxf-or-dwg)                              |
| Write an edited copy             | [`tsdraft write`](editing.md#tsdraft-write)                           |
| Connect an agent                 | [`tsdraft mcp`](#the-mcp-server) and the [guide for agents](guide.md) |
| Look up a builder call offline   | [`tsdraft docs`](#look-up-a-call)                                     |
| Read every field of a build      | [The JSON](#the-json)                                                 |

Run `tsdraft` to list the commands and `tsdraft render --help` for one command's options.

## Before you run a file

**Only render files you trust.** A `.blood` file is a program. The command compiles it and runs it
with your permissions.

The compiler refuses a drawing that opens a file, starts a process or uses the network. That check is
on the source and is not a sandbox.

Install tsdraft and the Blood compiler as [the install page](../blood/README.md#install) says. The
command looks for the compiler in `TSDRAFT_BLOOD`, then on `PATH`, then in `~/.blood/bin` and
`~/.local/blood`.

## A drawing file

Save this as `lot.blood`. The folder needs nothing else.

```blood
pub fn drawing() -> DrawingBuilder fails { DrawingError } {
    let d = create_drawing(units: "ft", linetype_scale: 4.0)
    d.on("C-PROP", color: 7, linetype: "PHANTOM", lineweight: 0.35) { d =>
        d.rect((0.0, 0.0), 100.0, 140.0)
    }
    d
}
```

```sh
tsdraft render lot.blood
tsdraft dev lot.blood
```

A file can also have these functions.

| Function                                                              | What it adds                                                |
| --------------------------------------------------------------------- | ----------------------------------------------------------- |
| `pub fn standard() -> ModelStandard fails { DrawingError }`           | [The standard](standard.md#the-command) to check against    |
| `pub fn intent() -> Intent`                                           | [What the plan has to hold to](intent.md), such as setbacks |
| `pub fn xrefs() -> ModelReferences fails { DrawingError }`            | [The drawings behind its xrefs](xrefs.md)                   |
| `pub fn source() -> EditSource` with `edit()` in place of `drawing()` | [An edit of an existing file](editing.md)                   |

The comment `// include lib/house.blood` brings in the functions of another file, and
`// include sheets/` those of every file in a folder.

## Commands

### Look up a call

`tsdraft docs` works offline and prints Markdown.

| Command                         | Result                                                         |
| ------------------------------- | -------------------------------------------------------------- |
| `tsdraft docs`                  | Guide sections and builder calls                               |
| `tsdraft docs setup`            | One section of the guide                                       |
| `tsdraft docs guide`            | The whole guide                                                |
| `tsdraft docs linear_dimension` | A call's arguments and options. `d.linear_dimension` works too |
| `tsdraft docs text-sizes`       | The model height of a 3/32 in note at each built-in scale      |

For your own drawing's scales and minimum, save the full report with
`tsdraft render plan.blood --json > report.json` and run `tsdraft docs text-sizes report.json`. Use
the largest ratio that shows the text.

### Render a drawing

`tsdraft render lot.blood` draws the file, compares it with the last render of the same file and
says what changed. Here the house of [the lot in the readme](../README.md#a-drawing) went 6 ft to
the right and got another label.

```text
lot.blood: drawn in 1.3 s. 4 changes since the last render, 1 s ago
model
  moved     rect on A-BLDG #house by 6,0  lot.blood:24
  reworded  text on A-BLDG "RESIDENCE, 2 STORY" was "PROPOSED RESIDENCE", and moved by 6,0  lot.blood:25
  moved     line on C-PAVE by 6,0  lot.blood:28
  moved     line on C-PAVE by 6,0  lot.blood:29
  picture   out/lot.changed.png
```

| Part                           | How to read it                                                                                                   |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| First line                     | The file, then `drawn` or `not built`. No change is this line alone, with any problems that remain.              |
| `model`, a sheet, `block NAME` | Where the changes under it are. Each line ends in the line of the file that drew it.                             |
| `definitions`                  | Layers, styles, units and the like that were added, removed or changed.                                          |
| `#house`                       | The entity's `id`.                                                                                               |
| `(guess)`                      | The old entity was picked by its place or its neighbours. Give the entity an `id` for a certain answer.          |
| `picture`                      | [Before and after](#the-pictures), only the changed areas. At most four, the places with the most changes first. |
| `show changes of the model`    | Sheets that changed only through their viewports.                                                                |
| `unchanged`                    | Sheets that look the same. Their pictures were not drawn again.                                                  |
| `problems`                     | [What the checks found](rules.md): new and fixed ones, and every error until it is gone. The rest are counted.   |

Every field that differs is named, and an entity's values past the third by name only: `also view`. A
`draw order` line lists what is now drawn over or under other things.

A place with more than 12 changes is summed up by layer, with the fields that differ. The first render of a file says
`First render, nothing to compare with` and lists the model and the sheets with their pictures.

When nothing changed, the pictures of the last change stay, and the first line names them.

The first render of an edit file compares with the drawing it edits.

A file that does not build gives its problems and their places. Fix them all, then render. If there may
be more, the last line says so.

The next good render compares with the last good one.

```text
plan.blood: not built, 2 problems
  error type_mismatch: expected `f64`, found `u64`: a length or an angle has a decimal point, such as 12.0  plan.blood:3:13
  error extra_struct_field: There is no option heigth. Run tsdraft docs with the call's name to list its options  plan.blood:4:40
```

**When to ask for the whole report.** Use `--json` for a value the text leaves
out, such as extents or counts. It prints
[one JSON document](#the-json) and no text.

| Exit code | Meaning                                                   |
| --------- | --------------------------------------------------------- |
| `0`       | Drawn without errors. Warnings don't count.               |
| `1`       | Not built, or an output could not be written.             |
| `2`       | Drawn, and the checks found errors.                       |
| `64`      | Wrong use of the command. Standard error has the message. |

#### Options

| Option                                    | Effect                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------ |
| `--out <dir>`                             | Write here instead of `out/` beside the file.                                              |
| `--width <px>`                            | PNG width, 1600 by default.                                                                |
| `--view x0,y0,x1,y1`, `--layout <name>`   | Draw [one rectangle](#a-closer-look), of model space or of a sheet.                        |
| `--draw-no-plot`                          | Include layers set not to plot.                                                            |
| `--pdf`                                   | Plot each sheet and the set. See [Plotting](plotting.md).                                  |
| `--dxf <path>`, `--dwg <path>`            | Write the drawing for CAD. A drawing with errors writes none and removes an older one.     |
| `--drawing-json`                          | Save the whole drawing as data. **Check it before sharing:** it holds every path and text. |
| `--check`                                 | Have the compiler check every function in the file, also those that nothing calls.         |
| `--ratio <n>`                             | Check model text at 1:n. 240 is 1" = 20'.                                                  |
| `--over <file>`, `--over-skip <layers>`   | Check text against [another drawing under yours](#notes-over-another-drawing).             |
| `--leader-layers <layers>`                | Treat lines on these layers as leaders.                                                    |
| `--xref <name>=<file>`                    | Give the drawing behind an xref whose path finds none, and draw no other.                  |
| `--timeout <ms>`                          | How long the drawing may run, 10 seconds by default. Compiling doesn't count.              |

`render` also takes a DXF, a DWG, a drawing's JSON or a folder with a `main.blood`.

The command refuses a JSON file, such as `--assets` or a saved edit, that has a field nothing reads:
`unknown field "imagess". Did you mean "images"?`

#### The pictures

| File in `out/`                                    | What it shows                                                            |
| ------------------------------------------------- | ------------------------------------------------------------------------ |
| `lot.svg`, `lot.png`                              | Model space                                                              |
| `lot.layout-C-101.svg` and `.png`                 | One sheet as it plots                                                    |
| `lot.changed.png`, `lot.layout-C-101.changed.png` | What changed there: before on the left, after on the right, each change in an orange box |
| `lot.view.svg` and `.png`                         | The rectangle of `--view`                                                |
| `lot.changes.svg`, `lot.layout-C-101.changes.svg` | For an edit file, [the marked changes](editing.md#compare-the-pictures)  |

Pictures use plot colors, so a light pen can look faint. Layers that are off, frozen or set not to
plot are absent.

In the default `out/`, a render removes pictures that no longer belong to the
drawing. A folder of your own is left alone.

### The background session

Compiling is the slow part. So the first `render` of a `.blood` file starts one background process,
which compiles your drawings when you save them. The next `render` finds its program ready.

You never have to start or stop it. It only compiles and never runs a drawing. `render` compares the
sources as they are now, so it can't answer from an old program.

It ends 15 minutes after the last
render or save.

```sh
tsdraft session           # which drawings it compiles, and which wait for a save
tsdraft session stop      # end it now
TSDRAFT_SESSION=off tsdraft render lot.blood   # render without starting one
```

### The live preview

`tsdraft dev plan.blood` serves the drawing at `http://127.0.0.1:4610`, or the next free port, and
draws it again on each save. It is for a person watching. An agent uses `render`.

- It prints a line for each build, and ends when what it prints to has closed.
- Tabs switch between model space and the sheets. Layers can be hidden.
- Click a problem to find its entity. Click an entity to copy its file and line for the agent.
- Shift-drag copies a rectangle for `--view`.
- When a build fails, the page dims the last good drawing and shows the error.

| Path                         | What it is                                                           |
| ---------------------------- | -------------------------------------------------------------------- |
| `/state.json?after=<n>`      | [The JSON](#the-json), once a build after build `n` has finished     |
| `/drawing.svg?layout=<name>` | A sheet, or model space without `layout`. `/drawing.png` is the same |
| `/drawing.pdf`               | The set                                                              |
| `/calls.json`                | The line of the file that drew each entity                           |

### Inspect a DXF or DWG

`tsdraft shows plan.dwg` lists what a drawing file shows, as JSON: each entity's handle, kind,
layer, box and text. Use it before [editing a file](editing.md). See
[what a sheet shows](reading.md#what-a-sheet-shows).

```sh
tsdraft shows A-102.dwg --sheet A-102
tsdraft shows A-102.dwg --sheet A-102 --near 12.5,8 --within 0.25 --xref "FLOOR PLAN=../1_Model/FLOOR PLAN.dwg"
```

| Field                | What to check                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------- |
| `entities`, `capped` | What the drawing shows, and whether the list stopped at its limit                           |
| `xrefs`, `skipped`   | References followed and those that could not be read. It follows only the xrefs you give it |
| `object`             | For a pasted object, whether it is a workbook or a picture, and the path it is linked to    |

It exits 1 when the file is unreadable or has no such layout.

## The MCP server

`tsdraft mcp` serves the folder it is started in to an agent over standard input and output. This
registers it in Claude Code.

```sh
claude mcp add tsdraft -- tsdraft mcp
```

| Tool       | What it does                                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `render`   | The same as [`tsdraft render`](#render-a-drawing), with the same text and the same background session. The pictures come as images. |
| `shows`    | The same as [`tsdraft shows`](#inspect-a-dxf-or-dwg)                                                                                |
| `execute`  | Runs a Blood program over builds and files and returns only what it asks for                                                        |
| `feedback` | Listed only while [agent feedback](#agent-feedback) is on                                                                           |

The server also has the skill `draw`: [the guide](guide.md), [the primer](blood.md) and every page
of this documentation, as `skill://draw/SKILL.md` and the files beside it.

### Combine steps with `execute`

A program has a function `run`. This one lists the scales of every sheet from a whole report, and
attaches the first sheet's picture.

```blood
pub fn run() -> Vec<str> needs { Cad } fails { DrawingError } {
    let state = Cad.render("plan.blood", CadRender { pngs: 1 })?
    let lines: Vec<str> = []
    for sheet in state.list("drawing.layouts")? {
        for view in sheet.list("viewports")? { lines.push("${sheet.text("name")?} 1:${view.num("ratio")?}") }
    }
    Cad.show(state.text("outputs.layouts.0.png")?)?
    lines
}
```

| Call                               | What it does                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `Cad.render(file, options)?`       | Draw a file and give [the whole report](#the-json). `pngs` is how many pictures to draw, 0 by default. |
| `Cad.shows(file, options)?`        | Give what `tsdraft shows` prints.                                                                      |
| `Cad.edit(file, find, replace)?`   | Replace text that is in the file exactly once.                                                         |
| `Cad.show(png)?`, `Cad.log(line)?` | Attach a picture, at most 8, or a line of text.                                                        |
| `answer.at("a.b.0")?`              | Pick a part of an answer. `list`, `text`, `num`, `flag` and `has` take the same paths.                 |

It can return text, a number, a list or a struct with `@derive(std.Json)`, up to 40,000 characters
of JSON. It has two minutes, or up to ten with `timeout`.

**`execute` runs code.** The compiler refuses a program that uses files, processes, the network or
the environment. Only these calls reach files, and they refuse paths outside the folder.

That is a check by the compiler of an early language and not a sandbox. Start the server with `--no-execute`
for a client you don't trust.

## Agent feedback

**Feedback is off by default.** When it is on, agents can report confusing rules or messages,
misleading docs, missing capabilities and bugs. There is no public endpoint yet, so reports stay on
your machine.

```sh
tsdraft feedback mode on
tsdraft feedback --kind confusing --subject lint --expected "..." --actual "..."
tsdraft feedback list
```

### What leaves the machine

Only these four fields can be sent.

| Field     | What it is                                                                                |
| --------- | ----------------------------------------------------------------------------------------- |
| `id`      | A new random UUID for each report, so reports can't be tied to a machine or to each other |
| `kind`    | `bug`, `confusing`, `missing_capability`, `wrong_docs` or `other`                         |
| `subject` | A command, tool or library feature from a fixed list, or `general`                        |
| `tsdraft` | The version, such as `0.9.1`                                                              |

The receiving server can see the connection's IP address. The words of a report (`expected`,
`actual`, `workaround`, up to 300 characters each) are saved only on your machine, in
`~/.local/state/tsdraft/feedback`, or `~/Library/Application Support/tsdraft/feedback` on macOS.
`TSDRAFT_FEEDBACK_DIR` names another folder.

### What stops a report

- The mode is `off`, in `tsdraft feedback mode` or with `TSDRAFT_FEEDBACK=off`, which wins.
- `DO_NOT_TRACK` is set, `TSDRAFT_TELEMETRY=0`, or the process runs in CI. The report is still
  saved.
- Three reports were filed by this command or server, or about ten in an hour on this machine.

For tests, `TSDRAFT_FEEDBACK_URL` takes an address on `http://127.0.0.1` or `http://[::1]`.

## A closer look

In a 1600 px picture of an ARCH D sheet, a 3/32 in note is only 4 px high. `--view` draws a smaller
rectangle at full width.

```sh
tsdraft render plan.blood --view 20,30,80,70                     # model space, in drawing units
tsdraft render plan.blood --layout C-101 --view 29,0.5,35.5,3.5  # a sheet, in paper units
```

The corners are lower left, then upper right. Start just outside a problem's `bounds`.

If the first
number is negative, write `--view=-5,0,10,10`. The picture is `out/plan.view.png`.

A small drawing far from the origin can look misplaced, because pictures of all of model space keep
the drawing's own coordinates. The render then warns with `picture-far-from-origin`. Views and
sheets are right at any distance.

## Notes over another drawing

To put notes on a plan that will lie over a survey, name the survey and the plot scale. The checks
then see its text, leaders, linework and symbols.

```sh
tsdraft render plan.blood --ratio 480 --over inputs/survey.dxf --over-skip TOPO-1FT,TOPO-5FT \
  --leader-layers C-SSWR-LEAD
```

With `--ratio`, text needs
[1/32 in of clearance on paper](text.md#clear-on-paper-under-a-plot-scale). A background never warns
about itself. For a DXF or DWG, `--ratio` only reports text over lines in model space.

In a warning, `overHandle` names its entity. An edit file gives its `ratio` in
`source()` and needs neither option.

## The JSON

`tsdraft render plan.blood --json` prints one object. Read `ok` first. When it is false, `error`
says why and where.

```json
{
  "ok": false,
  "error": {
    "name": "CompileError",
    "message": "expected `f64`, found `u64`",
    "file": "/work/lot.blood",
    "line": 36,
    "column": 24
  }
}
```

| What you need                      | Field                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Every change since the last render | `changed`                                                                                                |
| Units and corners of the drawing   | `drawing.units`, `drawing.extents`                                                                       |
| Totals                             | `drawing.counts` with `layers`, `entities`, `blocks`, `xrefs`, `layouts`, `errors` and `warnings`        |
| Layers and their settings          | `drawing.layers`                                                                                         |
| Blocks and where they are placed   | `drawing.blocks`, and `drawing.inserts` with `at`, `scale`, `rotation` and `attributes`                  |
| Measurements as they print         | `drawing.dimensions` with `measurement` and `text`                                                       |
| Sheets, viewports and title blocks | `drawing.layouts`. A viewport's `shows` is its box in the model. A title block is an insert in `inserts` |
| External references                | `drawing.xrefs`. `shown` is false for one that isn't in the picture                                      |
| The standard                       | `drawing.standard`. `checked` says whether its rules were applied                                        |
| Anything that could not be drawn   | `drawing.omitted`. Counts still include it                                                               |
| Pictures and plots                 | `outputs.png`, `outputs.pdf`, and `outputs.layouts` for each sheet                                       |
| Open space on a sheet              | `outputs.layouts[].coverage`. `empty` has up to three clear rectangles in paper units                    |
| What an edit did                   | `edit`. `applied` is false when the file's SHA-256 is not the one the edit names                         |

When a file is missing, the field beside it says why, such as `pngError`, `pdfError` or `dxfError`.

One file that can't be made doesn't stop the others. A DWG that refuses a text still leaves the
picture and the DXF, and the exit code is 1.

### Locate a diagnostic

Each entry of `diagnostics` has a `rule`, a `severity` and a `message`. Errors come first.
[Rules](rules.md) explains them.

| Field                           | Meaning                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------- |
| `call`                          | The file and line of the call that drew the entity. `caller` is the line that called a helper |
| `entity`, `kind`, `layer`, `id` | The entity, by its place in the drawing's list                                                |
| `layout`, `block`               | The sheet or block it is in. Without either, it is in model space                             |
| `bounds`                        | Its box, in drawing units or the sheet's paper units. Use it with `--view`                    |
| `other`, `handle`, `overHandle` | The second entity, or an entity of a file you edit or draw over                               |
| `item`                          | The path of something that could not be drawn, such as `layouts[0].viewports[1]`              |

## Images

Pictures and PDF pages are read beside the drawing, from the path as written. A missing one draws as
a frame with its path and gives a warning.

For a PDF page, put `<file>.page<N>.png` beside the PDF.
See [Images](images.md#plotting) and [Underlays](underlays.md#plotting).

## Supplying a project's fonts

If tsdraft lacks a text style's font, put its regular `.ttf` file in the project's `fonts/` folder
under the filename the style names. The command takes the first usable file from:

1. The project's `fonts/` folder.
2. The [standard](standard.md#the-document)'s `fontFiles`, in order.
3. `TSDRAFT_FONTS`, a file or folder, or a list of them separated as for `PATH`.

`render`, `dev` and `write` measure with these files. A PDF embeds only the glyphs it needs, so use
files whose license allows that.

Font collections, variable fonts and links are skipped. The drawing
keeps only the style's name.

## Fonts in a PNG

The PNG uses the machine's own file for a TrueType font, or one with the same widths. That is
Liberation Sans for Arial, Serif for Times New Roman and Mono for Courier New.

For any other font, and for SHX fonts, it uses JetBrains Mono. `TSDRAFT_SYSTEM_FONTS=0` leaves the machine's
fonts out.

Each text keeps its plotted start, length and height. If a note runs past a line in the PNG, it also
does on paper.

Only the shapes of letters can differ. `pngFonts` in the JSON names the face used for
each font.

## Limits

| What                                     | Limit                                       |
| ---------------------------------------- | ------------------------------------------- |
| A drawing file with its includes         | 16 MiB of text                              |
| A drawing                                | 64 MiB as JSON                              |
| A DXF or DWG to read                     | 1 GB, and 128 MB as the JSON of its read    |
| One run of a drawing                     | 10 seconds, or `--timeout`                  |
| One edit in `tsdraft write`              | 5 minutes, or `--timeout`                   |
| Pictures and other outputs of one render | 2 GiB, of which SVG 1 GiB                   |
| Image, PDF and shape files it shows      | 384 MiB                                     |
| One PNG                                  | 16 million pixels. A tall one gets narrower |
