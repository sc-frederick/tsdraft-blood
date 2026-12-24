#!/bin/sh
# Install the pinned Blood compiler on Ubuntu for CI, with the linker it needs.
# The runners have Clang 18.
set -eu
version=0.0.19
sha=1ed9c1a22f26a5de04901a0cd2ac4e5dc86fc74dc1151231d30cc01f88a1b9c8
prefix=${BLOOD_PREFIX:-$HOME/.blood-ci}
if ! command -v ld.lld >/dev/null; then
    sudo apt-get update -qq
    sudo apt-get install -y -qq --no-install-recommends lld >/dev/null
fi
if ! [ -x "$prefix/blood" ]; then
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    archive=blood-$version-linux-x86_64.tar.gz
    curl -fsSL --proto '=https' --retry 3 -o "$tmp/$archive" \
        "https://github.com/anomalyco/blood/releases/download/v$version/$archive"
    echo "$sha  $tmp/$archive" | sha256sum -c -
    mkdir -p "$prefix"
    tar -xzf "$tmp/$archive" -C "$prefix"
fi
if [ -n "${GITHUB_PATH:-}" ]; then echo "$prefix" >> "$GITHUB_PATH"; fi
"$prefix/blood" --version
clang --version | head -1
ld.lld --version
