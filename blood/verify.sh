#!/bin/sh
set -eu
cd "$(dirname "$0")"
blood test
blood test --engine native
blood check
blood lint
./build.sh
node check-command.mjs
node check-compression.mjs
node check-engine.mjs
