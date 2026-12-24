# tsdraft in Blood

tsdraft makes 2D drawings as code: render them, check them, plot them, export DXF and DWG, and read
and edit existing files. This is all of it in [Blood](../.repos/blood/README.md), with no Node and
no npm. [Install](#install) it to use it. [Build](#build-and-verify) it to change it.

Blood is early pre-alpha. Its ownership checker has [known
gaps](../.repos/blood/.github/SECURITY.md#what-blood-does-and-doesnt-protect), so a memory error in
the command is possible. Don't use this in production or on files you don't trust. Nothing here is
published.

## Install

You need Blood 0.0.19, and the Clang and linker it uses, because the command compiles your drawings.
[Blood's installer](../.repos/blood/README.md#get-started) gets the first. On macOS the rest is in the
Xcode command line tools. On Linux it is the packages `clang` and `lld`, for example
`sudo apt install clang lld`. Clang 18 and later work. Without LLD some programs don't link.

### The command

Unpack an archive anywhere and put its `bin` on your `PATH`:

```sh
tar -xzf tsdraft-0.9.1-linux-x64.tar.gz -C ~/.local/share
export PATH="$HOME/.local/share/tsdraft-0.9.1-linux-x64/bin:$PATH"
tsdraft render plan.blood
```

There is no install step and nothing is downloaded. The archive holds the command, the library your
drawings import, the guides, the agent skill, the preview page and a font. Keep them together: the
command finds the rest beside itself. It looks for the compiler in `TSDRAFT_BLOOD`, then `PATH`, then
Blood's own install folders. A drawing file needs no package of its own.

The [Archives workflow](../.github/workflows/archives.yml) builds and tries one for each platform.
They are artifacts of its runs, because this experiment releases nothing.

| Platform                | How to get tsdraft                                                       |
| ----------------------- | ------------------------------------------------------------------------ |
| Linux x64, Linux arm64  | Archive. Needs glibc 2.38 or later, as in Ubuntu 24.04 and Debian 13    |
| macOS on Apple silicon  | Archive. It is not signed, so a downloaded one needs `xattr -dr com.apple.quarantine` |
| Another Linux, or musl  | [Build it](#build-and-verify) there, if Blood has a toolchain for it       |
| macOS on Intel          | None. Blood 0.0.19 fails while generating the code                        |
| Windows                 | WSL 2 with the Linux archive. The source doesn't compile for Windows yet  |

### The library

A Blood program that draws can depend on the package by git or by path:

```sh
blood pkg add https://github.com/sc-frederick/tsdraft-blood --path blood --name tsdraft --allow-ffi
```

`--allow-ffi` is for the one system call that puts a finished job in place without replacing
another. Until the exports for the old JavaScript adapters are removed, Blood also asks for an
`--allow-callback` for each of them, about 96.

## Build and verify

Everything is a `blood` command, run from `blood/`. A new clone fetches its four packages once.

```sh
blood pkg fetch
blood check
blood lint
blood test
blood build tsdraft.main --dev -o dist/tsdraft
blood run tsdraft.pack.main -- stage
dist/tsdraft --version
```

`stage` copies the guides, the font and the preview page beside the build, where the command looks
for them. `blood test FILE` runs one file's tests. For an archive, build with optimisation, pack it
and try it from an empty folder:

```sh
blood build tsdraft.main --release -o dist/tsdraft
blood run tsdraft.pack.main -- dist/tsdraft linux-x64
blood run tsdraft.pack.check.main -- dist/tsdraft-0.9.1-linux-x64.tar.gz
```

The try-out unpacks the archive and uses only what it holds. It writes a drawing, renders, plots and
exports it, reads the DXF and DWG back, edits the DWG, prints the guide and runs a program over
MCP.

The tests compare with [the reference](reference/README.md), the recorded output of the TypeScript
tsdraft 0.9.1. Until they cover everything, `node verify.mjs` also runs the older comparisons with
the TypeScript itself. Those need Node 26, pnpm and Clang 20, and go with it.

To change the version, edit `package.blood` and `TSDRAFT_VERSION` in
[command-home.blood](command-home.blood), then the manifests and the skill that
[plugin_tests.blood](pack/plugin_tests.blood) names.

## Author a drawing in Blood

The [builder](builder.blood) writes the same format-0 JSON that `fromJSON`
reads. Its [typed records](builder-records.blood) cover R2018 entities, layers,
blocks, layouts, viewports and styles. The [mounting plate](examples/author/main.blood)
shows how to create a block, place it four times and add a dimension, leader
and sheet. Use `catalog` for more [entity examples](examples/author/catalog.blood).

```sh
cd blood
blood build tsdraft.author.main --dev -o dist/author
dist/author > dist/plate.json
dist/tsdraft shape dist/plate.json
dist/tsdraft check dist/plate.json
dist/tsdraft lint dist/plate.json
dist/tsdraft write dist/plate.json > dist/plate.dxf
dist/tsdraft svg dist/plate.json > dist/plate.svg
dist/tsdraft plot --compress dist/plate.json > dist/plate.pdf
dist/author catalog | dist/tsdraft shape -
```

`shape` checks the fields and types of R12 and R2018 drawing JSON. It skips
drawing rules such as whether a layer exists or a dimension fits. `check` applies them.
The builder refuses a call that breaks a rule, in TypeScript's words, and names its line in a
`--dev` build. [builder.md](builder.md) lists its calls and [BUILDER-GAPS.md](BUILDER-GAPS.md) what differs.
`lint` prints the diagnostics as JSON and exits with status 1 for an error.
The [standalone R2018 writer](cad-dxf.blood) checks the same rules before
emitting DXF. Unsupported rules and entities stop the command before output.
Full semantic checks currently accept up to 16 MiB of drawing JSON.

### Inspect and edit in Blood

Use `DrawingBuilder.into_model()` to check a drawing once or
`DrawingModel.from_json()` to load saved JSON. The [model](builder-model.blood)
owns the parsed drawing. It can inspect text, dimensions and intent, return
model and layout SVGs together with `pictures()`, plot a PDF and write DXF and
DWG. The DWG writer applies its additional format checks before emitting bytes.

For existing CAD files, [ReadDrawing.open](reader-sdk.blood) takes the filename
and the bytes. The [reader example](examples/reader/main.blood) shows queries,
sheets, geometry, workbook data, previews and edits. Geometry retention defaults
to on in the SDK. [Query](reader-sdk-query.blood) or inspect a small region with
`near` and `shown` before making changes. The [edit builder](reader-sdk-edit.blood)
ties edits to the source drawing. Finish the plan with `build()`, check it
with `lint_edit`, then use `apply` to get new bytes. Keep the original file.
For placement and annotation, see the [callout example](examples/annotate/main.blood).

## Standalone command

Build and plot the [permit set](examples/author/main.blood) from the repository
root. Its model and external border are both authored in Blood. These commands
use only local files after the build.

```sh
cli=blood/dist/tsdraft
author=blood/dist/author
"$author" permit > blood/dist/permit.json
"$author" permit-xrefs > blood/dist/refs.json
"$cli" render blood/dist/permit.json --xrefs blood/dist/refs.json \
  --out blood/dist/sheets --pdf --json \
  --dxf blood/dist/permit.dxf --dwg blood/dist/permit.dwg > blood/dist/report.json
"$cli" docs text-sizes blood/dist/report.json
"$cli" render blood/dist/permit.dwg --out blood/dist/reopened
"$cli" read-dwg --geometry blood/dist/permit.dwg > blood/dist/read.json
"$cli" inspect-read blood/dist/read.json > blood/dist/annotations.json
"$cli" shows blood/dist/permit.dwg --near 10,20 --within 4
```

`render` uses `out` beside the input by default. It prints what changed since the
last render of the file, as [AGENT-LOOP.md](AGENT-LOOP.md) describes. `--json` prints
a schema-3 JSON report instead, with diagnostics, extents, layer and sheet summaries
and absolute output paths. The normal output is an SVG and a PNG of the model and of
each layout. `--pdf` adds one PDF per layout and the combined set.
For the combined PDF alone, use [plot](#draw-and-plot-r2018-models-without-node).
A crop such as `--view 0,0,8,10 --layout A1` draws just the requested rectangle.
`--drawing-json` adds a copy of the source model. CAD and model exports need an
authored drawing. Use `--input dxf`, `--input dwg` or `--input read` with `-`
to pipe in a CAD file or a geometry read. `--help` lists the other commands,
including `check-edit`, `edit-preview`, `edit-dxf` and `edit-dwg`.

Use `shows` to query a CAD file directly. Use `--sheet NAME` to include the
model entities visible in each viewport, or `--layout NAME` for paper space
alone. Attach references with `--xref NAME=FILE`. The built-in reader opens
only the files you name. The original `shows REQUEST.json READ.json` form also
works with a saved read.

For a trusted third-party reader, run `"$cli" shows plan.dwg --reader ./my-reader`
or name an installed package instead of a directory. The package declares
`tsdraft.readers` in its manifest and exports `readDrawingFile` for each
supported extension. The command starts the reader in a separate Node process
with restricted file access and a two-minute time limit. Only select code
you trust. DXF always uses the built-in reader. Only the operator can choose
a reader package.

`render` and `dev` accept the same `--reader PACKAGE|DIR` option with a local
CAD file or an explicit `--input edit-module`. The reader also applies to
the project's CAD references. For example, to preview the host and its DWG
reference together, run

```sh
"$cli" render host.dxf --xref Part=plan.dwg --reader ./my-reader --out preview
```

### Preview and write a checked copy

Use an edit plan from the [edit builder](reader-sdk-edit.blood) or the npm
API. Its SHA-256 must match the source. Preview it before saving the copy.

```sh
"$cli" render source.dwg --edit plan.json --changes --out preview
"$cli" write-edit source.dwg plan.json --out revised.dwg
```

A preview includes statement locations and diagnostics in `edit` and
`diagnostics`. `--changes` adds marked model and layout SVGs. A view only
renders the selected rectangle, so omit `--changes` with `--view`. A stale
plan leaves the source visible and reports the hash mismatch. External
reference repaths have no change picture.

`write-edit` requires the original DXF or DWG and a new path with the same
extension. It checks the source again and verifies the result before linking
the new file into place. The destination directory must exist and support
hard links. A plan can limit its read to areas or layouts with `only`.
The writer checks the retained geometry and audits the file structure and
untouched records. It refuses additions on omitted layouts, existing
destinations, and edits that require external sheet or workbook checks.
For a saved JSON plan, only the command line selects the source file.

### Run a project’s edit programs

Run `write` with one or more trusted TypeScript or JavaScript edit programs.
The command uses the same module host as `render --input edit-module`. Install
Node and keep the renderer beside the command. Only run programs you trust.
For a JSON drawing, `write drawing.json` still writes DXF to stdout.

```sh
"$cli" write job/revise.ts job/host.ts --root plans --out revisions/r2
"$cli" write job/revise.ts --in-place --out revisions/proofs
```

The first form writes checked copies, rendered sheets and a record for
subsequent writes. The default root is the deepest folder containing all
sources and named sheets. Output defaults to `out` under the common folder
of the edit programs. Use `--timeout MS` to change the five-minute job limit.
The JSON result gives the resolved `root`, `out` and a `files` entry for each
program. A refusal exits with status 2. Blood checks the whole job before
publishing any copy. The npm command can still publish independent copies
when a different edit fails.

To use a trusted reader for a DWG edit, pass `--reader PACKAGE|DIR` to `write`.
The reader must provide a matching DWG editor. Blood must be able to read
the file independently. It compares both readers' results, validates the
edited copy and checks the sheets that show it. A matching file hash alone
cannot establish that the geometry matches.

**With `--in-place` the command replaces the original drawings.** For each
file it moves the previous version to a sibling `.bak` with the same stem,
replacing an older backup. The edited drawing keeps the source permissions.
The output folder holds the proofs and their record. A CAD lock, read-only
file, link, stale edit or shared backup name blocks replacement. If a later
check fails, the writer tries to put every source and older backup back.
If another process changed a file during rollback, keep the private
`.tsdraft-place-*.lock` folders and use the reported recovery journal.
The journal identifies the source, backup, staging slot and prior hashes.
Each rename is atomic. A multi-file write can be interrupted between renames.

### Write a project and check its changed sheets

Use `write-job` for edits that share drawings, sheets, or workbook reviews.
Each `--edit` takes a source and a saved plan. Each `--module` runs one
trusted edit program as described below. Both forms can appear together.

```sh
"$cli" write-job --project-dir plans --out revisions/r1 \
  --module plans/floor.edit.ts \
  --edit plans/sheets/A101.dxf plans/host.json
```

By default, use a **new output directory** under an existing folder. Plan paths resolve
relative to the plan. For `--edit` the resolved source must also match the
explicit source argument. Keep CAD sources and sheet references inside the
project, without symlinks. The command never changes an original drawing.

The command checks each copy, substitutes all the copies together when
redrawing references, and verifies which sheets show the edited files. It
writes a PNG and compressed PDF per changed layout and a labelled crop for
each stale workbook view, even on an otherwise unchanged sheet. Copies
retain their project paths. `.tsdraft-write.json` records output hashes in
the npm writer's format. The JSON response lists the five checks per edit.

The default timeout is 120 seconds for the job. Use `--timeout MS` to set
a limit from 1 to 600000 ms. A failed check, changed input, or conflicting
destination leaves the new set unpublished. Publication uses an exclusive
directory rename on Linux or macOS. The limits are 256 edits, 4096 output
files and 512 MiB of output. Only `write` accepts `--in-place`.

To revise **an existing output directory**, add `--update`. Keep the original
project as input. The writer checks the record against each file it would
replace or retire. Hand-edited copies, unrecorded files and links block
replacement. A directory without a record can receive new files at unused
paths. Unrelated files stay in place. A missing legacy sheet frees its plot
names only when the writer can confirm its absence inside the project.
Updates accept up to 32,768 previous picture entries and verify up to
512 MiB of prior outputs.

An update stages its files under `.tsdraft-update.lock`, exchanges each
replacement with a backup and installs the record last. Other processes
can see individual changes before the set is complete. A failed update
rolls back the files it can still identify. If the process stops midway
or a concurrent edit prevents rollback, keep the lock directory and its
backups. Check `journal.jsonl` there for the path and prior SHA-256 of each
numbered slot before recovering files. A later update refuses to start
while the lock exists.

Keep external-reference path edits in a separate job. The command checks
the changed DWG or DXF records and does not draw sheets for a path change.
It warns when the target is missing or the reference points back to the
drawing itself.

### Render inputs and outputs

The standalone renderer takes explicit reference and asset maps. Pass a JSON
map with `--xrefs FILE` and a JSON object with `--assets FILE`. A reference may
wrap the model in `drawing` and supply its own nested `xrefs` and media.
The renderer checks supplied media before drawing and reports substitutions
without changing the authored model or CAD exports.

`render` and `dev` find the images, PDF pages, shapes and xrefs of a drawing
by their paths from its folder. Pass `--project-dir DIR` to read none outside
DIR, as the MCP server does with the folder it started in. Keep the drawing
inside this directory. For example,

```sh
"$cli" render plans/permit.json --project-dir . --pdf --out out
"$cli" dev plans/survey.dwg --project-dir . --port 0
```

Images, PDF page sizes, prerendered `file.pdf.page1.png` pages and SHX shapes
are resolved relative to each drawing. With `--project-dir`, add
`--project-xrefs` to discover DXF and DWG attachments under that directory. Paths in a drawing cannot
then select files outside the project. An explicit
`--assets` entry wins for its image or PDF page. A supplied SHX map replaces
the whole discovered map so its alias indices stay valid.

The command searches the project's `fonts/` tree and relative `fontFiles` from
an authored standard. Eligible TrueType files supply the text metrics for
imported drawings. The renderer keeps a snapshot of each face for PDF subsets
and PNG rasterization. Explicit font substitutions affect output only.
The preview watches discovered files and missing inputs as well as the
arguments. Its downloads use the font bytes held by the displayed build.

With a DXF, DWG or saved geometry read, supply individual files with
`--xref Border=border.dwg --xref Plan=plan.dxf` in place of `--xrefs FILE`.
The loader matches declared references by name, including nested attachments.
It reads up to 32 files over 16 levels. The report identifies omitted branches.

For automatic discovery use `--project-dir DIR --project-xrefs` with the
original DXF or DWG, or with an edit module. The first matching file for
each reference name wins, starting with direct attachments. Windows path
separators work on POSIX. An absolute CAD path can supply a basename beside
its parent drawing. Discovery follows a link only to a file inside the project, and skips cycles and nested overlays.
Choose one source for CAD references per command.

### Run a trusted drawing program

These commands **execute code with your account’s permissions**. Only use
them for programs you trust. Saved JSON and CAD inputs never select a program.
The standalone MCP server accepts data files by default. An operator can
[register trusted modules](#register-a-trusted-module-with-mcp) at startup.

```sh
"$cli" render --input program ./blood/dist/author --out figures --pdf
"$cli" dev --input module examples/plan-set/set.ts --port 0
```

Use `--input program` for an executable built with Blood. It runs from the
current directory with no arguments, closed stdin and no shell. Write one
format 0 drawing to stdout, or an object containing `drawing` and optional
`xrefs`, `intent` and `standard`. Send logs to stderr. The command checks and
renders the result in Blood. Rebuild the executable to update a live preview.

Use `--input module` for TypeScript or JavaScript. Keep `module-host.mjs` and
`module-guards.mjs` next to the executable and make Node 22.18 or newer available on `PATH`. The module
can export a drawing or a zero-argument function returning one, including an
async function. Named exports `xrefs`, `intent` and `standard` supply the same
inputs as the program form. Export plain data. Explicit maps and checks on
the command line take precedence. Preview tracks local module imports,
including missing files. For drawings built with `tsdraft` it also serves
source locations for entities, layouts and viewports at `/calls.json`. The
locations and the pictures always refer to the same displayed build.

For trusted modules, `render --check` runs the project's TypeScript compiler
with `--noEmit`. The report includes `typescript.ok` and either diagnostics
or a setup error. The compiler has its own 60 second limit. A type error
doesn't prevent a preview. Only use this option with a project you trust,
including its installed dependencies.

For a trusted TypeScript file exporting `editDrawing(...)`, use the same
Node setup. The source path is relative to the module. Blood reads that
DXF or DWG and passes its geometry to the edit callback, runs the checks
and produces the previews or verified copy. The module runs once per build.

```sh
"$cli" render --input edit-module job/revise.ts --changes --out preview
"$cli" render --input edit-module job/revise.ts --changes --dwg job/checked.dwg
"$cli" dev --input edit-module job/revise.ts --project-dir job --project-xrefs
"$cli" write-edit --module job/revise.ts --out job/revised.dwg
```

Use `--dxf NEW.dxf` or `--dwg NEW.dwg` with `render --input edit-module` to
save a copy in the source format. Blood uses the exact plan it previewed.
It runs the five write checks, including proof of the affected sheets, before
publishing the copy. A refused copy leaves
the previews available. An existing destination is never replaced.
Use `write` to keep the proof sheets and their record.

For a callback that uses its third argument, the same `--xref`, `--xrefs`
and `--project-dir DIR --project-xrefs` options also work on `write-edit
--module`. Its output must have a new name. A stale source hash prevents
publication. The standalone MCP server never runs modules.

The program has 120 seconds for `render` and `write-edit` or 10 seconds for `dev` by default.
Set `--timeout MS` from 1 to 600000 to change the budget. A timed-out program
is terminated with its process group. Blood rejects output over 64 MiB,
including the drawing or edit plan, which must fit in 16 MiB.

### PNGs

The command draws PNGs itself. Text in a named font uses a TrueType file from the
project, then one installed on the system, then the built-in JetBrains Mono. Set
`TSDRAFT_SYSTEM_FONTS=0` for the same picture on every machine.

```sh
"$cli" render shop.dwg --pngs 2 --width 1200
```

By default the command writes every PNG. `--pngs N` writes up to N. Nonempty
layouts come first, followed by the model, then blank layouts. A cropped render
has one candidate. Width defaults to 1600 pixels and can shrink to fit the image
limits. The full report includes dimensions and sheet coverage. A failed raster
step leaves its SVG available and records the cause.

The command checks all requested files and keeps up to 512 MiB of generated
content before writing. Each destination is replaced atomically. A filesystem
failure during the final writes can leave a partially updated directory.
Keep the three Markdown books from `blood/dist` beside the executable to
use `docs`.

### Live preview without Node

Keep `page.html` and `mark.svg` beside the executable. The preview uses the
same viewer as the npm command and binds only to `127.0.0.1`.

```sh
"$cli" dev permit.json --xrefs refs.json --port 4610
"$cli" dev shop.dwg --edit revision.json --xref Border=border.dwg
```

Open the URL in the banner. Omit `--port` to try ports 4610 through 4619
before asking the OS for one. Use `--port 0` for an OS-assigned port directly.
Save any input to rebuild, including files found with `--project-dir`. The viewer keeps the last good drawing and its
downloads if a build fails. It shows the latest diagnostics alongside them.
The server creates no output folder. It plots PDFs and rasterizes PNGs on
request and discards the cache when a new drawing replaces the old one.

The endpoints follow the npm dev protocol, including `/events`,
`/state.json?after=1` and build-specific picture URLs. Saved models have no
JavaScript call sites. A build or plot runs synchronously. Use `--timeout MS`
to reject late renders before display. The limit does not interrupt an active
drawing computation. Stop with Ctrl+C.

### Use a saved drawing from MCP

Run `blood/dist/tsdraft mcp` over stdio with the drawing project as its
working directory. Keep `dist/skills/draw` next to the executable for the draw
skill and its reference documents. The following are example arguments to the
`render` and `shows` tools, respectively.

```json
{ "file": "permit.json", "xrefs": "refs.json", "pdf": true, "compress": true }
```

```json
{ "file": "shop.dwg", "near": [4, 3], "within": 2 }
```

`render` answers with the lines the command prints. It writes the same previews into
`out` beside the drawing and requires a new name for an explicit DXF or DWG
export. A saved geometry read needs `"input": "read"`. For an edit preview,
give `"edit": "revision.json"` with the original drawing. `shows` accepts the
same filters as the standalone query command. Its `xrefs` is a map from
reference names to CAD paths. `render` accepts the same map for CAD input,
or a JSON filename. `render` attaches up to two PNGs by
default. Set `images` from 0 to 8 to change the limit. The server caps the
combined image data at 16 MiB before base64 encoding.

Choose a trusted project directory. Paths are resolved within it, including
reference maps, edits and export destinations. The server processes tool calls
one at a time, checks the render time limit before writing and can cancel a
queued call in the same input batch. It cannot interrupt an active build.

### Register a trusted module with MCP

By default, the standalone server never runs project code. To let clients
run particular drawing or edit files, name them at startup. Only do this
for a trusted project and trusted clients. The Node process can access your
files and environment. Registration trusts the current code at each path,
including changes and imports, for the life of the server.

```sh
blood/dist/tsdraft mcp --module plan.ts --edit-module revision.mjs --check
```

Each `render` request must give both `file` and the registered `input` kind.
The first example runs the project compiler because the operator also gave
`--check`. The second saves a new copy of an edited drawing and returns the
preview. The edit source and output must be in the project.

```json
{ "file": "plan.ts", "input": "module", "check": true, "pdf": true }
```

```json
{ "file": "revision.mjs", "input": "edit-module", "dxf": "result.dxf" }
```

These calls need the same module host and optional render tools as the CLI.

### Register a trusted reader with MCP

Start the server with `tsdraft mcp --reader ./my-reader` to read DWG
files and DWG references with that package. The server resolves the package
once, relative to its working directory. Both `shows` and `render` use it
automatically. A client can include `"reader": "./my-reader"` to require
the exact registration. Other names or spellings fail. Clients cannot
register a package. DWG edits also need a trusted edit module, a paired
editor and a new output path.

### Run trusted client programs with MCP

**Only start `tsdraft mcp --execute` for fully trusted clients.**
This flag lets any connected client run arbitrary JavaScript with your OS
permissions, including access to files outside the project, the network and
environment variables. The project path checks on the drawing helpers cannot
restrict what a program itself does. Leave the flag off for data files or
when you only want to permit specific registered modules.

Each `execute` call runs an async function body in a fresh Node process. The
native npm archive includes the runtime. From a checkout, build the package
and the standalone command first. For example, in a project with `plan.dxf`,
send the tool these arguments.

```json
{ "code": "const r = await shows('plan.dxf'); return r.entities.length" }
```

The server handles one call at a time. The time limit defaults to 120 seconds.
Set `timeout` in milliseconds up to 600000. A program can call the drawing
helpers up to 256 times. `render` can run a drawing or edit module registered
at startup. Add `--check` to enable the project's TypeScript `check()` helper.
Return a JSON value of up to 40,000 characters and use `show` for up to eight
PNGs. The combined messages must fit the 64 MiB transport limit.

### Manage feedback

Feedback is off by default. Run `tsdraft feedback mode` to check
the setting shared with the npm command. You can use `feedback mode on`
or `feedback mode off` to change it and `feedback list --json` to see
reports saved locally. `TSDRAFT_FEEDBACK=on` or `off` overrides the
configuration. MCP registers the feedback tool only when enabled at startup.

Report text stays on the machine. There is no built-in endpoint. To send
only the report kind, subject, id and version to a local collector, set
`TSDRAFT_FEEDBACK_URL` to an HTTP URL on `127.0.0.1` or `[::1]`.
The native command accepts only these literal loopback addresses and never
follows redirects. `DO_NOT_TRACK`, `TSDRAFT_TELEMETRY=0` and CI settings
suppress sending even when feedback is enabled.

### A small R12 example

From the repository root, try a plate with four holes or supply an R12
drawing in the same JSON format that `createDrawing({ dxf: "R12" }).build()`
produces.

```sh
cli=./blood/dist/tsdraft
"$cli" example > plate.dxf
"$cli" preview plate.dxf > plate.svg
cat > line.json <<'JSON'
{"format":0,"units":"in","dxf":"R12","layers":[{"name":"0","color":7}],
 "entities":[{"kind":"line","layer":"0","from":[0,0],"to":[8,4]}]}
JSON
"$cli" check line.json
"$cli" write line.json > line.dxf
"$cli" svg - < line.json > line.svg
```

`preview` accepts the [AC1009 dialect](drawing-read.blood) that tsdraft writes,
with LF or CRLF line endings. It retains coordinates at DXF precision. The
format omits units and IDs, so the reader uses inches and leaves IDs absent.
Use `read-dxf --geometry` or `render` for other supported ASCII DXF versions.

The [R12 drawing model](drawing.blood) supports layers with indexed colors,
lines, plain polylines, circles, arcs and single-line text. The command
checks this subset, including layer references and numeric limits. It rejects
unsupported fields. Input is limited to 64 MiB and one million entities.
The [model-space SVG](drawing-svg.blood) uses the default view and txt.shx.

## Draw and plot R2018 models without Node

The [scene renderer](scene.blood) draws model space by default. Use
`--layout` to render one paper sheet. The [plot command](command.blood)
plots all layouts in drawing order or the named layouts in argument order.
It shares a drawing plan, external references and viewport bounds, passing each
sheet directly to a single PDF writer. It checks the drawing before rendering
and writes nothing to stdout if even the last page fails.

```sh
cli=blood/dist/tsdraft
"$cli" svg --layout A1 --xrefs refs.json drawing.json > first.svg
"$cli" plot --xrefs refs.json --title "Permit set" --compress drawing.json > set.pdf
"$cli" plot --layout A2 --layout A1 drawing.json > selected.pdf
```

An xref file is a JSON object keyed by reference name or source path.
Each value is a drawing, or an object with `drawing` and its own `xrefs`.
The command never opens paths supplied inside the drawing. Use `-` for the
drawing or for the xref file when piping in data. Missing references show
as unloaded. Use `--assets files.json` for base64 images, rendered PDF underlays,
SHX and TrueType files.

## Plot SVG sheets without Node

Use the layout SVGs produced by tsdraft, in page order. A model-space
picture has no paper setup. The [plotter](plot.blood) uses the layout
name, paper size and orientation recorded in each SVG. It builds the
page tree, bookmarks, layer groups and standard font dictionaries in Blood.

```sh
blood/dist/tsdraft pdf first.svg second.svg > set.pdf
blood/dist/tsdraft pdf --compress --title "Permit set" first.svg second.svg > small.pdf
```

For a single picture on stdin use `pdf -`. The command accepts up to 4,096
sheets, 64 MiB of input in total and 256 MiB of PDF output. It reads tsdraft's
SVG dialect, including its images, links, gradients and layer groups. Use
`--fonts files.json` for a map of font names to base64 TrueType files.

## Updating Blood

The [upstream sources](../.repos/blood/) are a squashed Git subtree. A regular
clone includes the [agent skill](../.repos/blood/skills/blood/SKILL.md),
[apps](../.repos/blood/apps/README.md), standard library and compiler.

To upgrade, set `version` to the new release number without the `v` and run
these commands from the repository root with a clean working tree.

```sh
git subtree pull --prefix=.repos/blood https://github.com/anomalyco/blood.git "v$version" --squash
cd blood
blood toolchain install "$version"
blood toolchain use "$version"
```

Change the version in the [Archives workflow](../.github/workflows/archives.yml) too, repeat the
checks above and commit the updated pin with the subtree update.
