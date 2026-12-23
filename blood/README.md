# DWG compression in Blood

The [Blood compressor](lz77.blood) implements the default data-page parser in
[tsdraft](../src/write/dwg/lz77.ts) for AC1018+ streams (ODA section 4.7).
It keeps the same match search, costs and tie breaking. It compares eight bytes
at a time, stores offsets in 16 bits and writes the stream directly while walking
the chosen matches backwards. The published TypeScript API is unchanged.

## Build and compare

The benchmark uses 64-bit Linux and Node 26 with experimental `node:ffi`.
Run `pnpm install --frozen-lockfile` at the repository root first.

Install [Blood](../.repos/blood/README.md#get-started) with Clang 16 or later
and LLD (`wasm-ld`). The [package manifest](package.blood) pins Blood 0.0.19.
From this directory, run the following on Linux.

```sh
blood --version
blood test
blood test --engine native
blood check
blood lint
mkdir -p dist
blood build tsdraft.compress_page --release --opt 3 --emit cdylib --emit-header dist/compress.h -o dist/compress.so
blood build tsdraft.compress_page --release --opt 3 --emit cdylib --target wasm32-unknown-unknown -o dist/compress.wasm
node check-compression.mjs
node bench-compression.mjs
```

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

## Measured results

On an AMD Ryzen AI 7 PRO 360 running Linux, Node 26.15.1 and Blood 0.0.19,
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
