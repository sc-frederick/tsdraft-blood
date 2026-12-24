import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as reference from "../src/index.ts";

import { readContainer } from "../src/read/dwg/container.ts";
import site from "../examples/site-plan.ts";
import permit from "../examples/plan-set/set.ts";
import { checkRender } from "./check-render.mjs";
import { checkDXFR2018 } from "./check-dxf-r2018.mjs";
import { checkContainer } from "./check-container.mjs";
import { checkCurves } from "./check-curves.mjs";
import { checkShxReader } from "./check-shx-api.mjs";
import { checkCanonical } from "./check-canonical.mjs";
import { checkModeler } from "./check-modeler.mjs";
import { checkDefinitions } from "./check-definitions.mjs";
import { checkTableAPI } from "./check-table-api.mjs";
import { checkMediaAPI } from "./check-media-api.mjs";
import { checkLayoutAPI } from "./check-layout-api.mjs";
import { checkMtextAPI } from "./check-mtext-api.mjs";
import { checkLeaderAPI } from "./check-leader-api.mjs";
import { checkQuestions } from "./check-questions.mjs";
import { checkEditAudit } from "./check-edit-audit.mjs";
import { checkReachAPI } from "./check-reach-api.mjs";
import { checkPartAPI } from "./check-part-api.mjs";
import { checkFontAPI } from "./check-font-api.mjs";
import { checkTransformAPI } from "./check-transform-api.mjs";
import { checkChangesAPI } from "./check-changes-api.mjs";
import { checkProtocol } from "./check-mcp-protocol.mjs";
import { checkCliOptions } from "./check-cli-options.mjs";
import { checkScalarAPI } from "./check-scalar-api.mjs";
import { checkCopyAPI } from "./check-copy-api.mjs";
import { checkAdditionsAPI } from "./check-additions-api.mjs";
import { checkEditBuilder } from "./check-edit-builder.mjs";
import { checkPictureAPI } from "./check-picture-api.mjs";
import { checkAuxiliaryAPI } from "./check-auxiliary-api.mjs";
import { checkMarkupAPI } from "./check-markup-api.mjs";
import { checkAuthorAPI } from "./check-author-api.mjs";
import { checkDimensionAPI } from "./check-dimension-api.mjs";
import { checkPngInput } from "./check-png-input.mjs";
import { checkSheetPreview } from "./check-sheet-preview.mjs";
import { checkBrief } from "./check-brief.mjs";
import { checkCliPlan } from "./check-cli-plan.mjs";
import { checkRevisionKit } from "./check-revision-kit.mjs";
import { checkCliFonts } from "./check-cli-fonts.mjs";
import { checkCliWorkbook } from "./check-cli-workbook.mjs";
import { checkCliDocs } from "./check-cli-docs.mjs";
import { checkCliSummaries } from "./check-cli-summaries.mjs";
import { checkCliFrame } from "./check-cli-frame.mjs";
import { checkCliListed } from "./check-cli-listed.mjs";
import { checkCliOmit } from "./check-cli-omit.mjs";
import { checkCliReview } from "./check-cli-review.mjs";
import { checkCliMedia } from "./check-cli-media.mjs";
import { checkCliReadSet } from "./check-cli-read-set.mjs";
import { checkCliEditChecks } from "./check-cli-edit-checks.mjs";
import { checkCliGiven } from "./check-cli-given-live.mjs";
import { checkStandard } from "./check-standard-api.mjs";
import { checkDWG } from "./check-dwg.mjs";
import { checkDrawingPictures } from "./check-drawing-pictures.mjs";
import { checkOutput } from "./check-output.mjs";
import { checkReadObjects } from "./check-read-objects.mjs";
import { checkSchedule } from "./check-schedule.mjs";
import { checkReview } from "./check-review.mjs";
import { checkInspectLive } from "./check-inspect-live.mjs";
import { checkLiveRewrite } from "./check-live-rewrite.mjs";
import { checkStreamRead } from "./check-stream-read.mjs";
import { checkImported } from "./check-imported.mjs";
import { checkReadModel } from "./check-read-model.mjs";
import { checkReadContainer } from "./check-read-container.mjs";
import { checkObjectRead } from "./check-object-read.mjs";
import { checkObjects } from "./check-objects.mjs";
import { checkFields } from "./check-fields.mjs";
import { checkRewrite } from "./check-rewrite.mjs";
import { checkEditDWG } from "./check-edit-dwg.mjs";
import { checkEditDXF } from "./check-edit-dxf.mjs";
import { checkQuick } from "./check-quick.mjs";
import { checkDXFRead } from "./check-dxf-read.mjs";
import { checkSVGParser } from "./check-svg-parser.mjs";
import { checkLintFields } from "./check-lint-fields.mjs";
import { checkLintScaled } from "./check-lint-scaled.mjs";
import { checkLintInput } from "./check-lint-input.mjs";
import { checkLintLive } from "./check-lint-live.mjs";
import { checkReadGuard } from "./check-read-guard-api.mjs";
import { checkLiveRender } from "./check-live-render.mjs";
import { checkLintContext } from "./check-lint-context.mjs";
import { checkLint } from "./check-lint.mjs";
import { checkModel } from "./check-model.mjs";
import { checkGeometry } from "./check-geometry.mjs";
import { checkMeasure } from "./check-measure.mjs";
import { checkDecode } from "./check-decode.mjs";
import { checkDXFR12 } from "./check-dxf-r12.mjs";
import { checkParagraphLayout } from "./check-paragraph-layout.mjs";
import { checkParagraph } from "./check-paragraph.mjs";
import { checkPath } from "./check-path.mjs";
import { checkTold } from "./check-told.mjs";
import { createAdapters, createEngine } from "./engine.mjs";
import { checkPage } from "./check-page.mjs";
import { checkPDFPages } from "./check-pdf-pages.mjs";
import { checkPDF } from "./check-pdf.mjs";
import { nativeEngine } from "./native.mjs";
import { wasmEngine } from "./wasm.mjs";

const { readDWG, toDWG } = reference;
const wasm = readFileSync(new URL("./dist/tsdraft.wasm", import.meta.url));

assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)), []);

// A drawing asks many small questions as it is built, and each one crossing to
// Blood would cost more than its answer. Only the big jobs may make a call.
function checkOwners(call) {
  let calls = 0;

  const engine = createEngine((...args) => {
    calls++;

    return call(...args);
  });

  for (const name of ["createDrawing", "DrawingBuilder", "editDrawing", "statementCall", "toSVG"])
    assert.equal(engine[name], reference[name], name + " must stay in TypeScript");

  const d = engine.createDrawing({ units: "in" });
  const height = engine.fromPaper(0.1, "in", { ratio: 120, units: "in" });
  const { length } = engine.measureText({ value: "NOTE", height });
  d.line([0, 0], [length, engine.lineSpacing(height)]);
  d.layout("A", { paper: "ANSI A" }, () => d.line([0, 0], [1, 1]));
  const drawing = d.build();
  assert.equal(engine.inspectText(drawing).length, reference.inspectText(drawing).length);
  assert.equal(calls, 0, "building must not call Blood");

  for (const name of ["lint", "toDXF", "toDWG", "toPDF"]) {
    const before = calls;
    assert.deepEqual(engine[name](drawing), reference[name](drawing), name);
    assert.ok(calls > before, name + " must run in Blood");
  }
}

async function checkedEngine(call) {
  await checkReadModel(call);
  await checkReadObjects(call);
  await checkImported(call);
  await checkStreamRead(call);
  await checkLiveRewrite(call);
  await checkReview(call);
  await checkInspectLive(call);
  await checkSchedule(call);
  await checkRewrite(call);
  checkReadContainer(call);
  checkOutput(call);
  checkDrawingPictures(call);
  checkDWG(call);
  checkStandard(call);
  checkCliGiven(call);
  checkCliEditChecks(call);
  await checkCliReadSet(call);
  checkCliMedia(call);
  checkCliReview(call);
  checkCliOmit(call);
  checkCliListed(call);
  checkCliFrame(call);
  checkCliSummaries(call);
  checkCliDocs(call);
  checkCliWorkbook(call);
  await checkCliFonts(call);
  checkRevisionKit(call);
  checkCliPlan(call);
  checkBrief(call);
  await checkSheetPreview(call);
  checkPngInput(call);
  checkDimensionAPI(call);
  checkAuthorAPI(call);
  await checkMarkupAPI(call);
  checkAuxiliaryAPI(call);
  await checkPictureAPI(call);
  checkEditBuilder(call);
  checkAdditionsAPI(call);
  checkCopyAPI(call);
  checkScalarAPI(call);
  checkCliOptions(call);
  checkProtocol(call);
  checkChangesAPI(call);
  checkTransformAPI(call);
  checkFontAPI(call);
  checkPartAPI(call);
  await checkReachAPI(call);
  checkLintInput(call);
  checkLintLive(call);
  await checkReadGuard(call);
  checkLiveRender(call);
  checkLintFields(call);
  checkLintScaled(call);
  checkLintContext(call);
  await checkEditAudit(call);
  await checkQuestions(call);
  checkLeaderAPI(call);
  checkLayoutAPI(call);
  checkMtextAPI(call);
  checkMediaAPI(call);
  checkTableAPI(call);
  checkCanonical(call);
  checkModeler(call);
  checkDefinitions(call);
  checkShxReader(call);

  // Both leader lookups also exist on the host. Verify the final engine
  // dispatches them to Blood even when several adapters share a name.
  const scalar = [];
  const built = [];

  const engine = createAdapters((name, input, ...args) => {
    const result = call(name, input, ...args);

    if (name === "tsdraft_scalar" && result?.length) scalar.push(input[0]);

    if (name === "tsdraft_author" && result?.length > 4) built.push(input[0]);

    return result;
  });

  assert.equal(engine.leaderArrowheadInfo("open"), reference.LEADER_ARROWHEADS.open);
  const tag = { kind: "line" };
  assert.deepEqual(engine.heldByBlock([tag]), reference.heldByBlock([tag]));
  assert.deepEqual(scalar, [6, 7]);

  checkOwners(call);

  const drawing = engine.createDrawing({ units: "in" }).line([0, 0], [3, 4]).build();

  const read = await engine.readDXF(new TextEncoder().encode(reference.toDXF(drawing)), {
    geometry: true,
  });

  const header = { name: "new", file: "base.dxf", sha256: read.sha256 };
  const revise = (e) => e.model((m) => m.layer("0", () => m.line([2, 3], [4, 5])));
  const edit = engine.editDrawing(header, revise).build(read);
  assert.deepEqual(built, [], "building must not call Blood");
  assert.deepEqual(edit, reference.editDrawing(header, revise).build(read));

  checkDXFR12(engine, call);

  return engine;
}

const engines = [await nativeEngine(checkedEngine), await wasmEngine(wasm, checkedEngine)];

for (const engine of engines) {
  checkDXFR2018(engine);
  checkRender(engine);
  checkContainer(engine);
  checkObjects(engine);
  checkFields(engine);
  checkCurves(engine);
  await checkObjectRead(engine);
  checkQuick(engine);
  await checkEditDWG(engine);
  await checkEditDXF(engine);
  await checkDXFRead(engine);
  checkPage(engine);
  checkSVGParser(engine);
  checkModel(engine);
  checkLint(engine);
  checkGeometry(engine);
  checkMeasure(engine);
  checkDecode(engine);
  checkParagraph(engine);
  checkParagraphLayout(engine);

  for (const value of [
    "",
    "Note",
    "Line 1\\PLine 2",
    "a {\\H0.6x;small} fraction \\S1/2;",
    "a".repeat(650),
  ]) {
    const note = { value, at: [0, 1], rotation: 15, height: 0.25, width: 2 };

    for (const key of [
      "measureParagraph",
      "layoutParagraph",
      "layoutCellText",
      "layoutDimensionText",
      "measureDimensionText",
    ]) {
      assert.deepEqual(engine[key](note), reference[key](note), key);
    }
  }

  checkPath(engine);
  checkPDF(engine);
  checkPDFPages(engine);
  checkTold(engine);
}

async function* chunks(bytes) {
  for (let i = 0; i < bytes.length; i += 4096) yield bytes.subarray(i, i + 4096);
}

for (const [name, drawing] of [
  ["site plan", site],
  ["permit set", permit],
]) {
  const bytes = toDWG(drawing);
  const expected = await readDWG(bytes);

  for (const engine of engines) {
    const written = engine.toDWG(drawing);
    assert.deepEqual(written, bytes, name + " DWG");
    assert.deepEqual(await engine.readDWG(chunks(written)), expected, name + " read");
    assert.deepEqual(written, bytes, name + " retained output");
  }

  // A bad trailer must not silently pass the accelerated path. It should
  // get the same section error from the standard reader on both backends.
  const damaged = bytes.slice();
  const objects = readContainer(damaged).sections.find((s) => s.name === "AcDb:AcDbObjects");
  const page = objects.pages[0];
  page.stored[page.consumed] = 1;
  await assert.rejects(readDWG(damaged), /two zero bytes/);

  for (const engine of engines) await assert.rejects(engine.readDWG(damaged), /two zero bytes/);
  console.log("Matched DWG write, read and diagnostics for " + name);
}

console.log("Native and Wasm passed DWG, DXF, SVG, PDF, text and geometry checks");
