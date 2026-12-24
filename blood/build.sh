#!/bin/sh
# Build everything, or only "native", "wasm" or "command".
set -eu
only=${1:-all}
cd "$(dirname "$0")"
mkdir -p dist/skills/draw dist/fonts
cp ../cli/assets/fonts/JetBrainsMono-Regular.ttf ../cli/assets/fonts/OFL.txt dist/fonts/
cp ../cli/assets/skills/draw/SKILL.md ../docs/*.md dist/skills/draw/
if command -v node >/dev/null; then node build-module-host.mjs; fi
cp THIRD-PARTY-NOTICES.txt page.html mark.svg builder.md ../docs/guide.md ../docs/command.md dist/
if [ "$only" = all ] || [ "$only" = native ]; then
    blood build tsdraft.exports.compress_page --release --opt 3 --emit cdylib --emit-header dist/tsdraft.h -o dist/tsdraft.so
fi
if [ "$only" = all ] || [ "$only" = wasm ]; then
    blood build tsdraft.exports.compress_page --release --opt 3 --emit cdylib --target wasm32-unknown-unknown -o dist/tsdraft.wasm
fi
if [ "$only" = all ] || [ "$only" = command ]; then
    blood build tsdraft.main --release --opt 3 -o dist/tsdraft
    # A hard link: the compiler refuses a package with a symbolic link in it.
    ln -f dist/tsdraft dist/tsdraft-blood
fi
