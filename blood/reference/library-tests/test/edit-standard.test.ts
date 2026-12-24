// Cases of our own, not upstream's: an edit drawn to a standard, and an addition that names a layer
// of the file with properties. They are recorded as the library's tests are, for the replay.
import { test } from "node:test";
import {
  BUILT_IN_STANDARD,
  createDrawing,
  defineStandard,
  drawCallouts,
  editDrawing,
  lintEdit,
  readDXF,
  toDXF,
  type DrawingRead,
  type EditBuilder,
  type EditDrawing,
  type Standard,
} from "../../../../src/index.ts";

/** A firm's file with layers of every property, styles of its own, a block and two sheets. */
async function firm(): Promise<DrawingRead> {
  const d = createDrawing({ units: "in" });
  d.textStyle({ name: "ROMANS", font: "romans.shx" });
  d.linetype({ name: "FENCE", pattern: [1, -0.5] });
  d.leaderStyle({ name: "Firm-Notes", textStyle: "ROMANS", textHeight: 0.2, arrowSize: 0.2, landing: 0.3, gap: 0.1 });
  d.leaderStyle({ name: "PLAIN", textHeight: 0.15, arrowSize: 0.1, landing: 0.2, gap: 0.05 });
  d.dimensionStyle({ name: "FIRM-DIM-full", textHeight: 0.2, arrowSize: 0.1, extensionOffset: 0.05, extensionBeyond: 0.1, textGap: 0.05, precision: 3 });
  d.layer("A-NOTE", { color: 2 }, () => d.line([0, 0], [100, 0]));
  d.layer("A-WALL", { color: 3, linetype: "FENCE", lineweight: 0.5 });
  d.layer("A-PLOT", { color: 4, plot: false });
  d.layer("A-LOCK", { color: 5, locked: true });
  d.layer("A-OFF", { color: 6, off: true });
  d.layer("A-FROZE", { color: 1, frozen: true });
  d.block("TREE", {}, () => d.circle([0, 0], 2));
  d.layout("Sheet1", { paper: "ANSI B" }, () => {});
  d.layout("Metric", { paper: "ISO A3" }, () => {});

  return readDXF(new TextEncoder().encode(toDXF(d.build())), { geometry: true });
}

/** The edit, or nothing where it is refused. The lint takes the whole edit, so the replay sees it. */
function edit(read: DrawingRead, draw: (e: EditBuilder) => void, standard?: Standard): void {
  const source = { file: "firm.dxf", sha256: read.sha256, name: "rev", ...(standard && { standard }) };
  let made;

  try {
    made = editDrawing(source, draw).build(read);
  } catch {
    return;
  }

  lintEdit(made, read);
}

const model = (read: DrawingRead, draw: (d: EditDrawing) => void, standard?: Standard): void =>
  edit(read, (e) => e.model(draw), standard);

const office = (split = false): Standard =>
  defineStandard({
    id: "office",
    version: "3",
    extends: BUILT_IN_STANDARD,
    linetypeScale: 24,
    linetypes: { FENCE: { pattern: [2, -1] }, GAS: { pattern: [0.5, -0.1] } },
    pens: { fine: { lineweight: 0.18 }, bold: { lineweight: 0.5 } },
    ...(split && { sheetFiles: "sheet-per-file", disciplines: { S: { title: "Structural" } } }),
    layers: {
      "a-note": { color: 2 },
      "A-WALL": { color: 3, pen: "bold", linetype: "FENCE" },
      "A-PLOT": { color: 4 },
      "A-LOCK": { color: 5 },
      "A-OFF": { color: 7 },
      "A-GAS": { color: 30, pen: "fine", linetype: "GAS" },
      ...(split && { "A-SPLIT": { color: 1, byDiscipline: { S: { color: 5 } } } }),
    },
    textRoles: {
      firm: { font: "Arial", height: 0.125, styleName: "romans" },
      own: { font: "Arial", height: 0.125, widthFactor: 0.9 },
      plain: { font: "Arial", height: 0.125, styleName: "Standard" },
    },
    leaderStyles: {
      firm: { role: "own", arrowSize: 0.1, landing: 0.2, gap: 0.05, styleName: "FIRM-NOTES" },
      own: { role: "own", arrowSize: 0.1, landing: 0.2, gap: 0.05 },
      standard1: { role: "firm", arrowSize: 0.1, landing: 0.2, gap: 0.05, styleName: "Standard" },
    },
    dimensionStyles: {
      "firm-dim": { role: "own", arrowSize: 0.1, extensionOffset: 0.05, extensionBeyond: 0.1, textGap: 0.05, writing: { in: { precision: 2 }, mm: { precision: 0 } } },
      "inch": { role: "firm", arrowSize: 0.1, extensionOffset: 0.05, extensionBeyond: 0.1, textGap: 0.05, writing: { in: { precision: 2 } } },
    },
    scales: { full: { label: "FULL SIZE", ratio: 1 }, q: { label: '1/4" = 1\'-0"', ratio: 48 } },
  } as never);

const line = (d: EditDrawing) => () => void d.line([0, 0], [5, 5]);

test("a layer of the file is taken by its name, in any letter case, and with the properties it has", async () => {
  const read = await firm();
  model(read, (d) => d.layer("A-NOTE", line(d)));
  model(read, (d) => d.layer("a-note", line(d)));
  model(read, (d) => d.layer("A-NOTE", { color: 2 }, line(d)));
  model(read, (d) => d.layer("a-Note", { color: 2, linetype: "continuous", lineweight: "Default", plot: true, off: false }, line(d)));
  model(read, (d) => d.layer("A-WALL", { color: 3, linetype: "FENCE", lineweight: 0.5 }, line(d)));
  model(read, (d) => d.layer("a-wall", { linetype: "fence" }, line(d)));
  model(read, (d) => d.layer("A-WALL", { lineweight: 0.5 }, line(d)));
  model(read, (d) => d.layer("A-PLOT", { plot: false }, line(d)));
  model(read, (d) => d.layer("A-LOCK", { locked: true }, line(d)));
  model(read, (d) => d.layer("A-OFF", { off: true, color: 6 }, line(d)));
  model(read, (d) => d.layer("A-FROZE", { frozen: true }, line(d)));
  model(read, (d) => d.layer("0", { color: 7 }, line(d)));
});

test("a layer of the file given another property is refused, by each property", async () => {
  const read = await firm();
  model(read, (d) => d.layer("A-NOTE", { color: 3 }, line(d)));
  model(read, (d) => d.layer("a-note", { color: 3 }, line(d)));
  model(read, (d) => d.layer("A-NOTE", { linetype: "FENCE" }, line(d)));
  model(read, (d) => d.layer("A-NOTE", { linetype: "DASHED" }, line(d)));
  model(read, (d) => d.layer("A-NOTE", { lineweight: 0.25 }, line(d)));
  model(read, (d) => d.layer("A-NOTE", { off: true }, line(d)));
  model(read, (d) => d.layer("A-NOTE", { frozen: true }, line(d)));
  model(read, (d) => d.layer("A-NOTE", { locked: true }, line(d)));
  model(read, (d) => d.layer("A-NOTE", { plot: false }, line(d)));
  model(read, (d) => d.layer("A-WALL", { linetype: "Continuous" }, line(d)));
  model(read, (d) => d.layer("A-WALL", { lineweight: "Default" }, line(d)));
  model(read, (d) => d.layer("A-WALL", { color: 3, linetype: "FENCE", lineweight: 0.7 }, line(d)));
  model(read, (d) => d.layer("A-PLOT", { plot: true }, line(d)));
  model(read, (d) => d.layer("A-LOCK", { locked: false }, line(d)));
  model(read, (d) => d.layer("A-OFF", { off: false }, line(d)));
  model(read, (d) => d.layer("A-FROZE", { frozen: false }, line(d)));
  model(read, (d) => d.layer("0", { color: 1 }, line(d)));
  model(read, (d) => d.layer("0", { frozen: true }, line(d)));
  model(read, (d) => void d.layer("A-NOTE", { color: 9 }));
  edit(read, (e) => e.layout("Sheet1", (d) => d.layer("A-NOTE", { color: 9 }, () => void d.line([1, 1], [2, 2]))));
});

test("a value no layer takes is refused before the file's properties are compared", async () => {
  const read = await firm();
  model(read, (d) => d.layer("A-NOTE", { color: 0 }, line(d)));
  model(read, (d) => d.layer("A-NOTE", { linetype: "NONE" }, line(d)));
  model(read, (d) => d.layer("A-NOTE", { linetype: "ByLayer" }, line(d)));
  model(read, (d) => d.layer("A-NOTE", { lineweight: 0.33 as never }, line(d)));
  model(read, (d) => d.layer("", {}, line(d)));
});

test("a layer the file lacks is the edit's own, and may change until the edit is built", async () => {
  const read = await firm();
  model(read, (d) => {
    d.layer("A-NEW", { color: 3, linetype: "FENCE" }, line(d));
    d.layer("a-new", { color: 4, lineweight: 0.35 }, line(d));
    d.layer("A-DASH", { linetype: "DASHED" }, line(d));
  });
});

test("an audit twin of a layer of the file is refused", async () => {
  const d = createDrawing({ units: "in" });
  d.layer("STRASSE", { color: 2 }, () => d.line([0, 0], [1, 1]));
  d.layer("\u0131zgara", { color: 3 });
  const read = await readDXF(new TextEncoder().encode(toDXF(d.build())), { geometry: true });
  model(read, (m) => m.layer("stra\u00dfe", { color: 4 }, line(m)));
  model(read, (m) => m.layer("IZGARA", { color: 4 }, line(m)));
  model(read, (m) => m.layer("strasse", { color: 2 }, line(m)));
});

test("a standard's layer is the file's of its name when the two agree, and the edit's when it has none", async () => {
  const [read, s] = [await firm(), office()];
  model(read, (d) => d.layer("A-NOTE", line(d)), s);
  model(read, (d) => d.layer("A-WALL", line(d)), s);
  model(read, (d) => d.layer("A-GAS", line(d)), s);
  model(read, (d) => d.layer("A-PLOT", line(d)), s);
  model(read, (d) => d.layer("A-LOCK", line(d)), s);
  model(read, (d) => d.layer("A-LOCK", { locked: true }, line(d)), s);
  model(read, (d) => d.layer("A-LOCK", { locked: false }, line(d)), s);
  model(read, (d) => d.layer("A-OFF", line(d)), s);
  model(read, (d) => d.layer("A-FROZE", line(d)), s);
  model(read, (d) => d.layer("A-SPLIT", line(d)), office(true));
  model(read, (d) => d.layer("A-NOTE", { color: 2 } as never, line(d)), s);
  model(read, (d) => d.layer("0", line(d)), s);
  model(read, (d) => void d.line([0, 0], [1, 1]), s);
});

test("a text's role takes the file's style of its name, or defines its own", async () => {
  const [read, s] = [await firm(), office()];

  for (const role of ["firm", "own", "plain", "absent"]) {
    model(read, (d) => {
      const view = d.view("plan", { scale: "q" } as never);
      d.layer("A-NOTE", () => void d.text([1, 1], "NOTE", { role, view } as never));
    }, s);
    edit(read, (e) => e.layout("Sheet1", (d) => {
      const view = d.view("sheet", { scale: "full" } as never);
      d.layer("A-NOTE", () => void d.text([1, 1], "NOTE", { role, view } as never));
    }), s);
  }

  model(read, (d) => d.layer("A-NOTE", () => void d.text([1, 1], "NOTE", { role: "own" } as never)), s);
  model(read, (d) => d.layer("A-NOTE", () => void d.text([1, 1], "NOTE", { height: 1 })), s);
  model(read, (d) => d.layer("A-NOTE", () => void d.text([1, 1], "NOTE", { height: 1, style: "ROMANS" })), s);
  model(read, (d) => d.layer("A-NOTE", () => void d.text([1, 1], "NOTE", { role: "own" } as never)));
});

test("a leader in a style of the standard is the firm's own style where the file holds it", async () => {
  const [read, s] = [await firm(), office()];
  const at = { at: [10, 10], to: [5, 5] } as const;

  for (const style of ["firm", "own", "standard1", "absent", undefined])
    for (const viewed of [true, false])
      model(read, (d) => {
        const view = d.view("plan", { scale: "q" } as never);
        d.layer("A-NOTE", () => void d.leader("NOTE", { ...at, ...(style && { style }), ...(viewed && { view }) } as never));
      }, s);

  edit(read, (e) => e.layout("Sheet1", (d) => d.layer("A-NOTE", () => void d.leader("NOTE", { ...at, style: "own" }))), s);
  edit(read, (e) => e.layout("Sheet1", (d) => d.layer("A-NOTE", () => void d.leader("NOTE", { ...at, style: "firm" }))), s);
  model(read, (d) => {
    const view = d.view("plan", { scale: "q" } as never);
    d.layer("A-NOTE", () => void d.leader("NOTE", { ...at, style: "firm", view, role: "firm" } as never));
  }, s);
  model(read, (d) => {
    const view = d.view("plan", { scale: "q" } as never);
    d.layer("A-NOTE", () => void d.leader("NOTE", { ...at, style: "own", view, textHeight: 3 } as never));
  }, s);
});

test("a dimension in a style of the standard is the file's where it holds that name", async () => {
  const [read, s] = [await firm(), office()];
  const from = [0, 0] as const;

  for (const style of ["firm-dim", "inch", "absent"])
    for (const scale of ["q", "full"])
      model(read, (d) => {
        const view = d.view("plan", { scale: scale } as never);
        d.layer("A-NOTE", () => void d.linearDimension(from, [4, 0], [2, 1], { style, view } as never));
      }, s);

  model(read, (d) => d.layer("A-NOTE", () => void d.linearDimension(from, [4, 0], [2, 1], { style: "inch" })), s);

  for (const sheet of ["Sheet1", "Metric"])
    for (const style of ["firm-dim", "inch"])
      edit(read, (e) => e.layout(sheet, (d) => {
        const view = d.view("sheet", { scale: "full" } as never);
        d.layer("A-NOTE", () => void d.linearDimension(from, [4, 0], [2, 1], { style, view } as never));
      }), s);
});

test("pens and linetypes of a standard, and definitions it does not let a drawing make", async () => {
  const [read, s] = [await firm(), office()];
  model(read, (d) => d.layer("A-NOTE", () => void d.line([0, 0], [5, 5], { pen: "bold", linetype: "GAS" } as never)), s);
  model(read, (d) => d.layer("A-NOTE", () => void d.line([0, 0], [5, 5], { linetype: "FENCE" })), s);
  model(read, (d) => d.layer("A-NOTE", () => void d.line([0, 0], [5, 5], { pen: "absent" } as never)), s);
  model(read, (d) => d.layer("A-NOTE", () => void d.line([0, 0], [5, 5], { lineweight: 0.5 })), s);
  model(read, (d) => d.layer("A-NOTE", () => void d.line([0, 0], [5, 5], { linetype: "DASHDOT2" })), s);
  model(read, (d) => d.layer("A-NOTE", () => void d.line([0, 0], [5, 5], { pen: "bold" } as never)));
  model(read, (d) => void d.linetype({ name: "MINE", pattern: [1, -1] }), s);
  model(read, (d) => void d.textStyle({ name: "MINE", font: "Arial" }), s);
  model(read, (d) => void d.leaderStyle({ name: "MINE", textHeight: 1, arrowSize: 1, landing: 1, gap: 1 }), s);
  model(read, (d) => void d.view("plan", { scale: "absent" } as never), s);
  model(read, (d) => void d.view("plan", { scale: "q" } as never));
  model(read, (d) => d.layer("A-NOTE", () => void d.insert("TREE", [5, 5])), s);
});

test("a view belongs to the space it was declared in", async () => {
  const [read, s] = [await firm(), office()];
  edit(read, (e) => {
    let view: unknown;
    e.model((d) => {
      view = d.view("plan", { scale: "q" } as never);
      d.layer("A-NOTE", () => void d.text([1, 1], "ONE", { role: "own", view } as never));
    });
    e.model((d) => d.layer("A-NOTE", () => void d.text([1, 9], "TWO", { role: "own", view } as never)));
    e.layout("Sheet1", (d) => {
      const own = d.view("plan", { scale: "full" } as never);
      d.layer("A-NOTE", () => void d.text([1, 1], "THREE", { role: "own", view: own } as never));
    });
  }, s);
  edit(read, (e) => e.layout("Sheet1", (d) => d.layer("A-NOTE", () => void d.text([1, 1], "ONE", { role: "own" } as never))), s);
  edit(read, (e) => {
    e.model((d) => void d.view("plan", { scale: "q" } as never));
    e.model((d) => void d.view("PLAN", { scale: "full" } as never));
  }, s);
});

test("drawCallouts under a standard takes the firm's leader style and the standard's own", async () => {
  const [read, s] = [await firm(), office()];

  for (const style of ["firm", "own"])
    for (const viewed of [true, false])
      model(read, (d) => {
        const view = d.view("plan", { scale: "full" } as never);
        d.layer("A-NOTE", () => void drawCallouts(d, read, [
          { id: "one", text: ["NOTE"], to: [50, 0], style, ...(viewed && { view }) } as never,
        ], { ratio: 1 }));
      }, s);
});
