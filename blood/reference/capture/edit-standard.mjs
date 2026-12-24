// What an edit drawn to a standard makes of a revision's marks and of a schedule row. The rest of
// such an edit is in library-tests/test/edit-standard.test.ts.
import { input, save, tsdraft } from "../save.mjs";

function file(revisions) {
  const d = tsdraft.createDrawing({ units: "in" });
  const cell = (row, column) => [column * 20 + 2, 97 - row * 5];
  d.layer("A-NOTE", { color: 2 }, () => d.line([0, 0], [100, 0]));
  d.layer("A-GRID", { color: 8 }, () => {
    for (let r = 0; r <= 3; r++) d.line([0, 100 - r * 5], [60, 100 - r * 5]);
    for (const x of [0, 20, 40, 60]) d.line([x, 85], [x, 100]);
  });
  d.layer("A-NOTE", () => {
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 3; c++) d.text(cell(r, c), `R${r}C${c}`, { height: 1 });
  });
  if (revisions) d.layer("A-REVS", { color: 1 }, () => d.line([0, 1], [5, 1]));
  d.block("DELTA", {}, () => {
    d.polyline([[0, 0], [1, 0], [0.5, 1]], true);
    d.attribute("NO", [0.5, 0.3], { height: 0.2 });
  });
  d.layer("A-NOTE", () => d.insert("DELTA", [50, 50], { attributes: { NO: "1" } }));

  return new TextEncoder().encode(tsdraft.toDXF(d.build()));
}

const edits = {
  cloud(e) {
    e.revision({ number: "2", layer: "A-REVS" });
    e.cloud({ window: [[0, 0], [20, 20]] }, { model: true });
  },
  delta(e) {
    e.revision({ number: "2", layer: "A-REVS", delta: { block: "DELTA", tag: "NO" } });
    e.delta([5, 5], { model: true });
  },
  row(e) {
    e.row({ window: [[-1, 84], [61, 101]] }, { after: 1, cells: ["a", "b", "c"] });
  },
};

const grid = { "A-GRID": { color: 8 }, "A-NOTE": { color: 2 } };
const standards = {
  none: undefined,
  without: {},
  same: { ...grid, "A-REVS": { color: 1 } },
  other: { ...grid, "A-REVS": { color: 3 } },
  dashed: { ...grid, "A-REVS": { color: 1, pen: "heavy", linetype: "REV" } },
};

const answers = {};

for (const held of [true, false]) {
  const bytes = file(held);
  const name = held ? "held" : "new";
  input(`edit-standard/${name}.dxf`, bytes);
  const read = await tsdraft.readDXF(bytes, { geometry: true });

  for (const [which, layers] of Object.entries(standards)) {
    const standard =
      layers &&
      tsdraft.defineStandard({
        id: "office",
        version: "3",
        extends: tsdraft.BUILT_IN_STANDARD,
        linetypes: { REV: { pattern: [1, -0.5] } },
        layers,
      });
    if (standard && held) input(`edit-standard/${which}.json`, JSON.stringify(standard));

    for (const [kind, draw] of Object.entries(edits)) {
      const source = { file: "firm.dxf", sha256: read.sha256, name: "rev", ...(standard && { standard }) };
      let answer;
      try {
        answer = { additions: tsdraft.editDrawing(source, draw).build(read).additions };
      } catch (error) {
        answer = { refused: error.message };
      }
      answers[`${name} ${which} ${kind}`] = answer;
    }
  }
}

save("edit-standard/answers.json", answers, { keep: true });
