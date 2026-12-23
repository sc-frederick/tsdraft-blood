// Compare entire drawings and then read the native writer's bytes in
// both reader modes. Seeded styles exercise class-number remapping.
import { createDrawing, toDWG } from "../src/index.ts";

const dimensions = {
  name: "DIMS",
  textHeight: 0.1,
  arrowSize: 0.1,
  extensionOffset: 0.1,
  extensionBeyond: 0.1,
  textGap: 0.05,
  precision: 2,
};

const notes = { name: "NOTES", textHeight: 0.1, arrowSize: 0.1, landing: 0.2, gap: 0.05 };
const schedule = { name: "SCHED", textHeight: 0.1 };
const linear = (m) => m.linearDimension([0, 0], [10, 0], [0, 3], { style: "DIMS" });
const leader = (m) => m.leader("M", { style: "NOTES", at: [10, 10], to: [5, 5] });
const table = (m) => m.table({ style: "SCHED", at: [40, 40], columns: [2], rows: [["A"]] });
const arc = (m) => m.arcLengthDimension([0, 0], 4, 0, 90, [3, 3], { style: "DIMS" });

function define(m) {
  m.dimensionStyle(dimensions);
  m.leaderStyle(notes);
  m.tableStyle(schedule);
}

export async function pictures(fixture, readBack) {
  for (const existing of [false, true]) {
    const base = createDrawing({ units: "in" });

    if (existing) define(base);
    const { compare } = await fixture(toDWG(base.build()));

    for (const draw of [linear, arc, leader, table]) {
      const label = draw.name + (existing ? " with file styles" : " with new styles");

      const result = compare(label, (q) =>
        q.model((m) => {
          if (!existing) define(m);
          draw(m);
        }),
      );

      await readBack(result, label);

      if (!existing) {
        const same = await fixture(result);
        same.compare("remove " + label);
        same.compare("replace " + label, (q) => q.model(draw));
        const other = await fixture(result, "rev-2");
        other.compare("erase " + label, (q) => q.erase(other.read.model.entities[0].handle));
      }
    }
  }

  const fit = createDrawing({ units: "in" });
  fit.dimensionStyle({ ...dimensions, textFit: "outside" });
  const file = await fixture(toDWG(fit.build()));

  const pair = file.compare("shared file style with different text fits", (q) =>
    q.model((m) => {
      m.linearDimension([0, 0], [0.2, 0], [0, 3], { style: "DIMS", text: "WIDE" });
      arc(m);
    }),
  );

  await readBack(pair, "read dimensions sharing a file style");
  const sheets = createDrawing({ units: "in" });
  sheets.layout("Sheet1", { paper: "ANSI B" }, () => {});
  const project = await fixture(toDWG(sheets.build()));

  const markup = (m) => {
    define(m);
    linear(m);
    leader(m);
    table(m);
    arc(m);
  };

  const shared = project.compare("mixed pictures across two spaces", (q) => {
    q.model(markup);
    q.layout("Sheet1", markup);
  });

  await readBack(shared, "read pictures across two spaces");

  project.compare("different leader styles across spaces", (q) => {
    q.model((m) => {
      m.leaderStyle(notes);
      leader(m);
    });
    q.layout("Sheet1", (m) => {
      m.leaderStyle({ ...notes, name: "TAGS" });
      m.leader("P", { style: "TAGS", at: [3, 3], to: [2, 2] });
    });
  });

  const empty = await fixture(toDWG(createDrawing().build()));

  const families = empty.compare("dimension families and picture records", (q) =>
    q.model((m) => {
      m.dimensionStyle(dimensions);
      m.alignedDimension([2, 2], [12, 14], 4, { style: "DIMS" });
      m.radiusDimension([0, 0], [3, 4], { style: "DIMS" });
      m.joggedRadiusDimension([0, 0], [30, 40], [20, 20], [24, 30], { style: "DIMS" });
      m.diameterDimension([10, 0], [10, 2], { style: "DIMS" });
      m.ordinateDimension([5, 2], [5, 12], { style: "DIMS", axis: "x" });
      m.angularDimension([0, 0], [4, 0], [0, 4], [3, 3], { style: "DIMS" });
      arc(m);
    }),
  );

  await readBack(families, "read anonymous dimension pictures");
  const next = await fixture(families, "rev-2");
  next.compare("advance picture number after previous additions", (q) => q.model(linear));
  empty.compare("dimension on a new layer with a new linetype", (q) =>
    q.model((m) => {
      m.dimensionStyle(dimensions);
      m.linetype({ name: "DASHES", pattern: [1, -1] });
      m.layer("CUT", { linetype: "DASHES", color: 4 }, () => linear(m));
    }),
  );
  empty.compare("dimension with tick block", (q) =>
    q.model((m) => {
      m.dimensionStyle({ ...dimensions, arrowhead: "architectural-tick" });
      linear(m);
    }),
  );
  empty.compare("extended data before dimension mark", (q) =>
    q.model((m) => {
      m.dimensionStyle(dimensions);
      m.linearDimension([0, 0], [10, 0], [0, 3], {
        style: "DIMS",
        scale: 1.5,
        textMove: "free",
        textPlacement: "centered",
      });
    }),
  );
  empty.compare("table style with a new cell text style", (q) =>
    q.model((m) => {
      m.textStyle({ name: "CELLS", font: "Arial" });
      m.tableStyle({ ...schedule, data: { textStyle: "CELLS" } });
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
}
