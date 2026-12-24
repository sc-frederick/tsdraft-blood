# What happens to each script

Every `.mjs`, `.ts`, `.sh` and `.c` file that was in `blood/`, `scripts/` and `tools/` when the experiment
started, except the `check-*.mjs` comparisons, which are track 1's. There were 192.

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
| The adapters: `engine`, `native`, `wasm` and about 90 files that encode a call for them. `exports.blood` and its FFI symbols | Dropped with the comparisons they served. The saved calls go straight to the Blood functions |
| Test inputs such as `dwg-cases.mjs` and `legacy-dwg-fixtures.mjs` | In the saved calls and runs |
| `generate-read-guard.mjs`, `read-guard-lists.mjs`, `paragraph-fonts.mjs` | Unnecessary. The Blood files they wrote are source now |
| `verify.mjs`, `build.sh` | Replaced by the jobs of `all-blood.yml` and `blood run tsdraft.pack.main -- stage` |

| `module-host.mjs`, `reader-host.mjs`, `build-module-host.mjs` | Dropped with `--reader`. [DROPPED.md](DROPPED.md#5-command) |

## Left, and what each waits for

| Files | Waits for |
| --- | --- |
| 13 `check-*.mjs` | Nothing. They can be deleted. [DROPPED.md](DROPPED.md#5-command) says what replaces each |
| 16 files of `cli/test` with their `fixtures/`, and `cli/src/{brief,cli-options,cli,command-render,dev,shows}.ts` | Nothing. They can be deleted. [COMMAND-TESTS.md](COMMAND-TESTS.md) accounts for the cases |
| `dwg-read-plans.mjs`, `object-read-fields.mjs` | Track 3, which still changes the plans they write |
| `reference/**/*.mjs` (16) | The last TypeScript answers other tracks want to record |
| `scripts/standard-files.ts` | Track 2's port of `test/standard.test.ts` |
| `scripts/test-reporter.ts` | The end of the TypeScript tests |

`install-toolchain.sh` stays for CI. It installs only Blood and LLD now.
