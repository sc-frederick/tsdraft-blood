# Development

Everything is Blood and lives in `blood/`. [Build and verify](blood/README.md#build-and-verify) has
the commands. [AGENTS.md](AGENTS.md) and [the rules for tsdraft](docs/agents/README.md) say what a
change must keep.

The TypeScript in `src/`, `cli/` and `test/` is still here so that its answers can be recorded.
It is being removed, so nothing new should depend on it.

## CI

- [All Blood](.github/workflows/all-blood.yml) runs `blood check`, `blood lint` and the tests, builds
  the command, and repeats the saved runs of [the reference](blood/reference/README.md).
  [test-parts.sh](.github/test-parts.sh) shares the tests between six jobs by the times in
  `test-times.txt`. A new test joins one by itself, and "Every test ran" fails if any test was left out.
  When the jobs drift apart, download the `tests-*` artifacts of a run into one folder and give that
  folder to `test-parts.sh times`.
- [Archives](.github/workflows/archives.yml) builds an archive for each platform with only the Blood
  toolchain and tries it from an empty folder. It publishes nothing.

Every action a workflow uses is pinned to a full commit SHA, with its version in a comment.
