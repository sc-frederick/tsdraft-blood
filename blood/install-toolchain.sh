#!/bin/sh
# Install the pinned Blood compiler with Clang and LLD on Ubuntu for CI.
# Ubuntu 24.04 ships Clang 18, which rejects the Wasm IR Blood writes.
set -eu
llvm=20
here=$(cd "$(dirname "$0")" && pwd)
version=$(sed -n 's/^ *toolchain: "\(.*\)"$/\1/p' "$here/package.blood")
prefix=${BLOOD_PREFIX:-$HOME/.blood-ci}
if ! [ -x "/usr/lib/llvm-$llvm/bin/wasm-ld" ]; then
    . /etc/os-release
    sudo install -d -m 0755 /etc/apt/keyrings
    curl -fsSL --proto '=https' --retry 3 https://apt.llvm.org/llvm-snapshot.gpg.key |
        sudo tee /etc/apt/keyrings/llvm.asc >/dev/null
    echo "deb [signed-by=/etc/apt/keyrings/llvm.asc] https://apt.llvm.org/$VERSION_CODENAME/ llvm-toolchain-$VERSION_CODENAME-$llvm main" |
        sudo tee /etc/apt/sources.list.d/llvm.list >/dev/null
    sudo apt-get update -qq
    sudo apt-get install -y -qq --no-install-recommends "clang-$llvm" "lld-$llvm" >/dev/null
fi
if ! [ -x "$prefix/blood" ]; then
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    archive=blood-$version-linux-x86_64.tar.gz
    # The line names its archive, so a version without its own checksum stops here.
    grep "  $archive\$" "$here/toolchain.sha256" >"$tmp/sha256"
    curl -fsSL --proto '=https' --retry 3 -o "$tmp/$archive" \
        "https://github.com/anomalyco/blood/releases/download/v$version/$archive"
    (cd "$tmp" && sha256sum -c sha256)
    mkdir -p "$prefix"
    tar -xzf "$tmp/$archive" -C "$prefix"
fi
if [ -n "${GITHUB_PATH:-}" ]; then
    printf '%s\n' "$prefix" "/usr/lib/llvm-$llvm/bin" >> "$GITHUB_PATH"
fi
PATH="$prefix:/usr/lib/llvm-$llvm/bin:$PATH"
blood --version
clang --version | head -1
wasm-ld --version
