// How the command finds and reads the drawings a read file's xrefs stand for. The pictures and an
// edit file's function are given the same reads, so notes placed in an edit keep clear of what the
// pictures draw.
import { extname } from "node:path";
import type { DrawingRead, ReadOptions, ReadPart, XrefReads } from "tsdraft";
import type { ReadLimits } from "./read.ts";
import type { ReadCache } from "./read-cache.ts";
import { READ_TIMEOUT } from "./read-timeout.ts";
import type { ReaderPackage } from "./readers.ts";
import { isFileItself, xrefFile } from "./xref-file.ts";
import { overLimit, pastBlocks, type SheetHint } from "./xref-hint.ts";
import { together, xrefParts, type AreaTools, type XrefPart } from "./xref-areas.ts";

/** The most xrefs of a read file whose drawings a build reads. */
export const XREFS_READ = 32;

/** Why an xref is skipped past `XREFS_READ`. */
export const XREFS_PAST = `a drawing's build reads ${XREFS_READ} files of its xrefs and no more`;

/**
 * The most drawings down a chain of xrefs is read, the host's own xrefs the first: the library's
 * `XREF_DEPTH`, how far the pictures and `placeCallouts` follow one. The worker loads no copy of
 * the library for itself, so it is held here too.
 */
export const XREFS_DEEP = 16;

/** What an edit's function of fewer than three parameters, by `length`, is told of the xrefs. */
const NOT_TAKEN =
  "xrefs: name all three parameters of the edit function, with no defaults, to be given the xrefs";

/**
 * The xrefs given to an edit's function the command reads none for: any look into them throws,
 * so one with a default or a rest parameter in its first three is told why it has none,
 * rather than `drawCallouts` asking for reads the command never gave it.
 */
export const XREFS_NOT_TAKEN: XrefReads = new Proxy(Object.freeze({}), {
  get: () => {
    throw new Error(NOT_TAKEN);
  },
  has: () => {
    throw new Error(NOT_TAKEN);
  },
  ownKeys: () => {
    throw new Error(NOT_TAKEN);
  },
  getOwnPropertyDescriptor: () => {
    throw new Error(NOT_TAKEN);
  },
});

/** An xref's read with what else its picture takes, and the reads of every xref, by name. */
export type XrefGiven<T> = T & { readonly xrefs: Record<string, XrefGiven<T>> };

/** An xref whose path finds a file the command may read. */
export interface XrefFound {
  readonly name: string;
  /** Its name as `keyOf` compares names. */
  readonly key: string;
  /** The file its path finds. */
  readonly found: string;
  /** 0 for one of the host's own, 1 for one an xref of the host holds, and so on down. */
  readonly depth: number;
}

/** The most xrefs the warnings of a picture or an edit name. */
const XREFS_TOLD = 16;

/** The warnings of `told`, each once: the first `XREFS_TOLD`, then how many more there are. */
export function xrefWarnings(told: ReadonlySet<string>, left = "are not drawn"): string[] {
  const more = told.size - XREFS_TOLD;
  const first = [...told].slice(0, XREFS_TOLD);

  return more > 0 ? [...first, `${more} more xrefs ${left}, or draw another file`] : first;
}

/** The most characters of a drawing's own text a warning quotes. */
const MOST_QUOTED = 260;

/**
 * A name or path from a drawing, quoted for a warning. A long one loses its middle, so a path keeps
 * its file's name. Controls, and the marks that turn text about, are written as escapes.
 */
export function quoted(text: string): string {
  const half = MOST_QUOTED / 2;
  const short = text.length > MOST_QUOTED ? `${text.slice(0, half)}…${text.slice(-half)}` : text;

  return JSON.stringify(short).replace(
    /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Why an xref draws nothing, or draws a file other than the one its own path finds. */
export type XrefProblem = {
  readonly name: string;
  /** The file that holds the xref, and the path it gives. */
  readonly from: string;
  readonly path: string;
} & (
  | { readonly kind: "missing" }
  | { readonly kind: "itself" | "type"; readonly found: string }
  | { readonly kind: "deep" }
  /** Another xref of the name was met first, and its file is drawn for both. */
  | {
      readonly kind: "shared";
      readonly found: string | undefined;
      readonly drawn: string;
      /** True when a name of its own would not show its file, which cannot be read either. */
      readonly unreadable: boolean;
    }
);

/** The warning for a problem. `left` says what the lack of a file does, `is not drawn` in a picture. */
export function xrefProblem(problem: XrefProblem, left = "is not drawn"): string {
  const { name, from, path } = problem;
  const xref = `The xref ${quoted(name)} of ${from}`;
  const given = quoted(path);

  switch (problem.kind) {
    case "missing":
      return `${xref} ${left}: its path ${given} finds no file from that file's folder, nor by its name there`;
    case "itself":
      return `${xref} ${left}: its path ${given} finds ${problem.found}, the drawing itself`;
    case "type":
      return `${xref} ${left}: its path ${given} finds ${problem.found}, which is not a .dwg or .dxf file`;
    case "deep":
      return `${xref} ${left}: a chain of xrefs is followed ${XREFS_DEEP} drawings down and no further`;
    case "shared": {
      const one = `CAD programs load one file for each xref name, in a drawing and everything it attaches`;

      return problem.found === undefined
        ? `${xref} has the path ${given}, which finds no file, so ${problem.drawn}, another xref's file, is used for it: ${one}`
        : `${xref} has the path ${given}, ${problem.found}, but ${problem.drawn} is used for it: ${one}${problem.unreadable ? "" : ". Rename one of the xrefs to show both files"}`;
    }
  }
}

/**
 * The reads of `file`'s xrefs, from `read`, the file's read, and of theirs: each found from the
 * path the file that holds it gives, from that file's folder, or else by its name in that folder,
 * as CAD programs look; a DXF or a DWG, never `file` itself; one for each name, as `keyOf`
 * compares names, the first found. `readOne` reads each, or gives undefined for one with no read.
 * Every read is given with all of them, so an xref finds its own attachments by name. `passed` is
 * told each place looked where no file was, so that one appearing there is seen.
 * With `areas`, collect all the windows at a depth before reading a shared attachment.
 * Another path farther down can widen a read but never trim it.
 * `report` is told, once the walk is done, of each xref with no file to read and of each whose
 * name draws another file. What `readOne` leaves out is its own to tell.
 */
export async function walkXrefs<T extends { readonly read: DrawingRead }>(
  file: string,
  read: DrawingRead,
  keyOf: (name: string) => string,
  readOne: (xref: XrefFound, part: XrefPart) => Promise<T | undefined>,
  passed: (at: string) => void,
  areas?: AreaTools,
  report?: (problem: XrefProblem) => void,
): Promise<Record<string, XrefGiven<T>>> {
  const xrefs: Record<string, XrefGiven<T>> = Object.create(null);
  const named = new Map<string, { xref: XrefFound; part: XrefPart; via: Set<string> }>();
  /** Each xref met, by its holder, name and path, with the file that path finds. */
  const met = new Map<string, Met>();
  /** The files `readOne` gave no read of. */
  const failed = new Set<string>();

  interface Met {
    readonly name: string;
    readonly key: string;
    readonly from: string;
    readonly path: string;
    readonly found: string | undefined;
    /** Why the file its path finds cannot be read, when it cannot. */
    readonly kind: "missing" | "itself" | "type" | undefined;
  }

  const meet = (from: string, { name, path }: DrawingRead["xrefs"][number], key: string): Met => {
    // A DXF can hold two xrefs whose names differ only in case, each with its own path.
    const id = `${from}\0${key}\0${path}`;
    let one = met.get(id);

    if (!one) {
      const found = xrefFile(from, path, passed);

      const kind =
        found === undefined
          ? "missing"
          : !/\.(dxf|dwg)$/i.test(found)
            ? "type"
            : isFileItself(found, file)
              ? "itself"
              : undefined;

      met.set(id, (one = { name, key, from, path, found, kind }));
    }

    return one;
  };

  interface Parent {
    readonly list: DrawingRead["xrefs"];
    readonly from: string;
    readonly parts: ReturnType<typeof xrefParts> | undefined;
    /** Names on every path to this parent, including the parent itself. */
    readonly via: Set<string>;
  }

  let level: Parent[] = [
    { list: read.xrefs, from: file, parts: areas && xrefParts(areas, read), via: new Set() },
  ];

  for (let depth = 0; depth < XREFS_DEEP && level.length > 0; depth++) {
    const next: Parent[] = [];
    const parents = new Map<string, Set<Parent>>();

    if (areas) {
      for (const parent of level) {
        for (const xref of parent.list) {
          if (depth > 0 && xref.overlay) continue;
          const key = keyOf(xref.name);

          if (parent.via.has(key)) continue;

          let group = parents.get(key);

          if (!group) parents.set(key, (group = new Set()));
          group.add(parent);
        }
      }
    }

    for (const { list, from, via: path } of level) {
      for (const xref of list) {
        // An xref's overlays are not loaded where it is, as the pictures draw none of them.
        if (depth > 0 && xref.overlay) continue;
        const key = keyOf(xref.name);

        if (path.has(key)) continue;

        const own = meet(from, xref, key);
        const prior = named.get(key);

        if (prior && (!prior.part || prior.xref.depth === depth)) continue;
        const found = prior?.xref.found ?? (own.kind === undefined ? own.found : undefined);

        if (found === undefined) continue;

        const name = prior?.xref.name ?? xref.name;
        const via = new Set(prior?.via);
        let part: XrefPart;

        if (areas) {
          part = prior?.part ?? null;

          for (const parent of parents.get(key)!) {
            const needs = parent.parts?.(name);

            if (needs === null) continue;

            // Cut a cycle only when every route would repeat a drawing.
            if (part === null) {
              for (const ancestor of parent.via) via.add(ancestor);
            } else {
              for (const ancestor of via) if (!parent.via.has(ancestor)) via.delete(ancestor);
            }

            part = together(part, needs, areas.MOST_WINDOWS);
          }

          via.add(key);

          if (prior && prior.part === part && prior.via.size === via.size) continue;
        }

        const request = { name, key, found, depth };
        const held = prior && prior.part === part ? xrefs[name] : undefined;
        const got = held ?? (await readOne(request, part));

        if (got === undefined) {
          if (part !== null) failed.add(found);

          // A failed extension must not leave a smaller read looking complete.
          if (prior) {
            delete xrefs[name];
            // A different route must not put back just its own smaller read.
            named.set(key, { xref: request, part: undefined, via });
          }

          continue;
        }

        named.set(key, { xref: request, part, via });
        xrefs[name] = { ...got, xrefs };

        if (got.read.xrefs.length)
          next.push({
            list: got.read.xrefs,
            from: found,
            parts: areas && part ? xrefParts(areas, got.read, part) : undefined,
            via,
          });
      }
    }

    level = next;
  }

  if (!report) return xrefs;

  for (const { name, key, from, path, found, kind } of met.values()) {
    const held = named.get(key)?.xref;
    const drawn = held && xrefs[held.name] ? held.found : undefined;

    if (drawn === undefined) {
      if (kind === "missing") report({ kind, name, from, path });
      else if (kind !== undefined) report({ kind, name, from, path, found: found! });
    } else if (found === undefined || !isFileItself(found, drawn)) {
      const unreadable = found === undefined || kind !== undefined || failed.has(found);
      report({ kind: "shared", name, from, path, found, drawn, unreadable });
    }
  }

  // What is left lies past the last drawing a chain is followed to.
  for (const { list, from } of level)
    for (const { name, path, overlay } of list)
      if (!overlay && !named.has(keyOf(name))) report({ kind: "deep", name, from, path });

  return xrefs;
}

/** A read through the cache, with the options given. */
export type CachedRead = (
  options: ReadOptions,
) => Promise<{ readonly read: DrawingRead } | { readonly skipped: string }>;

/** What of the core the reads of xrefs need. */
export interface XrefLibrary {
  readonly layerKey: (name: string) => string;
  readonly MOST_OWN_BLOCKS: number;
}

export { sheetHint, type SheetHint } from "./xref-hint.ts";

/** A sheet and its attachment can ask for the same combined read. Limit each picture to
 * its own windows, as two separate reads would. Leave the cache's answer untouched. */
async function within(read: DrawingRead, only: ReadPart): Promise<DrawingRead | undefined> {
  const { fieldReachOf, partFilter, OUTSIDE_THE_READ, ReadError } = await import("tsdraft");
  const all = read.model.entities;

  if (!all || read.fileFormat === undefined) return undefined;
  // When the field budget ran out, ask the reader. It can see the original field codes.

  if ((read.otherFields["field text past the limit"] ?? 0) > 0) return undefined;
  // The pass that finds the windows has no anonymous dimension pictures yet, nor
  // table pictures in a DXF. Keep entities whose reach that pass could not know.
  const anonymous = read.fileFormat === "dxf" ? /^\*[DT]\d*$/i : /^\*D\d*$/i;
  const first = { ...read, blocks: read.blocks.filter((b) => !anonymous.test(b.name)) };
  let filter;

  try {
    filter = partFilter(first, only, fieldReachOf(read));
  } catch (error) {
    if (error instanceof ReadError) return undefined;
    throw error;
  }

  const entities = all.filter(filter.keeps);
  const other = { ...read.model.other };
  const left = all.length - entities.length;

  if (left) other[OUTSIDE_THE_READ] = (other[OUTSIDE_THE_READ] ?? 0) + left;
  const kept = read.model.drawOrder && new Set(entities.map((e) => e.handle));

  const layouts = read.layouts.map((layout) => {
    if (filter.keepsLayout(layout.name)) return layout;
    const { entities: _e, other: _o, drawOrder: _d, unread: _u, ...paper } = layout;

    return paper;
  });

  return {
    ...read,
    only: filter.part,
    layouts,
    model: {
      ...read.model,
      entities,
      other,
      ...(kept && { drawOrder: read.model.drawOrder!.filter((h) => kept.has(h)) }),
    },
  };
}

/**
 * A read with `blocks` kept apart, read again with the blocks its kept entities draw that came past
 * the limit kept apart too, as a dimension's picture in a large detail file, so its pictures draw
 * what it keeps. At most `MOST_OWN_BLOCKS` in all.
 */
export async function readShown(
  library: Pick<XrefLibrary, "MOST_OWN_BLOCKS">,
  read: CachedRead,
  options: ReadOptions,
  blocks: readonly string[] = [],
  hint?: SheetHint,
): Promise<{ readonly read: DrawingRead } | { readonly skipped: string }> {
  const shown = { ...options, olePictures: true };

  // The sheet check has its own reader. Ask it for the windows of the host, or the
  // xref's areas, with the blocks the edit needed. If it misses anything, start over
  // normally, including the retry for a file that ran out of geometry.
  if (hint === "whole" && options.only !== undefined) {
    // This edited attachment has its own sheets in the job. Request exactly their
    // read so the cache can share it, keyed by reader, bytes and options.
    const { only: _, ...whole } = shown;
    const tried = await readShown(library, read, whole, blocks);

    if (
      "read" in tried &&
      tried.read.only === undefined &&
      tried.read.model.entities !== undefined &&
      !overLimit(tried.read) &&
      pastBlocks(tried.read).length === 0
    ) {
      const part = await within(tried.read, options.only);

      if (part) return { read: part };
    }
  } else if (hint && hint !== "whole" && (options.only !== undefined || hint.layouts.length > 0)) {
    const apart = [...new Set([...blocks, ...hint.blocks])];

    if (apart.length <= library.MOST_OWN_BLOCKS) {
      const areas = options.only?.areas ?? hint.areas;

      const tried = await read({
        ...shown,
        only: { layouts: hint.layouts, ...(areas && { areas }) },
        blocks: apart,
      });

      if (
        "read" in tried &&
        !overLimit(tried.read) &&
        tried.read.model.entities !== undefined &&
        (options.only !== undefined || tried.read.layouts.length > 0) &&
        tried.read.layouts.every((l) => l.entities !== undefined && !l.other?.["past the limit"]) &&
        pastBlocks(tried.read).length === 0
      ) {
        if (!areas || hint.layouts.length === 0) return tried;
        const part = await within(tried.read, options.only ?? { layouts: hint.layouts });

        if (part) return { read: part };
      }
    }
  }

  const first = await read(blocks.length > 0 ? { ...shown, blocks } : shown);

  if (!("read" in first)) return first;
  const more = pastBlocks(first.read).filter((h) => !blocks.includes(h));

  if (more.length === 0) return first;

  return read({ ...shown, blocks: [...blocks, ...more].slice(0, library.MOST_OWN_BLOCKS) });
}

/** Why an xref is skipped when its reads reach the deadline they share. */
export const XREF_OUT_OF_TIME = "ran out of the edit's time for xref reads";

/**
 * Where the reads of an edit's xrefs end: its own end less the reserve for the edit and its
 * checks, 30 s or a quarter of its time, whichever is more.
 */
export function xrefDeadline(deadline: number, timeoutMs: number): number {
  return deadline - Math.max(30_000, timeoutMs / 4);
}

/** What reads the xrefs: the cache, and the reader of an extension, which throws `refusal` for none. */
export interface XrefReaders {
  readonly cache: Pick<ReadCache, "read">;
  /** The limits of each read, `readDrawingFile`'s by default. */
  readonly limits?: ReadLimits;
  /** The end the reads share, as `Date.now` gives it: each gets no longer than what is left. */
  readonly deadline?: number;
  /** Told of each xref whose file is found and not read, and why. */
  readonly skipped?: (xref: XrefFound, why: string) => void;
  /** Told of each xref with no file to read, and each whose name draws another file. */
  readonly report?: (problem: XrefProblem) => void;
  readonly readerOf: (extension: string) => ReaderPackage | null;
  readonly ReaderRefusal: abstract new (message: string) => Error;
}

/**
 * The reads of `file`'s xrefs for an edit file's function: those the pictures of a render draw
 * for the source, found and read as `walkXrefs` and the render's own reads do. An xref that finds
 * no file, or whose file is not read, has no read. `seen` is told each file read, and each place
 * looked where no file was.
 */
export function editXrefs(
  library: XrefLibrary,
  file: string,
  read: DrawingRead,
  readers: XrefReaders,
  seen: (path: string) => void = () => {},
): Promise<Record<string, XrefGiven<{ readonly read: DrawingRead }>>> {
  let reads = 0;

  return walkXrefs(
    file,
    read,
    library.layerKey,
    async (xref) => {
      const { found } = xref;

      if (reads >= XREFS_READ) {
        readers.skipped?.(xref, XREFS_PAST);

        return undefined;
      }

      seen(found);
      let reader;

      try {
        reader = readers.readerOf(extname(found));
      } catch (error) {
        if (!(error instanceof readers.ReaderRefusal)) throw error;
        readers.skipped?.(xref, error.message);

        return undefined;
      }

      reads++;

      const read = async (options: ReadOptions) => {
        let limits = readers.limits;
        let shared = false;

        if (readers.deadline !== undefined) {
          const left = readers.deadline - Date.now();
          const most = limits?.timeoutMs ?? READ_TIMEOUT;
          const timeoutMs = Math.min(most, left);

          if (timeoutMs <= 0) return { skipped: XREF_OUT_OF_TIME };

          shared = left <= most;
          limits = { ...limits, timeoutMs };
        }

        const got = await readers.cache.read(found, reader, limits, options);

        if (shared && "skipped" in got && got.skipped.startsWith("the read took longer than"))
          return { skipped: XREF_OUT_OF_TIME };

        return got;
      };

      const got = await readShown(library, read, { geometry: true });

      if ("read" in got) return { read: got.read };
      readers.skipped?.(xref, got.skipped);

      return undefined;
    },
    seen,
    undefined,
    readers.report,
  );
}
