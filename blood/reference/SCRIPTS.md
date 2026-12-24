# What happens to each script

Every `.mjs`, `.ts`, `.sh` and `.c` file that was in `blood/`, `scripts/` and `tools/` when the experiment
started, except the `check-*.mjs` comparisons, which are track 1's. There were 192. 72 are gone and
120 are left. Nothing outside the comparisons uses any of those that are left, except where
the last table says so.

## Gone

| Files | What happened |
| --- | --- |
| `blood/generate-{builder,cad-dxf,import-dwg,model,rules,scene,standard,tables}.mjs`, `generate-page.mjs`, `legacy-dwg-plans.mjs`, `model.mjs` | Unnecessary. The Blood files they wrote are source now |
| `blood/install-resvg.sh` | Unnecessary. `pixels*.blood` draws PNGs |
| `scripts/builder-docs.ts` | Unnecessary. `blood/builder.md` is written by hand |
| `blood/pack.mjs` | Replaced by `blood/pack/main.blood` |
| `blood/package-trace.mjs`, `scripts/{package-smoke,library-alone}.ts`, `scripts/node-consumer.mjs` | Replaced by `blood/pack/check.blood` |
| `blood/verify.sh`, `scripts/lint.ts` | Replaced by `blood check`, `blood lint` and `blood test` |
| `blood/execute-host.mjs` | Replaced by track 6: `execute` runs Blood |
| `blood/{addon.c,addon.mjs,build-addon.mjs}` | Dropped with the Node addon |
| `blood/bench-*.mjs` (7), `collect-drawings.mjs`, `reference-tests.mjs` | Dropped. They timed or tested Blood behind the JavaScript library |
| `scripts/readme-drawing.ts` | Dropped. It drew the README's picture with the TypeScript |
| `tools/oxlint/` (38) | Dropped. It linted TypeScript |

## Left, and what each waits for

| Files | Waits for |
| --- | --- |
| The adapters: `engine`, `native`, `wasm` and the 90 or so `.mjs` files that encode a call for them. `blood/exports.blood` and its FFI symbols in `package.blood` go too | Track 1 to replace the comparisons that import them |
| Test inputs such as `dwg-cases.mjs` and `legacy-dwg-fixtures.mjs` | The same comparisons |
| `generate-read-guard.mjs`, `read-guard-lists.mjs`, `paragraph-fonts.mjs` | The same comparisons. Their Blood output is final |
| `build.sh`, `verify.mjs`, `install-toolchain.sh` | The `build` and `compare` jobs in CI, which run the comparisons. The third is there for Clang 20, which only Wasm needs |
| `module-host.mjs`, `module-guards.mjs`, `reader-host.mjs`, `build-module-host.mjs` | Track 5. `command-render-exceptions.blood` and `command-reader.blood` still name two of them |
| `scripts/standard-files.ts` | Track 2's port of `test/standard.test.ts` |
| `scripts/test-reporter.ts` | The end of the TypeScript tests in CI |
