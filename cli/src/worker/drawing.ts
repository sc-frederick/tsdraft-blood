// Builds a drawing from its module's exports, checks it with its chosen library and
// makes the pictures and diagnostics returned to the command.
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import type { Drawing, Intent } from "tsdraft";
import type { BuildDiagnostic, BuildError } from "../state.ts";
import { framed } from "../framed.ts";
import { without } from "../omit.ts";
import { fileVersion } from "../version.ts";
import { isFunction, isNumber, isObject, isString } from "../guards.ts";
import { projectFontPath, standardFontFiles } from "../font-files.ts";
import { type BuildRequest, type WorkerResult, type Timings, now } from "./protocol.ts";
import type { GivenXrefs, PictureFiles, LintOptions, PictureOptions } from "./library.ts";
import { moduleCounts, track, findLibrary, readFiles } from "./imports.ts";
import { callTable, jsonOf, dxfOf } from "./output.ts";
import { isEditFile, buildEdit } from "./edit.ts";
import { inOneRun } from "./one-run.ts";
import {
  farFromOrigin,
  writesViewsNearOrigin,
  textWarnings,
  textCheckOptions,
  dimensionWarnings,
  intentWarnings,
} from "./diagnostics.ts";
import { withPath, drawingErrorDiagnostics, missingFile, atExport, describe } from "./errors.ts";
import {
  type DrawingModule,
  notXrefs,
  drawingOf,
  givenDrawings,
  exportedXrefs,
  drawnOf,
  drawingsOf,
  givenErrors,
  ownField,
  titleBlockPreviews,
  standardSummary,
} from "./exports.ts";
import { shxFilesOf, rasterFiles, pageFiles } from "./picture-files.ts";
import { fontsIn, textSizes, xrefSummaries, swatches } from "./summaries.ts";
import {
  drawingDiagnostics,
  drawingPictures,
  drawingSummaries,
  errorsFirst,
} from "./drawing-set.ts";

export async function buildCode(request: BuildRequest): Promise<WorkerResult> {
  const { file, root, drawNoPlot, view, drawingJson, dxf, width, calls, textCheck } = request;
  const timings: Timings = {};

  const fail = (error: BuildError, cause?: unknown): WorkerResult => ({
    ok: false,
    files: [...readFiles(file), ...missingFile(cause)],
    timings,
    drawing: null,
    diagnostics: drawingErrorDiagnostics(cause, error.stack, root),
    svg: null,
    fonts: [],
    layouts: [],
    view: null,
    swatches: {},
    error,
    library: null,
    modules: moduleCounts(),
  });

  let t = now();
  let drawing: Drawing;
  let referenced: GivenXrefs;
  let intent: unknown;
  let standard: unknown;

  try {
    const module: DrawingModule = await import(pathToFileURL(file).href);
    let value = module.default;

    if (isEditFile(value)) return await buildEdit(request, value, t);

    if (isFunction(value)) value = await value();

    if (!("default" in module)) {
      return fail(
        atExport(file, "The file has no default export. End it with `export default d.build()`"),
      );
    }

    const given = drawingOf(value);

    if (isString(given)) return fail(atExport(file, given));
    const problem = notXrefs(module);

    if (problem !== undefined) return fail(atExport(file, problem));
    drawing = given;
    // SAFETY: notXrefs found the export absent, or an object that gives a Drawing, or
    // `{ drawing, xrefs }` with the same of that drawing's own xrefs, for each name.
    referenced = (module.xrefs ?? {}) as GivenXrefs;
    intent = module.intent;
    standard = module.standard;
  } catch (thrown) {
    timings.load = now() - t;

    return fail(describe(thrown, root), thrown);
  }

  timings.load = now() - t;

  try {
    const { library, entry } = await findLibrary(file);
    t = now();
    // A copy of tsdraft from before standards would take the export and check nothing of it.
    const checked = standard !== undefined && isFunction(library.defineStandard);
    // A copy that draws attachments says why a drawing the export gives is not drawn.
    // The export with one name for each xref, the first, which the pictures and lint both take.
    const exported = exportedXrefs(library, drawing, referenced);
    // A copy that draws attachments says why a drawing the export gives is not drawn.
    const chains: LintOptions = isFunction(library.drawnXrefs) ? { xrefs: exported } : {};
    // The shape files the linetypes name, read from the drawing file's folder, which lint and the
    // pictures both take.
    const shxGiven = shxFilesOf(library, drawing, file);

    const found = library.lint(
      drawing,
      checked ? { standard, ...chains, ...shxGiven } : { ...chains, ...shxGiven },
    );

    const unchecked: BuildDiagnostic[] =
      standard !== undefined && !checked
        ? [
            {
              rule: "standard-unchecked",
              severity: "warning",
              message:
                "The copy of tsdraft this drawing imports is from before standards and has no defineStandard, so the drawing was not checked against the export `standard`. Update it",
            },
          ]
        : [];

    // lint's check of a standard refuses a getter anywhere in it, so a preview is taken only
    // from a standard it checked and accepted.
    const refused = found.some((d) => d.rule === "standard" && d.severity === "error");
    const previews = checked && !refused ? titleBlockPreviews(standard) : [];

    const size = (list: readonly unknown[] | undefined): number =>
      Array.isArray(list) ? list.length : 0;

    // The file drawn over is read once, for whichever drawing is reported.
    const textChecked = await textCheckOptions(drawing, textCheck);

    /** The build's answer, with `shown` drawn in place of the drawing when items are left out. */
    const report = (shown: Drawing, omitted: readonly string[]): WorkerResult => {
      const given = givenDrawings(library, shown, exported, previews);
      const drawn = drawnOf(given);

      const others = [...given.values()].map((g) => g.drawing);

      if (shown !== drawing) others.push(drawing);

      return inOneRun(library, shown, [drawn, intent, ...others], () =>
        reportGiven(shown, omitted, given, drawn),
      );
    };

    const reportGiven = (
      shown: Drawing,
      omitted: readonly string[],
      given: ReturnType<typeof givenDrawings>,
      drawn: GivenXrefs,
    ): WorkerResult => {
      const linted = drawingDiagnostics(library, shown, drawn, [
        ...found,
        ...givenErrors(given, []),
      ]);

      timings.lint ??= now() - t;
      t = now();

      const diagnostics = [
        ...linted,
        ...unchecked,
        ...("problem" in textChecked
          ? [textChecked.problem]
          : textWarnings(library, shown, drawn, drawNoPlot === true, {
              ...textChecked.options,
              checkLeaderTips: true,
              checkTextSize: standard === undefined,
            })),
      ];

      timings.inspect = now() - t;
      t = now();

      // One at a time: a drawing may give more warnings than a call takes arguments.
      for (const warning of dimensionWarnings(library, shown, drawn, drawNoPlot === true)) {
        diagnostics.push(warning);
      }

      timings.dimensions = now() - t;

      if (intent !== undefined) {
        t = now();
        // SAFETY: checkIntent checks the export as it checks a caller's in plain JavaScript, and
        // intentWarnings catches what it throws.
        diagnostics.push(...intentWarnings(library, shown, intent as Intent));
        timings.intent = now() - t;
      }

      t = now();
      // The files of the drawing's images, read once from the drawing file's folder, and of each
      // xref's from the folder of its file.
      const budget = { total: 0 };
      const rasters = rasterFiles(library, shown, file, budget);
      diagnostics.push(...rasters.diagnostics);
      const pages = pageFiles(library, shown, file, budget);
      diagnostics.push(...pages.diagnostics);

      const images: PictureFiles = {};

      if (rasters.images !== undefined) images.images = rasters.images;

      if (pages.underlays !== undefined) images.underlays = pages.underlays;

      const pictured =
        rasters.images === undefined
          ? drawn
          : drawnOf(given, dirname(file), (referenced, at, xref) => {
              const read = rasterFiles(library, referenced, at, budget, xref);
              const pages = pageFiles(library, referenced, at, budget);
              diagnostics.push(...read.diagnostics, ...pages.diagnostics);

              return {
                ...(read.images && { images: read.images }),
                ...(pages.underlays && { underlays: pages.underlays }),
              };
            });

      const fontsOf = fontsIn(library, [shown, ...drawingsOf(given)]);

      const pictures = drawingPictures(
        library,
        shown,
        { drawNoPlot: drawNoPlot === true, xrefs: pictured, ...images, ...shxGiven },
        !view,
      );

      const { svg, min, max } = framed(pictures.model);

      // A view is drawn from its own corner, so only the whole picture can draw out of place,
      // unless the copy of tsdraft is from before that, which the view's own drawing judges.
      if (!view) diagnostics.push(...farFromOrigin(min, max, svg, width));

      const sheets = pictures.layouts.map(({ name, svg: picture, blank }) => ({
        name,
        svg: picture,
        fonts: fontsOf(picture),
        ...(blank && { blank }),
      }));

      // The one rectangle asked for, drawn with no margin around it.
      let viewed: WorkerResult["view"] = null;

      if (view) {
        if (library.inspectText === undefined) {
          throw new Error(
            "The copy of tsdraft this drawing imports is older than --view and draws no view. Update it",
          );
        }

        const asked: PictureOptions = { view: view.box };

        if (view.layout !== undefined) asked.layout = view.layout;

        const one = library.toSVG(shown, {
          ...asked,
          drawNoPlot: drawNoPlot === true,
          xrefs: pictured,
          ...images,
          ...shxGiven,
        });

        viewed = { layout: view.layout ?? null, svg: one, fonts: fontsOf(one) };

        // A copy of tsdraft from before views were written from their corner draws one where the
        // drawing is: a view of model space is judged by its rectangle, one of a sheet by model
        // space's whole picture.
        if (!writesViewsNearOrigin(library)) {
          const [x0, y0, x1, y1] = view.box;
          const model = view.layout === undefined;

          diagnostics.push(
            ...(model
              ? farFromOrigin([x0, y0], [x1, y1], one, width, true)
              : farFromOrigin(min, max, svg, width, true)),
          );
        }
      }

      timings.svg = now() - t;
      const errors = diagnostics.filter((d) => d.severity === "error").length;

      const fontFiles =
        checked && !refused && isObject(standard) ? standardFontFiles(standard) : [];

      for (const name of fontFiles) {
        const path = projectFontPath(root, name);

        if (path) track(path, fileVersion(path));
      }

      const files = readFiles(file);

      const counted = {
        units: drawing.units,
        dxf: drawing.dxf,
        standard: standardSummary(standard, checked),
        extents: { min, max },
        counts: {
          layers: size(drawing.layers),
          entities: size(drawing.entities),
          blocks: size(drawing.blocks),
          xrefs: size(drawing.xrefs),
          layouts: size(drawing.layouts),
          errors,
          warnings: diagnostics.length - errors,
        },
      };

      const { layers, blocks, inserts, dimensions, layouts } = drawingSummaries(library, shown);

      const sizes =
        standard !== undefined && (!checked || refused)
          ? undefined
          : textSizes(
              library,
              shown.units,
              layouts,
              textCheck?.ratio,
              standard === undefined ? "in" : ownField(standard, "paperUnits", isString),
              standard === undefined ? 3 / 32 : ownField(standard, "minTextHeight", isNumber),
              standard === undefined ? undefined : ownField(standard, "issueSize", isString),
            );

      const listed = {
        layers,
        blocks,
        inserts,
        dimensions,
        xrefs: xrefSummaries(library, shown, given),
        layouts,
        ...(sizes !== undefined && { textSizes: sizes }),
      };

      return {
        ok: true,
        fontFiles,
        files,
        timings,
        drawing:
          omitted.length > 0 ? { ...counted, omitted, ...listed } : { ...counted, ...listed },
        diagnostics,
        svg,
        fonts: fontsOf(svg),
        layouts: sheets,
        view: viewed,
        swatches: swatches(library, shown),
        error: null,
        library: entry,
        modules: moduleCounts(),
        ...(drawingJson === true && {
          drawingJson: jsonOf(library, drawing, diagnostics, file, root),
        }),
        // From the drawing as given: a stand-in of `without` keeps the indexes, not the calls.
        ...(calls === true &&
          callTable(
            library,
            drawing,
            shown,
            sheets.map((sheet) => sheet.name),
            root,
            omitted,
          )),
        ...(dxf === true && { dxf: dxfOf(library, drawing, diagnostics) }),
      };
    };

    try {
      return report(drawing, []);
    } catch (thrown) {
      // `toSVG` cannot get past something in the drawing. When `lint` has said what, the rest
      // is drawn without it. Failing that, the build fails and `lint`'s report is kept.
      const items = new Set(
        found.flatMap((d) => (d.severity === "error" && d.item ? [d.item] : [])),
      );

      if (!found.some((d) => d.severity === "error")) throw thrown;

      try {
        if (items.size === 0) throw thrown;

        return report(without(drawing, items), [...items].sort());
      } catch {
        const diagnostics = [...[...found].sort(errorsFirst).map(withPath), ...unchecked];

        return { ...fail(describe(thrown, root)), diagnostics, linted: true };
      }
    }
  } catch (thrown) {
    // The drawing is malformed in a way `lint` cannot get past.
    return fail(describe(thrown, root), thrown);
  }
}
