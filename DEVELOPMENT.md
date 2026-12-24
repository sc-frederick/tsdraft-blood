# Development

Everything is Blood and lives in `blood/`. [Build and verify](blood/README.md#build-and-verify) has
the commands. [AGENTS.md](AGENTS.md) and [the rules for tsdraft](docs/agents/README.md) say what a
change must keep.

The TypeScript in `src/`, `cli/` and `test/` is still here because the older comparisons run it.
It is being removed, so nothing new should depend on it. `pnpm check` and `pnpm test` still
type-check and test it.

## CI

- [CI](.github/workflows/ci.yml) runs the Blood tests, `blood check` and `blood lint`, and the
  older comparisons with the TypeScript.
- [Archives](.github/workflows/archives.yml) builds an archive for each platform with only the Blood
  toolchain and tries it from an empty folder. It publishes nothing.

Every action a workflow uses is pinned to a full commit SHA, with its version in a comment.
