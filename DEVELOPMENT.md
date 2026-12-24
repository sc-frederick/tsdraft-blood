# Development

Everything is Blood and lives in `blood/`. [Build and verify](blood/README.md#build-and-verify) has
the commands. [AGENTS.md](AGENTS.md) and [the rules for tsdraft](docs/agents/README.md) say what a
change must keep.

There is no TypeScript, JavaScript or npm file, and CI's [no-scripts.sh](.github/no-scripts.sh) fails if
one is added. The one script is inside the preview page, `blood/page.html`. The TypeScript of tsdraft
0.9.1 is on the branch `blood`, and [the reference](blood/reference/README.md#record-more-of-091) says how
to record more of its answers.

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
