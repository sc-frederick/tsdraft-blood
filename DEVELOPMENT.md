# Development

This page covers the tests and compilers behind `pnpm verify`, and CI. The [README](README.md#development) has the setup.

`src/` is the library and `cli/` is the `tsdraft` command. The library must run
in a browser, so nothing in `src/` imports a Node module, a package or a file
under `cli/`. `pnpm build` compiles `src/` to `dist/` and `cli/src/` to
`cli/dist/`, and `npm pack` and `npm publish` run it automatically. The command
imports the library by its package name, which resolves to `dist/`, so `check`
and `test` build the library first.

`pnpm test:package` packs the package and checks the tarball three ways. It
unpacks it into a throwaway project that type-checks and runs code importing
`tsdraft`, and runs `scripts/library-alone.ts`, which loads every built file of
the library where there are no Node globals and refuses any import that is not
a static import of another library file. It installs the
tarball with npm into an empty project and runs `tsdraft render` and
`tsdraft dev` there. And it installs it again with `--omit=optional` and checks
that the command works without the PNG renderer. The install with the renderer
needs the npm registry.

The official TypeScript 7 compiler checks and builds the package.
[tsrs](https://github.com/oxc-project/tsrs), the Rust port of TypeScript, runs
as `pnpm check:tsrs` and as an informational CI step. It tracks TypeScript 7.1
beta, so it does not gate releases yet. Its WebAssembly build is the planned
route for type-checking drawings in a browser playground.

## CI

[CI](.github/workflows/ci.yml) runs on every pull request and on pushes to `blood`. It runs:

- the format, lint and type checks, and the TypeScript tests on Node 22 and 24
- the Blood unit tests on the VM and the native engine, `blood check` and `blood lint`
- release builds of the native library, the Wasm module and the programs the comparisons run
- the comparisons with TypeScript in `blood/verify.mjs`, split into four shards
- the library's tests with its public functions replaced by the native and Wasm engines
- an install of the packed npm package with each engine

Every action a workflow uses is pinned to a full commit SHA, with its version in a comment.
[install-toolchain.sh](blood/install-toolchain.sh) pins the Blood release and its checksum. Update
it with `blood/package.blood`.

## Version

To change the version, edit `version` in `package.json` and run `pnpm standard:files`.
The command updates `src/version.ts`, the `$id` of `standard.schema.json` and the versions
in both plugin manifests, the server command and the skill.
