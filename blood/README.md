# tsdraft in Blood

This is an opt-in engine for the fork. It exposes tsdraft’s existing JavaScript
API and routes the operations below through one native library or one WebAssembly
module. Other calls run their TypeScript implementations. The npm package and
CLI still use TypeScript by default.

## Build and verify

Install [Blood](../.repos/blood/README.md#get-started), Clang 16 or later and
LLD (`wasm-ld`). The [manifest](package.blood) pins Blood 0.0.19. The native
adapter uses experimental `node:ffi` on 64-bit Linux with Node 26. Run from
the repository root.

```sh
pnpm install --frozen-lockfile
cd blood
./verify.sh
cd ..
pnpm verify
```

[verify.sh](verify.sh) runs the Blood tests on the VM and native engine, checks
and lints the package, builds both libraries and runs the comparison tests.
Use [build.sh](build.sh) alone to rebuild. All generated files go in `blood/dist/`.
The build names `tsdraft.compress_page` as its entry point. Blood includes all
exports listed in the manifest. The header in `dist/tsdraft.h` describes the
native ABI.

## Try the engine

Run the following from `blood/` with `node --input-type=module`, or save it
as an ES module in that directory.

```js
import { readFileSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import permit, { xrefs } from "../examples/plan-set/set.ts";
import { wasmEngine } from "./wasm.mjs";

const draft = await wasmEngine(readFileSync("./dist/tsdraft.wasm"));
const dwg = draft.toDWG(permit);
const read = await draft.readDWG(dwg);
console.log(read.version, dwg.length);
writeFileSync("./dist/permit.pdf", draft.toPDF(permit, { xrefs, deflate: deflateSync }));
```

For native use, import `nativeEngine` from [native.mjs](native.mjs) and set
`const draft = nativeEngine()`. Reuse an instance between calls. The
[Wasm adapter](wasm.mjs) accepts bytes, imports no Node modules and requires
no host functions. This checkout uses TypeScript source imports, so a browser
application needs a bundler that handles them. The comparison tests run in Node.

## What runs in Blood

- **DWG** — [compress](lz77.blood) and [decode](decode.blood) default AC1018+
  data pages. The reader uses Blood for streams expanding to 29,696 bytes with
  the exact terminator and two zero bytes. Short streams, other page sizes,
  nonstandard padding and failed decodes go to the normal reader, which keeps
  its diagnostics. Container bounds, checksums, maps and CAD objects stay in
  TypeScript. `compressPage` and `decompressPage` also work on individual pages.
- **DXF** — [write R12](dxf-r12.blood) sections, tables and entity groups.
  Use `toDXF(drawing, { version: "R12" })` or a drawing created for R12.
  [The adapter](dxf-r12.mjs) lints, formats numbers and escapes text. It limits
  each buffer to 500 million bytes. R2018 still uses the TypeScript writer.
- **PDF** — [assemble](pdf.blood) the objects, binary streams, cross-reference
  table, file ID and trailer for both `toPDF` and `svgToPDF`. TypeScript still
  draws sheets, translates SVG to page operators, prepares fonts and images,
  and calls the supplied deflater. [The adapter](pdf.mjs) packs one document
  per call. Large plots need memory for the packed records and the PDF at once.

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
startup. A compression speedup alone cannot predict either time.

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
pages only. The two system maps, the quick compressor used for edits and
custom match search settings stay in TypeScript.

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

## Next steps for the port

1. Profile the full permit plot. Measure viewport transforms, clipping, text
   measurement and SVG parsing separately. Port the largest measured cost first.
   Keep one set of visibility and layout rules for previews and plots.
2. Move geometry and styling into shared Blood data structures. Start with the
   primitives R12 already handles, then add blocks, xrefs, fonts and layouts.
   Pass batches of entities across the boundary and preserve drawing order.
3. Share those records with the R2018 DXF and DWG object writers and readers.
   Compare handles, ownership, diagnostics, edit round trips and resource limits
   with the reference tests. Follow the [DWG clean-room rules](../docs/agents/reading.md#clean-room-rules-for-dwg).
4. Wire the verified engine into the CLI, MCP and preview. Keep TypeScript
   authoring on npm. Test the installed tarball with Wasm and with each
   supported native build before changing any default.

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
