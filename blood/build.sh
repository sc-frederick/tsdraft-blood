#!/bin/sh
# Build everything, or only "native", "wasm" or "programs", which the checks run.
set -eu
only=${1:-all}
cd "$(dirname "$0")"
mkdir -p dist
if [ "$only" = all ] || [ "$only" = native ]; then
    blood build tsdraft.compress_page --release --opt 3 --emit cdylib --emit-header dist/tsdraft.h -o dist/tsdraft.so
fi
if [ "$only" = all ] || [ "$only" = wasm ]; then
    blood build tsdraft.compress_page --release --opt 3 --emit cdylib --target wasm32-unknown-unknown -o dist/tsdraft.wasm
fi
if [ "$only" = all ] || [ "$only" = programs ]; then
    blood build tsdraft.library_check.main --release --opt 3 -o dist/library-check
    blood build tsdraft.author.main --release --opt 3 -o dist/author
    dist/author > dist/plate.json
fi
