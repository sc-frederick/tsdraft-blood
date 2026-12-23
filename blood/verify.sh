#!/bin/sh
set -eu
cd "$(dirname "$0")"
node generate-model.mjs --check
node generate-builder.mjs --check
node generate-page.mjs --check
node generate-rules.mjs --check
node generate-cad-dxf.mjs --check
node generate-scene.mjs --check
blood test
blood test --engine native
blood check
blood lint
./build.sh
blood build tsdraft.author.main --dev -o dist/author
node check-builder.mjs
node check-command.mjs
node check-plot.mjs
dist/author > dist/plate.json
node check-cad-dxf.mjs dist/tsdraft-blood dist/plate.json --examples
node check-scene.mjs dist/tsdraft-blood dist/plate.json --examples
node check-import-dxf.mjs dist/tsdraft-blood --examples
node check-compression.mjs
node check-engine.mjs
