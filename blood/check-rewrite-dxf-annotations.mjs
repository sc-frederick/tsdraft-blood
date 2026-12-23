import assert from "node:assert/strict";
import { createDrawing, dxfEditor, toDXF } from "../src/index.ts";

export async function annotations(compare, refuse, plan) {
  const firm = createDrawing({ units: "in" });
  firm.textStyle({ name: "ROMANS", font: "romans.shx" });
  firm.layer("A-NOTE", { color: 2 }, () => firm.line([0, 0], [100, 0]));
  firm.block("TREE", {}, () => firm.circle([0, 0], 2));
  firm.insert("TREE", [5, 5]);
  firm.layout("Sheet1", { paper: "ANSI B" }, () => {});
  firm.layout("Sheet2", { paper: "ANSI B" }, () => {});
  const file = Buffer.from(toDXF(firm.build()));
  const read = await dxfEditor.read(file);
  const style = { name: "NOTES", textHeight: 0.1, arrowSize: 0.1, landing: 0.2, gap: 0.05 };

  const dims = {
    name: "DIMS",
    textHeight: 0.1,
    arrowSize: 0.1,
    extensionOffset: 0.1,
    extensionBeyond: 0.1,
    textGap: 0.05,
    precision: 2,
  };

  const linear = (m) => m.linearDimension([0, 0], [10, 0], [0, 3], { style: "DIMS" });
  const leader = (m) => m.leader("M", { style: "NOTES", at: [10, 10], to: [5, 5] });
  const insert = (m) => m.insert("TAG", [5, 5], { attributes: { NO: "7" } });
  const table = (m) => m.table({ style: "SCHED", at: [40, 40], columns: [2], rows: [["A"]] });
  compare("firm annotations", file, read, (e) =>
    e.model((m) => {
      m.layer("A-NOTE", () => m.text([0, 10], "NOTE", { height: 2, style: "ROMANS", id: "note" }));
      m.layer("A-REVS", { color: 6 }, () => m.line([0, 0], [5, 5]));
    }),
  );
  compare("existing insert", file, read, (e) => e.model((m) => m.insert("TREE", [7, 4])));

  const tagged = compare("new block with attribute", file, read, (e) =>
    e.model((m) => {
      m.block("TAG", {}, () => m.attribute("NO", [0, 0], { value: "1", height: 0.25 }));
      insert(m);
    }),
  );

  const dimension = compare("new dimension", file, read, (e) =>
    e.model((m) => {
      m.dimensionStyle(dims);
      linear(m);
    }),
  );

  const note = compare("new leader", file, read, (e) =>
    e.model((m) => {
      m.leaderStyle(style);
      leader(m);
    }),
  );

  const grid = compare("new table", file, read, (e) =>
    e.model((m) => {
      m.tableStyle({ name: "SCHED", textHeight: 0.1 });
      table(m);
    }),
  );

  compare("new and existing fonts", file, read, (e) =>
    e.model((m) => {
      m.textStyle({ name: "ARIAL", font: "Arial", widthFactor: 0.9 });
      m.leaderStyle(style);
      m.leader("OWN", { style: "NOTES", textStyle: "ARIAL", at: [10, 10], to: [5, 5] });
      m.leader("FIRM", { style: "NOTES", textStyle: "ROMANS", at: [30, 10], to: [25, 5] });
    }),
  );
  compare("leaders across spaces", file, read, (e) => {
    e.model((m) => {
      m.leaderStyle(style);
      leader(m);
      m.insert("TREE", [8, 8]);
    });
    e.layout("Sheet1", (m) => {
      m.leaderStyle(style);
      leader(m);
    });
  });
  compare("two leader styles", file, read, (e) => {
    e.model((m) => {
      m.leaderStyle(style);
      leader(m);
    });
    e.layout("Sheet2", (m) => {
      m.leaderStyle({ ...style, name: "TAGS" });
      m.leader("P", { style: "TAGS", at: [3, 3], to: [2, 2] });
    });
  });

  for (const [kind, bytes, draw] of [
    ["leader", note, leader],
    ["insert", tagged, insert],
    ["dimension", dimension, linear],
  ]) {
    const after = await dxfEditor.read(bytes);
    compare("reapply " + kind, bytes, after, (e) => e.model(draw));
    compare("drop " + kind, bytes, after);
  }

  // The TS reader omits table marks. An empty replay retains the table
  // and a conflicting addition requires explicit erasure.
  const gridRead = await dxfEditor.read(grid);
  compare("retain unclaimed table", grid, gridRead);
  refuse(
    grid,
    gridRead,
    plan(gridRead, (e) => e.model(table)),
  );
  compare(
    "explicit erase table",
    grid,
    gridRead,
    (e) => e.erase(gridRead.model.entities.at(-1).handle),
    "cleanup",
  );

  const mixed = compare("dimension families", file, read, (e) =>
    e.model((m) => {
      m.dimensionStyle(dims);
      m.alignedDimension([2, 2], [12, 14], 4, { style: "DIMS" });
      m.radiusDimension([0, 0], [3, 4], { style: "DIMS" });
      m.diameterDimension([10, 0], [10, 2], { style: "DIMS" });
      m.ordinateDimension([5, 2], [5, 12], { style: "DIMS", axis: "x" });
      m.angularDimension([0, 0], [4, 0], [0, 4], [3, 3], { style: "DIMS" });
      m.arcLengthDimension([0, 0], 4, 0, 90, [3, 3], { style: "DIMS" });
    }),
  );

  const mixedRead = await dxfEditor.read(mixed);
  compare("drop dimension families", mixed, mixedRead);
  compare("new picture after existing", mixed, mixedRead, (e) => e.model(linear), "more");
  compare("new table cell style", file, read, (e) =>
    e.model((m) => {
      m.textStyle({ name: "CELLS", font: "Arial" });
      m.tableStyle({ name: "SCHED", textHeight: 0.1, data: { textStyle: "CELLS" } });
      m.table({
        style: "SCHED",
        at: [40, 40],
        columns: [2, 2],
        rows: [
          ["A", "B"],
          ["C", "D"],
        ],
      });
    }),
  );

  const nested = compare("nested blocks", file, read, (e) =>
    e.model((m) => {
      m.block("B1", {}, () => m.line([1, 1], [3, 4]));
      m.block("B2", {}, () => m.insert("B1", [0, 0]));
      m.insert("B2", [5, 5]);
    }),
  );

  const after = await dxfEditor.read(nested);
  compare("reuse newly added block", nested, after, (e) => e.model((m) => m.insert("B2", [7, 8])));
  compare("placement across spaces", file, read, (e) => {
    e.model((m) => {
      m.dimensionStyle(dims);
      linear(m);
    });
    e.layout("Sheet1", (m) => {
      m.dimensionStyle(dims);
      linear(m);
    });
  });
  const conflict = plan(read, (e) => e.model((m) => m.insert("TREE", [7, 4])));
  conflict.additions.model[0].block = "MISSING";
  refuse(file, read, conflict);
  const duplicate = plan(read, (e) => e.model((m) => m.insert("TREE", [7, 4])));
  duplicate.additions.definitions.blocks = [
    { name: "TREE", entities: [{ kind: "circle", layer: "0", center: [0, 0], radius: 5 }] },
  ];
  refuse(file, read, duplicate);

  const justified = compare("justified notes", file, read, (e) =>
    e.model((m) => {
      m.text([3, 4], "CENTER", { height: 1, align: "center" });
      m.text([1, 2], "NORTH", { height: 1, align: "right", style: "ROMANS", rotation: 30 });
    }),
  );

  compare("drop justified notes", justified, await dxfEditor.read(justified));
  compare("new linetype", file, read, (e) =>
    e.model((m) =>
      m.layer("FENCE", { linetype: { name: "WIRE", pattern: [2, -1] } }, () =>
        m.line([0, 0], [5, 0]),
      ),
    ),
  );

  const ticks = compare("architectural dimensions", file, read, (e) =>
    e.model((m) => {
      m.dimensionStyle({
        ...dims,
        units: "architectural",
        arrowhead: "architectural-tick",
        precision: 4,
      });
      linear(m);
    }),
  );

  compare("architectural replay", ticks, await dxfEditor.read(ticks), (e) => e.model(linear));
  compare("several new definitions", file, read, (e) =>
    e.model((m) => {
      m.layer("STEEL", { color: 3 }, () => {
        m.dimensionStyle(dims);
        linear(m);
        m.leaderStyle(style);
        leader(m);
        m.tableStyle({ name: "SCHED", textHeight: 0.1 });
        table(m);
      });
    }),
  );
  compare("use an existing custom table style", grid, gridRead, (e) => e.model(table), "second");
  const earlier = await dxfEditor.read(dimension);
  const dimHandle = earlier.model.entities.find((e) => e.kind === "dimension").handle;
  compare(
    "erase a dimension and its picture",
    dimension,
    earlier,
    (e) => e.erase(dimHandle),
    "cleanup",
  );
  compare("change dimension to a leader", dimension, earlier, (e) =>
    e.model((m) => {
      m.leaderStyle(style);
      leader(m);
    }),
  );
  const previous = await dxfEditor.read(tagged);
  const handle = previous.model.entities.find((e) => e.block === "TAG").handle;

  const tampered = compare(
    "manual attribute revision",
    tagged,
    previous,
    (e) => e.change(handle, { attributes: { NO: "8" } }),
    "manual",
  );

  const revised = await dxfEditor.read(tampered);
  refuse(
    tampered,
    revised,
    plan(revised, (e) => e.model(insert)),
  );
  compare("replace after explicit erase", tampered, revised, (e) => {
    e.erase(handle);
    e.model(insert);
  });
  compare("file Standard dimension style", file, read, (e) =>
    e.model((m) => m.linearDimension([0, 0], [10, 0], [0, 3], { style: "Standard" })),
  );

  const open = compare("open leader", file, read, (e) =>
    e.model((m) => {
      m.leaderStyle({ ...style, arrowhead: "open" });
      leader(m);
    }),
  );

  const openRead = await dxfEditor.read(open);
  compare("reapply open leader", open, openRead, (e) => e.model(leader));
  compare(
    "file Standard leader",
    open,
    openRead,
    (e) => e.model((m) => m.leader("X", { style: "Standard", at: [4, 5], to: [1, 2] })),
    "more",
  );
  compare(
    "file Standard table",
    grid,
    gridRead,
    (e) => e.model((m) => m.table({ style: "Standard", at: [3, 4], columns: [2], rows: [["B"]] })),
    "more",
  );

  const listed = Buffer.from(
    file
      .toString()
      .replace(
        /AcDbBlockTableRecord\r\n2\r\nTREE\r\n/,
        (block) => block + "102\r\n{BLKREFS\r\n102\r\n}\r\n",
      ),
  );

  assert.ok(listed.includes("{BLKREFS"));
  const listedRead = await dxfEditor.read(listed);
  const tree = (m) => m.insert("TREE", [4, 5], { id: "tree" });
  const planted = compare("listed insert", listed, listedRead, (e) => e.model(tree));
  compare("replace listed insert", planted, await dxfEditor.read(planted), (e) => e.model(tree));
  const conflictIds = plan(read, (e) => e.model((m) => m.insert("TREE", [2, 2], { id: "same" })));
  conflictIds.additions.layouts.Sheet1 = structuredClone(conflictIds.additions.model);
  refuse(file, read, conflictIds);

  const malformed = plan(read, (e) =>
    e.model((m) => {
      m.dimensionStyle(dims);
      linear(m);
    }),
  );

  malformed.additions.definitions.dimensionStyles[0].textHeight = 0;
  refuse(file, read, malformed);

  const invalid = plan(read, (e) =>
    e.model((m) => {
      m.tableStyle({ name: "SCHED", textHeight: 0.1 });
      table(m);
    }),
  );

  invalid.additions.model[0].columns = [-1];
  refuse(file, read, invalid);
}
