#!/bin/sh
# Optional native PNG renderer. Run explicitly when assembling a distribution.
set -eu
cd "$(dirname "$0")"
version=0.51.0
case "$(uname -s)-$(uname -m)" in
    Linux-x86_64)
        archive=resvg-linux-x86_64.tar.gz
        sha=e2a3e1fd663fe4d1bb9569b8080dd86115194a47cdf3462c98bdcb2f1c453bb8 ;;
    Linux-aarch64|Linux-arm64)
        archive=resvg-linux-aarch64.tar.gz
        sha=1446361095f6adec060b7fdab67aa41c3fc223d370fb99e3974d117c5dbe24cd ;;
    Darwin-arm64)
        archive=resvg-macos-aarch64.zip
        sha=6720c6c1cea5ea65297571a49f765183c3074977a9e84554cdc036296c5c7b57 ;;
    Darwin-x86_64)
        archive=resvg-macos-x86_64.zip
        sha=7456793302f49bafba1f7438c4e6d23e86c9596d1d3fa017c9b0e6afc4c25b1b ;;
    *) echo 'Unsupported platform for the optional resvg binary' >&2; exit 1 ;;
esac
mkdir -p dist
tmp=$(mktemp -d dist/.resvg.XXXXXXXX)
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
curl -fsSL --proto '=https' --max-time 120 --retry 2 \
    "https://github.com/linebender/resvg/releases/download/v$version/$archive" -o "$tmp/$archive"
(
    cd "$tmp"
    case "$archive" in
        *.zip)
            echo "$sha  $archive" | shasum -a 256 -c -
            unzip -p "$archive" resvg > resvg ;;
        *)
            echo "$sha  $archive" | sha256sum -c -
            tar -xOzf "$archive" resvg > resvg ;;
    esac
    chmod 755 resvg
    test "$(./resvg --version)" = "$version"
)
mv -f "$tmp/resvg" dist/resvg
