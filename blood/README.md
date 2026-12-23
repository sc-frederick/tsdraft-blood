# tsdraft in Blood

The fork has a standalone Blood command and a hybrid engine for applications
that use tsdraft's JavaScript API. The command works without Node. The engine
uses Blood through Wasm or a native library, with TypeScript handling the
features that have yet to move. The ordinary repository build still runs the
reference implementation. Nothing in the following steps publishes a package.

## Build and verify

Install [Blood](../.repos/blood/README.md#get-started), Clang and LLD
(`wasm-ld`). We verified Clang and LLD 20 and 23. Clang 18 rejects the
`getelementptr nuw` instructions Blood writes for Wasm. The [manifest](package.blood) pins Blood 0.0.19. The native
adapter uses experimental `node:ffi` on 64-bit Linux with Node 26. Run from
the repository root.

```sh
pnpm install --frozen-lockfile
blood/verify.sh
pnpm verify
pnpm build
node blood/check-package.mjs
```

[verify.sh](verify.sh) runs the Blood tests on the VM and native engine, checks
and lints the package, builds both libraries and the command and runs the comparison tests.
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
Full semantic checks currently accept up to 4 MiB of drawing JSON. After a
change to drawing types or validation, refresh the corresponding tables with
`node generate-builder.mjs`, `node generate-model.mjs` and
`node generate-rules.mjs` from `blood/`.

## Standalone command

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
Use the JavaScript reader for other DXF variants.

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
as unloaded. The supported subset includes blocks, clipped viewports, text,
dimensions, tables and hatches. It omits some custom leader configurations,
dimension text placements, complex linetypes and external image data. Check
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
sheets, 64 MiB of input in total and 256 MiB of PDF output. It rejects
unsupported SVG features, including raster images, transparency groups,
links and gradients. The npm plotter handles these and user-supplied font
files. The [comparison](check-plot.mjs) verifies all 15 permit sheets, every
paper size, mixed Unicode labels and layers, and the contents of compressed
streams. Compression uses Blood's zlib encoder and may differ from Node's.

## Install a local npm build

[check-package.mjs](check-package.mjs) packs a private prerelease into
`blood/dist/`, installs it offline in a temporary directory and checks its
API, CLI, declarations and Wasm calls. Run `node blood/pack.mjs` after
both builds to just create the archive. Install that archive in a consumer
with `npm install /path/to/tsdraft-0.9.1-blood.tgz`. The package name stays
`tsdraft`. Node imports and the original Node CLI load Wasm automatically.
Browser imports keep the regular library by default. Applications can load
the exported `tsdraft/tsdraft.wasm` asset and pass its bytes to `wasmEngine`
from `tsdraft/wasm`. The native shared library is separate. Keep the
[third-party notice](THIRD-PARTY-NOTICES.txt) with redistributions of the
compiled code. Both builds include it.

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
For standard vector sheets, `draft.svgToPDF` with plain streams or
`deflate: draft.deflatePDF` can plot the [entire document](document.blood)
in one call. Fonts, missing-character callbacks and unsupported features
use the general page writer.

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

- **DWG writes** use [field encoding](fields.blood), [object framing](objects.blood),
  [metadata sections](sections.blood),
  [page compression](lz77.blood) and [container assembly](container.blood)
  for standard AC1032 output. TypeScript builds the database and supplies field values.
- **DWG reads** use a [container reader](read-container.blood) that validates maps,
  decodes section pages and checks their checksums. It supports up to 128 MiB of input
  and output through the adapter. Unsupported files use [page decoding](decode.blood) for standard full pages
  and [handle maps and frame indexing](object-read.blood) for supported files.
  [Schema decoding](object-read-fields.blood) reads registered field layouts.
  TypeScript still parses geometry and diagnoses damaged or nonstandard input.
- **DXF** uses the [R12 writer](dxf-r12.blood) and a batched [R2018 writer](dxf-r2018.blood)
  for common entities, including inserts, paragraphs and hatches. The npm object adapter uses TypeScript for R2018 document structure and some records.
  The [native JSON writer](cad-dxf.blood) also builds the document structure,
  handles, dimensions, tables, viewports, block leaders and annotations. The [reader](dxf-read.blood) scans groups before
  TypeScript interprets entities.
- **Editing** uses [quick compression](quick.blood) for DWG pages and
  [rebuilds the handle map](sections.blood) in both `editDWG` and `dwgEditor`.
  Unchanged sections retain their original stored pages. [DXF rewriting](edit-dxf.blood)
  applies the record plan and updates the header seed for `editDXF` and
  `dxfEditor`. TypeScript checks the edit, resolves targets and prepares
  the changed fields. DXF edits needing over 256 MiB of scratch input use
  the reference writer.
- **Geometry and text** include [polyline bounds and bulges](geometry.blood),
  [ellipses and splines](curves.blood), [text measurements](measure.blood)
  and [MTEXT parsing and formatting](paragraph.blood). [Paragraph layout](paragraph-layout.blood)
  includes line breaks, glyph placement, wrapping and measurement for paragraphs,
  dimensions and table cells. A synchronous drawing call shares repeated layouts.
  Oversize or unsupported input uses the original text implementation.
  Overrides apply to calls on the engine. Internal TypeScript calls can still
  use the original functions. Trigonometric results can differ by a few ulps.
- **SVG and PDF** use [viewport selection](views.blood) and [solid geometry](render.blood).
  Blood plots a [complete vector page](page.blood) from the sheet SVG,
  including transforms, clips, stroke and fill, layer order and standard fonts.
  Only a completed page reserves resources. Embedded fonts, transparency,
  images, links, gradients and other unsupported sheets use the TypeScript
  page writer with Blood [markup scanning](svg-parser.blood), [paths](path.blood)
  and [operators](operators.blood). Blood [assembles PDF objects](pdf.blood).
  The object-based npm renderer still uses TypeScript to traverse the scene.
  The standalone command handles drawing JSON, scene layout and output in Blood.
  The caller supplies the optional deflater. Run `node generate-page.mjs` from
  this directory to refresh the standard PDF font widths and encodings.

The byte functions accept disjoint input and output buffers. A zero return
means failure and the caller must discard the output. The JavaScript adapters
copy results out of scratch storage so later calls cannot overwrite them.
[Integration checks](check-engine.mjs) compare both builds with tsdraft,
including reading DWGs from chunks and rejecting a damaged page trailer.

## Plot benchmark

Run `node bench-plot.mjs` from this directory on an idle machine. It checks
every PDF against TypeScript and reports two medians for the 15-sheet permit
set with xrefs and deflate. The full plot starts from the drawing. The second
starts from reusable SVG pictures and still includes SVG parsing, page
operators, deflate and file assembly. Neither measures disk I/O or process
startup. Pass `--blood-deflate` to also time the built-in zlib encoder
against Node's default. Each compressed stream is inflated and checked
against TypeScript, then the complete PDF is checked with those streams.
File sizes are reported separately because the compressed bytes differ.

The following run used Linux, Node 26.15.1 and Blood 0.0.19 on a default
Boat VM with an AMD EPYC 9355P. [Page checks](check-svg-parser.mjs) also
assert all 15 vector pages completed in Blood on each backend.
Each value is the median in milliseconds of 15 trials after three warmups.
The engines rotated through the first position. All outputs matched the
383,110-byte reference PDF. Load and CPU clock affect the absolute times.

| Starting point                  | TypeScript | Native |  Wasm |
| ------------------------------- | ---------: | -----: | ----: |
| Drawing and external references |      402.6 |  116.5 | 119.1 |
| Prepared SVG sheets             |      182.8 |   46.6 |  48.5 |

Only the second row applies when the application already has up-to-date
pictures of every sheet. For a fresh plot use the first row.

## DWG compression benchmark

Run `node bench-compression.mjs` from this directory.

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

The full builder, lint and standards rules, advanced entities, layouts,
edit planning and inspection still depend on TypeScript. The Node CLI, preview
and MCP server still need a host. Keep using the reference tests and follow
the [clean-room rules](../docs/agents/reading.md#clean-room-rules-for-dwg)
as the DWG database, object fields and legacy readers move over.
Measure complete plots as each additional stage moves into Blood.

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

Repeat the checks above and commit the updated pin with the subtree update.
