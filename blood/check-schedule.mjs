import assert from "node:assert/strict";
import { createDrawing, readDWG, readDXF, readSchedule, toDWG, toDXF } from "../src/index.ts";
import { EditError } from "../src/edit/model.ts";
import { rowPlan } from "../src/edit/schedule.ts";
import { scheduleAPI } from "./schedule.mjs";

function table(d) {
  d.polyline(
    [
      [0, 0],
      [12, 0],
      [12, 6],
      [0, 6],
    ],
    true,
  );
  d.line([0, 4], [12, 4]);
  d.line([0, 2], [7, 2]);
  d.line([4, 0], [4, 4]);
  d.line([7, 4], [7, 0]);
  d.text([6, 5], "Heading", { align: "center", height: 0.3 });
  d.circle([2, 3], 0.25);
  d.text([0.5, 2.3], "lower", { height: 0.2 });
  d.text([0.5, 3.1], "upper", { height: 0.2 });
  d.text([2.5, 3.1], "next", { height: 0.2 });
  d.paragraph("{\\C2;REV~}\\P\\S1#2;", { at: [4.3, 3.8], height: 0.2 });
  d.arc([10, 3], 0.6, 270, 90);
  d.ellipse([10, 1], [1, 0], 0.4);
  d.polyline(
    [
      [8, 2],
      [9, 2],
      [9, 2.5],
      [8, 2.5],
    ],
    true,
  );
  d.line([-5, 5], [4, 5]);
}

export async function checkSchedule(call) {
  let hits = 0;

  const api = scheduleAPI((name, ...args) => {
    assert.equal(name, "tsdraft_schedule");
    const bytes = call(name, ...args);

    if (bytes?.length > 4) hits++;

    return bytes;
  });

  const window = [
    [13, 7],
    [-1, -1],
  ];

  function same(read, where = { window }) {
    const expected = readSchedule(read, where);
    const before = hits;
    const actual = api.readSchedule(read, where);
    assert.equal(hits, before + 1, "Blood must read this schedule");
    assert.deepStrictEqual(actual, expected);
    const json = JSON.stringify(read);
    const parsed = api.readScheduleJSON(json, where);
    assert.equal(hits, before + 2, "Blood must read this serialized schedule");
    assert.deepStrictEqual(parsed, readSchedule(JSON.parse(json), where));

    return actual;
  }

  function plan(read, rows, revise = [], layout) {
    const json = JSON.stringify(read);
    const where = layout ? { window, layout } : { window };
    const expected = rowPlan(JSON.parse(json), where, rows, { revise });
    const request = JSON.parse(JSON.stringify({ ...where, rows, revise }));
    const before = hits;
    const actual = api.scheduleRowsJSON(json, request);
    assert.equal(hits, before + 1, "Blood must plan the row changes");
    assert.deepStrictEqual(actual, expected);
  }

  const d = createDrawing({ units: "in" });
  table(d);
  d.layout("A-101", { paper: "ARCH D" }, () => table(d));
  const drawing = d.build();
  const dxf = await readDXF(toDXF(drawing), { geometry: true });
  const dwg = await readDWG(toDWG(drawing), { geometry: true });

  for (const read of [dxf, dwg]) {
    const grid = same(read);
    assert.deepStrictEqual(grid.rows, [6, 4, 2, 0]);
    assert.equal(grid.cells[0].columns, 3);
    assert.equal(grid.cells[1].text, "upper\nnext\nlower");
    assert.equal(grid.cells[3].rows, 2);
    same(read, { window, layout: "a-101" });
    plan(read, { after: 0, cells: ["SECOND"] });
    plan(
      read,
      [
        { before: 0, cells: ["NEW"] },
        { after: 1, cells: [undefined, undefined, undefined] },
      ],
      [{ row: 0, cells: ["REVISED"] }],
      "a-101",
    );
    plan(read, [], [{ row: 1, cells: ["", "TEST", undefined] }]);
    plan(read, { after: 1, cells: [undefined, "OTHER", undefined] });
  }

  const json = JSON.stringify(dxf);

  const rejected = [
    { rows: { after: 1, cells: ["ONE"] } },
    { rows: { after: 1, cells: ["many", null, null] } },
    { rows: { after: 1, cells: [null, null, "merged"] } },
    {
      rows: [],
      revise: [
        { row: 0, cells: ["x"] },
        { row: 0, cells: ["y"] },
      ],
    },
    {
      rows: [
        { after: 0, cells: [null] },
        { before: 1, cells: [null, null, null] },
      ],
    },
    { rows: { after: 2, cells: [null, null, null] } },
  ];

  for (const request of rejected) {
    const before = hits;
    assert.throws(() => api.scheduleRowsJSON(json, { window, ...request }), EditError);
    assert.equal(hits, before, "Blood declined the invalid plan");
  }

  const template = dxf.model.entities.find((e) => e.kind === "line");
  const paragraph = dxf.model.entities.find((e) => e.kind === "mtext");
  const text = dxf.model.entities.find((e) => e.kind === "text");

  function model(entities) {
    return {
      ...dxf,
      model: {
        ...dxf.model,
        entities: entities.map((e, i) => ({
          ...e,
          handle: (i + 10).toString(16).padStart(5, "0"),
        })),
      },
    };
  }

  const line = (x, y, u, v) => ({ ...template, from: [x, y], to: [u, v] });
  const frame = [line(0, 0, 12, 0), line(0, 6, 12, 6), line(0, 0, 0, 6), line(12, 0, 12, 6)];

  const mixed = model([
    ...frame,
    line(4, 0, 4, 3),
    line(4.001, 3, 4, 6),
    line(0, 3, 5, 3),
    line(5.001, 3, 12, 3),
    { ...paragraph, at: [1, 5], value: "{\\C1;room}\\~\\U+00B0\\P\\S2\\;3^4;\\{ok\\}\t\nX\u0001" },
    {
      ...text,
      at: [3.9, 1],
      stored: [3.9, 1],
      alignAt: [3.9, 1],
      value: "%%uLONG%%u",
      startFrom: "file",
    },
  ]);

  // Large enough that the first buffer holds only the size.
  const wide = model(
    Array.from({ length: 31 }, (_, i) => [
      line(0, i / 5, 12, i / 5),
      line(i / 2.5, 0, i / 2.5, 6),
    ]).flat(),
  );

  let attempts = 0;

  const retry = scheduleAPI((...args) => {
    attempts++;

    return call(...args);
  });

  assert.deepStrictEqual(retry.readSchedule(wide, { window }), readSchedule(wide, { window }));
  assert.equal(attempts, 2);
  const sample = same(mixed);
  assert.equal(sample.handles[0], "A");
  assert.equal(sample.cells[0].text, "room °\n2\\;3/4{ok}\t\nX");
  assert.equal(sample.cells[3].text, "%%uLONG%%u");
  plan(
    mixed,
    [],
    [
      { row: 0, cells: ["{TITLE} %%d\nnext", undefined] },
      { row: 1, cells: [undefined, "new"] },
    ],
  );
  plan(
    mixed,
    [
      { after: 0, cells: ["sec", undefined] },
      { after: 0, cells: ["third", undefined] },
    ],
    [{ row: 1, cells: [undefined, "moved"] }],
  );
  plan(mixed, [
    { before: 0, cells: [undefined, ""] },
    { after: 1, cells: ["", "last"] },
  ]);
  const without = await readDXF(toDXF(drawing));

  function bad(read, where, pattern) {
    const before = hits;
    assert.throws(
      () => api.readSchedule(read, where),
      (e) => e instanceof EditError && pattern.test(e.message),
    );
    assert.equal(hits, before);
  }

  bad(without, { window }, /no geometry/);
  bad(dxf, { window, layout: "absent" }, /no layout/);
  bad(dxf, { window: [[0, 0]] }, /two corners/);
  bad(
    dxf,
    {
      window: [
        [70, 70],
        [80, 80],
      ],
    },
    /no grid/,
  );
  bad(model([...frame, line(0, 3, 4, 3), line(4, 3, 4, 6)]), { window }, /not a rectangle/);
  bad(
    model([
      ...frame,
      line(1, 1, 6, 1),
      line(1, 5, 6, 5),
      line(1, 1, 1, 5),
      line(3, 1, 3, 5),
      line(6, 1, 6, 5),
    ]),
    { window },
    /stand apart/,
  );
  bad(
    model([
      ...frame,
      ...Array.from({ length: 501 }, (_, i) => line(i / 50, 0, i / 50, 6)),
      ...Array.from({ length: 501 }, (_, i) => line(0, i / 100, 12, i / 100)),
    ]),
    { window },
    /250000 cells/,
  );
  bad(
    model([
      ...frame,
      ...Array.from({ length: 2000 }, (_, i) => line((i + 1) / 200, 0, (i + 1) / 200, 6)),
    ]),
    { window },
    /2000 edges/,
  );
  bad(model([...frame, { ...paragraph, at: [12.5, 4] }]), { window }, /beside its columns/);
  const host = scheduleAPI(() => assert.fail("an accessor reached Blood"));
  let accesses = 0;
  assert.deepStrictEqual(
    host.readSchedule(dxf, {
      get window() {
        accesses++;

        return window;
      },
    }),
    readSchedule(dxf, { window }),
  );
  assert.equal(accesses, 1);
}
