# tsdraft in Blood

The [local npm builds](#install-a-local-npm-build) keep the `tsdraft` import
and the CLI for existing TypeScript projects. They run supported operations in
Blood and keep the TypeScript implementations available for other inputs. Use the
[Blood SDK](#author-a-drawing-in-blood) to build, inspect, plot or edit a drawing in
native code, without Node.

Blood is early pre-alpha. Its ownership checker has [known
gaps](../.repos/blood/.github/SECURITY.md#what-blood-does-and-doesnt-protect), so
a memory error in the native library is possible. Don't use this fork in
production or on files you don't trust. An ordinary `pnpm build` builds the reference
implementation. The commands below do not publish a package.

## Build and verify

Install [Blood](../.repos/blood/README.md#get-started), Clang and LLD
(`wasm-ld`). The [manifest](package.blood) pins the Blood version. We tested
Clang and LLD 20 and 23. Clang 18 rejects the `getelementptr nuw` instructions
Blood writes for Wasm. The development tests use experimental `node:ffi` on
64-bit Linux with Node 26. The SDK and npm users do not need
that flag. Run from the repository root.

```sh
pnpm install --frozen-lockfile
blood/verify.sh
pnpm verify
pnpm build
node blood/check-package.mjs
```

[verify.sh](verify.sh) runs the Blood tests on the VM and native engine, checks
and lints the package, builds both libraries and runs the comparison tests.
[verify.mjs](verify.mjs) can run one stage, or a share of the comparisons on each of several
machines, as CI does. On Ubuntu, [install-toolchain.sh](install-toolchain.sh) installs the
same Blood and LLVM as CI.

```sh
node blood/verify.mjs unit
node blood/verify.mjs build --only wasm
node blood/verify.mjs checks --shard 1/4
```

Use [build.sh](build.sh) alone to rebuild. All generated files go in `blood/dist/`.
The build names `tsdraft.compress_page` as its entry point. Blood includes all
exports listed in the manifest. The header in `dist/tsdraft.h` describes the
native ABI.

CI can reuse the native library, Wasm, test programs and portable addons when
their sources, build tools and runner image match. It still packs and tests the
current checkout. Runs on `blood` and tests of a compiler update always rebuild.

Many comparisons ask Blood alone, with no TypeScript to fall back on. They run
[library-check](library-check.blood), a small program that gives one answer for each job:
`read-dwg`, `lint`, `write`, `plot`, `edit-dxf` and so on. `build.sh programs` builds it.
It is for the checks only, and no package has it.

[check-worker.mjs](check-worker.mjs) runs the npm command's own steps on whole files:
renders, edit previews, `shows` and writes, with TypeScript, the native library and Wasm.
It fails if Blood hands back work that the check doesn't list.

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
Use an otherwise idle machine. To repeat one CI job, run `node blood/speed.mjs part draw`
or replace `draw` with `read`, `edit` or `commands`. Each comparison stays on one
runner for all rounds and any retry. CI combines the four results in the `speed`
artifact that `limits` reads.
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
dist/author plate dxf > dist/plate.dxf
dist/author plate svg > dist/plate.svg
dist/author plate pdf > dist/plate.pdf
dist/author catalog > dist/catalog.json
```

The builder takes resolved styles and view references. Before a file is written, the
drawing's fields, types and rules are checked, such as whether a layer exists or a dimension
fits. The [R2018 writer](cad-dxf.blood) refuses a drawing with an unsupported rule or entity.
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

The [R12 drawing model](drawing.blood) supports layers with indexed colors,
lines, plain polylines, circles, arcs and single-line text. `Drawing.from_dxf_r12`
reads the [AC1009 dialect](drawing-read.blood) that tsdraft writes, and
`to_svg` draws its [model space](drawing-svg.blood). Regenerate the palette and text
tables with `node blood/generate-tables.mjs` after changing the TypeScript metrics or colors.
Run `node blood/generate-scene.mjs` to refresh the tables of the [R2018 scene](scene.blood).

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
- `tsdraft-0.9.3-blood.native.tgz` includes Wasm and a Node-API addon for the
  builder's Linux architecture.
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
- **The npm command** does small steps such as arguments, reports and layout names in
  TypeScript, which is quicker at them. Its worker uses [one render per
  set](drawing-pictures.blood) when a program uses the installed library. Projects
  providing a different library keep that library's behavior.

The byte interfaces use disjoint input and output buffers. A zero return
declines the request. For variable-sized messages with size negotiation, a
four-byte reply gives the needed capacity in little-endian order. The adapters
copy results out of scratch storage before reuse. [Integration checks](check-engine.mjs)
exercise native and Wasm calls directly. The [installed package check](check-package.mjs)
also checks which operations reached Blood so a fallback cannot silently
pass as a tested port.

## Plot benchmark

The benchmarks time calls in memory. Run on an idle machine from the repository root after `blood/verify.sh`.

```sh
node --experimental-ffi blood/bench-json.mjs
node --experimental-ffi blood/bench-plot.mjs --blood-deflate
node --experimental-ffi blood/bench-dwg.mjs
```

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

The [Blood authoring example](examples/author/main.blood) took 87.5 ms in a
fresh process to construct the model and border, validate and plot them.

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

The native SDK can run without a JavaScript runtime.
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
