#!/bin/sh
# Fail if a tracked file is TypeScript, JavaScript or npm's. All of tsdraft is Blood.
# .repos/ is the Blood project's own source, kept for reference. The script of the preview page is inside
# blood/page.html, because a browser runs nothing else.
set -eu
cd "$(dirname "$0")/.."
found=$(git ls-files -- ':!.repos' | grep -Ei \
    -e '\.([cm]?[jt]s|[jt]sx)$' \
    -e '(^|/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|deno\.jsonc?|\.npmrc|\.npmignore|\.nvmrc|\.node-version|yarn\.lock|bun\.lockb?)$' \
    -e '(^|/)(pnpm-[^/]*|\.pnpmfile[^/]*|[jt]sconfig[^/]*\.json)$' \
    -e '(^|/)node_modules/' || true)
if [ -n "$found" ]; then
    echo "These files are TypeScript, JavaScript or npm's. Write them in Blood, or leave them out:" >&2
    echo "$found" >&2
    exit 1
fi
echo "No TypeScript, JavaScript or npm file is tracked outside .repos/"
