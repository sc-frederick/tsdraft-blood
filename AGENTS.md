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

Run Blood commands from `blood/`. Iterate with `blood test`, then run
`blood check`, `blood lint` and the [build checks](blood/README.md).
From the repository root, run `blood/verify.sh` and `pnpm verify`. For changes
to the shipped adapters, also run `pnpm build && node blood/check-package.mjs`.

Keep the TypeScript in `src/` and `cli/src/`. The Blood adapters import all of `src/`
for the cases Blood declines, the npm package runs `cli/`, and the checks compare against both.
Remove a TypeScript function only when no adapter, package or check uses it.
