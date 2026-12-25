# tsdraft in Blood

Use [the standalone command](#standalone-command) to turn a saved drawing,
DXF or DWG into a set of pictures without starting Node. Use the [Blood
SDK](#author-a-drawing-in-blood) to build, inspect or edit a drawing in code.
The [local npm builds](#install-a-local-npm-build) keep the `tsdraft` import
and the CLI for existing TypeScript projects. They run supported operations in
Blood and keep the TypeScript implementations available for other inputs.

Blood is early pre-alpha. Its ownership checker has [known
gaps](../.repos/blood/.github/SECURITY.md#what-blood-does-and-doesnt-protect), so
a memory error in the native library or command is possible. Don't use this fork in
production or on files you don't trust. An ordinary `pnpm build` builds the reference
implementation. The commands below do not publish a package.

## Build and verify

Install [Blood](../.repos/blood/README.md#get-started), Clang and LLD
(`wasm-ld`). The [manifest](package.blood) pins the Blood version. We tested
Clang and LLD 20 and 23. Clang 18 rejects the `getelementptr nuw` instructions
Blood writes for Wasm. The development tests use experimental `node:ffi` on
64-bit Linux with Node 26. The standalone command and npm users do not need
that flag. Run from the repository root.

```sh
pnpm install --frozen-lockfile
blood/verify.sh
pnpm verify
pnpm build
node blood/check-package.mjs
```

[verify.sh](verify.sh) runs the Blood tests on the VM and native engine, checks
and lints the package, builds both libraries and the command and runs the comparison tests.
[verify.mjs](verify.mjs) can run one stage, or a share of the comparisons on each of several
machines, as CI does. On Ubuntu, [install-toolchain.sh](install-toolchain.sh) installs the
same Blood and LLVM as CI.

```sh
node blood/verify.mjs unit
node blood/verify.mjs build --only wasm
node blood/verify.mjs checks --shard 1/6
```

Use [build.sh](build.sh) alone to rebuild. All generated files go in `blood/dist/`.
The build names `tsdraft.compress_page` as its entry point. Blood includes all
exports listed in the manifest. The header in `dist/tsdraft.h` describes the
native ABI.

To run the upstream library tests with the public imports redirected to
Wasm, use the following command. Prefix it with `TSDRAFT_BACKEND=native`
for native. Direct internal imports keep using the reference implementation.

```sh
node --import ./blood/reference-tests.mjs --test --test-reporter=./scripts/test-reporter.ts test/*.test.ts
```

### Fallbacks to TypeScript

Lint, DXF, DWG, PDF and SVG belong to Blood, but some inputs still go to the
TypeScript version. [fallbacks.txt](fallbacks.txt) lists them, one line for each
public call and the function in `src/` it reaches. CI runs the library tests on
Wasm through [fallbacks.mjs](fallbacks.mjs), prints the list and fails if a line
is missing from the file. Builders, small calls and the helpers that pack a
drawing run in TypeScript on purpose, so they are not listed.

When a fallback is gone, CI prints the command that drops its line. It
downloads the result from that run, so it needs no local build:

```sh
node blood/fallbacks.mjs lower <run id>
```

### Blood inside a TypeScript read or edit

TypeScript reads a DWG and edits both formats, and Blood does the slow parts.
[src/engine.ts](../src/engine.ts) lists those parts. The reader and the editors
ask for each one in a line of their own and do it themselves where there is no
engine, so `src/` stays close to upstream's. [edit-dwg.mjs](edit-dwg.mjs) and
[edit-dxf.mjs](edit-dxf.mjs) set the parts for the length of one call.

Blood decodes a whole record, so it needs the schemas' conditions, counts and
defaults as data. Upstream writes them as functions.
[generate-dwg-rules.mjs](generate-dwg-rules.mjs) works out what each function
does by calling it, and lists the results in [dwg-rules.mjs](dwg-rules.mjs).
After a change to the schemas in `src/read/dwg`, run these from `blood/`:

```sh
node generate-dwg-rules.mjs
node generate-import-dwg.mjs
node legacy-dwg-plans.mjs
```

The first one stops at a function that does something new. Add a rule for it
there and in [object-read-fields.blood](object-read-fields.blood). Read the new
rules in the diff too. The script tries the numbers written in a function, but
can't see one held in a named constant.

To count here instead, build Wasm and run `pnpm build:lib`, then run
`node blood/fallbacks.mjs`, followed by `node blood/fallbacks.mjs lower`.

### Speed limits

CI times our package and a published `tsdraft`, now 0.9.3, on the permit set, taking
turns in one process, and divides each time of ours by the one beside it. A job
fails when the median of 15 rounds is over its limit in
[speed-limits.json](speed-limits.json), and again in a new process. Only the
ratio counts, so the machine's own speed matters little.

Limits come from CI runs, never from a sandbox or a laptop, because some machines
favor one side. Each is 1.3 times the highest ratio in two or three runs of the
same code. Such runs have differed by 12%, so less room would fail at random. A
limit catches a job that gets clearly slower, such as the builder going back
through Blood, and not a few percent. For those, time both versions in turn on
one machine. `editDXF`, `lintEdit`, `checkDrawingRead` and `checkEditedCopy` are
measured but have no limit yet.

A change that makes a job faster should lower its limit in the same PR, or the
gain can be lost without anyone noticing. Once CI has run twice on that code, on
the PR or on `blood`, give it those runs:

```sh
node blood/speed.mjs limits <run id> <run id>
```

It sets every limit, up or down, and prints the ratios behind each. Put any that
go up in the PR, with the reason. To give another job a limit, add its name to
[speed-limits.json](speed-limits.json) with any number, and run this.

The installed command is timed too, with a new process each time: `render` and
`render --pdf --dxf` of the permit set on Wasm, median of 5. The first has no PNG
renderer, which takes most of a render and would hide the rest. These limits
are never over 1, whatever the CI runs gave: the command must not be slower than
the published one. They catch a clear slowdown, not a small one: loading the whole
library in each process again adds 7 to 19%, and would pass. Where the optional
`@resvg/resvg-js` doesn't load, the script says that it skips the second.

Each run of a job gets a newly built drawing. "Four jobs" builds one drawing
for the lint, PDF and DWG, so work shared between them shows there.

Both packages draw today's [plan set](../examples/plan-set/), so the published one
must know every call the set makes. When a PR has the set use a newer call, the
speed job stops with an error from the published package. A newer option can
instead be ignored there, which shows as a sudden jump in the ratios. Either way,
in that PR:

1. Point `tsdraft-published` in [package.json](../package.json) at the first
   release with the call and run `pnpm install`. pnpm refuses one less than a day
   old unless [pnpm-workspace.yaml](../pnpm-workspace.yaml) lists it. If no release
   has the call yet, leave it out of the plan set until one does.
2. Compare the new ratios with the last run on `blood`. They move if tsdraft's own
   speed changed between the two releases. If they did, set the limits again as
   above, and give the old and new ratios in the PR.

To measure here, run `blood/build.sh`, `pnpm build` and `node blood/speed.mjs`.
It takes about six minutes and needs a machine that is otherwise idle.
[speed.mjs](speed.mjs) prepares the packages and
[speed-run.mjs](speed-run.mjs) times them.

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
dist/tsdraft-blood shape dist/plate.json
dist/tsdraft-blood check dist/plate.json
dist/tsdraft-blood lint dist/plate.json
dist/tsdraft-blood write dist/plate.json > dist/plate.dxf
dist/tsdraft-blood svg dist/plate.json > dist/plate.svg
dist/tsdraft-blood plot --compress dist/plate.json > dist/plate.pdf
dist/author catalog | dist/tsdraft-blood shape -
```

`shape` checks the fields and types of R12 and R2018 drawing JSON. It skips
drawing rules such as whether a layer exists or a dimension fits. The builder
takes resolved styles and view references. `check` applies the drawing rules.
`lint` prints the diagnostics as JSON and exits with status 1 for an error.
The [standalone R2018 writer](cad-dxf.blood) checks the same rules before
emitting DXF. Unsupported rules and entities stop the command before output.
Full semantic checks currently accept up to 16 MiB of drawing JSON. After a
change to drawing types or validation, refresh the corresponding tables with
`node generate-builder.mjs`, `node generate-model.mjs` and
`node generate-rules.mjs` from `blood/`.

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
cli=blood/dist/tsdraft-blood
author=blood/dist/author
"$author" permit > blood/dist/permit.json
"$author" permit-xrefs > blood/dist/refs.json
"$cli" render blood/dist/permit.json --xrefs blood/dist/refs.json \
  --out blood/dist/sheets --pdf --compress \
  --dxf blood/dist/permit.dxf --dwg blood/dist/permit.dwg > blood/dist/report.json
"$cli" docs text-sizes blood/dist/report.json
"$cli" render blood/dist/permit.dwg --out blood/dist/reopened --brief
"$cli" read-dwg --geometry blood/dist/permit.dwg > blood/dist/read.json
"$cli" inspect-read blood/dist/read.json > blood/dist/annotations.json
"$cli" shows blood/dist/permit.dwg --near 10,20 --within 4
```

`render` uses `out` beside the input by default. It returns a schema-3 JSON
report with diagnostics, extents, layer and sheet summaries and absolute output
paths. `--brief` returns a shorter report. The normal output is a model SVG
and an SVG per layout. `--pdf` adds one PDF per layout and the combined set.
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
Install resvg beside the command for sheet and workbook PNGs.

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
without changing the authored model or CAD exports. By default it opens
only the files on the command line.

Pass `--project-dir DIR` to `render` or `dev` to look up local media on a
POSIX filesystem. Keep the drawing inside this directory. For example,

```sh
"$cli" render plans/permit.json --project-dir . --pdf --out out
"$cli" dev plans/survey.dwg --project-dir . --port 0
```

Images, PDF page sizes, prerendered `file.pdf.page1.png` pages and SHX shapes
are resolved relative to each drawing. Add `--project-xrefs` to discover
DXF and DWG attachments under that directory. Paths in a drawing cannot
select files outside the project. An explicit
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
its parent drawing. A path that ends in neither `.dwg` nor `.dxf` is looked
for with `.dwg` added first. Each reference left out has a warning that says
why. Discovery skips symlinks, cycles and nested overlays.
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
publishing the copy. Install resvg for those checks. A refused copy leaves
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

### Optional PNGs

Run `blood/install-resvg.sh` to download the pinned resvg 0.51.0 executable
and verify its SHA-256 digest. Keep `resvg` and `fonts/` beside `tsdraft-blood`.
Run `blood/verify.sh` after installation to include the raster comparisons.

```sh
"$cli" render shop.dwg --pngs 2 --width 1200 --brief
```

By default the command writes no PNGs. `--pngs N` requests up to N. Nonempty
layouts come first, followed by the model, then blank layouts. A cropped render
has one candidate. Width defaults to 1600 pixels and can shrink to fit the image
limits. The full report includes dimensions and sheet coverage. A failed raster
step leaves its SVG available and records the cause.

The command checks all requested files and keeps up to 512 MiB of generated
content before writing. Each destination is replaced atomically. A filesystem
failure during the final writes can leave a partially updated directory.
Keep the three Markdown books from `blood/dist` beside the executable to
use `docs`. The builder book is generated by `pnpm build:lib`.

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

Run `blood/dist/tsdraft-blood mcp` over stdio with the drawing project as its
working directory. Keep `dist/skills/draw` next to the executable for the draw
skill and its reference documents. The following are example arguments to the
`render` and `shows` tools, respectively.

```json
{ "file": "permit.json", "xrefs": "refs.json", "pdf": true, "compress": true }
```

```json
{ "file": "shop.dwg", "near": [4, 3], "within": 2 }
```

`render` returns the JSON brief as text. It writes the same previews into
`out` beside the drawing and requires a new name for an explicit DXF or DWG
export. A saved geometry read needs `"input": "read"`. For an edit preview,
give `"edit": "revision.json"` with the original drawing. `shows` accepts the
same filters as the standalone query command. Its `xrefs` is a map from
reference names to CAD paths. `render` accepts the same map for CAD input,
or a JSON filename. With resvg installed, `render` attaches up to two PNGs by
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
blood/dist/tsdraft-blood mcp --module plan.ts --edit-module revision.mjs --check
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

Start the server with `tsdraft-blood mcp --reader ./my-reader` to read DWG
files and DWG references with that package. The server resolves the package
once, relative to its working directory. Both `shows` and `render` use it
automatically. A client can include `"reader": "./my-reader"` to require
the exact registration. Other names or spellings fail. Clients cannot
register a package. DWG edits also need a trusted edit module, a paired
editor and a new output path.

### Run trusted client programs with MCP

**Only start `tsdraft-blood mcp --execute` for fully trusted clients.**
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

Feedback is off by default. Run `tsdraft-blood feedback mode` to check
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
cli=./blood/dist/tsdraft-blood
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
Regenerate the palette and text tables with `node blood/generate-tables.mjs`
after changing the TypeScript metrics or colors.

## Draw and plot R2018 models without Node

The [scene renderer](scene.blood) draws model space by default. Use
`--layout` to render one paper sheet. The [plot command](command.blood)
plots all layouts in drawing order or the named layouts in argument order.
It shares a drawing plan, external references and viewport bounds, passing each
sheet directly to a single PDF writer. It checks the drawing before rendering
and writes nothing to stdout if even the last page fails.

```sh
cli=blood/dist/tsdraft-blood
"$cli" svg --layout A1 --xrefs refs.json drawing.json > first.svg
"$cli" plot --xrefs refs.json --title "Permit set" --compress drawing.json > set.pdf
"$cli" plot --layout A2 --layout A1 drawing.json > selected.pdf
```

An xref file is a JSON object keyed by reference name or source path.
Each value is a drawing, or an object with `drawing` and its own `xrefs`.
The command never opens paths supplied inside the drawing. Use `-` for the
drawing or for the xref file when piping in data. Missing references show
as unloaded. Use `--assets files.json` for base64 images, rendered PDF underlays,
SHX and TrueType files. Check
the [scene comparisons](check-scene.mjs) for tested examples. Run
`node blood/generate-scene.mjs` to refresh scene tables.

Run `node blood/bench-command.mjs` after a release build to time each command
from a new process, including file reads, validation and output. It verifies
the DXF and both the compressed and uncompressed permit PDFs.

## Plot SVG sheets without Node

Use the layout SVGs produced by tsdraft, in page order. A model-space
picture has no paper setup. The [plotter](plot.blood) uses the layout
name, paper size and orientation recorded in each SVG. It builds the
page tree, bookmarks, layer groups and standard font dictionaries in Blood.

```sh
blood/dist/tsdraft-blood pdf first.svg second.svg > set.pdf
blood/dist/tsdraft-blood pdf --compress --title "Permit set" first.svg second.svg > small.pdf
```

For a single picture on stdin use `pdf -`. The command accepts up to 4,096
sheets, 64 MiB of input in total and 256 MiB of PDF output. It reads tsdraft's
SVG dialect, including its images, links, gradients and layer groups. Use
`--fonts files.json` for a map of font names to base64 TrueType files.
[Plot comparisons](check-plot.mjs) cover the permit set, paper sizes, Unicode
labels and compressed streams. Blood's zlib encoder can differ from Node's.

## Install a local npm build

Run `pnpm build` and `blood/verify.sh` first. Then choose an archive.

```sh
node blood/check-package.mjs
node blood/check-package.mjs --native
node blood/check-addon.mjs
```

[check-package.mjs](check-package.mjs) packs a private prerelease, installs it
offline in a temporary directory, runs API and CLI examples, checks the types
and browser entry point and traces calls to the selected engine. Use
`node blood/pack.mjs` or `node blood/pack.mjs --native` to pack only.

- `tsdraft-0.9.3-blood.tgz` uses Wasm in Node, or the addon from the package for
  its platform when that is installed. See [native packages](#native-packages).
- `tsdraft-0.9.3-blood.native.tgz` includes Wasm, a Node-API addon and
  the standalone `tsdraft-blood` command for the builder's Linux architecture.
  The [build](build-addon.mjs) supports
  x64 and arm64 and needs a C compiler and Node headers. Set `NODE_INCLUDE_DIR`
  to the directory containing `node_api.h` if the build cannot find it.
  We tested the Linux x64 archive on Node 22, 24 and 26. The addon can depend on
  the builder's glibc version. There is no consumer install script.

Install one archive with `npm install /path/to/blood/dist/tsdraft-0.9.3-blood.native.tgz`.
The package name remains `tsdraft`. Node tries the addon included in a native
archive first and uses Wasm if the platform or runtime cannot load it.
`TSDRAFT_BACKEND=wasm` selects Wasm. `TSDRAFT_BACKEND=native` on a native
archive requires the addon. Browser imports keep the regular library by
default. Use the [Wasm entry point](#plot-a-saved-drawing-from-npm) to load
the compiled engine explicitly. Both archives include the required
[third-party notices](THIRD-PARTY-NOTICES.txt). Retain them when redistributing
binaries.

`import "tsdraft"` loads the TypeScript library alone. The engine is one CommonJS file,
`tsdraft-engine.cjs`, which [first-use.mjs](first-use.mjs) loads at the first call that Blood is
quicker at. It then loads the addon or `tsdraft.wasm`.

A script that esbuild or another bundler makes one file of leaves both behind. TypeScript then does
all the work, with the same answers. To have the engine in an ES module bundle, copy
`tsdraft-engine.cjs` and `tsdraft.wasm` from `node_modules/tsdraft/blood` beside it. Only a missing
file is passed over: a damaged one is an error, and so is a missing one when `TSDRAFT_BACKEND` is set.
[check-bundles.mjs](check-bundles.mjs) checks each public call that Blood takes in such bundles.

The native archive installs two commands. Use `tsdraft` to execute TypeScript
projects and `tsdraft-blood` on a compatible Linux host to work with saved
drawings or CAD files without Node. For example, run these after installation.

```sh
./node_modules/.bin/tsdraft-blood docs d.line
./node_modules/.bin/tsdraft-blood render plan.json --pdf --compress
./node_modules/.bin/tsdraft-blood dev plan.dwg --port 0
```

The executable finds its preview page, font, docs and MCP skill relative to
itself. The optional `resvg` rasterizer is separate. Keep the executable with
its files if you move it. The Wasm fallback covers the JS interface and the
`tsdraft` command. The standalone executable requires a matching CPU and libc.

### Native packages

Three small packages hold only the addon: `@tsdraft/linux-x64`,
`@tsdraft/linux-arm64` and `@tsdraft/darwin-arm64`. `tsdraft` lists them as
optional dependencies and npm installs the one that fits the machine. There is no
install script and nothing to download later. Nothing is published yet.

| Package                 | Oldest system | CPU               |
| ----------------------- | ------------- | ----------------- |
| `@tsdraft/linux-x64`    | glibc 2.28    | Any x86-64        |
| `@tsdraft/linux-arm64`  | glibc 2.28    | Any 64-bit Arm    |
| `@tsdraft/darwin-arm64` | macOS 11      | Any Apple silicon |

glibc 2.28 is also the oldest that Node's own builds run on. Wasm takes over, with no
message, on an older glibc, on Alpine, on any other platform, with `--no-addons`,
under Node's permission model, and when the package is missing or of another version
than `tsdraft`. `TSDRAFT_BACKEND=native` turns that into an error.

```sh
node blood/build-addon.mjs --portable
node blood/pack.mjs --platform
node blood/check-package.mjs --platform
node blood/check-install.mjs
```

`--portable` builds for every CPU of the architecture. On Linux it links in a
container with an old glibc, so it needs Docker. Without it, the addon needs the
builder's glibc. [check-install.mjs](check-install.mjs) serves the packages from a
registry on this machine, and checks what npm picks and each case above. CI builds
and tests all three, on macOS 15 and 26, and on Ubuntu for both kinds of CPU. There
the library's tests make each call to both the addon and Wasm, and the bytes must match.

Before a release, all four "Install and compare" jobs must have passed on its commit.
An update to a new Blood reaches `blood` before the Mac ones have run.

On Arm, Node's own `Math.sin`, `Math.atan2` and a few others round some last digits
another way than on x64. Blood always gives the digits of x64, on the addon and on Wasm.
So a file it writes on a Mac can differ in a last digit from one TypeScript writes there.

## Try the engine

Run the following from `blood/` with `node --input-type=module`, or save it
as an ES module in that directory.

```js
import { readFileSync, writeFileSync } from "node:fs";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { wasmEngine } from "./wasm.mjs";

const draft = await wasmEngine(readFileSync("./dist/tsdraft.wasm"));
const dwg = draft.toDWG(permit);
const read = await draft.readDWG(dwg);
console.log(read.version, dwg.length);
writeFileSync("./dist/permit.pdf", draft.toPDF(permit, { xrefs, deflate: draft.deflatePDF }));
```

For native use, import `nativeEngine` from [native.mjs](native.mjs) and set
`const draft = nativeEngine()`. Reuse an instance between calls. The
[Wasm adapter](wasm.mjs) accepts bytes, imports no Node modules and requires
no host functions. This checkout uses TypeScript source imports, so a browser
application needs a bundler that handles them. The comparison tests run in Node.

`deflatePDF` is an opt-in synchronous zlib encoder on engine instances.
It defaults to level 5. For a custom level use `deflate: bytes => draft.deflatePDF(bytes, 3)`.
Leaving out `deflate` keeps the original plain streams. A custom callback,
including Node's `deflateSync`, retains control over the compressed bytes.
`draft.svgToPDF` plots the [entire document](document.blood) in one call, and
gives the bytes or the error of `src/pdf.ts` for any picture. A `deflate` or
`missing` of the caller runs after that call, on the objects Blood hands back.
TypeScript plots a set of more than 256 MiB, before compression, of SVG and
fonts, page content, decoded photos or finished file, so Blood's copies stay
within Wasm's memory. It also plots with a font map that has getters or is a
proxy, since it asks only for the fonts the sheets name. Only Node can tell a
proxy from a plain map, so in a browser a proxy is asked for every font it lists.
`draft.toPDF` draws and plots in one call as well. A drawing that JSON can't
carry, or that has an error, is drawn by TypeScript's `toSVG` and plotted from
those pictures.

## Plot a saved drawing from npm

The engine accepts source JSON strings directly. `dxfJSON`, `svgJSON` and
`plotJSON` check the model and produce the complete output in Blood when
supported. A declined operation uses the usual npm renderer and diagnostics.
These methods keep live object getters and callbacks out of serialization.
They are on the native and Wasm instances. The package root keeps its original API.

```js
import { readFileSync, writeFileSync } from "node:fs";
import { wasmEngine } from "tsdraft/wasm";

const bytes = readFileSync(new URL(import.meta.resolve("tsdraft/tsdraft.wasm")));
const engine = await wasmEngine(bytes);
const doc = readFileSync("drawing.json", "utf8");
const xrefs = readFileSync("refs.json", "utf8");
writeFileSync("drawing.dxf", engine.dxfJSON(doc));
writeFileSync("drawing.svg", engine.svgJSON(doc, { xrefs }));
writeFileSync("sheets.pdf", engine.plotJSON(doc, { xrefs, compress: true }));
```

Run `node blood/bench-json.mjs` with the release binaries. The benchmark checks
that the whole drawing ran in Blood, verifies the output of each iteration and
includes decoding, reference loading from strings and validation. It excludes
disk access and engine startup.

## What runs in Blood

- **Authoring and checks** include the [typed builder](builder.blood), [model
  validation](model.blood), [lint](lint.blood), [standards](standard.blood),
  intent, [text inspection](inspect.blood) and [dimension inspection](inspect-dimensions.blood).
  The npm library builds drawings and edits in TypeScript. A permit set takes
  about 16,000 small calls, and preparing each one for Blood costs more than
  the work it does. [Who answers each public call](owners.md) lists the rest.
- **DWG** includes [AC1032 output](dwg.blood), [container and object
  reads](import-dwg.blood), [older formats](legacy-dwg.blood), compression,
  handle maps, checksums and supported edits. The format-specific test
  fixtures and readers follow the [clean-room rules](../docs/agents/reading.md#clean-room-rules-for-dwg).
- **DXF** includes the [ASCII reader](import-dxf.blood), [R12 writer](dxf-r12.blood),
  [R2018 document writer](cad-dxf.blood) and [record edits](rewrite-dxf.blood).
  Editing covers validation, preview, rewriting and checks on the result.
- **Pictures and plots** share a [scene](scene.blood) across layouts. It
  handles block placement, clipping, hatches, dimensions, labels, tables
  and embedded images. The [plotter](plot.blood) builds vector pages,
  embeds fonts, manages layer order and assembles the PDF in Blood.
  JS can still provide a custom deflater or a callback for missing glyphs.
- **The standalone command** has its own helpers for arguments, reports,
  image sizing, layout names, docs and MCP routing. The npm command uses the
  TypeScript ones, which are quicker at such small jobs.
  Its worker uses [one render per set](drawing-pictures.blood) when a
  program uses the installed library. Projects providing a different library
  keep that library's behavior.

The byte interfaces use disjoint input and output buffers. A zero return
declines the request. For variable-sized messages with size negotiation, a
four-byte reply gives the needed capacity in little-endian order. The adapters
copy results out of scratch storage before reuse. [Integration checks](check-engine.mjs)
exercise native and Wasm calls directly. The [installed package check](check-package.mjs)
also checks which operations reached Blood so a fallback cannot silently
pass as a tested port.

## Plot benchmark

The benchmark entry points separate a fresh process from an in-memory call.
Run on an idle machine from the repository root after `blood/verify.sh`.

```sh
node blood/bench-command.mjs
node blood/bench-render.mjs
node --experimental-ffi blood/bench-json.mjs
node --experimental-ffi blood/bench-plot.mjs --blood-deflate
node --experimental-ffi blood/bench-dwg.mjs
```

To compare two releases, give `bench-render.mjs` the path of the earlier
executable. Each sample starts a process, loads the drawing and border, and
writes 16 SVGs and 16 PDFs. The script alternates process order and checks
every file against TypeScript after timing. Both writers use the same
compressor. Set `ROUNDS` to change the sample count.

One reference run used Linux, Node 26.15.1 and Blood 0.0.19 on a default
Boat VM with an AMD EPYC 9355P. The model has 12,154 entities and 15 layouts.
These are medians of 15 runs in milliseconds. In-memory tests warm up each
engine three times. Their clocks exclude process startup and file I/O.

| Work performed                                                 | TypeScript | Native |  Wasm |
| -------------------------------------------------------------- | ---------: | -----: | ----: |
| Compressed PDF from saved JSON and border, in memory           |      655.6 |   58.7 |  90.4 |
| Compressed PDF from live JS drawing, Node deflate throughout   |      581.0 |  143.8 | 148.0 |
| Compressed PDF from live JS drawing, each engine's deflate     |      581.0 |  121.0 | 135.5 |
| Compressed PDF from existing SVG sheets, each engine's deflate |      285.1 |   23.9 |  48.1 |
| R2018 DWG from saved JSON, in memory                           |      980.8 |  120.3 | 160.2 |

The standalone command took 71.6 ms to plot the saved files, including
startup, loading, checks, compression and writing the PDF through a pipe.
The [Blood authoring example](examples/author/main.blood) took 87.5 ms in a
fresh process to construct the model and border, validate and plot them.
Neither command wrote individual SVGs or separate PDFs for each sheet.

The DWG matched all 701,605 bytes. The plain PDFs matched all 1,540,680
bytes. Default Node deflate produced a 383,110-byte PDF and Blood level 5
produced 378,142 bytes. The checks inflate and compare each stream and then
compare the entire document using the same compressed payloads. Absolute
times vary with the machine, drawing and system load.

## DWG compression benchmark

Run `node --experimental-ffi bench-compression.mjs` from this directory.

The [Blood compressor](lz77.blood) implements the default data-page parser in
[tsdraft](../src/write/dwg/lz77.ts) for AC1018+ streams (ODA section 4.7).
It keeps the same match search, costs and tie breaking. It compares eight bytes
at a time, stores offsets in 16 bits and writes the stream directly while walking
the chosen matches backwards. The published TypeScript API is unchanged.

`tsdraft_compress_page` takes two disjoint slices, input and output. For an
input of 4 to 29,696 bytes, 29,817 bytes of output space suffice for an
all-literal stream. The return value is the number of bytes written, or zero
for an invalid length or insufficient space. The compressor handles data
pages only. The container has its own system-map compressor. Edits use
a separate greedy parse. Custom match search settings use TypeScript.

The [synthetic checks](check-compression.mjs) compare output bytes against
TypeScript and round-trip the streams through tsdraft's decoder. The
[benchmark](bench-compression.mjs) also checks every data page and complete
DWG against the default writer for three example drawings.

Each timing is the median of 15 runs after three warmups, rotating the order
of the implementations. Page time covers all captured data pages for a
drawing. Export time covers the full in-memory writer, including validation
and assembly. Both include the cost of calling Blood and copying buffers.
Drawing construction, module loading, disk I/O and comparison checks are
outside the timers. Run on an idle machine.

### Initial compressor results

At commit `771861d` on an AMD Ryzen AI 7 PRO 360 running Linux, Node 26.15.1 and Blood 0.0.19,
all three implementations wrote identical bytes. Times below are milliseconds.
The Wasm numbers use Node's WebAssembly runtime.

| Drawing             | Data pages | DWG bytes | TS pages | Native pages | Wasm pages | TS export | Native export | Wasm export |
| ------------------- | ---------: | --------: | -------: | -----------: | ---------: | --------: | ------------: | ----------: |
| Site plan           |          8 |    19,404 |     5.86 |         2.20 |       2.41 |     15.71 |         12.84 |       13.30 |
| Outdoor kitchen     |         15 |   113,976 |    37.25 |        14.58 |      16.34 |     76.78 |         54.65 |       55.03 |
| 15-sheet permit set |         63 |   701,605 |   304.25 |       111.30 |     121.41 |    601.40 |        409.45 |      438.23 |

On the permit set the native implementation compressed data pages 2.73 times
as fast, reducing full export time by 32%. Wasm compressed them 2.51 times
as fast and reduced full export time by 27%. These measurements compare the
specific implementations above, including their different memory layouts.

## Remaining work

The native SDK and standalone commands can run without a JavaScript runtime.
The npm package remains a hybrid. It keeps the TypeScript reference for
unsupported drawing and edit cases and for operations involving live JS
objects that cannot be represented faithfully by the byte interface.
The npm development server, project loader, permissions, rasterizer,
program execution and the npm MCP transport still use Node. A successful public API
test alone does not establish complete native coverage. Use the direct
comparisons above when extending the port.

## Updating Blood

The [upstream sources](../.repos/blood/) are a squashed Git subtree. A regular
clone includes the [agent skill](../.repos/blood/skills/blood/SKILL.md),
[apps](../.repos/blood/apps/README.md), standard library and compiler.

After every push to `blood`, and every six hours,
[update-blood.yml](../.github/workflows/update-blood.yml) looks for a newer
release. It checks the release's signature and checksum, puts the
update on a branch, runs CI on it and moves `blood` to that exact commit if
everything passes. The Mac jobs are left out, because GitHub sometimes has no Mac
free. The workflow then starts a full run on `blood`, which includes them.

If something fails, the run fails and its summary lists what broke. The next run
tries that release once more, in case a test was flaky. If it fails again, the
workflow opens one PR with the list and leaves that release alone. A newer
release replaces it. The update stays on its branch, `update/blood-<version>`,
where the last commit says `Try: 2` once both tries are used. A run that can't
fetch or apply the release has tested nothing, so it doesn't count. Nor does one
that passes after `blood` has changed: GitHub refuses the move, and the run that
the change started tries again on the new `blood`. If the second
try is cut short before it opens a PR, later runs fail until someone tries again
by hand or opens one.

To finish an update that failed, push the fixes to its branch and merge its PR.
No run replaces or deletes that branch once someone else's commit is on it. A run
by hand on another branch, say `mine`, updates that branch and uses
`update/mine/blood-<version>`.

To try again from the start, run the workflow by hand with "Try again" ticked:

```sh
gh workflow run update-blood.yml --repo sc-frederick/tsdraft-blood -f again=true
```

It skips a release that already has a PR here, open or closed, from a branch
ending in `blood-<version>`, so an update made by hand is left alone.

The version is in [package.blood](package.blood), its checksum is in
[toolchain.sha256](toolchain.sha256), and the sources are the subtree. To change
all three by hand, run this on a clean branch. It runs nothing from the release:

```sh
blood/update-toolchain.sh 0.0.22
```

Nothing needs installing after an update. The first `blood` command in a checkout
that has it downloads the pinned compiler beside the ones you have. Checkouts on
an older version keep using theirs. To download it ahead of time, run
`blood toolchain install 0.0.22`.
