#!/bin/sh
# Share all the tests between parallel CI jobs by the time they take.
#   .github/test-parts.sh run 2/5           run the second of five parts, and write what ran to blood/dist
#   .github/test-parts.sh list 2/5          name the tests of that part
#   .github/test-parts.sh check FOLDER      fail unless the parts written to FOLDER ran each test once
#   .github/test-parts.sh times FOLDER      write test-times.txt anew from them
# Each part asks Blood for the whole list, so a new test is in one of them without an entry anywhere.
# test-times.txt only balances the parts. It has the slow tests in milliseconds, and "*" for any other.
# A part checks and compiles for itself, about a minute. No object of one part serves another, and a job that
# checked first would take longer, with a store of 550 MB to pass on, than each part would save.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../blood"
times=$here/test-times.txt
tab=$(printf '\t')
mkdir -p dist

# Every test of the package, whatever its tag, one name to a line.
all() {
    blood test --list > dist/listed.txt
    sed -n 's/ (depth [0-9]*, [A-Za-z]*) [a-z]*$//p' dist/listed.txt | LC_ALL=C sort > dist/all.txt
    want=$(sed -n 's/.* listed=\([0-9]*\) .*/\1/p' dist/listed.txt)
    if [ "$(wc -l < dist/all.txt)" -ne "${want:-0}" ] || [ -n "$(uniq -d dist/all.txt)" ]; then
        echo "Blood lists ${want:-no} tests, and $(uniq dist/all.txt | wc -l) names were read from its list" >&2
        exit 1
    fi
}

# The tests of part $1 of $2: the slowest first, each to the part with the least to do.
part() {
    awk -F "$tab" -v OFS="$tab" 'NR == FNR { if ($0 !~ /^#/) t[$2] = $1; next } { print ($1 in t ? t[$1] : t["*"]), $1 }' \
        "$times" dist/all.txt | LC_ALL=C sort -t "$tab" -k1,1nr -k2 |
        awk -F "$tab" -v part="$1" -v of="$2" '{
            least = 1
            for (i = 2; i <= of; i++) if (sum[i] < sum[least]) least = i
            sum[least] += $1
            if (least == part) print $2
        }'
}

# What a run with --slowest says of each test: its milliseconds and its name.
ran() { sed -n 's/^ *\([0-9][0-9]*\) ms  /\1'"$tab"'/p' "$@"; }

case ${1:-} in
run | list)
    n=${2%/*}
    of=${2#*/}
    all
    part "$n" "$of" > "dist/part-$n.txt"
    if [ "$1" = list ]; then cat "dist/part-$n.txt"; exit; fi
    set --
    while IFS= read -r name; do set -- "$@" -k "$name"; done < "dist/part-$n.txt"
    echo "Part $n of $of has $(wc -l < "dist/part-$n.txt") of $(wc -l < dist/all.txt) tests"
    code=0
    blood test --exact "$@" --slowest 100000 > "dist/ran-$n.txt" 2>&1 || code=$?
    # The times are long, so the log has the slowest 20.
    awk '/^slowest tests/ { slow = 1; print; next } !slow || ++shown <= 20 { print }' "dist/ran-$n.txt"
    exit $code
    ;;
check)
    all
    ran "$2"/ran-*.txt | cut -f2- | LC_ALL=C sort > dist/ran.txt
    if ! diff dist/all.txt dist/ran.txt > dist/apart.txt; then
        echo "The parts did not run each test once. < is a test that no part ran, > one that ran again or isn't listed:" >&2
        grep '^[<>]' dist/apart.txt >&2
        exit 1
    fi
    echo "The $(ls "$2"/ran-*.txt | wc -l) parts ran each of the $(wc -l < dist/all.txt) tests once"
    ;;
times)
    ran "$2"/ran-*.txt | LC_ALL=C sort -t "$tab" -k1,1nr -k2 | awk -F "$tab" -v OFS="$tab" '
        BEGIN { print "# Milliseconds of each test over a second in CI, written by test-parts.sh times." }
        $1 >= 1000 { print; next }
        { rest += $1; n++ }
        END { print int(rest / (n ? n : 1)) + 1, "*" }' > "$times"
    ;;
*)
    sed -n '2,6p' "$here/test-parts.sh" >&2
    exit 2
    ;;
esac
