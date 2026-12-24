# Output that differs from TypeScript 0.9.1 on purpose

`repeat DIST --accept "why" NAME RUN...` and `reference --accept "why" NAME CALL...` add a line here
and save what those runs or calls give now. The reference then holds Blood's own output for them, so
say what makes the new output right.

- Runs `command` 13 14 15: The help no longer calls PNGs optional, since Blood draws them
- Runs `command` 73 74 75 76: A refused drawing lists its problems, as DrawingError in src/lint.ts words them
- Runs `render-png` 1 2 3 4 5 6: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Runs `dev-command` 0 4: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Runs `render-project` 13 15: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Runs `cli-project-fonts` 0 2 4 13: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Runs `render-typescript` 3 4: A module is now a Blood file, so the refusal of a JSON or DWG file says what it must export
- Runs `write-job` 13: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
- Runs `write-update` 0 1 2: Blood draws the PNG itself, not resvg. The picture is compared with resvg's in the tools track
