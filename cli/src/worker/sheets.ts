// Reads the sheets that show an edit and draws the changed layouts of a write.
import { basename, extname } from "node:path";
import type { DrawingRead, Edit, ReadEntity } from "tsdraft";
import { fileVersion } from "../version.ts";
import { isObject, isString } from "../guards.ts";
import { sheetPreview, type SheetPreview } from "../sheet-preview.ts";
import { realPath } from "../xref-file.ts";
import { hasWorkbook, workbookViews, type WorkbookList } from "../workbooks.ts";
import { readShown, type CachedRead, type SheetHint } from "../xref-reads.ts";
import type { SheetsRequest, DrawnSheet } from "./protocol.ts";
import type { CoreLibrary } from "./library.ts";
import { track } from "./imports.ts";
import { readersOf, type Readers, type ReadContext, readContext, pictured } from "./reads.ts";
import { layoutPictures } from "./sheet-set.ts";

/** A sheet an edit names, kept for the next edit: its read, and the xrefs that are the source. */
export interface KeptSheet {
  readonly file: string;
  /** What the preview names its layouts by: the file's name, or its path where two share it. */
  readonly label: string;
  readonly drawn: SheetRead | string;
}

/** A named sheet's read and what draws it, with the names of its xrefs that are the source. */
export interface SheetRead {
  readonly read: DrawingRead;
  readonly context: ReadContext;
  readonly names: string[];
  readonly preview: SheetPreview | undefined;
}

/** True when a read left something of model space out past its limit. */
const pastTheLimit = (read: DrawingRead): boolean =>
  (read.model.other?.["past the limit"] ?? 0) > 0;

/**
 * The changed sheets of a job: each layout of each file, drawn from the project and again with the
 * copies in place, both read alike but for the blocks each copy's edit adds, which its read keeps
 * apart. Each xref of a host's model space is read by the areas its layouts show of it, and a file
 * that does not read whole is read by its layouts. A layout is given when its two pictures differ,
 * or when only the copies' could be drawn; one the copies cannot draw is a problem.
 */
export async function drawSheets({
  files,
  fontRoot,
  fontFiles,
  copies: given,
  shows,
  reader: named,
  cwd,
}: SheetsRequest): Promise<DrawnSheet[]> {
  // SAFETY: the command's own copy of tsdraft has each function Library names.
  const library = (await import("tsdraft")) as CoreLibrary;
  // A file is known by its real path, so a reference in another case or through a link finds it.
  const copies = new Map(Object.entries(given).map(([path, copy]) => [realPath(path), copy]));
  const fileFor = (path: string): string => copies.get(realPath(path))?.copy ?? path;

  const blocksFor = (path: string): readonly string[] | undefined =>
    copies.get(realPath(path))?.blocks;

  const hintFor = (path: string): SheetHint | undefined => copies.get(realPath(path))?.hint;
  const windows = new Map<string, { host: number; hint: SheetHint }>();

  type Pictures = Map<string, { svg: string; workbooks?: WorkbookList } | string>;

  /** The sheets of one file: its pictures from the project and with the copies, drawn at once. */
  const ofFile = async (file: string, index: number): Promise<DrawnSheet[]> => {
    const out: DrawnSheet[] = [];
    const readers = await readersOf(file, named, cwd, fontRoot, fontFiles);

    /**
     * The picture of each layout of the file, from the project or with the copies, and with the
     * copies what keeps them from showing every change; or why there are none.
     */
    const draw = async (
      withCopies: boolean,
    ): Promise<
      { pictures: Pictures; problems: { problem: string; source?: string }[] } | string
    > => {
      const actual = withCopies ? fileFor(file) : file;
      let reader;

      try {
        reader = readers.readerOf(extname(actual));
      } catch (error) {
        if (error instanceof readers.ReaderRefusal) return error.message;
        throw error;
      }

      const blocks = withCopies ? blocksFor(file) : undefined;
      const cached: CachedRead = (options) => readers.cache.read(actual, reader, {}, options);
      const hint = windows.get(realPath(actual))?.hint ?? hintFor(file);
      const options = { geometry: true, oleObjects: true };
      let got = await readShown(library, cached, options, blocks, hint);

      if ("read" in got && pastTheLimit(got.read)) {
        const layouts = pictured(got.read);

        if (layouts.length > 0)
          got = await readShown(library, cached, { ...options, only: { layouts } }, blocks);
      }

      if ("skipped" in got) return `${file} was not read: ${got.skipped}`;
      const read = readers.measured(got.read);

      const context = await readContext(library, readers, file, read, false, {
        byArea: true,
        oleObjects: true,
        hintFor(path, areas) {
          const model = hintFor(path);

          if (!model || model === "whole") return model;
          // A host that needs a partial read runs in the second group itself.

          if (isObject(hintFor(file))) return undefined;

          const joint = { ...model, areas };
          const key = realPath(withCopies ? fileFor(path) : path);

          // Prefer the first host in the job, whichever read finishes first.
          if ((windows.get(key)?.host ?? Infinity) >= index)
            windows.set(key, { host: index, hint: joint });

          return joint;
        },
        ...(withCopies && { fileFor, blocksFor }),
      });

      const pictures: Pictures = new Map();
      const problems: { problem: string; source?: string }[] = [];
      let review = false;

      if (withCopies) {
        review = hasWorkbook(read);
        const past = `holds more of model space where the sheet shows it than a read keeps, so its pictures cannot show every change`;

        if (copies.has(realPath(file)) && pictured(read).length > 0 && pastTheLimit(read))
          problems.push({ problem: `${file} ${past}` });
        const seen = new Set<string>();

        for (const [name, path] of context.found) {
          const real = realPath(path);
          seen.add(real);
          const xref = context.options.xrefs?.[name];
          const xrefRead = xref !== undefined && "read" in xref ? xref.read : xref;

          if (!review && xrefRead) review = hasWorkbook(xrefRead);

          if (copies.has(real) && xrefRead !== undefined && pastTheLimit(xrefRead))
            problems.push({ problem: `${path}, as the xref ${JSON.stringify(name)}, ${past}` });
        }

        for (const source of shows[file] ?? [])
          if (!seen.has(realPath(source)))
            problems.push({
              problem: `${file} attaches no xref found as ${source}, so its pictures cannot show the edit`,
              source,
            });
      }

      const pictureOf = layoutPictures(library, read, context.options);

      for (const layout of pictured(read)) {
        try {
          const svg = pictureOf(layout);

          const workbooks = review
            ? workbookViews(file, context.found, library.sheetShows(read, layout, context.options))
            : undefined;

          pictures.set(layout, { svg, ...(workbooks && { workbooks }) });
        } catch (thrown) {
          pictures.set(
            layout,
            `its picture could not be drawn: ${thrown instanceof Error ? thrown.message : String(thrown)}`,
          );
        }
      }

      return { pictures, problems };
    };

    const [drawn, was] = await Promise.all([draw(true), draw(false)]);

    if (isString(drawn)) return [{ file, layout: null, problem: drawn }];
    const after = drawn.pictures;
    const before = isString(was) ? was : was.pictures;

    for (const problem of drawn.problems) out.push({ file, layout: null, ...problem });

    for (const [layout, picture] of after) {
      if (isString(picture)) {
        out.push({ file, layout, problem: picture });
        continue;
      }

      const was = isString(before) ? undefined : before.get(layout);

      const same = was !== undefined && !isString(was) && was.svg === picture.svg;

      if (same && !picture.workbooks?.views.length && !picture.workbooks?.incomplete) continue;
      out.push({ file, layout, ...picture, ...(same && { unchanged: true as const }) });
    }

    return out;
  };

  // Let the hosts ask for the windows first, even in a job of just two drawings.
  // Return the answers in the order asked.
  const found: DrawnSheet[][] = [];
  const hosts: number[] = [];
  const partial: number[] = [];

  for (const [i, file] of files.entries()) (isObject(hintFor(file)) ? partial : hosts).push(i);

  for (const order of [hosts, partial]) {
    let next = 0;

    await Promise.all(
      Array.from({ length: Math.min(SHEETS_AT_ONCE, order.length) }, async () => {
        while (next < order.length) {
          const i = order[next++]!;
          found[i] = await ofFile(files[i]!, i);
        }
      }),
    );
  }

  return found.flat();
}

/** How many files the changed sheets' check draws at once. */
const SHEETS_AT_ONCE = 3;

/**
 * The sheets an edit names, each read whole, or by its layouts where it does not read whole, with
 * its xrefs by the areas its layouts show, and the source's read in place of each xref that is the
 * source, which a build replaces with the edited read.
 */
export async function keptSheets(
  library: CoreLibrary,
  readers: Readers,
  source: string,
  read: DrawingRead,
  paths: readonly string[],
  drawNoPlot: boolean,
  edit: Edit,
): Promise<KeptSheet[]> {
  const names = new Map<string, number>();

  for (const path of paths) names.set(basename(path), (names.get(basename(path)) ?? 0) + 1);
  const out: KeptSheet[] = [];

  for (const [i, file] of paths.entries()) {
    const label =
      names.get(basename(file))! > 1
        ? (edit.sheets?.[i] ?? file).replaceAll("\\", "/")
        : basename(file);

    const drawn = await (async (): Promise<KeptSheet["drawn"]> => {
      track(file, fileVersion(file));
      let reader;

      try {
        reader = readers.readerOf(extname(file));
      } catch (error) {
        if (error instanceof readers.ReaderRefusal)
          return `The sheet ${file} is not read: ${error.message}`;
        throw error;
      }

      const cached: CachedRead = (options) => readers.cache.read(file, reader, {}, options);
      let got = await readShown(library, cached, { geometry: true });

      if ("read" in got && pastTheLimit(got.read) && pictured(got.read).length > 0)
        got = await readShown(library, cached, {
          geometry: true,
          only: { layouts: pictured(got.read) },
        });

      if ("skipped" in got) return `The sheet ${file} was not read: ${got.skipped}`;

      // A file the edit reads in part is read as the sheet shows it, and the edit laid over it.
      const context = await readContext(
        library,
        readers,
        file,
        readers.measured(got.read),
        drawNoPlot,
        {
          byArea: true,
          ...(edit.only === undefined && {
            readFor: (path: string) => (realPath(path) === realPath(source) ? read : undefined),
          }),
        },
      );

      const real = realPath(source);
      const shows = [...context.found].flatMap(([n, path]) => (realPath(path) === real ? [n] : []));

      if (shows.length === 0) return `The sheet ${file} attaches no xref of ${source}`;

      return {
        read: got.read,
        context,
        names: shows,
        preview: sheetPreview(library, got.read, context.options, shows),
      };
    })();

    out.push({ file, label, drawn });
  }

  return out;
}

/**
 * What a sheet shows of a file an edit reads in part, after the edit: the sheet's own read of the
 * file, with what the edit's read holds of model space as the edited read gives it, what it adds
 * after, and each block the edit changes or adds as the edited read gives it.
 */
export function laidOver(shown: DrawingRead, read: DrawingRead, after: DrawingRead): DrawingRead {
  if (after === read) return shown;
  const inRead = new Set<string>();

  for (const e of read.model.entities ?? []) if (e.handle !== undefined) inRead.add(e.handle);
  const edited = new Map<string, ReadEntity>();

  for (const e of after.model.entities ?? []) if (e.handle !== undefined) edited.set(e.handle, e);
  const shownHandles = new Set<string>();

  for (const e of shown.model.entities ?? [])
    if (e.handle !== undefined) shownHandles.add(e.handle);

  const placed = new Set<string>();

  const entities = [
    ...(shown.model.entities ?? []).flatMap((e) => {
      if (e.handle === undefined || !inRead.has(e.handle)) return [e];
      const now = edited.get(e.handle);

      if (now === undefined) return [];
      placed.add(e.handle);

      return [now];
    }),
    // What the edit adds, and what it moves into the sheet's view from outside it.
    ...(after.model.entities ?? []).filter(
      (e) => e.handle === undefined || (!placed.has(e.handle) && !shownHandles.has(e.handle)),
    ),
  ];

  // A block the edit leaves as it was is the sheet's read of it, which may hold more of it.
  const unchanged = new Set(read.blocks);
  const shownBlocks = new Map(shown.blocks.map((b) => [b.handle, b]));

  const blocks = after.blocks.map((b) => (unchanged.has(b) ? (shownBlocks.get(b.handle) ?? b) : b));

  return { ...after, model: { ...shown.model, entities }, blocks };
}
