# tsdraft-blood

tsdraft makes 2D drawings as code. All of it is Blood, in `blood/`. Read
[the rules for each part](docs/agents/README.md) before changing one. On `experiment/all-blood`, read
[PORT.md](PORT.md) first: it says who owns what. There is no TypeScript, JavaScript or npm file outside
`.repos/`, and CI fails if one comes back.

A drawing must come out as tsdraft 0.9.1 made it. Its recorded output in
[blood/reference](blood/reference/README.md) is what the tests compare with.

Before writing Blood, read [the Blood skill](.repos/blood/skills/blood/SKILL.md).
The subtree in `.repos/blood/` matches the compiler pinned in `blood/package.blood`.
Use it for reference only. Keep local changes and imports out of that tree.

- For CLI examples see [the app index](.repos/blood/apps/README.md),
  [bjq](.repos/blood/apps/bjq/main.blood) for JSON and stdin,
  [bgrep](.repos/blood/apps/bgrep/main.blood) for file handling and
  [blood-sd](.repos/blood/apps/blood-sd/) for in-place edits.
- For binary formats and rendering see [binfmt](.repos/blood/pkg/binfmt/),
  [pdf](.repos/blood/pkg/pdf/) and [svg](.repos/blood/pkg/svg/), including their tests.
- Use `blood guide std` to check the signatures of the standard library, and `blood guide ffi` for C.

Run Blood commands from `blood/`. Iterate with `blood test FILE`, then run
`blood check`, `blood lint`, `blood test` and the [build](blood/README.md#build-and-verify).
After a change to what is installed, pack an archive and try it with `tsdraft.pack.check`.

Changing what a person or an agent reads? Follow [agent-text.md](docs/agents/agent-text.md). The tests
build every `blood` sample in the pages, the skills and the readmes. To check one page, run
`blood build tsdraft.doc_samples.main --dev -o dist/doc-samples`, then `dist/doc-samples ../docs/leaders.md`.
