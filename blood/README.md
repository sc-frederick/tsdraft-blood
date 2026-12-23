# Blood toolchain check

This library exports one small geometry calculation to check the native and
WebAssembly toolchains. The TypeScript package still runs independently.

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
blood build tsdraft.squared_length --emit cdylib -o dist/libtsdraft.so
blood build tsdraft.squared_length --emit cdylib --target wasm32-unknown-unknown -o dist/tsdraft.wasm
node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
import { strictEqual } from "node:assert";
const { instance } = await WebAssembly.instantiate(readFileSync("dist/tsdraft.wasm"));
strictEqual(instance.exports.tsdraft_squared_length(-3, 4), 25);
JS
```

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
