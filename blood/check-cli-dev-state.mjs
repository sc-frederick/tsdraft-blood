// blood build tsdraft.dev_state_check.main --dev -o dist/dev-state-check
// The TypeScript build helper accepts the dev URLs as an argument. Supply
// them independently here and compare each complete state, including keys.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { toState } from "../cli/src/build.ts";
import { timeLimit } from "../test/time-limit.ts";

const driver = resolve(process.argv[2] ?? join(import.meta.dirname, "dist/dev-state-check"));
const base = "http://127.0.0.1:54610";
const session = "e087abcd";
const noPng = "PNG renderer unavailable";

const omitted =
  "The build left out what lint refused, which drawing.omitted lists, so its sheets are not plotted";

const noPlot =
  "The preview draws the layers that do not plot, with --draw-no-plot, so it plots no PDF";

const empty = {
  svg: null,
  png: null,
  pngError: null,
  pngFonts: [],
  layouts: [],
  view: null,
  pdf: null,
  pdfError: null,
  changes: null,
};

const failed = {
  schema: 3,
  code: 2,
  ok: false,
  session: "render",
  build: 1,
  shownBuild: null,
  pending: null,
  file: "/work/plan.json",
  finishedAt: "2026-01-01T00:00:01.000Z",
  ms: 9.8,
  timings: { load: 9.1 },
  drawing: null,
  diagnostics: [{ severity: "error", rule: "entity", message: "invalid" }],
  error: { name: "DrawingError", message: "Invalid entity", file: null, line: null, column: null },
  outputs: empty,
  log: "failed\n",
};

const model = {
  ...failed,
  ok: true,
  code: 0,
  shownBuild: 1,
  diagnostics: [],
  log: "",
  error: null,
  drawing: { units: "in", layouts: [] },
  outputs: {
    ...empty,
    svg: "/out/model.svg",
    drawingJson: "/out/model.json",
    dxf: "/out/file.dxf",
  },
};

const names = ["A-1_.!~*'()", "北 🧭 /+ #?&changes=1%25", "Café/Étage 2"];
const fonts = [{ font: "A", face: "Helvetica" }];

const layouts = names.map((name, i) => ({
  name,
  svg: "/out/" + i + ".svg",
  png: null,
  pngError: null,
  pngFonts: fonts,
  pdfFonts: fonts,
  pdf: "/out/" + i + ".pdf",
  pdfError: null,
  pdfMissing: "x",
  blank: true,
  ...(i === 2 && { file: "/work/Café.dwg" }),
}));

const edited = {
  ...model,
  code: 2,
  drawing: { layouts: names.map((name) => ({ name })) },
  diagnostics: [{ rule: "edit-hash", severity: "error" }],
  edit: {
    name: "R1",
    source: "/work/plan.dwg",
    statements: [],
    applied: false,
    erased: 0,
    moved: 0,
  },
  outputs: {
    ...model.outputs,
    pngFonts: fonts,
    layouts,
    pdf: "/out/set.pdf",
    changes: {
      svg: "/out/model.changes.svg",
      layouts: names.slice(0, 2).map((name, i) => ({ name, svg: "/out/" + i + ".changes.svg" })),
    },
  },
};

function pictures(
  build,
  { pngError = null, pdfError = null, sheets = false, changes = false } = {},
) {
  function url(ext, layout, marked = false) {
    const query = "?session=" + session + "&build=" + build;
    const sheet = layout === undefined ? "" : "&layout=" + encodeURIComponent(layout);

    return base + "/drawing." + ext + query + sheet + (marked ? "&changes=1" : "");
  }

  function image(name, marked = false) {
    return {
      svg: url("svg", name, marked),
      png: pngError ? null : url("png", name, marked),
      pngError,
    };
  }

  const pdf = (name) => (pdfError ? null : url("pdf", name));

  return {
    ...empty,
    ...image(),
    pngFonts: sheets ? fonts : [],
    pdf: sheets ? pdf() : null,
    pdfError: sheets ? pdfError : null,
    layouts: sheets
      ? layouts.map(({ name, file }) => ({
          name,
          ...(file && { file }),
          ...image(name),
          pngFonts: fonts,
          pdf: pdf(name),
          pdfError,
          pdfFonts: fonts,
          pdfMissing: null,
        }))
      : [],
    changes: changes
      ? {
          ...image(undefined, true),
          layouts: (sheets ? names.slice(0, 2) : []).map((name) => ({
            name,
            ...image(name, true),
          })),
        }
      : null,
  };
}

let count = 0;

function compare(report, build, outputs, { previous, pngError = null } = {}) {
  const result = spawnSync(driver, [], {
    input: JSON.stringify({ report, previous, base, session, build, pngError }),
    encoding: "utf8",
    timeout: timeLimit(30000),
    env: { ...process.env, PATH: "" },
  });

  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  const actual = JSON.parse(result.stdout);
  const shown = report.ok ? build : (previous?.build ?? null);
  const error = report.error && { code: null, stack: "", ...report.error };
  const expected = toState({ ...report, error }, session, build, report.file, shown, outputs);
  // The standalone render already sampled its finish time.
  assert.deepEqual(actual, { ...expected, finishedAt: report.finishedAt });
  count++;

  return actual;
}

compare(failed, 1, empty, { pngError: noPng });

const first = compare(model, 2, pictures(2));

compare(failed, 3, first.outputs, { previous: first });

const options = { sheets: true, changes: true };
const good = compare(edited, 5, pictures(5, options), { previous: first });

compare(failed, 6, good.outputs, { previous: good });

compare(
  { ...failed, error: { ...failed.error, code: "EIO", line: 3, stack: "trace" } },
  7,
  good.outputs,
  { previous: good },
);

const missing = compare(edited, 8, pictures(8, { ...options, pngError: noPng }), {
  pngError: noPng,
});

compare(failed, 9, missing.outputs, { previous: missing, pngError: noPng });

compare(
  { ...edited, outputs: { ...edited.outputs, changes: null } },
  10,
  pictures(10, { sheets: true }),
);

const partial = { ...edited, drawing: { ...edited.drawing, omitted: ["entities[2]"] } };

compare(partial, 11, pictures(11, { ...options, pdfError: omitted }));

compare(
  { ...partial, outputs: { ...partial.outputs, pdfError: noPlot } },
  12,
  pictures(12, { ...options, pdfError: noPlot }),
);

compare({ ...model, outputs: { ...model.outputs, pdfError: noPlot } }, 13, pictures(13));

compare(
  {
    ...model,
    outputs: { ...model.outputs, changes: { svg: "/out/marks.svg", layouts: [] } },
    edit: edited.edit,
  },
  14,
  pictures(14, { changes: true, sheets: false, pngError: noPng }),
  { pngError: noPng },
);

console.log("Standalone dev state matched " + count + " schema 3 reports");
