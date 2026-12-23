// Exercise the public byte-in/byte-out CLI with the same JSON as editDXF.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDrawing, dxfEditor, editDrawing, editDXF, toDXF } from "../src/index.ts";
import site from "../examples/site-plan.ts";
import kitchen from "../examples/outdoor-kitchen.ts";
import { annotations } from "./check-rewrite-dxf-annotations.mjs";

const binary = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/tsdraft-blood"));
const folder = mkdtempSync(join(tmpdir(), "tsdraft-rewrite-"));
const path = join(folder, "edit.json");
const input = join(folder, "input.dxf");
let checks = 0;

function run(bytes, edit) {
  writeFileSync(path, JSON.stringify(edit));
  const pipe = checks++ % 2 === 0;

  if (!pipe) writeFileSync(input, bytes);

  return spawnSync(binary, ["edit-dxf", path, pipe ? "-" : input], {
    input: pipe ? bytes : undefined,
    maxBuffer: 64 * 2 ** 20,
  });
}

function plan(read, draw, name = "revision") {
  return editDrawing({ file: "plan.dxf", name, sha256: read.sha256 }, draw).build(read);
}

function compare(label, bytes, read, draw, name) {
  const edit = plan(read, draw, name);
  const expected = Buffer.from(editDXF(bytes, edit, read));
  const result = run(bytes, edit);
  assert.equal(result.status, 0, label + " " + (result.error?.message ?? result.stderr.toString()));
  const actual = result.stdout;

  if (!actual.equals(expected)) {
    let i = 0;

    while (i < expected.length && actual[i] === expected[i]) i++;
    assert.fail(
      label +
        " differs at byte " +
        i +
        " " +
        JSON.stringify([
          expected.subarray(i, i + 96).toString(),
          actual.subarray(i, i + 96).toString(),
        ]),
    );
  }

  return actual;
}

function refuse(bytes, read, edit) {
  assert.throws(() => editDXF(bytes, edit, read));
  const result = run(bytes, edit);
  assert.ok(result.status > 0 && result.stdout.length === 0, JSON.stringify(edit));
}

try {
  const d = createDrawing({ units: "in" });
  d.layer("NOTES", { color: 3 });
  d.line([0, 0], [5, 7]);
  d.circle([10, 6], 3);
  d.text([4, 2], "Café");
  d.polyline([
    [0, 0],
    [4, 5],
    [6, 7],
  ]);
  d.arc([1, 2], 5, 15, 135);
  const source = toDXF(d.build()).replaceAll("\r\n", "\n").replace("0\nEOF", "0\r\nEOF");
  const bytes = Buffer.from("999\n?\n" + source + "tail");
  bytes[4] = 255;
  const read = await dxfEditor.read(bytes);
  const [line, circle, text, poly, arc] = read.model.entities.map((e) => e.handle);
  compare("unchanged", bytes, read);

  // Preserve an opaque vendor record and a comment between a line's ordinates.
  const opaque = Buffer.from(
    source
      .replace("0\nENDSEC\n0\r\nEOF", "0\nVENDOR_DATA\n1\n  raw^  \r\n0\nENDSEC\n0\r\nEOF")
      .replace("AcDbLine\n10\n0\n20", "AcDbLine\n10\n0\n999\r\nleave this alone\n20"),
  );

  assert.ok(opaque.includes("VENDOR_DATA") && opaque.includes("leave this alone"));
  compare("preserve opaque groups", opaque, await dxfEditor.read(opaque), (e) =>
    e.move([line], { by: [1, 2] }),
  );
  compare("move and erase", bytes, read, (e) => {
    e.move([line], { by: [2, 3] });
    e.erase(circle);
  });
  compare("scale turn translate", bytes, read, (e) =>
    e.move([line, circle, poly, arc, text], {
      scale: 1.25,
      rotate: 90,
      about: [3, 2],
      by: [0, -1],
    }),
  );
  compare("general rotation", bytes, read, (e) =>
    e.move([line, circle, arc], { rotate: -35, about: [0.3, -1] }),
  );
  compare("mirror", bytes, read, (e) =>
    e.mirror(
      [line, circle, poly, arc],
      [
        [1, 0],
        [1, 2],
      ],
    ),
  );
  compare("stretch", bytes, read, (e) =>
    e.stretch([line, poly], {
      window: [
        [4, 6],
        [7, 9],
      ],
      by: [1, 3],
    }),
  );
  compare("vertices", bytes, read, (e) =>
    e.vertices(poly, {
      points: [
        [1, 1],
        [2, 2],
        [5, 4],
      ],
      bulges: [0, 0.25],
    }),
  );
  compare("stretch picked points", bytes, read, (e) =>
    e.stretch([text, circle], {
      window: [
        [1, 1],
        [7, 7],
      ],
      by: [2, 3],
    }),
  );
  compare("more vertices", bytes, read, (e) =>
    e.vertices(poly, {
      points: [
        [1, 1],
        [2, 2],
        [4, 7],
        [10, 12],
      ],
      bulges: [0.5, 0, 0],
    }),
  );
  compare("change", bytes, read, (e) => {
    e.change(line, { color: 4, layer: "notes", lineweight: 25, linetypeScale: 2 });
    e.change(text, { text: { replace: ["Café", "North Ø"] }, height: 1 });
    e.layer("NOTES", { locked: true, plot: false, on: false, trueColor: 0x0099bc });
  });
  compare("copy", bytes, read, (e) => e.copy([text, line, arc], { by: [2, 3] }));

  const changed = compare("add and copy", bytes, read, (e) => {
    e.copy([text], { by: [2, 3] });
    e.erase(circle);
    e.model((m) => m.text([4, 5], "新しい Ø"));
  });

  const after = await dxfEditor.read(changed);

  const replay = compare("change addition kind", changed, after, (e) =>
    e.model((m) => m.line([2, 0], [5, 7])),
  );

  const newer = await dxfEditor.read(replay);
  compare("reuse handle", replay, newer, (e) => e.model((m) => m.line([3, 1], [6, 8])));
  compare("drop addition", replay, newer);

  const edited = compare(
    "another author moves addition",
    replay,
    newer,
    (e) => e.move([newer.model.entities.at(-1).handle], { by: [1, 1] }),
    "review",
  );

  const reviewed = await dxfEditor.read(edited);
  refuse(
    edited,
    reviewed,
    plan(reviewed, (e) => e.model((m) => m.line([4, 1], [7, 8]))),
  );

  const stale = Buffer.from(
    source.replace(/(\$HANDSEED\n5\n)[0-9A-F]+/, (_, prefix) => prefix + "1"),
  );

  const staleRead = await dxfEditor.read(stale);
  refuse(
    stale,
    staleRead,
    plan(staleRead, (e) => e.model((m) => m.line([1, 2], [3, 4]))),
  );
  compare("another edit name", replay, newer, (e) => e.model((m) => m.circle([2, 2], 3)), "second");
  refuse(
    bytes,
    read,
    plan(read, (e) => e.erase("FFFFFFFF")),
  );
  refuse(
    bytes,
    read,
    plan(read, (e) => e.change(line, { layer: "MISSING" })),
  );
  refuse(
    bytes,
    read,
    plan(read, (e) => e.change(text, { text: { replace: ["absent", "other"] } })),
  );

  const newLayer = compare("new layer", bytes, read, (e) =>
    e.model((m) => m.layer("NEW", { color: 5 }, () => m.line([1, 2], [3, 4]))),
  );

  compare("keep layer on replay", newLayer, await dxfEditor.read(newLayer), (e) =>
    e.model((m) => m.layer("NEW", {}, () => m.line([2, 3], [5, 6]))),
  );

  const referenceLayer = toDXF(d.build())
    .replace("9\r\n$HANDSEED", () => "9\r\n$VISRETAIN\r\n70\r\n000\r\n9\r\n$HANDSEED")
    .replace(
      /(2\r\n)NOTES(\r\n[^]*?390\r\n[0-9A-F]+\r\n)/,
      "$1BASE|NOTES$21001\r\nAcXRefLayerPropertyOverride\r\n1071\r\n0\r\n",
    );

  const layerAndLine = (e) => {
    e.layer("BASE|NOTES", { color: 4 });
    e.model((m) => m.line([5, 6], [7, 8]));
  };

  const fileLayer = Buffer.from(referenceLayer);
  compare("xref layer with addition", fileLayer, await dxfEditor.read(fileLayer), layerAndLine);
  const bad = Buffer.from(referenceLayer.replace("$HANDSEED\r\n", () => "$HANDSEED \r\n"));
  const badRead = await dxfEditor.read(bad);
  refuse(bad, badRead, plan(badRead, layerAndLine));
  const curves = createDrawing({ units: "in" });

  function details(m) {
    m.point([4, 6]);
    m.ellipse([3, 1], [2, 0.5], 0.6);
    m.paragraph("Hello", { at: [3, 4], width: 9, height: 1 });
  }

  details(curves);
  const detailFile = Buffer.from(toDXF(curves.build()));
  const detail = await dxfEditor.read(detailFile);
  const handles = detail.model.entities.map((e) => e.handle);
  compare("more geometry", detailFile, detail, (e) =>
    e.move(handles, { scale: 2, rotate: 55, about: [3, 1] }),
  );
  compare("copy geometry", detailFile, detail, (e) => e.copy(handles, { by: [2, 4] }));
  compare("paragraph", detailFile, detail, (e) =>
    e.change(handles[2], { text: "A".repeat(299), height: 2, width: 8 }),
  );
  compare("add geometry types", detailFile, detail, (e) => e.model(details));
  const host = createDrawing({ units: "ft" });
  host.xref("BASE", "base.dwg", { attach: true });
  host.insert("BASE", [0, 0]);
  host.block("TAG", {}, () => host.attribute("NO", [0, 0], { value: "1", height: 0.25 }));
  host.insert("TAG", [5, 5], { attributes: { NO: "7" } });
  host.layer("RED", { color: 1 });
  host.layout("S", { paper: "ARCH B" }, (sheet) =>
    sheet.viewport([1, 1], 7, 10, { center: [5, 2.5], ratio: 12 }),
  );
  host.layout("S2", { paper: "ARCH B" }, () => host.line([5, 6], [7, 8]));
  const hostFile = Buffer.from(toDXF(host.build()));
  const sheet = await dxfEditor.read(hostFile);
  const viewport = sheet.layouts[0].viewports[0].handle;
  const tag = sheet.model.entities.find((e) => e.block === "TAG").handle;

  const paper = compare("model and layouts", hostFile, sheet, (e) => {
    e.model((m) => m.line([2, 3], [4, 5]));
    e.layout("S", (m) => m.line([1, 2], [3, 4]));
    e.layout("S2", (m) => m.circle([3, 4], 2));
  });

  const printed = await dxfEditor.read(paper);
  compare("replay layouts", paper, printed, (e) => e.layout("S2", (m) => m.circle([4, 5], 1)));
  compare("copy on layout", hostFile, sheet, (e) =>
    e.copy([sheet.layouts[1].entities[0].handle], { by: [3, 4] }),
  );
  compare("xref", hostFile, sheet, (e) => e.xref("base", { path: "D:/Other/base.dwg" }));
  compare("move insert", hostFile, sheet, (e) =>
    e.move([tag], { by: [5, 6], about: [0, 0], rotate: 90, scale: 2 }),
  );
  compare("stretch insert", hostFile, sheet, (e) =>
    e.stretch([tag], {
      window: [
        [4, 4],
        [7, 7],
      ],
      by: [3, 2],
    }),
  );
  compare("move viewport", hostFile, sheet, (e) => e.move([viewport], { by: [1, 2] }));
  compare("copy insert", hostFile, sheet, (e) => e.copy([tag], { by: [1, 2] }));
  compare("copy insert and add", hostFile, sheet, (e) => {
    e.copy([tag], { by: [1, 2] });
    e.model((m) => m.line([1, 2], [3, 4]));
  });
  compare("erase insert", hostFile, sheet, (e) => e.erase(tag));
  compare("attributes", hostFile, sheet, (e) =>
    e.change(tag, { attributes: { NO: "NEW" }, color: 4 }),
  );
  compare("viewport", hostFile, sheet, (e) =>
    e.viewport(viewport, {
      center: [1.2, 4],
      corner: [2, 3],
      width: 8,
      height: 9,
      ratio: 2,
      twist: 32,
      on: false,
      freeze: ["RED"],
    }),
  );
  refuse(
    hostFile,
    sheet,
    plan(sheet, (e) => e.change(tag, { attributes: { MISSING: "x" } })),
  );
  refuse(
    hostFile,
    sheet,
    plan(sheet, (e) => e.layer("0", { frozen: true })),
  );
  refuse(
    hostFile,
    sheet,
    plan(sheet, (e) => {
      e.move([tag], { by: [2, 1] });
      e.change(tag, { color: 2 });
    }),
  );

  for (const drawing of [site, kitchen]) {
    const file = Buffer.from(toDXF(drawing));
    const original = await dxfEditor.read(file);
    const lines = original.model.entities.filter((e) => e.kind === "line").map((e) => e.handle);
    assert.ok(lines.length > 0);

    const notation = (e) =>
      e.model((m) => {
        const suffix = drawing === site ? "-1in-10ft" : "";
        m.linearDimension([0, 0], [100, 0], [0, 16], { style: "DIMS" + suffix });
        m.leader("NEW", { style: "NOTES" + suffix, at: [60, 30], to: [25, 10] });

        if (drawing === site) m.insert("TREE", [15, 20]);
      });

    const annotated = compare("reuse drawing styles", file, original, notation);
    compare("replay drawing annotations", annotated, await dxfEditor.read(annotated), notation);
    compare("copy all lines", file, original, (e) => e.copy(lines, { by: [100, -20] }));
    compare("move all lines", file, original, (e) => e.move(lines, { by: [2, 4] }));
    compare("erase a line", file, original, (e) => e.erase(lines[0]));
    compare("add geometry", file, original, (e) =>
      e.model((m) => {
        m.line([2, 3], [4, 5], { id: "test", color: 3 });
        m.circle([1, 2], 2);
        m.text([4, 5], "新しい Ø");
        m.polyline(
          [
            [0, 0],
            [1, 1],
            [2, 0],
          ],
          true,
        );
      }),
    );
  }

  await annotations(compare, refuse, plan);
  console.log(checks + " direct DXF edit comparisons passed");
} finally {
  rmSync(folder, { recursive: true, force: true });
}
