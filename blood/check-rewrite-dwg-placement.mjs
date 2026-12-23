// Exercise the standalone writer and read back both the geometry and
// references. Each fixture also compares all bytes against editDWG.
import assert from "node:assert/strict";
import { createDrawing, readDWG, toDWG } from "../src/index.ts";

export async function placement(fixture, reject, readBack) {
  const d = createDrawing({ units: "in" });
  d.textStyle({ name: "CAPS", font: "romans.shx" });
  d.textStyle({ name: "TITLE", font: "Arial" });
  d.text([1, 9], "gjp", { height: 1.5, style: "CAPS", rotation: 270 });
  d.text([4, 7], "Agate Ø", {
    height: 0.7,
    style: "TITLE",
    align: "center",
    valign: "middle",
    rotation: 30,
  });
  d.paragraph("Room 40", { at: [2, 1], height: 1, width: 14 });
  d.paragraph("A\\PB", {
    at: [1, 3],
    height: 0.25,
    width: 4,
    align: "right",
    valign: "bottom",
    rotation: 115,
  });
  d.block("Door", {}, () => {
    d.attribute("TAG", [0, 0], { value: "D1", height: 0.5 });
    d.attribute("NO", [1, 2], { value: "105", height: 0.25, align: "right" });
  });
  d.insert("Door", [5, 6], { attributes: { NO: "104" } });
  d.insert("Door", [9, 2], { scale: [-1, 1], rotation: 30 });
  d.paragraph("Left\\NRight", {
    at: [0, 0],
    width: 10,
    height: 1,
    columns: { count: 2, height: 4, gutter: 1 },
  });
  const input = toDWG(d.build());
  const sheet = await fixture(input);
  const handles = sheet.read.model.entities.map((e) => e.handle);
  const columns = handles.pop();

  const axis = [
    [-2, 2],
    [5, 10],
  ];

  sheet.compare("reflect SHX text and attachments vertically", (q) =>
    q.mirror(handles, [
      [8, 0],
      [8, 2],
    ]),
  );
  sheet.compare("reflect text horizontally", (q) =>
    q.mirror(handles, [
      [0, 8],
      [2, 8],
    ]),
  );

  const copies = sheet.compare("copy readable text and reversed attributes", (q) =>
    q.copy(handles, { mirror: axis, by: [1, 2] }),
  );

  await readBack(copies, "copied text and insert labels");
  reject(
    input,
    sheet.edit((q) => q.mirror([columns], axis)),
    "mirrored paragraph in columns",
  );

  const base = createDrawing({ units: "in" });
  base.layout("S", { paper: "ARCH B" }, () => {});
  const image = (m) => m.image("maps/aerial.png", [0, 0], { pixels: [40, 30], width: 4 });
  const page = (m) => m.underlay("details.pdf", [4, 5], { pageSize: [12, 7] });

  const both = (m) => {
    image(m);
    page(m);
  };

  const plan = await fixture(toDWG(base.build()));

  const curves = plan.compare("new spline and patterned hatch", (q) =>
    q.model((m) => {
      m.spline(
        [
          [0, 0],
          [2, 4],
          [4, 3],
          [5, 6],
        ],
        { startTangent: [1, 3], endTangent: [4, 0] },
      );
      m.hatch(
        [
          [2, 1],
          [11, 1],
          [11, 9],
          [2, 9],
        ],
        { pattern: { spacing: 0.5, angle: 30 } },
      );
    }),
  );

  await readBack(curves, "spline and patterned hatch");

  const shared = plan.compare("shared raster and PDF definitions", (q) => {
    q.model(both);
    q.layout("S", both);
  });

  await readBack(shared, "shared model and layout references");
  const read = await readDWG(shared, { geometry: true });
  assert.deepEqual(
    read.images.map((d) => d.images),
    [2],
  );
  assert.deepEqual(
    read.underlays.map((d) => d.underlays),
    [2],
  );

  const seeded = createDrawing({ units: "in" });
  both(seeded);
  const held = await fixture(toDWG(seeded.build()));
  held.compare("extend existing media reactor lists", (q) => q.model(both));

  const named = held.compare("separate same-name files in another folder", (q) =>
    q.model((m) => {
      m.image("other/aerial.png", [2, 5], { pixels: [40, 30], width: 4 });
      m.underlay("other/details.pdf", [4, 5], { pageSize: [12, 7] });
    }),
  );

  await readBack(named, "new names for media definitions");
}
