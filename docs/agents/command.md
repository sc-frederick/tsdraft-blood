# The command

Rules for agents who change the `tsdraft` command. [README.md](README.md) has the rules that hold for
every change. Paths are from `blood/`. [AGENT-LOOP.md](../../blood/AGENT-LOOP.md) has the design of
`render`'s report and of the session, and [DRAWING-FILES.md](../../blood/DRAWING-FILES.md) what a drawing
file may hold.

## Running a drawing

- **Naming a file runs it.** Only a file the operator names on the command line, or an agent in a tool's
  `file`, is compiled and run, with the files it includes. A name inside a drawing, a CAD file, an edit's
  plan or a message never runs anything and never opens anything.
- The generated package around a drawing asks for no capability but printing, so the compiler refuses
  files, processes, the network, the environment and C. That is a check of the source and not a sandbox
  around the process. Say so wherever it is described, and add no capability to that package.
- A compiled drawing runs as a process of its own, once for each render, and is ended at its time limit.
  It answers with records after a mark byte, so whatever the drawing prints first is its log. A drawing
  that traps, loops or prints 64 MiB fails that render, not the command.
- **Never answer from old sources.** A program is kept in the user's cache under a hash of every source,
  the library and the compiler (`command-blood-build.blood`). `render` and `dev` compare the sources
  again after a build. If one changed meanwhile, they start over.
- A drawing compiles against the part of the library that its words lead to (`command-blood-trim.blood`).
  What is left out can stop a build but never change a drawing: a name the compiler doesn't know, or a fault
  in the library's files, has it compile again with more of the library or all of it. Keep it so.
- The cache and the session's folder must belong to the user and be closed to others. Don't use one that
  isn't.
- The session only compiles. It never runs a drawing, answers nothing and ends when idle. Every command
  works without it, and `TSDRAFT_SESSION=off` keeps it from starting.

## What it prints

- `render` prints what changed since the last render it answered for that file, and `--json` the whole
  report. Agents program against the report. Change the meaning of a field or remove one only with a new
  `schema`.
- Exit codes: 0 drawn, 1 not built, 2 drawn with lint errors, 64 wrong use.
- A compile error gives the drawing's own file and line, never a name inside the generated package. So
  does a refusal, by the line of the builder's call.
- A request in JSON is refused for a field that nothing reads, with the nearest right name
  (`request-keys.blood`). Without that a misspelled field does nothing and says nothing. A new request, or a
  new field in one, goes in its list there.
- The change report compares whatever two drawings hold (`command-changes-fields.blood`), so a new field of
  the format is named without more work. Keep it free of lists of fields to look at.
- The text, dimension and intent checks come after `lint` in the list. They never fail a build and never
  change the exit code. A check that was asked for and did not run gives a warning that says so.
- The report names what is not shown: a missing xref, an omitted item, a font the PNG does not have.
- When `lint` finds errors the pictures leave the wrong items out (`cli-omit.blood`), and the report lists
  them. That picture is never written as the user's drawing.

## Pictures and files

- `svg` and `png` are model space, and `layouts` has each sheet. `--view` draws one rectangle with no
  margin and nothing else.
- Files are queued and written once the whole render has succeeded (`command-render-files.blood`), so a
  late refusal never leaves a mixture of old and new sheets. Each file is replaced in one step.
- Never draw a PNG or make a PDF nobody asked for. A PNG that would come out the same is taken from the
  last render.
- A drawing names a font and never a path. The command looks in the project's `fonts/` folder, then
  `TSDRAFT_FONTS`, then the machine's font folders, and takes a file only when the family name inside it
  is the one expected. `SYSTEM_FONTS` lists the fonts made to the same widths as another: add one only when
  every advance width of the Latin-1 letters is the same share of the size. Every other font is drawn in
  the shipped one, and the report says so.
- A text is as long in a PNG as it plots, and as tall. The pictures are what an agent judges fit by.
- A write in place needs `--in-place` and keeps the file as it was beside the new one. It checks that the
  source is still the file the plan was made for, and puts everything back when a step fails
  (`command-write-place.blood`).

## The preview

- `tsdraft dev` never shows an old or mismatched answer as current. `pending` is set from the save until
  the new build is shown, and a picture asked for by a `build` that is gone is refused.
- It listens on 127.0.0.1 alone, checks the `Host` of each request and serves only its own page and
  pictures.
- `page.html` has no framework and no build step. It finds an entity by `data-entity`. A click on an
  entity copies the source line that drew it, from `/calls.json`.

## MCP

- The server's `render` gives the text `tsdraft render` prints, through the same code, with the pictures as
  images. Change both by changing that code.
- Every path a tool names must be inside the folder the server started in, by its real path.
- `execute` compiles a program whose package has no capability but printing. It reaches drawings only
  through `Cad`, whose calls the server carries out with the limits of the other tools. `--no-execute`
  leaves the tool out.

## A third-party reader

- Only the operator chooses one, with `--reader`. DXF always uses the built-in reader. The reader runs in
  a process of its own with a time limit and none of the variables of the command's environment that could hold a secret
  (`command-reader-run.blood`), and its answer is checked against the read model.

## Before it ships

- Speed is the feature. Measure a render after a one-line change with and without the session, on a
  machine that isn't busy, and give the load beside the number.
- Keep [guide.md](../guide.md) and [command.md](../command.md) true when a report, a flag or the setup
  changes. The tests compare the guide's output with a real render.
- Pack an archive and run `tsdraft.pack.check` on it after a change to what is installed.
