#!/bin/sh
# Run every Blood check in order. verify.mjs can also run one stage or shard.
set -eu
exec node "$(dirname "$0")/verify.mjs" "$@"
