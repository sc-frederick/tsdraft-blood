#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist
cp THIRD-PARTY-NOTICES.txt dist/
blood build tsdraft.compress_page --release --opt 3 --emit cdylib --emit-header dist/tsdraft.h -o dist/tsdraft.so
blood build tsdraft.compress_page --release --opt 3 --emit cdylib --target wasm32-unknown-unknown -o dist/tsdraft.wasm
blood build tsdraft.main --release --opt 3 -o dist/tsdraft-blood
