// All operations use the same two-slice ABI. A call owns the returned bytes.
// Nothing in this module depends on Node or modifies the global tsdraft API.
import { isString } from "../src/guards.ts";
import { DEFAULT_PAGE_SIZE } from "../src/write/dwg/container.ts";
import { toDXFR2018 } from "./dxf-r2018.mjs";
import { toSVG } from "./render.mjs";
import { inOneRun } from "./dwg-snapshot.mjs";
import { modelViews } from "./views.mjs";
import { liveRewriteAPI } from "./live-rewrite.mjs";
import { rewriteAPI } from "./rewrite.mjs";
import { dwgEdits } from "./edit-dwg.mjs";
import { dwgJSON, toDWG } from "./container.mjs";
import { deferredDXF, readDXF } from "./dxf-read.mjs";
import { editDXF } from "./edit-dxf.mjs";
import { curvesAPI } from "./curves.mjs";
import { containerReader } from "./read-container.mjs";
import { objectReader } from "./object-read.mjs";
import { previewAPI } from "./preview.mjs";
import { readOperations } from "./read-operations.mjs";
import { scheduleAPI } from "./schedule.mjs";
import { reviewAPI } from "./review.mjs";
import { lintAPI } from "./lint.mjs";
import { geometryAPI } from "./geometry.mjs";
import { paragraphLayoutAPI } from "./paragraph-layout.mjs";
import { paragraphAPI } from "./paragraph.mjs";
import { measureAPI } from "./measure.mjs";
import { toDXFR12 } from "./dxf-r12.mjs";
import { readDWGInput, readObject } from "./read-objects.mjs";
import { importedAPI } from "./imported.mjs";
import { readAPI } from "./read-model.mjs";
import { shxReader } from "./export-shx.mjs";
import { canonicalAPI } from "./canonical.mjs";
import { modelerAPI } from "./modeler.mjs";
import { definitionsAPI } from "./definitions.mjs";
import { tableAPI } from "./table-api.mjs";
import { mediaAPI } from "./media-api.mjs";
import { layoutAPI } from "./layout-api.mjs";
import { mtextAPI } from "./mtext-api.mjs";
import { leaderAPI } from "./leader-api.mjs";
import { questionsAPI } from "./questions.mjs";
import { editAuditAPI, registerAuditEditors } from "./edit-audit.mjs";
import { reachAPI } from "./reach-api.mjs";
import { partAPI } from "./part-api.mjs";
import { fontAPI } from "./font-api.mjs";
import { transformAPI } from "./transform-api.mjs";
import { changesAPI } from "./changes-api.mjs";
import { protocolAPI } from "./mcp-protocol.mjs";
import { cliOptionsAPI } from "./cli-options.mjs";
import { scalarAPI } from "./scalar-api.mjs";
import { copyAPI } from "./copy-api.mjs";
import { additionsAPI } from "./additions-api.mjs";
import { pictureAPI } from "./picture-api.mjs";
import { auxiliaryAPI } from "./auxiliary-api.mjs";
import { markupAPI } from "./markup-api.mjs";
import { dimensionAPI } from "./dimension-api.mjs";
import { pngInputAPI } from "./png-input.mjs";
import { sheetPreviewAPI } from "./sheet-preview.mjs";
import { briefAPI } from "./brief.mjs";
import { cliPlanAPI } from "./cli-plan.mjs";
import { cliFontsAPI } from "./cli-fonts.mjs";
import { cliWorkbookAPI } from "./cli-workbook.mjs";
import { cliDocsAPI } from "./cli-docs.mjs";
import { cliSummariesAPI } from "./cli-summaries.mjs";
import { cliFrameAPI } from "./cli-frame.mjs";
import { cliListedAPI } from "./cli-listed.mjs";
import { cliOmitAPI } from "./cli-omit.mjs";
import { cliReviewAPI } from "./cli-review.mjs";
import { cliMediaAPI } from "./cli-media.mjs";
import { cliReadSetAPI } from "./cli-read-set.mjs";
import { cliEditChecksAPI } from "./cli-edit-checks.mjs";
import { cliGivenAPI } from "./cli-given.mjs";
import { standardAPI } from "./export-standard.mjs";
import { liveOutput } from "./live-output.mjs";
import { outputAPI } from "./export-model.mjs";
import { pageSizesAPI } from "./pdf-pages.mjs";
import { rasterAPI } from "./raster.mjs";
import { plotAPI } from "./document.mjs";
import { pdfAssembly } from "./pdf.mjs";
import { plotPDF, plotPictures } from "../src/pdf.ts";
import * as tsdraft from "../src/index.ts";

const capacity = DEFAULT_PAGE_SIZE + 4 + Math.ceil((DEFAULT_PAGE_SIZE - 18) / 255);

export const symbols = [
  "tsdraft_compress_page",
  "tsdraft_decompress_page",
  "tsdraft_decompress_stored",
  "tsdraft_dxf_r12",
  "tsdraft_drawing_r12",
  "tsdraft_model",
  "tsdraft_lint",
  "tsdraft_lint_input",
  "tsdraft_lint_dwg",
  "tsdraft_geometry",
  "tsdraft_curves",
  "tsdraft_object_read",
  "tsdraft_read_container",
  "tsdraft_measure",
  "tsdraft_operators",
  "tsdraft_path",
  "tsdraft_paragraph",
  "tsdraft_paragraph_layout",
  "tsdraft_container",
  "tsdraft_sections",
  "tsdraft_handles",
  "tsdraft_quick",
  "tsdraft_objects",
  "tsdraft_fields",
  "tsdraft_svg_parse",
  "tsdraft_import_dwg_with",
  "tsdraft_import_dxf_with",
  "tsdraft_check_read",
  "tsdraft_import_dwg",
  "tsdraft_import_dwg_geometry",
  "tsdraft_import_dxf",
  "tsdraft_import_dxf_geometry",
  "tsdraft_dxf_read",
  "tsdraft_edit_dxf",
  "tsdraft_check_edit",
  "tsdraft_rewrite_dwg",
  "tsdraft_rewrite_dxf",
  "tsdraft_rewrite_dxf_read",
  "tsdraft_rewrite_supported",
  "tsdraft_render",
  "tsdraft_views",
  "tsdraft_dxf_r2018",
  "tsdraft_pdf_pages",
  "tsdraft_raster",
  "tsdraft_output",
  "tsdraft_held",
  "tsdraft_dwg",
  "tsdraft_standard",
  "tsdraft_cli_given",
  "tsdraft_cli_edit_checks",
  "tsdraft_cli_read_set",
  "tsdraft_cli_media",
  "tsdraft_cli_review",
  "tsdraft_cli_omit",
  "tsdraft_cli_listed",
  "tsdraft_cli_frame",
  "tsdraft_cli_summaries",
  "tsdraft_cli_docs",
  "tsdraft_cli_workbook",
  "tsdraft_cli_fonts",
  "tsdraft_revision_kit",
  "tsdraft_cli_plan",
  "tsdraft_brief",
  "tsdraft_sheet_preview",
  "tsdraft_png_input",
  "tsdraft_coverage",
  "tsdraft_dimension",
  "tsdraft_author",
  "tsdraft_markup",
  "tsdraft_auxiliary",
  "tsdraft_picture",
  "tsdraft_edit_builder",
  "tsdraft_additions",
  "tsdraft_copy",
  "tsdraft_scalar",
  "tsdraft_cli_options",
  "tsdraft_protocol",
  "tsdraft_changes",
  "tsdraft_transform",
  "tsdraft_font",
  "tsdraft_part",
  "tsdraft_reach",
  "tsdraft_edit_audit",
  "tsdraft_questions",
  "tsdraft_leader",
  "tsdraft_layout",
  "tsdraft_media",
  "tsdraft_table",
  "tsdraft_canonical",
  "tsdraft_modeler",
  "tsdraft_definitions",
  "tsdraft_schedule",
  "tsdraft_shx",
  "tsdraft_plot",
  "tsdraft_deflate",
  "tsdraft_vectors",
  "tsdraft_pdf",
];

// The public calls that run in Blood. Each does a lot of work at once. The rest
// are quicker in TypeScript, mostly because they finish sooner than a request
// can be packed. See owners.md for the timings.
const bloodCalls = new Set([
  "OlePictures",
  "checkEditedCopy",
  "drawCallouts",
  "dwgEditor",
  "dxfEditor",
  "dxfStructure",
  "editDWG",
  "editDXF",
  "fromJSON",
  "lint",
  "lintDWG",
  "placeCallouts",
  "readDWG",
  "readDXF",
  "readPicture",
  "svgToPDF",
  "toDWG",
  "toDXF",
  "toPDF",
  "toSVG",
]);

export function createEngine(call) {
  const engine = createAdapters(call);

  for (const name of Object.keys(tsdraft)) {
    if (!bloodCalls.has(name)) engine[name] = tsdraft[name];
  }

  const { checkEditedCopy } = engine;

  // Blood checks a copy of a DXF in half the time, and one of a DWG takes it three times as long.
  engine.checkEditedCopy = async (editor, source, read, edit, written) => {
    const dxf = editor === engine.dxfEditor || editor === tsdraft.dxfEditor;
    const check = dxf ? checkEditedCopy : tsdraft.checkEditedCopy;

    return check(editor, source, read, edit, written);
  };

  return engine;
}

/** Every call Blood implements, for the checks that compare them with TypeScript. */
export function createAdapters(call) {
  function compressPage(page) {
    if (!(page instanceof Uint8Array) || page.length < 4 || page.length > DEFAULT_PAGE_SIZE) {
      throw new RangeError("Expected a DWG data page of 4 to 29,696 bytes");
    }

    return call("tsdraft_compress_page", page, capacity);
  }

  function decompressPage(encoded, expectedLength) {
    if (
      !(encoded instanceof Uint8Array) ||
      !encoded.length ||
      !Number.isInteger(expectedLength) ||
      expectedLength < 1 ||
      expectedLength > DEFAULT_PAGE_SIZE
    ) {
      throw new RangeError("Invalid DWG data page or expected length");
    }

    // Bytes after the terminator are ignored. Even single literal runs and
    // the shortest matches cannot use twice as many bytes as they produce.
    const input = encoded.subarray(0, 2 * expectedLength + 1);

    return call("tsdraft_decompress_page", input, expectedLength);
  }

  function storedPage(encoded, size) {
    if (size !== DEFAULT_PAGE_SIZE || encoded.length < 3 || encoded.length > 2 * size + 3) {
      return undefined;
    }

    // The standard reader still handles short final pages, extra padding and
    // detailed diagnostics. Only claim a full page with the exact trailer.
    return call("tsdraft_decompress_stored", encoded, size, true);
  }

  const validation = lintAPI(call);

  function r12(drawing) {
    return toDXFR12(drawing, call, validation.lint);
  }

  const editDxf = (bytes, edit, read) => editDXF(bytes, edit, read, call);
  const preview = previewAPI(call, tsdraft);
  const codes = paragraphAPI(call);
  const plots = plotAPI(call);
  const output = liveOutput(call, plots.deflatePDF);
  const reader = objectReader(call);
  const decodeContainer = containerReader(call);
  const { within, outside, ...paragraphs } = paragraphLayoutAPI(call);

  // Sheet labels, dimensions and table cells repeat across viewports. Keep
  // parsed codes private to one plot. Layout still uses each instance's style.
  function renderer() {
    const views = modelViews(call);
    const labels = new Map();
    let remaining = 65536;

    function parse(value) {
      if (!isString(value) || value.length > 256) return codes.parseParagraph(value);
      const held = labels.get(value);

      if (held) return held;
      const parsed = codes.parseParagraph(value);

      if (labels.size < 2048 && remaining >= value.length) {
        remaining -= value.length;
        labels.set(value, parsed);
      }

      return parsed;
    }

    return (drawing, options) => toSVG(drawing, options, call, parse, views(drawing, options));
  }

  function assembly() {
    return pdfAssembly((input, size) => call("tsdraft_pdf", input, size), call, outside);
  }

  const { importedSVG, ...imported } = importedAPI(call, tsdraft);

  const engine = {
    ...tsdraft,
    ...imported,
    ...validation,
    ...reviewAPI(call, tsdraft),
    ...readOperations(call, tsdraft),
    ...preview,
    ...scheduleAPI(call),
    ...standardAPI(call),
    ...cliGivenAPI(call),
    ...cliEditChecksAPI(call),
    ...cliReadSetAPI(call),
    ...cliMediaAPI(call),
    ...cliReviewAPI(call),
    ...cliOmitAPI(call),
    ...cliListedAPI(call),
    ...cliFrameAPI(call),
    ...cliSummariesAPI(call),
    ...cliDocsAPI(call),
    ...cliWorkbookAPI(call),
    ...cliFontsAPI(call),
    ...cliPlanAPI(call),
    ...briefAPI(call),
    ...sheetPreviewAPI(call),
    ...pngInputAPI(call),
    ...dimensionAPI(call),
    ...markupAPI(call),
    ...auxiliaryAPI(call),
    ...pictureAPI(call),
    ...additionsAPI(call),
    ...copyAPI(call),
    ...cliOptionsAPI(call),
    ...protocolAPI(call),
    ...changesAPI(call),
    ...transformAPI(call),
    ...fontAPI(call),
    ...partAPI(call),
    ...reachAPI(call),
    ...editAuditAPI(call),
    ...questionsAPI(call),
    ...leaderAPI(call),
    ...scalarAPI(call),
    ...layoutAPI(call),
    ...mediaAPI(call),
    ...tableAPI(call),
    ...canonicalAPI(call),
    ...modelerAPI(call),
    ...definitionsAPI(call),
    parseShx: shxReader(call),
    ...geometryAPI(call),
    ...curvesAPI(call),
    ...measureAPI(call),
    ...pageSizesAPI(call),
    ...rasterAPI(call),
    ...codes,
    ...dwgEdits(call, storedPage, reader, decodeContainer),
    ...paragraphs,
    deflatePDF: plots.deflatePDF,
    ...mtextAPI(call, within),
    compressPage,
    decompressPage,
    dwgJSON(json) {
      return within(() => dwgJSON(json, call));
    },
    toDWG(drawing) {
      return within(() => toDWG(drawing, call));
    },
    async readDWG(input, options) {
      const whole = readObject(call, input, options, true);

      if (whole) return whole;

      return await readDWGInput(call, input, options, storedPage, reader, decodeContainer);
    },
    editDXF: editDxf,
    dxfEditor: {
      ...tsdraft.dxfEditor,
      edit: editDxf,
      async read(bytes, only, blocks, fieldText) {
        const options = {
          geometry: true,
          ...(only !== undefined && { only }),
          ...(blocks !== undefined && { blocks }),
          ...(fieldText !== undefined && { fieldText }),
        };

        return readObject(call, bytes, options) ?? readDXF(bytes, options, call);
      },
    },
    async readDXF(input, options) {
      const whole = readObject(call, input, options);

      if (whole) return whole;
      const stream = deferredDXF(call, input, options);

      return stream ? stream.finish(await stream.pending) : readDXF(input, options, call);
    },
    inOneRun,
    drawingPictures(drawing, options) {
      return output("pictures", drawing, options);
    },
    toSVG(drawing, options) {
      return (
        output("svg", drawing, options) ??
        importedSVG(drawing, options) ??
        within(() => renderer()(drawing, options))
      );
    },
    toDXFR12: r12,
    toDXF(drawing, options = {}) {
      const document = output("dxf", drawing, options);

      if (document !== undefined) return document;
      const version = options.version === undefined ? drawing?.dxf : options.version;

      return version === "R12"
        ? r12(drawing)
        : within(() => toDXFR2018(drawing, options, call, validation.lint));
    },
    toPDF(drawing, options = {}) {
      return (
        output("pdf", drawing, options) ??
        within(() => plotPDF(drawing, options, assembly(), renderer()))
      );
    },
    svgToPDF(pictures, options = {}) {
      return plots.document(pictures, options) ?? plotPictures(pictures, options, assembly());
    },
  };

  Object.assign(engine, outputAPI(call, engine), readAPI(call, engine), rewriteAPI(call, engine));
  Object.assign(engine, liveRewriteAPI(call, engine));
  engine.dxfEditor.structure = engine.dxfStructure;
  registerAuditEditors(engine.dxfEditor, engine.dwgEditor);

  return engine;
}

export function result(symbol, output, written, optional) {
  if (written === 0 && optional) return undefined;

  if (!written || written > output.length) throw new RangeError("Blood refused " + symbol);

  return output.slice(0, written);
}
