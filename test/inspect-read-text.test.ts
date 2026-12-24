import assert from "node:assert/strict";
import { test } from "node:test";
import { createDrawing, inspectReadText, readDXF, toDXF } from "../src/index.ts";

test("only new text takes the read viewport scales, frozen layers and the layout's paper", async () => {
  const d = createDrawing({ units: "in" });
  d.text([0, 0], "OLD", { height: 1 });
  d.text([0, 12], "NEW", { height: 4.5 });
  d.layer("DETAIL", {}, () => d.text([0, 25], "FROZEN", { height: 4.5 }));
  d.text([800, 800], "REMOTE", { height: 0.8 });
  d.layout("Notes", { paper: "ARCH D" }, (sheet) => {
    sheet.viewport([1, 1], 4, 4, { center: [0, 0], ratio: 48 });
    sheet.viewport([7, 1], 4, 4, { center: [0, 0], ratio: 96, frozenLayers: ["DETAIL"] });
    d.text([2, 7], "SIGN", { height: 1 / 16 });
  });
  const read = await readDXF(toDXF(d.build()), { geometry: true });
  const [old, note, frozen, remote] = read.model.entities!.map((e) => e.handle!);

  const sign = read.layouts
    .find((l) => l.name === "Notes")!
    .entities!.find((e) => e.kind === "text")!.handle!;

  const added = new Set([note!, frozen!, remote!, sign]);
  const handles = new Set([...added, old!]);

  const found = inspectReadText(read, { handles, added }).filter(
    (w) => w.rule === "text-too-small",
  );

  assert.equal(found.length, 2);
  assert.match(found.find((w) => w.handle === note)!.message, /9 in .*"Notes" at 1:96/);
  assert.equal(found.find((w) => w.handle === sign)!.layout, "Notes");
  assert.ok(!inspectReadText(read, { handles }).some((w) => w.rule === "text-too-small"));

  const ratio = inspectReadText(read, {
    added,
    handles: new Set([remote!]),
    scale: { units: "in", ratio: 24 },
  });

  assert.deepEqual(
    ratio.map((w) => [w.rule, w.handle]),
    [["text-too-small", remote]],
  );
  assert.match(ratio[0]!.message, /2.25 in .*at 1:24/);
});

test("a file without units takes the edit's feet before converting the viewport scale", async () => {
  const d = createDrawing({ units: "ft" });
  d.text([0, 0], "NEW", { height: 1.5 });
  d.layout("Civil", { paper: "ARCH D" }, (sheet) => {
    sheet.viewport([1, 1], 6, 8, { center: [0, 0], ratio: 240 });
  });
  const file = await readDXF(toDXF(d.build()), { geometry: true });
  const read = { ...file, header: { ...file.header, insunits: 0 } };
  const added = new Set([read.model.entities![0]!.handle!]);
  const found = inspectReadText(read, { added, scale: { units: "ft", ratio: 120 } });

  assert.equal(found.length, 1);
  assert.match(found[0]!.message, /1.875 ft .*"Civil" at 1:240/);
  assert.deepEqual(inspectReadText(read, { added, units: "ft" }), found);
  assert.deepEqual(inspectReadText(file, { added, units: "mm" }), found);
  assert.equal(read.header.insunits, 0);
});

test("each old note counts once, with a separate majority on each layer and in each space", async () => {
  const d = createDrawing({ units: "in" });
  d.layer("NOTES", {}, () => {
    d.paragraph("ONE\\PTWO\\PTHREE", { at: [0, 0], height: 2 });
    d.text([0, 20], "GENERAL", { height: 4.5 });
    d.text([0, 40], "NOTES", { height: 4.5 });
    d.text([0, 60], "NEW", { height: 3.5 });
    d.text([0, 80], "ALSO NEW", { height: 3.5 });
  });
  d.layer("OTHER", {}, () => d.text([0, 100], "NEW LAYER", { height: 3.5 }));
  d.layer("GUIDES", { plot: false }, () => {
    for (let i = 0; i < 5; i++) d.text([150, i * 20], "GUIDE", { height: 2 });
  });
  d.layout("Details", { paper: "ARCH D" }, () => {
    d.text([2, 1], "ONE TITLE", { height: 0.5 });
    d.text([2, 3], "NOTE", { height: 0.125 });
  });
  const read = await readDXF(toDXF(d.build()), { geometry: true });
  const fresh = read.model.entities!.slice(3, 6).map((e) => e.handle!);

  const paper = read.layouts
    .find((l) => l.name === "Details")!
    .entities!.filter((e) => e.kind === "text");

  const added = new Set([...fresh, paper[1]!.handle!]);
  const found = inspectReadText(read, { added, handles: added });
  assert.deepEqual(
    found.map((w) => [w.rule, w.handle]),
    fresh.map((h) => ["text-smaller-than-notes", h]),
  );
  assert.match(found[0]!.message, /3.5 in .*on this layer are 4.5 in/);
  assert.match(found[2]!.message, /in this space are 4.5 in/);
});

test("a tie on the layer gets no size recommendation from a different layer", async () => {
  const d = createDrawing({ units: "in" });
  d.text([0, 0], "A", { height: 4.5 });
  d.text([0, 20], "B", { height: 5 });
  d.text([0, 40], "NEW", { height: 3.5 });
  d.layer("TITLES", {}, () => {
    for (let i = 0; i < 4; i++) d.text([150, i * 20], "TITLE", { height: 8 });
  });
  const read = await readDXF(toDXF(d.build()), { geometry: true });
  const added = new Set([read.model.entities![2]!.handle!]);

  assert.deepEqual(inspectReadText(read, { added, handles: added }), []);
});

/** A firm's sheet whose notes touch each other, read back with handles, in entity order. */
async function sheet() {
  const d = createDrawing({ units: "in" });

  d.text([0, 0], "GENERAL NOTES", { height: 6 });
  // The firm's own two notes plot over each other: never the edit's to hear of.
  d.text([0, -10], "1. DIMENSIONS ARE TO THE FACE OF STUD", { height: 4.5 });
  d.text([2, -11], "2. SEE SHEET A-601", { height: 4.5 });
  // What an edit added: one note over the firm's title, one clear of everything.
  d.text([10, 1], "3 TON AIR HANDLER", { height: 4.5 });
  d.text([0, -200], "EQUIPMENT SCHEDULE", { height: 6 });

  const read = await readDXF(toDXF(d.build()), { geometry: true });
  const handles = (read.model.entities ?? []).map((e) => e.handle!);

  return { read, handles };
}

test("a read file's text is judged by handle: what an edit adds hears of landing on the firm's, never the firm's own", async () => {
  const { read, handles } = await sheet();
  const [title, , , added, clear] = handles;

  const found = inspectReadText(read, { handles: new Set([added!, clear!]) });

  assert.deepEqual(
    found.map((w) => [w.rule, w.handle, w.otherHandle].sort()),
    [["text-overlaps-text", added, title].sort()],
  );

  // Without handles every text is judged, the firm's two notes among them.
  assert.ok(inspectReadText(read).length > found.length);
  assert.deepEqual(inspectReadText(read, { handles: new Set([clear!]) }), []);
});

test("a leader is judged by handle too: the edit's through the firm's text warns, the firm's own does not", async () => {
  const d = createDrawing({ units: "in" });
  d.leaderStyle({ name: "NOTES", textHeight: 4.5, arrowSize: 2, landing: 4, gap: 2 });
  d.text([0, 0], "GENERAL NOTES", { height: 6 });
  d.text([0, -100], "KEYED NOTES", { height: 6 });
  // The firm's own leader runs through its own text, as firm sheets may.
  d.leader("EXISTING", { style: "NOTES", at: [12, -70], to: [10, -130] });
  // What an edit added: a leader up through the firm's title to a note above it.
  d.leader("NEW AIR HANDLER", { style: "NOTES", at: [12, 30], to: [10, -30] });

  const read = await readDXF(toDXF(d.build()), { geometry: true });
  const [title, keyed, existing, added] = (read.model.entities ?? []).map((e) => e.handle!);

  const found = (handles?: ReadonlySet<string>) =>
    inspectReadText(read, { ...(handles && { handles }) }).map((w) => [
      w.rule,
      w.handle,
      w.otherHandle,
    ]);

  assert.deepEqual(found(new Set([added!])), [["text-crossed-by-leader", title, added]]);
  // The text's handle keeps it too, and the firm's leader is heard of only with every text judged.
  assert.deepEqual(found(new Set([title!])), [["text-crossed-by-leader", title, added]]);
  assert.deepEqual(found(), [
    ["text-crossed-by-leader", title, added],
    ["text-crossed-by-leader", keyed, existing],
  ]);
});

test("an insert's attribute is judged with its insert, and an outline named alone brings no warning about the firm's text", async () => {
  const d = createDrawing({ units: "in" });
  d.block("TAG", {}, () => {
    d.circle([0, 0], 4);
    d.attribute("MARK", [0, 0], { value: "AHU-1", height: 4.5, align: "center", valign: "middle" });
  });
  d.text([-6, -2], "GENERAL NOTES", { height: 6 });
  // A firm's label that runs past the room it starts in.
  d.rect([100, 0], 20, 20);
  d.text([102, 8], "MECHANICAL ROOM", { height: 4.5 });
  // What the edit added or moved: a tag over the firm's title.
  d.insert("TAG", [0, 0], { attributes: { MARK: "AHU-1" } });

  const read = await readDXF(toDXF(d.build()), { geometry: true });
  const [title, room, , tag] = (read.model.entities ?? []).map((e) => e.handle!);

  const rules = (handles: ReadonlySet<string>) =>
    inspectReadText(read, { handles }).map((w) => w.rule);

  assert.ok(title);
  assert.deepEqual(rules(new Set([tag!])), ["text-overlaps-text"]);

  // Its attribute over its own circle is the block's layout, even when the edit drew the insert:
  // linework is judged only under a plot scale, which holds a text's own symbol no fault.
  for (const scale of [undefined, { ratio: 1, units: "in" } as const]) {
    assert.deepEqual(
      inspectReadText(read, {
        handles: new Set([tag!]),
        drawn: new Set([tag!]),
        ...(scale && { scale }),
      }).map((w) => w.rule),
      ["text-overlaps-text"],
    );
  }

  // The room's outline alone: the firm's label leaving it is the label's warning, not the outline's.
  assert.deepEqual(rules(new Set([room!])), []);
});

test("a text an edit adds over linework warns, the firm's, its own or a symbol's, and the firm's own text does not", async () => {
  const d = createDrawing({ units: "ft" });
  d.block("MH", {}, () => d.circle([0, 0], 2));
  // The firm's: a property line, a manhole, and a label of its own over the manhole.
  d.line([-10, 100.5], [30, 100.5]);
  d.insert("MH", [50, 0]);
  d.text([49, -0.5], "EX MH", { height: 1 });
  // What the edit added: a pipe, its label on it, a note on the property line and one on the
  // manhole, and one clear of everything.
  d.polyline(
    [
      [0, 50],
      [20, 50],
    ],
    false,
  );
  d.text([2, 49.6], "8 IN PVC", { height: 1 });
  d.text([0, 100], "PROPERTY LINE NOTE", { height: 1 });
  d.text([48.5, 1.5], "MH-1 RIM 12.30", { height: 1 });
  d.text([0, -200], "CLEAR NOTE", { height: 1 });

  const read = await readDXF(toDXF(d.build()), { geometry: true });

  const [line, manhole, firmLabel, pipe, label, note, rim, clear] = (read.model.entities ?? []).map(
    (e) => e.handle!,
  );

  // At 1:1 on paper the gap is a hair: what passes into a text, or touches it.
  const found = (handles: ReadonlySet<string>, scale = { ratio: 1, units: "ft" } as const) =>
    inspectReadText(read, { handles, ...(scale && { scale }) })
      .filter((w) => w.rule === "text-over-linework")
      .map((w) => [w.handle, w.otherHandle]);

  assert.deepEqual(found(new Set([pipe!, label!, note!, rim!, clear!])), [
    [label, pipe],
    [note, line],
    [rim, manhole],
  ]);
  // Without a plot scale the render hears of no linework.
  assert.deepEqual(
    inspectReadText(read, { handles: new Set([label!, note!, rim!]) }).filter(
      (w) => w.rule === "text-over-linework",
    ),
    [],
  );
  // The firm's own label over its manhole is not the edit's to hear of.
  assert.ok(firmLabel);
  assert.deepEqual(found(new Set([clear!])), []);
  // Its own linework, with no handle naming its text, is not judged either.
  assert.deepEqual(found(new Set([pipe!])), []);
});

test("a moved tag over its own bubble and the firm's line hears of the line, never of its own bubble", async () => {
  const d = createDrawing({ units: "in" });
  d.block("TAG", {}, () => {
    d.circle([0, 0], 4);
    d.attribute("MARK", [0, 0], { value: "AHU-1", height: 4.5, align: "center", valign: "middle" });
  });
  // The firm's line, and the tag an edit moved onto it.
  d.line([180, 0], [220, 0]);
  d.insert("TAG", [200, 0], { attributes: { MARK: "AHU-1" } });

  const read = await readDXF(toDXF(d.build()), { geometry: true });
  const [line, tag] = (read.model.entities ?? []).map((e) => e.handle!);
  const insert = (read.model.entities ?? [])[1];
  const mark = insert?.kind === "insert" ? insert.attributes?.[0]?.handle : undefined;

  const found = (handles: ReadonlySet<string>, drawn?: ReadonlySet<string>) =>
    inspectReadText(read, { handles, ...(drawn && { drawn }), scale: { ratio: 1, units: "in" } })
      .filter((w) => w.rule === "text-over-linework")
      .map((w) => w.otherHandle);

  assert.ok(mark);
  // Under a plot scale a text's own symbol is no fault, whoever drew it.
  assert.deepEqual(found(new Set([tag!])), [line]);
  assert.deepEqual(found(new Set([tag!]), new Set([tag!])), [line]);
  // A changed number is judged by itself.
  assert.deepEqual(found(new Set([mark])), [line]);
});

test("a dimension's lines are linework under a plot scale, as a sheet reads them", async () => {
  const d = createDrawing({ units: "in" });
  d.dimensionStyle({
    name: "DIMS",
    textHeight: 4.5,
    arrowSize: 2,
    extensionOffset: 1,
    extensionBeyond: 2,
    textGap: 1,
    precision: 0,
  });
  d.linearDimension([0, 0], [240, 0], [0, -36], { style: "DIMS" });
  // What the edit added: a note on the dimension line, far from its text, and one on a pipe.
  d.text([20, -37], "ON THE DIMENSION", { height: 2 });
  d.line([0, -100], [100, -100]);
  d.text([20, -101], "ON THE PIPE", { height: 2 });

  const read = await readDXF(toDXF(d.build()), { geometry: true });
  const [dimension, note, pipe, label] = (read.model.entities ?? []).map((e) => e.handle!);

  const warned = inspectReadText(read, {
    handles: new Set([note!, label!]),
    scale: { ratio: 1, units: "in" },
  })
    .filter((w) => w.rule === "text-over-linework")
    .map((w) => [w.handle, w.otherHandle]);

  assert.deepEqual(warned, [
    [note, dimension],
    [label, pipe],
  ]);
});

test("a table's grid is no linework a text may not lie on, under a plot scale too", async () => {
  const d = createDrawing({ units: "in" });
  d.tableStyle({ name: "S", textHeight: 1 });
  d.table({ style: "S", at: [0, 0], columns: [10], rows: [["CELL"]] });
  d.line([0, -50], [20, -50]);
  // What the edit added: a note across the table's left side, and one across the line.
  d.text([-1.5, -1.2], "NOTE", { height: 0.5 });
  d.text([5, -50.25], "NOTE", { height: 0.5 });

  const read = await readDXF(toDXF(d.build()), { geometry: true });
  const [, line, onTable, onLine] = (read.model.entities ?? []).map((e) => e.handle!);

  const warned = inspectReadText(read, {
    handles: new Set([onTable!, onLine!]),
    scale: { ratio: 1, units: "in" },
  })
    .filter((w) => w.rule === "text-over-linework")
    .map((w) => [w.handle, w.otherHandle]);

  assert.deepEqual(warned, [[onLine, line]]);
});

test("under a plot scale an old leader's note is the text its group 340 names, with handles or without", async () => {
  const groups: (readonly [number, string | number])[] = [
    [0, "SECTION"],
    [2, "ENTITIES"],
    // A leader whose group 73 says it has no note, and whose group 340 names one all the same.
    ...([
      [0, "LEADER"],
      [5, "20"],
      [8, "0"],
      [3, "Standard"],
      [71, 1],
      [73, 3],
      [76, 2],
      [10, 0],
      [20, 0],
      [10, 100],
      [20, 0],
      [340, "30"],
    ] as const),
    // Its note, 1 in past its end, and a spot elevation 0.3 in under its end, nearer to it.
    ...([
      [0, "MTEXT"],
      [5, "30"],
      [8, "0"],
      [10, 101],
      [20, 0],
      [40, 1.875],
      [71, 4],
      [1, "8 IN PVC"],
    ] as const),
    ...([
      [0, "TEXT"],
      [5, "31"],
      [8, "0"],
      [10, 100.2],
      [20, -0.3],
      [40, 1],
      [1, "12.3"],
      [72, 2],
      [73, 3],
      [11, 100.2],
      [21, -0.3],
    ] as const),
    [0, "ENDSEC"],
    [0, "EOF"],
  ];

  const text = groups
    .map(([code, value]) => `${String(code).padStart(3)}\r\n${value}\r\n`)
    .join("");

  const read = await readDXF(text, { geometry: true });
  const scale = { ratio: 240, units: "in" } as const;

  const spot = (options: Parameters<typeof inspectReadText>[1]) =>
    inspectReadText(read, options)
      .filter((w) => w.rule === "text-crossed-by-leader")
      .map((w) => [w.handle, w.otherHandle]);

  assert.deepEqual(spot({ scale }), [["31", "20"]]);
  assert.deepEqual(spot({ scale, handles: new Set(["20", "30"]) }), [["31", "20"]]);
});

test("layout text named by handle keeps 1/32 in clear of paper linework, independent of model scale", async () => {
  for (const per of [1, 25.4]) {
    const d = createDrawing({ units: "ft" });
    d.line([1, 2.05], [6, 2.05]);
    d.text([2, 2], "MODEL NOTE", { height: 0.125 });
    d.layout("A-1", { paper: "ARCH D" }, () => {
      for (const [y, offset] of [
        [2, 0.05],
        [3, -0.02],
        [4, -0.04],
      ] as const) {
        d.line([per, (y + offset) * per], [6 * per, (y + offset) * per]);
        d.text([2 * per, y * per], "SHEET NOTE", { height: 0.125 * per });
      }
    });

    const dxf = toDXF(d.build());

    const read = await readDXF(
      per === 1
        ? dxf
        : dxf.replace("72\r\n0\r\n73\r\n0\r\n74\r\n5", "72\r\n1\r\n73\r\n0\r\n74\r\n5"),
      { geometry: true },
    );

    assert.equal(read.layouts[0]?.paperUnits, per === 1 ? 0 : 1);
    const [modelLine, modelText] = (read.model.entities ?? []).map((e) => e.handle!);

    const [crossing, over, near, close, , clear] = (read.layouts[0]?.entities ?? []).map(
      (e) => e.handle!,
    );

    const handles = new Set([modelText!, over!, close!, clear!]);
    const scale = { ratio: 240, units: "ft" } as const;

    const found = (options?: Parameters<typeof inspectReadText>[1]) =>
      inspectReadText(read, options)
        .filter((w) => w.rule === "text-over-linework")
        .map((w) => [w.layout, w.handle, w.otherHandle]);

    const sheet = [
      ["A-1", over, crossing],
      ["A-1", close, near],
    ];

    assert.deepEqual(found({ handles }), sheet);
    assert.deepEqual(found({ handles, scale }), [[undefined, modelText, modelLine], ...sheet]);
    assert.deepEqual(found({ scale }), []);
  }
});

for (const [units, per, paperUnits, plotScale] of [
  ["in", 1, 1, 25.4],
  ["mm", 25.4, 0, 1 / 25.4],
] as const) {
  test(`new notes (${units}) use the printed height on the layout and through a viewport`, async () => {
    const d = createDrawing({ units });
    d.text([0, 0], "MODEL", { height: per / 8 });
    d.text([0, per], "MODEL OK", { height: per / 4 });
    d.layout("Notes", { paper: units === "in" ? "ANSI B" : "A3" }, (s) => {
      s.viewport([12 * per, 2 * per], 4 * per, 4 * per, { center: [0, 0], ratio: 2 });
      d.text([per, per], "SHEET", { height: per / 16 });
      d.text([per, 2 * per], "SHEET OK", { height: per / 8 });
    });
    const read = await readDXF(toDXF(d.build()), { geometry: true });

    const layout = {
      ...read.layouts[0]!,
      media: "CUSTOM",
      paperSize: [431.8, 279.4] as const,
      plotRotation: 0,
      paperUnits,
      plotScale,
    };

    const added = new Set([...read.model.entities!, ...layout.entities!].map((e) => e.handle!));

    const found = inspectReadText({ ...read, layouts: [layout] }, { added }).filter(
      (w) => w.rule === "text-too-small",
    );

    assert.equal(found.length, 2);
    const model = found.find((w) => w.layout === undefined)!;
    const sheet = found.find((w) => w.layout === "Notes")!;
    assert.match(model.message, /"MODEL" .* at 1:2$/);
    assert.ok(model.message.includes(`at least ${units === "in" ? "0.1875 in" : "4.7625 mm"}`));
    assert.match(sheet.message, /"SHEET" /);
    assert.ok(sheet.message.includes(paperUnits === 1 ? "1.5875 mm tall" : "0.0625 in tall"));
  });

  test(`layout text (${units}) keeps its printed gap and paper edges at plot scale ${plotScale}`, async () => {
    const d = createDrawing({ units: "ft" });
    d.layout("Notes", { paper: "ARCH D" }, () => {
      for (const [y, gap] of [
        [2, 0.02],
        [4, 0.04],
      ] as const) {
        d.line([per, (y - gap) * per], [6 * per, (y - gap) * per]);
        d.text([2 * per, y * per], "NOTE", { height: 0.125 * per });
      }

      d.text([2 * per, 13 * per], "PAST THE TOP", { height: 0.125 * per });
    });
    const read = await readDXF(toDXF(d.build()), { geometry: true });

    const layout = {
      ...read.layouts[0]!,
      media: "CUSTOM",
      paperSize: [457.2, 304.8] as const,
      paperUnits,
      plotScale,
    };

    const handles = new Set(layout.entities!.map((e) => e.handle!));
    const warnings = inspectReadText({ ...read, layouts: [layout] }, { handles });
    assert.deepEqual(warnings.map((w) => [w.rule, w.entity]).sort(), [
      ["text-off-paper", 4],
      ["text-over-linework", 1],
    ]);
    assert.match(warnings.find((w) => w.rule === "text-over-linework")!.message, /0.020 in/);
  });
}

test("a read that states no units it draws in is taken to be in the scale's", async () => {
  const d = createDrawing({ units: "ft" });
  d.text([0, 0], "9.30", { height: 1.875 });
  // A note 0.3 ft over the spot elevation, closer than 1/32 in at 1" = 20'.
  d.text([0, 2.175], "6 IN CLEANOUT", { height: 1.875 });
  const stated = toDXF(d.build());

  const variants = {
    missing: stated.replace("9\r\n$INSUNITS\r\n70\r\n2\r\n", ""),
    zero: stated.replace("9\r\n$INSUNITS\r\n70\r\n2\r\n", "9\r\n$INSUNITS\r\n70\r\n0\r\n"),
    miles: stated.replace("9\r\n$INSUNITS\r\n70\r\n2\r\n", "9\r\n$INSUNITS\r\n70\r\n3\r\n"),
  };

  for (const [name, text] of Object.entries(variants)) {
    assert.notEqual(text, stated, name);
    const read = await readDXF(text, { geometry: true });
    const [, note] = (read.model.entities ?? []).map((e) => e.handle!);

    const rules = inspectReadText(read, {
      handles: new Set([note!]),
      scale: { ratio: 240, units: "ft" },
    }).map((w) => w.rule);

    assert.deepEqual(rules, ["text-overlaps-text"], name);
  }
});
