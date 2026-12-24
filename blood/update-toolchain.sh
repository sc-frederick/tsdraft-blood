#!/bin/sh
# Move this repository to another Blood release, as two commits on the current
# branch: blood/update-toolchain.sh 0.0.22
# Needs gh and a clean checkout with its history. Runs nothing from the release.
set -eu
version=${1:-}
if ! printf '%s\n' "$version" | grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+'; then
    echo "Give a version, such as 0.0.22" >&2
    exit 1
fi
cd "$(dirname "$0")/.."
repo=anomalyco/blood
tag=v$version
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# GitHub signs the release's commit and files when it is published. Each archive
# must match that, and the checksum Blood publishes beside it.
gh release download "$tag" --repo "$repo" --pattern SHA256SUMS.txt --dir "$tmp"
for host in linux-x86_64 linux-arm64 macos-arm64; do
    archive=blood-$version-$host.tar.gz
    gh release download "$tag" --repo "$repo" --pattern "$archive" --dir "$tmp"
    grep "  $archive\$" "$tmp/SHA256SUMS.txt" >>"$tmp/sha256"
    gh release verify-asset "$tag" "$tmp/$archive" --repo "$repo"
done
(cd "$tmp" && sha256sum -c sha256)
commit=$(gh release verify "$tag" --repo "$repo" --format json \
    --jq '[.. | .digest? | .sha1? // empty] | unique | if length == 1 then .[0] else error("Expected one commit") end')

git subtree pull --quiet --prefix=.repos/blood "https://github.com/$repo.git" "$commit" --squash \
    --message "Update the Blood reference to $version"
sed -i "s/^\( *toolchain: \)\".*\"\$/\1\"$version\"/" blood/package.blood
cp "$tmp/sha256" blood/toolchain.sha256
git commit --quiet --message "Use Blood $version" -- blood/package.blood blood/toolchain.sha256
git log -1 --format='%h %s'
