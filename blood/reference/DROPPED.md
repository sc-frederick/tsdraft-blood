# TypeScript tests with no Blood version

One line per case, with the reason. A failing case is not dropped: count it as failing in
[SCOREBOARD.md](SCOREBOARD.md). Keep to your track's section, so merges stay simple.

## 1 reference

## 2 drawing-tests

## 3 reading-tests

## 4 builder

## 5 command

## 6 agents

## 7 examples

## 8 tools

These tested the TypeScript repository's own lint and test tools, which are gone.

- `lint-ratchet`: "the shared rules report each pinned rule by the code the pins name" and "the
  files that may take unknown input hold as much of it as their pins say". Both read oxlint's rules.
- `time-limit-rule`: all 5 cases. They tested an oxlint rule about time limits in TypeScript tests.
- `verify-tools`: "the test reporter prints one line for a pass, and each failure with its error"
  and "lint fails on a warning and a disable comment, and its baseline only shrinks".

Both `plugins` cases are ported, in [plugin_tests.blood](../pack/plugin_tests.blood).

Scripts removed with their subject:

- `check-package.mjs`, `check-addon.mjs`, `scripts/package-smoke.ts`, `scripts/node-consumer.mjs` and
  `scripts/library-alone.ts` tried the npm archives, the Node addon and the library in a browser.
  [pack/check.blood](../pack/check.blood) tries the archive people install now.
- `check-cli-raster.mjs` compared the PNG text and pens with the SVG that `cli/src/png-input.ts` made
  for resvg. [pixels_tests.blood](../pixels_tests.blood) compares the pictures with resvg's.
