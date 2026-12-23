import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILT_IN_STANDARD as builtIn, createDrawing, defineStandard, lint } from "../src/index.ts";

const cli = process.argv[2];

assert.ok(cli, "usage: node blood/check-lint-standard.mjs EXECUTABLE [--examples]");

const temp = mkdtempSync(join(tmpdir(), "tsdraft-standard-"));
const file = join(temp, "standard.json");
let checked = 0;

// Supply the exact same data on both sides, including defaults and the
// resolved hash. The native command owns validation of this input.
function check(label, drawing, standard = builtIn, discipline) {
  const json = JSON.stringify(drawing);
  const resolved = JSON.stringify(standard);
  writeFileSync(file, resolved);
  const expected = lint(JSON.parse(json), { standard: JSON.parse(resolved), discipline });
  const args = ["lint", "--standard", file];

  if (discipline !== undefined) args.push("--discipline", discipline);
  const run = spawnSync(cli, [...args, "-"], { encoding: "utf8", input: json });

  if (run.error) throw run.error;
  assert.ok(run.stdout, label + " " + run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), expected, label);
  assert.equal(run.status, expected.some((d) => d.severity === "error") ? 1 : 0, label);
  checked++;
}

const zero = { name: "0", color: 7 };
const empty = { format: 0, units: "in", dxf: "R2018", layers: [zero], entities: [] };
const layer = { name: "C-ANNO-DIMS", color: 8, lineweight: 0.18 };
const line = { kind: "line", layer: layer.name, from: [0, 0], to: [4, 3], id: "span" };

const text = {
  kind: "text",
  layer: layer.name,
  style: "NOTE",
  value: "AB",
  at: [1, 1],
  height: 0.09375,
  rotation: 0,
};

const model = {
  ...empty,
  layers: [zero, layer],
  textStyles: [{ name: "NOTE", font: "Arial" }],
  entities: [line, text],
};

const custom = defineStandard({
  id: "office",
  version: "1",
  paperUnits: "in",
  minTextHeight: 0.08,
});

const perFile = defineStandard({
  id: "per-file",
  version: "1",
  extends: builtIn,
  sheetFiles: "sheet-per-file",
  layers: {
    [layer.name]: {
      color: 8,
      linetype: "Continuous",
      pen: "fine",
      byDiscipline: { C: { color: 1 } },
    },
  },
});

const title = builtIn.titleBlocks.plain;

const attributes = {
  PROJECT: "Test",
  TITLE: "Plan",
  DATE: "2026",
  SCALE: "1:1",
  DRAWN: "AB",
  CHECKED: "CD",
  SHEET: "C-101",
};

const insert = {
  kind: "insert",
  block: title.blockName,
  layer: title.layer,
  at: [0, 0],
  attributes,
  id: "border",
};

const sheet = { name: "C-101", paper: title.paper, entities: [insert], viewports: [] };
const onSheet = (change) => ({ ...title.block, layouts: [{ ...sheet, ...change }] });

const view = {
  layer: layer.name,
  id: "plan",
  corner: [1, 1],
  width: 10,
  height: 8,
  center: [0, 0],
  ratio: 120,
};

const through = (entities, change = {}) => ({
  ...model,
  entities,
  layouts: [{ ...sheet, entities: [], viewports: [{ ...view, ...change }] }],
});

try {
  check("empty", empty);
  check("R12", { ...empty, dxf: "R12" });
  check("custom", model, custom);
  check("built-in", model);
  check("no discipline allowed", model, builtIn, "C");

  for (const discipline of [undefined, "c", "V", "Q"])
    check("discipline " + discipline, model, perFile, discipline);
  check("layer and role changes", {
    ...model,
    layers: [zero, { ...layer, color: 3, lineweight: 0.35, plot: false }],
    textStyles: [{ name: "NOTE", font: "Times New Roman", widthFactor: 1.25 }],
  });
  check("entity pens", {
    ...model,
    entities: [
      { ...line, layer: "0", lineweight: 0.09 },
      { ...text, style: undefined, layer: "0" },
    ],
  });
  check("title block", onSheet({}));
  check("missing title", onSheet({ entities: [] }));
  check("plot table", onSheet({ plotStyle: "acad.ctb" }));
  check(
    "fields",
    onSheet({
      entities: [{ ...insert, attributes: { PROJECT: "long ".repeat(20), SHEET: "C-102" } }],
    }),
  );
  check(
    "sheet number",
    onSheet({ entities: [{ ...insert, attributes: { ...attributes, SHEET: "NUL.dwg" } }] }),
    perFile,
  );
  check(
    "multiple sheets",
    { ...title.block, layouts: [sheet, { ...sheet, name: "C-102", entities: [] }] },
    perFile,
  );
  check("format", onSheet({ paper: "A4", entities: [] }));
  check("scale and area", through([], { ratio: 123, corner: [28, 0] }));
  check("heights", through([text, { ...text, at: [1e4, 1] }]));
  check("invalid viewport", through([text], { twist: 400 }));
  check("invalid ratio", through([text], { ratio: 0 }));
  check("paragraph", through([{ ...text, kind: "paragraph", width: 50, rotation: 45 }]));

  const roles = defineStandard({
    id: "office-note",
    version: "1",
    extends: perFile,
    textRoles: {
      note: {
        ...builtIn.textRoles.note,
        byDiscipline: { C: { height: 0.125, font: "Times New Roman" } },
      },
    },
  });

  check("discipline layer and role", through([text]), roles, "c");
  check("unresolved discipline layer and role", through([text]), roles);
  check("unknown discipline layer and role", through([text]), roles, "Z");
  check("on paper", {
    ...model,
    layouts: [{ ...sheet, entities: [{ ...text, height: 0.03, id: "note" }] }],
  });
  check(
    "different views",
    through([
      { ...line, view: "other" },
      { ...text, height: 11.25, view: "other" },
    ]),
  );
  check("frozen", through([text], { frozenLayers: [layer.name] }));
  check("block text", {
    ...through([{ kind: "insert", block: "symbol", layer: layer.name, at: [1, 2], scale: [2, 3] }]),
    blocks: [{ name: "symbol", base: [0, 0], entities: [{ ...text, layer: "0" }] }],
  });

  const two = defineStandard({
    id: "two",
    version: "1",
    extends: builtIn,
    titleBlocks: {
      other: {
        ...title,
        blockName: "OTHER",
        block: { ...title.block, blocks: title.block.blocks.map((b) => ({ ...b, name: "OTHER" })) },
      },
    },
    sheetFormats: { other: { paper: title.paper, titleBlock: "other" } },
  });

  check("choose matching title", onSheet({}), two);
  check("ambiguous paper", onSheet({ entities: [] }), two);

  const color = defineStandard({
    id: "color",
    version: "1",
    extends: builtIn,
    sheetFormats: { color: { paper: title.paper, titleBlock: "plain", plotStyle: "acad.ctb" } },
  });

  check("choose by plot style", onSheet({ plotStyle: "acad.ctb" }), color);
  check(
    "multiple formats on one paper",
    onSheet({
      plotStyle: "Grayscale.ctb",
      viewports: [{ ...view, layer: insert.layer, corner: [0, 0] }],
    }),
    color,
  );
  check("title redefined", {
    ...onSheet({}),
    blocks: title.block.blocks.map((b) => ({ ...b, entities: b.entities.slice(1) })),
  });
  check("scaled title", onSheet({ entities: [{ ...insert, scale: [0.5, 0.5] }] }));
  check("renamed layout", onSheet({ name: "C-102" }));
  check("twisted viewport", through([text], { ratio: 240, twist: 30 }));
  check(
    "view-specific geometry",
    through([
      { kind: "circle", layer: layer.name, center: [600, 0], radius: 30, view: "other" },
      {
        kind: "arc",
        layer: layer.name,
        center: [0, 0],
        radius: 50,
        startAngle: 0,
        endAngle: 180,
        view: "other",
      },
      {
        kind: "polyline",
        layer: layer.name,
        closed: false,
        points: [
          [20, 30],
          [12, 60],
          [0, 20],
        ],
        view: "other",
      },
    ]),
  );

  const moving = defineStandard({
    id: "moving",
    version: "1",
    extends: builtIn,
    dimensionStyles: {
      "-x": { ...builtIn.dimensionStyles.dims, textFit: "outside", textMove: "free" },
    },
  });

  const drawing = createDrawing({ units: "ft", standard: moving });
  const atScale = drawing.view("plan", { scale: "1in-10ft" });
  drawing.linearDimension([0, 0], [10, 0], [0, 5], { style: "-x", view: atScale });
  const measured = drawing.build();
  check("dimension style and movement", measured, moving);
  check(
    "dimension movement changed",
    {
      ...measured,
      dimensionStyles: measured.dimensionStyles.map((style) => ({ ...style, textMove: "line" })),
    },
    moving,
  );
  check("missing standard writing", { ...measured, units: "m" }, moving);

  if (process.argv.includes("--examples")) {
    const { default: plan, standard, sitePlan } = await import("../examples/site-plan.ts");
    check("site plan", plan, standard);
    const changeSheet = (change) => ({ ...plan, layouts: [{ ...plan.layouts[0], ...change }] });
    check(
      "rotated and frozen",
      {
        ...plan,
        entities: [
          [160, 50],
          [175, 170],
        ].map((at) => ({ ...text, layer: "C-SETB", at, height: 0.01 })),
      },
      standard,
    );
    check(
      "changed drawing settings",
      {
        ...plan,
        linetypeScale: 1,
        linetypes: plan.linetypes.map((l) =>
          l.name === "DASHED" ? { ...l, pattern: [1, -1], description: "Dash" } : l,
        ),
        layers: plan.layers.map((l) => (l.name === "C-PROP" ? { ...l, color: 3, plot: false } : l)),
      },
      standard,
    );
    check(
      "half sized lettering",
      {
        ...plan,
        entities: plan.entities.map((e) =>
          e.kind === "text" ? { ...e, height: e.height / 2 } : e,
        ),
      },
      standard,
    );
    check(
      "leader overrides",
      {
        ...plan,
        entities: plan.entities.map((e) => (e.kind === "leader" ? { ...e, textHeight: 0.05 } : e)),
      },
      standard,
    );
    check(
      "scaled inserts",
      changeSheet({
        entities: plan.layouts[0].entities.map((e) =>
          e.kind === "insert" ? { ...e, scale: [0.5, 0.5] } : e,
        ),
      }),
      standard,
    );
    check(
      "dimension scale",
      {
        ...plan,
        dimensionStyles: [
          ...plan.dimensionStyles,
          { ...plan.dimensionStyles[0], name: "DIMS-1in-20ft", scale: 20 },
        ],
        entities: plan.entities.map((e) =>
          e.kind === "linear-dimension" ? { ...e, style: "DIMS-1in-20ft" } : e,
        ),
      },
      standard,
    );
    check("second scale", sitePlan("1in-20ft").drawing, standard);
    check(
      "standard dimensions",
      {
        ...plan,
        dimensionStyles: plan.dimensionStyles.map((style) => ({
          ...style,
          arrowSize: 0.25,
          precision: 2,
          textHeight: 0.25,
        })),
      },
      standard,
    );
    check(
      "standard leaders",
      {
        ...plan,
        leaderStyles: plan.leaderStyles.map((style) => ({ ...style, gap: 0.25, landing: 0.5 })),
      },
      standard,
    );
    check(
      "wrong scale",
      {
        ...plan,
        layouts: plan.layouts.map((layout) => ({
          ...layout,
          viewports: layout.viewports.map((v) => ({ ...v, ratio: 240 })),
        })),
      },
      standard,
    );

    for (const name of ["outdoor-kitchen", "shower/shower", "plan-set/set"]) {
      const { default: drawing } = await import("../examples/" + name + ".ts");
      check(name, drawing);
    }
  }

  console.log("Standard lint matched the reference for " + checked + " drawings.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
