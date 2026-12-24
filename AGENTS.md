# tsdraft-blood

Work on the port in `blood/`, from the `blood` branch. `main` mirrors upstream. Use the existing TypeScript library and tests as
the reference for tsdraft behavior. Read [the tsdraft rules](docs/agents/README.md)
before changing the TypeScript implementation.

Before writing Blood, read [the Blood skill](.repos/blood/skills/blood/SKILL.md).
The subtree in `.repos/blood/` matches the compiler pinned in `blood/package.blood`.
Use it for reference only. Keep local changes and imports out of that tree.

- For CLI examples see [the app index](.repos/blood/apps/README.md),
  [bjq](.repos/blood/apps/bjq/main.blood) for JSON and stdin,
  [bgrep](.repos/blood/apps/bgrep/main.blood) for file handling and
  [blood-sd](.repos/blood/apps/blood-sd/) for in-place edits.
- For binary formats and rendering see [binfmt](.repos/blood/pkg/binfmt/),
  [pdf](.repos/blood/pkg/pdf/) and [svg](.repos/blood/pkg/svg/), including their tests.
- For WebAssembly exports and JavaScript callers see [bench/wasm](.repos/blood/bench/wasm/).
  Use `blood guide ffi` and `blood guide std` to check signatures.

Run Blood commands from `blood/`. Iterate with `blood test FILE`, then run
`blood check`, `blood lint`, `blood test` and the [build](blood/README.md#build-and-verify).
After a change to what is installed, pack an archive and try it with `tsdraft.pack.check`.

On `experiment/all-blood`, [PORT.md](PORT.md) says which TypeScript goes and when. Elsewhere, keep
the TypeScript in `src/` and `cli/src/`: the Blood adapters import all of `src/` for the cases Blood
declines, and the checks compare against both.
