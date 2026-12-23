// Compare the standalone file commands with the public reader and the
// same row planner the edit builder uses.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, readDXF, readSchedule, toDXF } from "../src/index.ts";
import { rowPlan } from "../src/edit/schedule.ts";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const temp = mkdtempSync(join(tmpdir(), "tsdraft-schedule-"));

try {
  const target = join(temp, "read.json");
  const request = join(temp, "where.json");
  const d = createDrawing({ units: "in" });
  d.layout("A-101", { paper: "ARCH D" }, () => {
    for (const x of [25, 26, 29]) d.line([x, 2], [x, 3]);

    for (const y of [2, 2.5, 3]) d.line([25, y], [29, y]);
    d.text([25.1, 2.65], "REV", { height: 0.1 });
    d.text([26.1, 2.65], "DESCRIPTION", { height: 0.1 });
    d.text([25.1, 2.1], "1", { height: 0.1 });
    d.paragraph("PERMIT", { at: [26.1, 2.4], height: 0.1 });
  });
  const source = JSON.stringify(await readDXF(toDXF(d.build()), { geometry: true }));
  const read = JSON.parse(source);
  writeFileSync(target, source);

  const where = {
    window: [
      [24.9, 1.9],
      [29.1, 3.1],
    ],
    layout: "a-101",
  };

  function run(action, options, expected, stdin = false) {
    writeFileSync(request, JSON.stringify(options));

    const result = spawnSync(binary, [action, request, stdin ? "-" : target], {
      encoding: "utf8",
      input: stdin ? source : undefined,
    });

    if (result.error) throw result.error;

    if (expected === undefined) {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /schedule/i);
    } else {
      assert.equal(result.status, 0, result.stderr);
      assert.deepStrictEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(expected)));
    }
  }

  run("read-schedule", where, readSchedule(read, where));

  const rows = [
    { after: 1, cells: ["2", "COORDINATION"] },
    { after: 1, cells: ["3", undefined] },
  ];

  const revise = [{ row: 0, cells: [undefined, "SCOPE"] }];
  run("schedule-rows", { ...where, rows, revise }, rowPlan(read, where, rows, { revise }), true);
  run("read-schedule", { ...where, layout: "missing" });
  run("schedule-rows", { ...where, rows: { after: 1, cells: ["2"] } });
  console.log("Checked the standalone schedule reader and row planner.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
