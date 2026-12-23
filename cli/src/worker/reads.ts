// Keeps each project's read cache and resolves the xrefs, fonts and other files a read
// needs for its pictures. A build of a DXF or DWG file draws directly from that read.
import { basename } from "node:path";
import type { Drawing, DrawingRead, ReadPart, XrefDrawings, UnderlayPageSizes } from "tsdraft";
import type { BuildDiagnostic, DrawingSummary } from "../state.ts";
import { fileVersion } from "../version.ts";
import { SAVED_FIELD } from "../fields-preview.ts";
import { readShown, walkXrefs, XREFS_READ, type SheetHint } from "../xref-reads.ts";
import { type BuildRequest, type WorkerResult, type Timings, now } from "./protocol.ts";
import type { PictureFiles, Library, CoreLibrary } from "./library.ts";
import { moduleCounts, track, readFiles } from "./imports.ts";
import { readSet } from "./read-set.ts";
import { pageSizesOf, shxFilesOf, rasterFiles, pageFiles } from "./picture-files.ts";
import { fontsIn, layoutSummaries, layerSummaries } from "./summaries.ts";

/** A file a reader reads, which the command draws as the leading CAD app shows it. */
export const READ_FILE = /\.(dxf|dwg)$/i;

/** A process's reads, kept for its life, by the folder they are kept in on disk. */
const caches = new Map<string, InstanceType<typeof import("../read-cache.ts").ReadCache>>();

/**
 * What reads a drawing file and the files it names: the cache of the project's reads, and the
 * reader of each extension, `--reader`'s or the project's.
 */
export async function readersOf(
  file: string,
  named: string | undefined,
  cwd: string | undefined,
  root?: string,
  fontFiles?: readonly string[],
) {
  const { findProject, findReaders, readerOrRefuse, ReaderRefusal } = await import("../readers.ts");

  const { cacheFolder, ReadCache } = await import("../read-cache.ts");
  const { NOT_LOADED } = await import("../read.ts");
  const at = cwd ?? process.cwd();
  const project = findProject(at, [file]);
  const folder = cacheFolder(project);
  let cache = caches.get(folder);

  if (!cache) caches.set(folder, (cache = new ReadCache(folder)));

  // Never from the drawing's own folder, or a drawing from elsewhere would pick the code that reads it.
  // A file no package reads is refused with the places looked.
  const readerOf = (extension: string) =>
    readerOrRefuse(
      findReaders({ cwd: at, inputs: [file], ...(named !== undefined && { reader: named }) }),
      extension,
    );

  // Keep font measurements out of the disk cache. Another project can read the same file
  // with other fonts, or without any of them.
  const { suppliedFaces } = await import("../fonts.ts");
  const { withTextFonts } = await import("tsdraft");
  const supplied = suppliedFaces(root ?? project ?? at, fontFiles);
  const fonts = supplied.map(({ font }) => font);

  for (const { path } of supplied) track(path, fileVersion(path));

  const measured = (read: DrawingRead) => (fonts.length ? withTextFonts(read, fonts) : read);

  return { cache, readerOf, ReaderRefusal, NOT_LOADED, measured };
}

export type Readers = Awaited<ReturnType<typeof readersOf>>;

/** What the pictures of a read file are drawn with, and what was found out on the way. */
export interface ReadContext {
  /** The options of `readPicture`: the reads of the xrefs, the page sizes, images and shapes. */
  readonly options: Omit<Parameters<CoreLibrary["readPicture"]>[1] & object, "layout" | "view">;
  /** The drawing the picture of the read is made from. */
  readonly shown: Drawing;
  /** The warnings of the picture, and of the files it could not read. */
  readonly diagnostics: readonly BuildDiagnostic[];
  readonly fontsOf: (svg: string) => string[];
  /** Each xref of the file read, by its name, with the file it was found as, by its path. */
  readonly found: ReadonlyMap<string, string>;
}

/**
 * How a read file's xrefs are read. Each is found in the project, from the path the host holds;
 * these then say what is read for it.
 */
interface XrefReads {
  /** Identify frames on the sheets of a write, including those inside attachments. */
  readonly oleObjects?: boolean;
  /** The file read for a file of the project, such as its edited copy. */
  readonly fileFor?: (path: string) => string;
  /** A read given for a file of the project, such as an edit's edited read, in place of its own. */
  readonly readFor?: (path: string) => DrawingRead | undefined;
  /** The blocks a file's read keeps apart (`ReadOptions.blocks`). */
  readonly blocksFor?: (path: string) => readonly string[] | undefined;
  readonly hintFor?: (path: string, areas: ReadPart["areas"]) => SheetHint | undefined;
  /**
   * Reads each xref of the host's model space by the areas the host's layouts show of it, and
   * leaves out one that no layout shows. An xref a layout's paper or a block inserts is read whole.
   */
  readonly byArea?: boolean;
}

/**
 * What the pictures of a read file are drawn with: each xref's read, found from the path the file
 * holds, from the folder of the file that holds it, or else by its name in that folder, where CAD
 * programs look next, the file's own xrefs and theirs, each given with all of them, so an xref
 * finds its own attachments; the size of each page its underlays show, read from its PDF beside
 * the file; and its images and shapes.
 */
export async function readContext(
  library: CoreLibrary,
  { cache, readerOf, ReaderRefusal, NOT_LOADED, measured: inFonts }: Readers,
  file: string,
  read: DrawingRead,
  drawNoPlot: boolean,
  how: XrefReads = {},
): Promise<ReadContext> {
  // The bytes of the images of every drawing, the host's and its xrefs', count against one budget.
  const budget = { total: 0 };
  const diagnostics: BuildDiagnostic[] = [];
  const foundAs = new Map<string, string>();
  let reads = 0;
  // The host's xrefs whose warning says why they are not drawn, by name as the library keys it.
  const refused = new Set<string>();

  /** An xref's own warning of why it is not drawn; the count of the host's not given leaves it out. */
  const notDrawn = (depth: number, name: string, key: string, at: string, why: string) => {
    if (depth === 0) refused.add(key);
    diagnostics.push({
      rule: "read-picture",
      severity: "warning",
      message: `The xref ${JSON.stringify(name)}, ${at}, is not drawn: ${why}`,
    });
  };

  const xrefs = await walkXrefs<
    PictureFiles & { read: DrawingRead; pageSizes?: UnderlayPageSizes }
  >(
    file,
    read,
    library.layerKey,
    async ({ name, key, found, depth }, part) => {
      // A longer path can need more of this xref. If that read fails, the
      // smaller read no longer proves the sheet can show an edit to it.
      foundAs.delete(name);

      if (reads >= XREFS_READ) return undefined;

      // Attached, and shown by no layout: found, and nothing of it is drawn.
      if (part === null) {
        foundAs.set(name, found);

        return undefined;
      }

      const given = how.readFor?.(found);
      const actual = how.fileFor?.(found) ?? found;
      track(actual, fileVersion(actual));
      let got: { read: DrawingRead } | { skipped: string };

      if (given !== undefined) got = { read: given };
      else {
        let xrefReader;

        try {
          xrefReader = readerOf(/\.[^.]*$/.exec(actual)![0]);
        } catch (error) {
          // The xref is not drawn, and the warning says why: no reader, or two.
          if (error instanceof ReaderRefusal) notDrawn(depth, name, key, actual, error.message);

          return undefined;
        }

        reads++;
        got = await readShown(
          library,
          (options) => cache.read(actual, xrefReader, {}, options),
          {
            geometry: true,
            ...(how.oleObjects && { oleObjects: true }),
            ...(part !== undefined && { only: { areas: part } }),
          },
          how.blocksFor?.(found),
          part !== undefined ? how.hintFor?.(found, part) : undefined,
        );
      }

      if (!("read" in got)) {
        // A reader that could not be loaded says why, as `shows` does.
        if (got.skipped.startsWith(NOT_LOADED)) notDrawn(depth, name, key, actual, got.skipped);

        return undefined;
      }

      foundAs.set(name, found);

      return { read: inFonts(got.read) };
    },
    // A place looked where no file was: one that appears there is drawn.
    (at) => track(at, fileVersion(at)),
    how.byArea ? library : undefined,
  );

  // Charge the image budget once, even when a second path widened a read.
  for (const [name, held] of Object.entries(xrefs)) {
    const at = foundAs.get(name)!;

    const measured = held.read.underlays.length
      ? pageSizesOf(library, at, held.read, diagnostics)
      : undefined;

    if (measured) held.pageSizes = measured.pageSizes;

    const { drawing } = library.pictureDrawing(
      held.read,
      held.pageSizes ? { pageSizes: held.pageSizes } : {},
    );

    const rasters = rasterFiles(library, drawing, at, budget, name);

    diagnostics.push(...rasters.diagnostics);

    if (rasters.images !== undefined) held.images = rasters.images;

    if (measured) {
      const pages = pageFiles(library, drawing, at, budget, measured.pdfs);
      diagnostics.push(...pages.diagnostics);

      if (pages.underlays !== undefined) held.underlays = pages.underlays;
    }
  }

  // The fields of a title block show the file's name: an xref's fields show its host's.
  const { pageSizes, pdfs } = pageSizesOf(library, file, read, diagnostics);
  const made = library.pictureDrawing(read, { pageSizes, xrefs, file: basename(file) });
  const shown = made.drawing;
  const rasters = rasterFiles(library, shown, file, budget);
  diagnostics.push(...rasters.diagnostics);
  const pages = pageFiles(library, shown, file, budget, pdfs);
  diagnostics.push(...pages.diagnostics);
  const shx = shxFilesOf(library, shown, file);

  const options = {
    drawNoPlot,
    pageSizes,
    xrefs,
    file: basename(file),
    ...(rasters.images !== undefined && { images: rasters.images }),
    ...(pages.underlays !== undefined && { underlays: pages.underlays }),
    ...shx,
  };

  const { notes } = made;

  for (const { style, font, drawnIn } of notes.fonts) {
    diagnostics.push({
      rule: "read-picture",
      severity: "warning",
      message: `The text style ${JSON.stringify(style)} sets its text in ${JSON.stringify(font)}, which tsdraft does not have, so the pictures measure and draw it in ${drawnIn}`,
    });
  }

  for (const [kind, all] of Object.entries(notes.notDrawn)) {
    // The count of xrefs not given leaves out those with a warning of their own, unless a drawing
    // of that name came from elsewhere, as from an xref of an xref.
    const supplied = new Set(Object.keys(xrefs).map((name) => library.layerKey(name)));

    const n =
      kind === "an xref whose drawing is not given"
        ? all -
          read.xrefs.filter((x) => {
            const k = library.layerKey(x.name);

            return refused.has(k) && !supplied.has(k);
          }).length
        : all;

    if (n <= 0) continue;
    diagnostics.push({
      rule: "read-picture",
      severity: "warning",
      message: `The pictures draw nothing for ${n} of ${JSON.stringify(kind)}, which the read does not keep or the picture cannot draw`,
    });
  }

  let savedFields = 0;

  for (const [what, n] of Object.entries(notes.approximate)) {
    if (what.startsWith(SAVED_FIELD)) {
      savedFields += n;
      continue;
    }

    diagnostics.push({
      rule: "read-picture",
      severity: "warning",
      message: `The pictures draw ${n} of ${JSON.stringify(what)} only nearly as the file holds it`,
    });
  }

  if (savedFields > 0)
    diagnostics.push({
      rule: "read-picture",
      severity: "warning",
      message: `The pictures draw the saved value of ${savedFields} ${savedFields === 1 ? "field" : "fields"}, which CAD programs may work out differently`,
    });

  return {
    options,
    shown,
    diagnostics,
    fontsOf: fontsIn(library, [shown, ...xrefDrawings(made.xrefs)]),
    found: foundAs,
  };
}

/** The drawings of a picture's xrefs, theirs among them, each once. */
function xrefDrawings(xrefs: XrefDrawings): Drawing[] {
  const out = new Set<Drawing>();
  const seen = new Set<XrefDrawings>();

  const walk = (list: XrefDrawings): void => {
    if (seen.has(list)) return;
    seen.add(list);

    for (const given of Object.values(list)) {
      if ("drawing" in given) {
        out.add(given.drawing);

        if (given.xrefs !== undefined) walk(given.xrefs);
      } else out.add(given);
    }
  };

  walk(xrefs);

  return [...out];
}

/** The summary of a read file's drawing, as the picture of its read makes it. */
export function readSummary(
  library: Library,
  read: DrawingRead,
  shown: Drawing,
  extents: DrawingSummary["extents"],
  warnings: number,
): DrawingSummary {
  return {
    units: shown.units,
    dxf: shown.dxf,
    standard: null,
    extents,
    counts: {
      layers: read.layers.length,
      entities: read.model.entities?.length ?? 0,
      blocks: read.blocks.length,
      xrefs: read.xrefs.length,
      layouts: read.layouts.length,
      errors: 0,
      warnings,
    },
    layers: layerSummaries(shown),
    blocks: [],
    inserts: [],
    dimensions: [],
    xrefs: [],
    layouts: layoutSummaries(library, shown),
  };
}

export { pictured } from "./read-set.ts";

/** A build that failed to read or draw a read file. */
export function readFailed(
  file: string,
  timings: WorkerResult["timings"],
  message: string,
  name = "ReadError",
): WorkerResult {
  return {
    ok: false,
    files: readFiles(file),
    timings,
    drawing: null,
    diagnostics: [],
    svg: null,
    fonts: [],
    layouts: [],
    view: null,
    swatches: {},
    error: { name, message, code: null, file, line: null, column: null, stack: "" },
    library: null,
    modules: moduleCounts(),
  };
}

/**
 * The pictures of a drawing file a reader reads: model space and each layout, drawn from the read
 * with geometry by `readPicture`, with what it could not draw as warnings.
 */
export async function buildRead({
  file,
  root,
  textCheck,
  drawNoPlot,
  view,
  width,
  reader: named,
  cwd,
}: BuildRequest): Promise<WorkerResult> {
  const timings: Timings = {};
  const failed = (message: string, name?: string) => readFailed(file, timings, message, name);
  let t = now();
  track(file, fileVersion(file));
  // SAFETY: the command's own copy of tsdraft has each function Library names.
  const library = (await import("tsdraft")) as CoreLibrary;
  const readers = await readersOf(file, named, cwd, root);
  let reader;

  try {
    reader = readers.readerOf(/\.[^.]*$/.exec(file)![0]);
  } catch (error) {
    if (error instanceof readers.ReaderRefusal) return failed(error.message);
    throw error;
  }

  const outcome = await readers.cache.read(file, reader, {}, { geometry: true, olePictures: true });
  timings.load = now() - t;

  if ("skipped" in outcome) return failed(`${file} was not read: ${outcome.skipped}`);
  const read = readers.measured(outcome.read);
  t = now();

  try {
    const { options, shown, diagnostics, fontsOf } = await readContext(
      library,
      readers,
      file,
      read,
      drawNoPlot === true,
    );

    let viewed: WorkerResult["view"] = null;
    let svg: string | null = null;
    let min: [number, number] = [0, 0];
    let max: [number, number] = [0, 0];
    let far: BuildDiagnostic[] = [];
    let sheets: ReturnType<typeof readSet>["sheets"] = [];
    let listing: ReturnType<typeof readSet>["listing"];

    if (view) {
      const one = library.readPicture(read, {
        ...options,
        view: view.box,
        ...(view.layout !== undefined && { layout: view.layout }),
      }).svg;

      viewed = { layout: view.layout ?? null, svg: one, fonts: fontsOf(one) };
    } else {
      ({ svg, min, max, far, sheets, listing } = readSet(library, read, options, fontsOf, width));
    }

    timings.svg = now() - t;

    // Only the dimension crossing check applies to the file as a whole. Its other text
    // warnings are for an edit, which names the handles it adds or moves.
    const warnings: BuildDiagnostic[] = [...diagnostics, ...far];

    if (textCheck?.ratio !== undefined) {
      try {
        const scale = { units: shown.units, ratio: textCheck.ratio };

        for (const w of library.inspectReadText(read, { ...options, scale })) {
          if (
            (w.layout === undefined && w.rule === "text-over-linework") ||
            w.rule === "text-check-capped"
          )
            warnings.push(w);
        }
      } catch (error) {
        warnings.push({
          rule: "text-check-capped",
          severity: "warning",
          message: `Could not check dimension text against lines. ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }

    return {
      ok: true,
      files: readFiles(file),
      timings,
      drawing: listing
        ? {
            ...listing,
            extents: { min, max },
            counts: { ...listing.counts, warnings: warnings.length },
          }
        : readSummary(library, read, shown, { min, max }, warnings.length),
      diagnostics: warnings,
      svg,
      fonts: svg === null ? [] : fontsOf(svg),
      layouts: sheets,
      view: viewed,
      swatches: {},
      error: null,
      library: null,
      modules: moduleCounts(),
    };
  } catch (thrown) {
    return failed(
      `${file} was read, and its pictures could not be drawn: ${thrown instanceof Error ? thrown.message : String(thrown)}`,
      "PictureError",
    );
  }
}
