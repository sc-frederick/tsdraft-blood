// Compare parsed wire models, including the metadata of omitted spaces.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, fromJSON, readDXF, toDXF } from "../src/index.ts";
import { withFields, mtextHandles } from "../test/fields-dxf.ts";
import { frameFile, frameData, linkedFrame } from "../test/ole-drawing.ts";
import { PART_AREA, partDrawing } from "../test/part-drawing.ts";
import { cadFixtures } from "./check-cad-dxf.mjs";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const dir = mkdtempSync(join(tmpdir(), "tsdraft-read-part-"));
const file = join(dir, "options.json");
const area = { geometry: true, only: { areas: [PART_AREA] } };
let count = 0;

function run(input, options, path = "-") {
  writeFileSync(file, JSON.stringify(options));

  if (path !== "-") writeFileSync(path, input);

  return spawnSync(binary, ["read-dxf", "--options", file, path], {
    input: path === "-" ? input : undefined,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

async function compare(label, dxf, options, path = "-") {
  const input = Buffer.from(dxf);
  const expected = JSON.parse(JSON.stringify(await readDXF(input, options)));
  const result = run(input, options, path);
  assert.equal(result.status, 0, label + " " + (result.error?.message ?? result.stderr));
  assert.deepEqual(JSON.parse(result.stdout), expected, label);
  count++;
}

try {
  const part = toDXF(partDrawing());
  await compare(
    "mixed layout and area",
    part,
    { geometry: true, only: { layouts: ["a", "B", "A"], areas: [PART_AREA] } },
    join(dir, "plan.dxf"),
  );
  await compare("missing layout ignored for census", part, { only: { layouts: ["Missing"] } });
  await compare("no viewports", part, { geometry: true, only: { layouts: ["C"] } });
  await compare("area only", part, area);
  await compare("requested blocks", part, { blocks: ["000b", "010", "B", "0000"] });
  await compare("named blocks with area", part, { ...area, blocks: ["ff", "00A", "FF"] });
  // Arrays spend one item per copy, so three small records can exercise
  // both 400,000-item budgets without generating a large file.
  const array = "0\nINSERT\n2\nDETAIL\n70\n1000\n71\n350\n44\n1\n45\n1\n";

  const blocks =
    "0\nSECTION\n2\nBLOCKS\n" +
    ["A", "B", "C"]
      .map(
        (handle) =>
          "0\nBLOCK\n330\n" + handle + "\n2\nPART" + handle + "\n" + array + "0\nENDBLK\n",
      )
      .join("") +
    "0\nENDSEC\n0\nSECTION\n2\nENTITIES\n" +
    array.repeat(2) +
    "0\nENDSEC\n0\nEOF\n";

  for (const options of [
    {},
    { blocks: ["00b"] },
    { blocks: ["A", "B"] },
    { geometry: true, blocks: ["C"] },
  ]) {
    await compare("item budgets " + JSON.stringify(options), blocks, options);
  }

  const offset = part.indexOf("*Paper_Space0");
  assert.ok(offset >= 0);

  const renumbered =
    part.slice(0, offset) + part.slice(offset).replaceAll(/\n69\r\n[12]\r\n/g, "\n69\r\n0\r\n");

  assert.notEqual(renumbered, part);
  await compare("paper viewport numbered zero", renumbered, {
    geometry: true,
    only: { layouts: ["B"] },
  });
  const d = createDrawing();
  d.layout("Straße", { paper: "ARCH D" }, () => d.line([0, 0], [3, 4]));
  await compare("folded layout names", toDXF(d.build()), {
    geometry: true,
    only: { layouts: ["straße", "Straße"] },
  });
  const notes = createDrawing();
  notes.paragraph("Tab A", { height: 0.2, at: [1, 1] });
  notes.paragraph("B", { height: 0.2, at: [1, 3] });
  notes.paragraph("Bad match", { height: 0.2, at: [1, 5] });
  const base = toDXF(notes.build());
  const handles = mtextHandles(base);

  const spec = {
    template: "Tab %<\\_FldIdx 0>%",
    parts: [{ code: "\\AcVar ctab", value: "A", evaluation: 63 }],
  };

  const fields = withFields(base, {
    [handles.get("Tab A")]: spec,
    [handles.get("B")]: {
      template: "%<\\_FldIdx 0>%",
      parts: [{ code: "\\AcVar SaveDate", value: "B", evaluation: 32 }],
    },
    [handles.get("Bad match")]: handles.get("Tab A"),
  });

  for (const options of [
    {},
    { geometry: true },
    { geometry: true, fieldText: false },
    {
      geometry: true,
      only: {
        areas: [
          [
            [90, 0],
            [91, 1],
          ],
        ],
      },
    },
  ]) {
    await compare("field census and text " + JSON.stringify(options), fields, options);
  }

  const cited = createDrawing({ units: "in" });
  cited.block("NOTE", {}, () => cited.paragraph("Block A", { at: [1, 2], height: 0.1 }));
  cited.layout("Sheet", { paper: "ARCH D" }, () =>
    cited.paragraph("Layout A", { at: [1, 3], height: 0.1 }),
  );
  cited.layout("Other", { paper: "ARCH D" }, () =>
    cited.paragraph("Other A", { at: [1, 5], height: 0.1 }),
  );
  const sheets = toDXF(cited.build());
  const ids = mtextHandles(sheets);

  const citedFields = withFields(
    sheets,
    Object.fromEntries(
      ["Block", "Layout", "Other"].map((prefix) => [
        ids.get(prefix + " A"),
        { ...spec, template: prefix + " %<\\_FldIdx 0>%" },
      ]),
    ),
  );

  await compare("fields on a block and layouts", citedFields, {
    geometry: true,
    only: { layouts: ["Other"] },
  });
  await compare("fields on a block in census", citedFields, {});
  const ole = { geometry: true, oleObjects: true, olePictures: true };

  for (const bits of [24, 32]) {
    const bitmap = frameFile(frameData(bits));

    for (const options of [
      {},
      { geometry: true },
      { geometry: true, olePictures: true },
      { ...ole, only: { layouts: ["A"] } },
      ole,
      area,
    ]) {
      await compare("static picture " + bits + " " + JSON.stringify(options), bitmap, options);
    }
  }

  for (const id of [0x315, 0x316, 0x20810, 0x20830, 0x20821]) {
    const data = frameData();
    data.writeUInt32LE(id, 128 + 512 + 80);
    await compare("embedded class " + id, frameFile(data), { geometry: true, oleObjects: true });
  }

  for (const [source, range] of [
    ["C:\\Records\\A.xlsx", false],
    ["\\\\share\\Études\\表.xlsx", true],
    ["X:\\" + "a\\".repeat(2230) + "A.xlsx", true],
  ]) {
    await compare("linked metadata", frameFile(linkedFrame(source, range)), ole);
  }

  for (const [at, word] of [
    [0, 0],
    [124, 0],
    [128, 0],
    [128 + 48, 0xffffffff],
    [128 + 1024, 0],
    [128 + 640 + 116, 0],
    [128 + 640 + 72, 1],
  ]) {
    const data = frameData();
    data.writeUInt32LE(word, at);
    await compare("damaged picture " + at, frameFile(data), ole);
  }

  const broken = linkedFrame("D:\\Data.xlsx", true);
  const first = broken.readUInt32LE(128 + 640 + 116);

  for (const [offset, word] of [
    [60, 1],
    [64, 0xffffffff],
    [512 + 120, 32],
    [1536 + 4 * first, first],
    [2048 + 64 * first, 0],
  ]) {
    const bytes = Buffer.from(broken);
    bytes.writeUInt32LE(word, 128 + offset);
    await compare("damaged link " + offset, frameFile(bytes), ole);
  }

  for (const [name, input] of cadFixtures) {
    await compare(name, toDXF(fromJSON(input)), area);
  }

  for (const options of [
    { blocks: [42] },
    { blocks: [""] },
    { blocks: ["xx"] },
    { blocks: ["abcdefabcdefabcde"] },
    { blocks: Array(6001).fill("a") },
    { blocks: {} },
    ...[
      {},
      null,
      42,
      { layouts: ["Model"] },
      { layouts: ["Missing"] },
      { layouts: [true] },
      { layouts: "A" },
      { areas: [[1, 2]] },
      {
        areas: [
          [
            [1, 2],
            [3, "4"],
          ],
        ],
      },
      { areas: Array(1025).fill(PART_AREA) },
    ].map((only) => ({ geometry: true, only })),
  ]) {
    await assert.rejects(readDXF(Buffer.from(part), options));
    const result = run(part, options);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, "");
  }

  if (process.argv.includes("--examples")) {
    for (const source of ["outdoor-kitchen", "site-plan", "shower/shower", "plan-set/set"]) {
      const example = await import("../examples/" + source + ".ts");
      const dxf = toDXF(example.default);
      const read = await readDXF(Buffer.from(dxf));
      await compare(source + " area", dxf, area);

      if (read.layouts.length)
        await compare(source + " layout", dxf, {
          geometry: true,
          only: { layouts: [read.layouts[0].name] },
        });
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("Checked " + count + " standalone DXF reads with options against readDXF.");
