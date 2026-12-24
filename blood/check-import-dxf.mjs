// Compare the complete read model, including the byte count and digest.
// Pass --examples to include the larger drawings and their references.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, dxfEditor, editDrawing, fromJSON, readDXF, toDXF } from "../src/index.ts";
import { cadFixtures } from "./check-cad-dxf.mjs";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
let count = 0;

function run(input, geometry, path = "-") {
  const args = ["read-dxf", ...(geometry ? ["--geometry"] : []), path];

  return spawnSync(binary, args, { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

async function compare(name, source, path = "-") {
  const input = Buffer.from(source);

  for (const geometry of [false, true]) {
    const expected = JSON.parse(JSON.stringify(await readDXF(input, { geometry })));
    const label = name + (geometry ? " with geometry" : " census");
    const result = run(path === "-" ? input : undefined, geometry, path);
    assert.equal(result.status, 0, label + " " + (result.error?.message ?? result.stderr));
    assert.deepEqual(JSON.parse(result.stdout), expected, label);
    count++;
  }
}

for (const [name, input] of cadFixtures) {
  await compare(name, toDXF(fromJSON(input)));
}

for (const dxf of ["R12", "R2018"]) {
  const drawing = createDrawing({ dxf });
  await compare(dxf + " empty", toDXF(drawing.build()));
  drawing.layer("NOTES", { color: 3 }, () => {
    drawing.line([-2, 0.125], [4, 3]);
    drawing.arc([3, 4], 2, 350, 15);
    drawing.circle([-1, 0], 1.25);
    drawing.rect([3, 0], 2, 5);
    drawing.text([4, 2], " Ø ^ café 微 ", { rotation: 30 });
  });
  const file = toDXF(drawing.build());
  await compare(dxf, file);
  await compare(dxf + " LF", file.replaceAll("\r\n", "\n"));
}

const plan = createDrawing({ units: "mm" });

plan.textStyle({ name: "Names", font: "Arial" });

plan.block("Étage", { base: [1, 2] }, () => {
  plan.line([0, 0], [0, 3]);
  plan.attribute("ID", [2, 2], { value: "01", style: "Names", align: "center" });
});

plan.insert("étage", [4, 5], { attributes: { ID: "A^2" }, rotation: 30 });

const dir = mkdtempSync(join(tmpdir(), "tsdraft-import-dxf-"));

try {
  const file = join(dir, "plan.dxf");
  const dxf = toDXF(plan.build());
  writeFileSync(file, dxf);
  await compare("block attributes from file", dxf, file);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// Read a writer-created edit twice. A second edit with the same name
// must still see the original mark and reuse its handle.
{
  let bytes = Buffer.from(toDXF(createDrawing().circle([1, 2], 3).build()));
  let handle;

  for (const x of [4, 8]) {
    const read = await dxfEditor.read(bytes);

    const edit = editDrawing({ file: "history.dxf", name: "Revision", sha256: read.sha256 }, (e) =>
      e.model((m) => m.layer("0", () => m.line([1, 1], [x, 2]))),
    ).build(read);

    bytes = dxfEditor.edit(bytes, edit, read);
    await compare("DXF edit history " + x, bytes);
    const back = await dxfEditor.read(bytes);
    const addition = back.edits[0].additions[0];
    assert.equal(back.model.entities.find((e) => e.mark)?.mark.handle, addition.handle);

    if (handle !== undefined) assert.equal(addition.handle, handle);
    handle = addition.handle;
  }
}

// Adding the first style to an existing drawing writes Standard as well.
// Its dictionary order differs from the order of MLEADERSTYLE objects.
{
  const bytes = Buffer.from(toDXF(createDrawing().line([0, 0], [1, 1]).build()));
  const read = await dxfEditor.read(bytes);
  const style = { textHeight: 0.1, arrowSize: 0.1, landing: 0.2, gap: 0.05 };

  const edit = editDrawing({ file: "notes.dxf", name: "Leaders", sha256: read.sha256 }, (e) =>
    e.model((m) => {
      m.leaderStyle({ name: "NOTES", ...style });
      m.layer("0", () => m.leader("OWN", { style: "NOTES", at: [10, 10], to: [5, 5] }));
    }),
  ).build(read);

  const written = dxfEditor.edit(bytes, edit, read);
  await compare("edited leader style dictionary", written);
}

const notes = createDrawing();

for (const [i, columns] of [
  { count: 2, height: 3 },
  { height: 2 },
  { heights: [2, 3], gutter: 0.5 },
].entries()) {
  notes.paragraph("FIRST\\NSECOND", { at: [0, i * 5], height: 0.2, width: 5, columns });
}

await compare("static and dynamic paragraph columns", toDXF(notes.build()));

const start = "0\nSECTION\n2\nENTITIES\n";
const end = "0\nENDSEC\n0\nEOF\n";

await compare(
  "group defaults and unknown records",
  start + "0\nLINE\n5\nAB\n8\n__proto__\n10\n1e-2\n20\n3\n0\nFUTURE\n5\nA3\n8\nL\n" + end,
);

await compare(
  "legacy code page",
  Buffer.from(
    "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n0\nENDSEC\n" +
      start +
      "0\nTEXT\n1\ncaf\xe9 \x80\n" +
      end,
    "latin1",
  ),
);

await compare(
  "mirrored arc and escaped text",
  start +
    "0\nARC\n10\n2\n20\n3\n40\n4\n50\n20\n51\n80\n230\n-1\n" +
    "0\nTEXT\n1\n^J\\u+0061\\U+D800\\U+0000\\M+10042\n" +
    end,
);

// Broken files read as TypeScript reads them, or are refused in its words.
for (const input of [
  "",
  "AutoCAD Binary DXF\r\n",
  "0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLTYPE\n" + end,
  "0\nSECTION\n2\nBLOCKS\n0\nBLOCK\n2\nA\n" + end,
  "0\nSECTION\n2\nOBJECTS\n0\nFIELD\n" + end,
  start + "0\nLWPOLYLINE\n90\n900000000\n10\n0\n20\n1\n" + end,
  start + "0\nHATCH\n91\n1000000000\n" + end,
  start + "0\nACAD_TABLE\n100\nAcDbTable\n91\n1000000000\n92\n1000000000\n" + end,
  start + "0\nLINE\n10\n",
  start + "0\nINSERT\n66\n1\n" + end,
  start + "0\nPOLYLINE\n" + end,
  start + "0\nMLINE\n73\n1\n11\n1\n" + end,
  start + "0\nVERTEX\n" + end,
  start + "0\nTEXT\n1\n" + "x".repeat(1048577) + "\n" + end,
]) {
  const refused = await readDXF(input, { geometry: true }).then(
    () => undefined,
    (error) => error.message,
  );

  if (refused === undefined) {
    await compare(JSON.stringify(input.slice(0, 60)), input);
    continue;
  }

  const result = run(input, true);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, `tsdraft-blood: ${refused}\n`);
}

for (const path of process.argv.slice(3)) {
  if (path === "--examples") {
    for (const source of ["outdoor-kitchen", "site-plan", "shower/shower", "plan-set/set"]) {
      const example = await import("../examples/" + source + ".ts");
      await compare(source, toDXF(example.default));

      for (const [name, xref] of Object.entries(example.xrefs ?? {})) {
        await compare(name, toDXF(xref));
      }
    }
  } else await compare(path, readFileSync(path), path);
}

console.log("Checked " + count + " standalone DXF reads against readDXF.");
