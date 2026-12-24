// One write of two edits: of a DWG xref, and of the DXF that shows it. The edits move a line of each.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findReaders } from "../../../cli/src/readers.ts";
import { writeEdits } from "../../../cli/src/write.ts";
import { createDrawing, toDWG, toDXF } from "../../../src/index.ts";
import { input, save } from "../save.mjs";

const root = realpathSync(mkdtempSync(join(tmpdir(), "write-job-")));
process.env.XDG_CACHE_HOME = join(root, "cache");

function sheet(drawing, name) {
  drawing.layout(name, { paper: "ANSI A" }, (s) => {
    s.viewport([1, 1], 8, 6, { center: [4, 3], ratio: 1 });
  });
}

function edit(path, file, by, sheets) {
  const library = new URL("../../../src/index.ts", import.meta.url).href;
  const sha256 = createHash("sha256").update(readFileSync(join(root, file))).digest("hex");
  writeFileSync(
    path,
    `import { editDrawing } from ${JSON.stringify(library)};
export default editDrawing(${JSON.stringify({ name: "R1", file, sha256, sheets })}, (e, read) => {
  const line = read.model.entities.find((item) => item.kind === "line");
  e.move([line.handle], { by: ${JSON.stringify(by)} });
});
`,
  );
}

try {
  for (const folder of ["refs", "sheets"]) mkdirSync(join(root, folder));
  writeFileSync(join(root, "package.json"), '{"type":"module"}');
  const floor = createDrawing({ units: "in" });
  floor.line([1, 1], [5, 1]).circle([2, 3], 0.5);
  sheet(floor, "Base plan");
  writeFileSync(join(root, "refs/floor.dwg"), toDWG(floor.build()));
  const page = createDrawing({ units: "in" });
  page.xref("FLOOR", "../refs/floor.dwg", { attach: true }).insert("FLOOR", [0, 0]);
  page.line([6, 1], [6, 4]);
  sheet(page, "Level 1");
  writeFileSync(join(root, "sheets/A 101.dxf"), toDXF(page.build()));
  const edits = [join(root, "floor.edit.ts"), join(root, "host.edit.ts")];
  edit(edits[0], "refs/floor.dwg", [0, 1], ["sheets/A 101.dxf"]);
  edit(edits[1], "sheets/A 101.dxf", [1, 0], []);
  const job = await writeEdits(edits, {
    readers: findReaders({ cwd: root, inputs: edits }),
    cwd: root,
    root,
    out: join(root, "out"),
    limits: { timeoutMs: 60000 },
  });
  for (const file of job.files) if (!file.written) throw new Error(JSON.stringify(file));
  const names = { "refs/floor.dwg": "floor.dwg", "sheets/A 101.dxf": "host.dxf" };
  for (const [file, name] of Object.entries(names)) {
    input(`write-job/${name}`, readFileSync(join(root, file)));
    save(`write-job/edited-${name}`, readFileSync(join(root, "out", file)));
  }
  // What was checked, and the sheets it drew of each.
  save("write-job/checks.json", JSON.parse(JSON.stringify(job.files.map((f) => f.checks)).replaceAll(root + "/", "")));
} finally {
  rmSync(root, { recursive: true, force: true });
}
