import assert from "node:assert/strict";
import { createDrawing, dxfEditor, toDXF } from "../src/index.ts";

export async function annotations(compare, refuse, plan) {
  const notes = createDrawing({ units: "in" });
  notes.paragraph("A {\\H1.5x;BOLD} label", { at: [3, 4], width: 20, height: 1 });
  notes.paragraph("{\\H2;Fixed}", { at: [7, 4], width: 20, height: 1 });
  notes.paragraph("COLUMN ONE\\NCOLUMN TWO", {
    at: [1, 7],
    width: 10,
    height: 1,
    columns: { count: 2, height: 2, gutter: 1 },
  });
  const paragraphs = Buffer.from(toDXF(notes.build()));
  const para = await dxfEditor.read(paragraphs);
  const [relative, fixed, columns] = para.model.entities.map((v) => v.handle);
  compare("replace inline run", paragraphs, para, (e) =>
    e.change(relative, { text: { replace: ["BOLD", "wide"] } }),
  );

  const rewritten = compare("retain replacement paragraph codes", paragraphs, para, (e) =>
    e.change(relative, { text: "New {\\H1.25x;\\Lheight\\l}\\Pbelow" }),
  );

  assert.ok(rewritten.includes("{\\H1.25x;\\Lheight\\l}\\Pbelow"));
  compare("scale relative heights", paragraphs, para, (e) =>
    e.move([relative], { about: [1, 1], scale: 2 }),
  );
  refuse(
    paragraphs,
    para,
    plan(para, (e) => e.move([relative, fixed], { about: [1, 1], scale: 2 })),
  );

  compare("scale and rotate column data", paragraphs, para, (e) =>
    e.move([columns], { scale: 2, rotate: 30, about: [2, 1] }),
  );
  compare("reflect paragraph attachments", paragraphs, para, (e) =>
    e.mirror(
      [relative],
      [
        [7, 0],
        [7, 10],
      ],
    ),
  );
  await foreignRecords(compare, refuse, plan);
  await copies(compare);
  await dimensionFits(compare, refuse, plan);

  const styles = createDrawing({ units: "in" });
  styles.textStyle({ name: "TITLE", font: "Arial" });
  styles.textStyle({ name: "CAPS", font: "romans.shx" });
  styles.line([0, 0], [20, 0]);
  styles.block("SIGN", {}, () =>
    styles.attribute("TAG", [0, 1], { value: "C5", height: 1, style: "CAPS" }),
  );
  styles.insert("SIGN", [10, 4], { scale: [-1, 1] });
  styles.text([3, 4], "By", { height: 1, style: "CAPS" });
  styles.text([5, 6], "Agate", { height: 1, style: "TITLE" });
  const signs = Buffer.from(toDXF(styles.build()));
  const placed = await dxfEditor.read(signs);
  const labelsToMirror = placed.model.entities.slice(1).map((v) => v.handle);
  compare("reflect TrueType ink and reversed attribute plane", signs, placed, (e) =>
    e.mirror(labelsToMirror, [
      [8, 0],
      [8, 2],
    ]),
  );
  compare("reflect SHX ascenders and descenders", signs, placed, (e) =>
    e.mirror(labelsToMirror.slice(0, 2), [
      [0, 8],
      [2, 8],
    ]),
  );

  compare("copy mirrored text and attributed insert", signs, placed, (e) =>
    e.copy(labelsToMirror, {
      mirror: [
        [8, 0],
        [8, 2],
      ],
      by: [1, 2],
    }),
  );

  const external = Buffer.from(
    toDXF(styles.build())
      .replace("arial.ttf", "FIRMSERIF.TTF")
      .replace("Arial", "Firm Serif")
      .replace("romans.shx", "ROMANS.SHX"),
  );

  const original = await dxfEditor.read(external);

  const changed = compare("retain unmeasured host style", external, original, (e) =>
    e.model((m) => {
      m.paragraph("{\\LNOTE:}", { at: [0, 10], height: 2, style: "TITLE" });
      m.text([0, 20], "MEASURED", { height: 2, style: "CAPS", align: "center" });
    }),
  );

  assert.ok(changed.includes("Firm Serif"));
  refuse(
    external,
    original,
    plan(original, (e) =>
      e.model((m) => m.text([0, 10], "LABEL", { height: 2, style: "TITLE", align: "center" })),
    ),
  );

  const firm = createDrawing({ units: "in" });
  firm.textStyle({ name: "ROMANS", font: "romans.shx" });
  firm.layer("A-NOTE", { color: 2 }, () => firm.line([0, 0], [100, 0]));
  firm.block("TREE", {}, () => firm.circle([0, 0], 2));
  firm.insert("TREE", [5, 5]);
  firm.layout("Sheet1", { paper: "ANSI B" }, () => {});
  firm.layout("Sheet2", { paper: "ANSI B" }, () => {});
  const file = Buffer.from(toDXF(firm.build()));
  const read = await dxfEditor.read(file);
  compare("reflect named insert", file, read, (e) =>
    e.mirror(
      [read.model.entities.at(-1).handle],
      [
        [0, 0],
        [1, 1],
      ],
    ),
  );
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

  const dimRead = await dxfEditor.read(dimension);
  const picture = dimRead.blocks.find((b) => b.name.startsWith("*D"));
  const orderedPicture = withSortTable(dimension.toString(), dimRead, picture);
  const sortedDim = await dxfEditor.read(orderedPicture);
  compare(
    "erase a dimension and its private sort table",
    orderedPicture,
    sortedDim,
    (e) => e.erase(sortedDim.model.entities.at(-1).handle),
    "remove",
  );

  const note = compare("new leader", file, read, (e) =>
    e.model((m) => {
      m.leaderStyle(style);
      leader(m);
    }),
  );

  const noteRead = await dxfEditor.read(note);
  compare(
    "fit multileader box",
    note,
    noteRead,
    (e) => e.change(noteRead.model.entities.at(-1).handle, { boxHeight: 0 }),
    "fit",
  );

  for (const changes of [{ text: "FEED\\PTHRU" }, { height: 0.5 }, { text: "PUMP", width: 2 }]) {
    compare(
      "change multileader note and landing",
      note,
      noteRead,
      (e) => e.change(noteRead.model.entities.at(-1).handle, changes),
      "note",
    );
  }

  compare(
    "copy multileader",
    note,
    noteRead,
    (e) => e.copy([noteRead.model.entities.at(-1).handle], { by: [8, 1] }),
    "duplicates",
  );
  const dimensionRead = await dxfEditor.read(dimension);
  compare(
    "copy dimension then add a dimension",
    dimension,
    dimensionRead,
    (e) => {
      e.copy([dimensionRead.model.entities.at(-1).handle], { by: [0, 20] });
      e.model(linear);
    },
    "duplicates",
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

  for (const [label, bytes, transform] of [
    ["dimension picture", dimension, { by: [2, 3] }],
    ["table in block coordinates", grid, { rotate: 90, about: [10, 2] }],
    ["multileader context", note, { rotate: -30, scale: 2, about: [0, 0], by: [1, 2] }],
  ]) {
    const source = await dxfEditor.read(bytes);
    const handle = source.model.entities.at(-1).handle;
    compare("move " + label, bytes, source, (e) => e.move([handle], transform), "relocate");
  }

  compare(
    "translate dimension families",
    mixed,
    mixedRead,
    (e) =>
      e.move(
        mixedRead.model.entities.slice(2).map((v) => v.handle),
        { by: [1, 3] },
      ),
    "relocate",
  );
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

  const labels = await dxfEditor.read(justified);
  compare(
    "reposition justified notes",
    justified,
    labels,
    (e) => {
      e.change(labels.model.entities.at(-2).handle, { height: 2, text: "A LONGER LINE" });
      e.change(labels.model.entities.at(-1).handle, { text: "EAST" });
    },
    "labels",
  );
  compare(
    "reflect justified notes",
    justified,
    labels,
    (e) =>
      e.mirror(
        labels.model.entities.slice(-2).map((v) => v.handle),
        [
          [5, 0],
          [5, 3],
        ],
      ),
    "labels",
  );
  const tags = await dxfEditor.read(tagged);
  compare(
    "reflect insert and attribute",
    tagged,
    tags,
    (e) =>
      e.mirror(
        [tags.model.entities.at(-1).handle],
        [
          [2, 0],
          [2, 5],
        ],
      ),
    "labels",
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

// Keep the writer's sections and ownership, substituting one foreign
// entity with a mixture of preview data and record-specific groups.
async function foreignRecords(compare, refuse, plan) {
  const d = createDrawing({ units: "in" });
  d.line([1, 2], [3, 4]);
  const lines = toDXF(d.build()).split(/\r?\n/);
  const first = lines.indexOf("ENTITIES") + 1;
  assert.equal(lines[first + 1], "LINE");
  const subclass = lines.indexOf("AcDbLine", first);
  let end = subclass + 1;

  while (end < lines.length && lines[end].trim() !== "0") end += 2;

  function record(kind, ...groups) {
    const copy = lines.slice();
    copy[first + 1] = kind;
    copy.splice(subclass - 1, end - subclass + 1, ...groups);

    return Buffer.from(copy.join("\n"));
  }

  const data = Buffer.alloc(102);
  data.writeUInt16LE(0x5580);
  [10, 30, 1, 40, 30, 1, 40, 10, 1, 10, 10, 1].forEach((n, i) => data.writeDoubleLE(n, 2 + 8 * i));
  data.writeUInt32LE(0xefbeadde, 98);

  for (const hex of [data.toString("hex"), data.toString("hex").toUpperCase()]) {
    const frame = record(
      "OLE2FRAME",
      92,
      2,
      310,
      "babe",
      100,
      "AcDbOle2Frame",
      70,
      2,
      10,
      "NaN",
      20,
      0,
      30,
      0,
      11,
      0,
      21,
      0,
      31,
      0,
      71,
      2,
      72,
      0,
      90,
      data.length,
      310,
      hex.slice(0, 101),
      310,
      "",
      310,
      hex.slice(101),
      1,
      "OLE",
    );

    const source = await dxfEditor.read(frame);
    const entity = source.model.entities[0];
    assert.equal(entity.kind, "ole-frame");
    const transform = { by: [6, -4], about: [25, 20], scale: 1.5 };
    compare("move OLE frame", frame, source, (e) => e.move([entity.handle], transform));
    compare("copy OLE frame", frame, source, (e) => e.copy([entity.handle], transform));
    refuse(
      frame,
      source,
      plan(source, (e) => e.move([entity.handle], { rotate: 45, about: [0, 0] })),
    );
  }

  for (const edge of [
    [72, 2, 10, 4, 20, 5, 40, 2, 50, 0, 51, 360, 73, 0],
    [72, 3, 10, 4, 20, 5, 11, 2, 21, 0, 40, 0.5, 50, 0, 51, 360, 73, 1],
  ]) {
    const area = record(
      "HATCH",
      100,
      "AcDbHatch",
      10,
      0,
      20,
      0,
      30,
      7,
      210,
      0,
      220,
      0,
      230,
      -1,
      2,
      "SOLID",
      70,
      1,
      71,
      0,
      91,
      1,
      92,
      1,
      93,
      1,
      ...edge,
      97,
      0,
      75,
      0,
      76,
      1,
      98,
      0,
    );

    const source = await dxfEditor.read(area);
    const entity = source.model.entities[0];
    assert.equal(entity.kind, "hatch");
    compare("hatch curved edge", area, source, (e) =>
      e.move([entity.handle], { scale: 2, rotate: 30, about: [1, 3], by: [2, 4] }),
    );
  }
}

async function copies(compare) {
  const d = createDrawing({ units: "in" });
  d.block("BRANCH", {}, () => {
    d.circle([0, 0], 1);
    d.circle([0, 0], 3);
  });
  d.block("NEST", {}, () => {
    d.insert("BRANCH", [4, 0]);
    d.attribute("NO", [0, 0], { value: "1", height: 0.25 });
  });
  d.insert("BRANCH", [3, 4]);
  d.insert("NEST", [10, 10], { attributes: { NO: "A" } });
  d.insert("NEST", [5, 0], { attributes: { NO: "B" } });
  const text = toDXF(d.build()).replaceAll("BRANCH", "*U7").replaceAll("NEST", "*U9");
  const bytes = Buffer.from(text);
  const read = await dxfEditor.read(bytes);
  const handles = read.model.entities.map((v) => v.handle);
  compare("independent nested definitions", bytes, read, (e) =>
    e.copy(handles.slice(1), { by: [5, 5] }),
  );

  // Attach a private sort table that reverses the two circles. Its
  // copied keys must reflect the new handles and the old draw order.
  const block = read.blocks.find((b) => b.name === "*U7");
  const sorted = withSortTable(text, read, block);
  const ordered = await dxfEditor.read(sorted);
  compare("copy private draw order", sorted, ordered, (e) => e.copy([handles[0]], { by: [8, 9] }));
}

function withSortTable(text, read, block) {
  const [a, b] = block.entities.map((v) => v.handle);
  const seed = BigInt("0x" + read.header.handseed);
  const plus = (n) => (seed + BigInt(n)).toString(16).toUpperCase();
  const groups = (...pairs) => pairs.join("\r\n") + "\r\n";
  const mark = new RegExp("\r\n *5\r\n" + block.handle + "\r\n");

  const obj = groups(
    0,
    "DICTIONARY",
    5,
    plus(0),
    330,
    block.handle,
    100,
    "AcDbDictionary",
    280,
    1,
    281,
    1,
    3,
    "ACAD_SORTENTS",
    360,
    plus(1),
    0,
    "SORTENTSTABLE",
    5,
    plus(1),
    330,
    plus(0),
    100,
    "AcDbSortentsTable",
    330,
    block.handle,
    331,
    a,
    5,
    b,
    331,
    b,
    5,
    a,
  );

  const table = text
    .replace(/(\$HANDSEED\r\n *5\r\n)[0-9A-F]+/, (_, prefix) => prefix + plus(2))
    .replace(mark, (handle) => handle + groups(102, "{ACAD_XDICTIONARY", 360, plus(0), 102, "}"));

  const at = table.lastIndexOf("0\r\nENDSEC");
  assert.ok(at > 0 && table.includes("{ACAD_XDICTIONARY"));

  return Buffer.from(table.slice(0, at) + obj + table.slice(at));
}

// In the same file style DIMTOH can make one short dimension draw
// outside and its perpendicular neighbour keep the text inside.
async function dimensionFits(compare, refuse, plan) {
  const d = createDrawing({ units: "in" });
  d.layer("DIM");

  const style = {
    name: "DIMS",
    textHeight: 1,
    arrowhead: "architectural-tick",
    arrowSize: 0.25,
    extensionOffset: 0.25,
    extensionBeyond: 0.25,
    textGap: 0.25,
    precision: 0,
    textFit: "leader",
  };

  d.dimensionStyle(style);
  const source = toDXF(d.build());
  const turn = "\r\n74\r\n0\r\n";
  assert.ok(source.includes(turn));

  const pair = (reverse) => (e) =>
    e.model((m) =>
      m.layer("DIM", () => {
        const opts = { style: "DIMS", text: "WIDE" };
        const level = () => m.linearDimension([0, 0], [4, 0], [0, 4], { ...opts, id: "level" });

        const upright = () =>
          m.linearDimension([0, 0], [0, 4], [6, 0], { ...opts, along: "y", id: "upright" });

        for (const issue of reverse ? [upright, level] : [level, upright]) issue();
      }),
    );

  for (const value of ["0", "1", undefined]) {
    const file = Buffer.from(
      source.replace(turn, value === undefined ? "\r\n" : "\r\n74\r\n" + value + "\r\n"),
    );

    const read = await dxfEditor.read(file);

    for (const reverse of [false, true]) {
      const out = compare("mixed dimension fit, DIMTOH " + value, file, read, pair(reverse), "fit");
      const back = await dxfEditor.read(out);
      const dims = back.model.entities.filter((v) => v.kind === "dimension");
      assert.equal(dims.length, 2);
      assert.ok(dims.every((v) => v.style === "DIMS"));
      assert.notEqual(dims.find((v) => v.mark.id === "level").textAt[0], 2);
      assert.equal(dims.find((v) => v.mark.id === "upright").textAt[1] === 2, value !== "0");
      assert.deepEqual(back.dimensionStyles, read.dimensionStyles);
    }
  }

  const mixed = source.replace(turn, "\r\n");
  const bytes = Buffer.from(mixed);

  const overrides = (e) =>
    e.model((m) => {
      const opts = {
        style: "DIMS",
        text: "WIDE",
        scale: 2,
        textMove: "free",
        textPlacement: "above",
      };

      m.linearDimension([0, 0], [4, 0], [0, 4], { ...opts, id: "level" });
      m.alignedDimension([0, 0], [3, 4], 2, { ...opts, id: "turned" });
      m.arcLengthDimension([0, 0], 4, 0, 90, [1, 1], { style: "DIMS", text: "WIDE", id: "arc" });
    });

  const prior = compare(
    "dimension fit with overrides",
    bytes,
    await dxfEditor.read(bytes),
    overrides,
    "fit",
  );

  compare(
    "replay mixed fit without duplicating styles",
    prior,
    await dxfEditor.read(prior),
    overrides,
    "fit",
  );

  const unsupported = Buffer.from(
    mixed.replace("\r\n279\r\n1\r\n", "\r\n279\r\n1\r\n280\r\n2\r\n"),
  );

  const bad = await dxfEditor.read(unsupported);
  refuse(unsupported, bad, plan(bad, pair(false), "fit"));

  d.dimensionStyle({ ...style, name: "TSDRAFT-FIT-1" });
  const collision = Buffer.from(toDXF(d.build()).replace(turn, "\r\n"));
  const host = await dxfEditor.read(collision);
  compare(
    "mixed fit with a colliding host name and literal text",
    collision,
    host,
    (e) => {
      pair(true)(e);
      e.model((m) => m.text([0, 9], "TSDRAFT-FIT-2", { height: 1 }));
    },
    "fit",
  );
}
