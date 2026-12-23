// Check the entity before #add installs any shared options.
import assert from "node:assert/strict";
import { createDrawing } from "../src/index.ts";
import { requestBytes } from "./response.mjs";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const ordinary = { name: "Schedule", textHeight: 1 };
const blocks = ["Tag", "Détail"];

const textStyles = [
  { name: "Body", font: "Arial" },
  { name: "Plot", font: "romans.shx" },
];

function reference({ dxf, layer, options, tableStyle }) {
  const d = createDrawing({ units: "in", dxf });

  if (dxf === "R2018") {
    for (const name of blocks) d.block(name, {}, () => d.circle([0, 0], 1));

    for (const style of textStyles) d.textStyle(style);
    d.tableStyle(tableStyle);
  }

  d.layer(layer, {}, () => d.table(options));
  const { id: _id, color: _color, ...entity } = d.build().entities[0];

  return entity;
}

export function checkAuthorTable(call) {
  let retries = 0;

  function compare(fields, tableStyle = ordinary, dxf = "R2018") {
    const options = { style: "schedule", at: [0, 0], columns: [4], rows: [["A"]], ...fields };

    const request = {
      op: "table",
      dxf,
      layer: "Notes",
      args: [],
      options,
      tableStyle,
      textStyles,
      blocks,
    };

    const json = JSON.stringify(request, (_, v) => (Object.is(v, -0) ? JSON.rawJSON("-0") : v));
    let expected;

    try {
      expected = reference(request);
    } catch (error) {
      assert.equal(error.name, "DrawingError", json.slice(0, 320));
    }

    const data = requestBytes(
      (...args) => {
        const result = call(...args);

        if (result?.length === 4) retries++;

        return result;
      },
      "tsdraft_author",
      encoder.encode(json),
      64,
      32 << 20,
    );

    const actual = data && JSON.parse(decoder.decode(data));
    assert.deepEqual(actual, expected, json.slice(0, 320));

    return actual;
  }

  const sheet = compare(
    {
      id: "schedule-1",
      color: "ByLayer",
      at: [-0, Number.MIN_VALUE],
      rotation: -22.5,
      columns: [8, 4, 2],
      title: { block: "tag", blockScale: 0.25, fill: 1 },
      titleHeight: 3,
      header: [
        { columnSpan: 2, text: "First\\PSecond", align: "center" },
        null,
        { block: "DÉTAIL" },
      ],
      headerHeight: 2,
      rows: [
        [{ text: "%%c", rowSpan: 2, textHeight: 0.75, color: 255, valign: "top" }, {}, "B"],
        [null, { block: "TAG", columnSpan: 2 }, null],
      ],
      rowHeights: [null, 4],
    },
    { ...ordinary, data: { textStyle: "Body" } },
  );

  assert.equal(sheet.title.block, "Tag");
  assert.equal(sheet.header[2].block, "Détail");
  assert.equal(sheet.rows[1][1].block, "Tag");
  assert(Object.is(sheet.at[0], -0));
  assert.equal(sheet.style, ordinary.name);
  assert(!Object.hasOwn(compare({ rotation: -0 }), "rotation"));
  assert.equal(compare({ rotation: -Number.MIN_VALUE }).rotation, -Number.MIN_VALUE);
  assert.equal(compare({ rotation: 1e308 }).rotation, 1e308);
  compare({ rows: [], title: "" });
  compare({ rows: [], header: ["Heading"] });
  compare({ columns: Array(1000).fill(1), rows: [], title: "Wide" });
  compare({ columns: Array(1001).fill(1), rows: [], title: "Too wide" });
  compare({ columns: Array(1000).fill(1), rows: Array(101).fill([]) });
  compare({}, ordinary, "R12");
  compare({}, { ...ordinary, textHeight: 6e99 });
  compare({ at: [8e99, 0], columns: [4e99] });
  compare({ columns: [9e99, 9e99], rows: [["A", "B"]] });
  compare({ rows: [["A"], ["B"]], rowHeights: [9e99, 9e99] });
  compare({ rotation: 45, columns: [9.1421356237309473e99], rowHeights: [5e99] });

  for (const width of [0.5, 0.5000004, 0.5000006]) {
    compare({ columns: [width] }, { ...ordinary, horizontalMargin: 0.25 });
  }

  const diameter = { ...ordinary, textStyle: "Body", header: { textStyle: "Standard" } };
  compare({ header: ["%%c"] }, diameter);
  compare({ title: "%%c", rows: [["%%C"]] }, diameter);
  compare({ rows: [[{ text: "%%c" }]] }, { ...ordinary, textStyle: "Plot" });
  compare({ rows: [["%%c"]] });

  for (const text of [
    "",
    "A\\PB",
    "{\\C3;A}",
    "\\",
    "\n",
    "👋",
    "{unclosed",
    "\\H0;bad",
    "\u0001",
    "\\unknown",
  ]) {
    compare({ rows: [[text]] });
    compare({ title: { text } });
  }

  for (const fields of [
    { at: [0] },
    { at: [0, true] },
    { at: [0, 1e100] },
    { rotation: "0" },
    { rotation: null },
    { columns: [] },
    { columns: [true] },
    { rows: [] },
    { rows: [null] },
    { title: null },
    { title: { columnSpan: 1 } },
    { titleHeight: 1 },
    { headerHeight: 1 },
    { title: "T", titleHeight: null },
    { header: ["A"], headerHeight: false },
    { header: [{ rowSpan: 2 }], rows: [[null]] },
    { header: [] },
    { rowHeights: [false] },
    { rowHeights: [] },
    { rows: [[null]] },
    { rows: [[{ rowSpan: 2 }], ["B"]] },
    { rows: [[{ rowSpan: 2 }]] },
    {
      columns: [2, 2],
      rows: [
        ["", { rowSpan: 2 }],
        [{ columnSpan: 2 }, null],
      ],
    },
  ])
    compare(fields);

  for (const cell of [
    [],
    true,
    0,
    { text: null },
    { block: "Bad" },
    { block: "Tag", text: "" },
    { blockScale: 1 },
    { block: false },
    { extra: false },
    { fill: null },
    { color: 0 },
    { fill: 256 },
    { align: "middle" },
    { valign: 2 },
    { rowSpan: true },
    { columnSpan: 1.5 },
  ])
    compare({ rows: [[cell]] });

  for (const value of [true, null, "1", 0, -1, 1e-10, 5e-7, 5.000000000000001e-7, 1e100]) {
    compare({ columns: [value] }, { ...ordinary, horizontalMargin: 0 });
    compare({ rowHeights: [value] });
    compare({ rows: [[{ textHeight: value }]] });
    compare({ title: { block: "tag", blockScale: value } });
  }

  assert(retries > 0);
}
