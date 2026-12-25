// `tsdraft render`, as a function: builds a drawing file once, writes its pictures and gives the
// BuildState and a tagged result. The command prints it, and `tsdraft mcp` serves it.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { type Builder, type Outcome, projectRoot, round, toState } from "./build.ts";
import type { BuildResult, RenderResult, RunError } from "./node-types.ts";
import { CHECK_TIMEOUT, check } from "./check.ts";
import { PNG_SKIPPED } from "./brief-constants.ts";
import { faces, projectFaces, pdfFonts, pngFonts } from "./fonts.ts";
import { editHash } from "./edit-hash.ts";
import { isString } from "./guards.ts";
import { PngTooLarge, RendererCrashed } from "./png-errors.ts";
import { drawTogether, pngUnavailable, startRenderer, toPNG } from "./png.ts";
import type {
  BuildError,
  BuildState,
  ChangesOutput,
  LayoutOutput,
  PngOutput,
  TypescriptCheck,
  ViewOutput,
} from "./state.ts";
import type { EditPlan } from "./worker/protocol.ts";
import { layoutFile, pictureTwin } from "./sheet-names.ts";
import { writeWhole } from "./write-whole.ts";
import type { Plotted } from "./pdf.ts";

export interface RenderOptions {
  /** Working folder for paths supplied by the caller. */
  readonly cwd: string;
  /** A render with no PNGs does not probe the optional renderer. */
  readonly skipRenderer?: boolean;
  /** The command prints PNG failures as they happen. */
  readonly warn?: (message: string) => void;
  /** Builds the file. It must have been made with `view` when `view` is given. */
  readonly builder: Builder;
  /** Ends the builder once the drawing is built, before the pictures are written. */
  readonly closeBuilder: boolean;
  /** The PNG width in pixels. */
  readonly width: number;
  /** The folder the pictures go to. Without it, an out folder beside the file, which is the command's own. */
  readonly out?: string;
  readonly pdf: boolean;
  /** Writes the drawing as `toJSON` gives it. The builder must have been made with `drawingJson`. */
  readonly drawingJson?: boolean;
  /**
   * Writes the drawing's DXF, as `toDXF` gives it, to this path. The builder must have been made
   * with `dxf`. For an edit file of a DXF, its edited copy, as `tsdraft write` makes it.
   */
  readonly dxf?: string;
  /** The package that reads and edits a DWG, as `--reader` names it, for an edit's copy. */
  readonly reader?: string;
  /** Runs the project's own TypeScript as `tsc --noEmit` in the drawing's project, beside the build. */
  readonly check?: boolean;
  /** Stops the check, when it runs, as a cancelled build stops the builder. */
  readonly signal?: AbortSignal;
  /** A library call can interrupt the picture in flight. The command finishes that picture. */
  readonly interrupt?: AbortSignal;
  /** The one rectangle to draw, as x0, y0, x1, y1. */
  readonly view?: readonly [number, number, number, number];
  /**
   * How many PNGs to draw, in the order a brief lists the pictures: the view, an edit's pictures
   * of changes, each layout's sheet, then model space. Every one when it is not given. A picture
   * past it gets its SVG alone, with `pngError` saying so.
   */
  readonly pngs?: number;
}

export { PNG_SKIPPED };

/** The `pngError` of a picture a cancel left without its PNG. */
export const PNG_CANCELLED = "Not drawn: the render was cancelled";

/** The `pdfError` of a sheet, or of the set, a cancel left unplotted. */
const PDF_CANCELLED = "The render was cancelled, so it is not plotted";

type Rendered = Exclude<RenderResult, RunError>;

/** A build with no pictures on disk, or the starting point for a render. */
export function emptyOutputs(): BuildState["outputs"] {
  return {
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
}

/** Preserve a failed build's diagnostics, including a failure to draw after lint errors. */
export function buildResult(state: BuildState, outcome: Outcome): Exclude<BuildResult, RunError> {
  if (state.ok) return { kind: "ok", state };

  const kind = outcome.linted
    ? "undrawable"
    : outcome.timedOut
      ? "build-timeout"
      : (state.error?.code === "ERR_MODULE_NOT_FOUND" || /\.(dxf|dwg)$/i.test(state.file)) &&
          !existsSync(state.file)
        ? "file-not-found"
        : "build-failed";

  return { kind, state, message: state.error?.message ?? "The build failed" };
}

/**
 * Why `--dxf` may not write to `dxf` for the input `file`, or `undefined`. The flag owns the path it
 * names, so it must never name the input itself or a file the command would take for another kind.
 */
export function dxfPathProblem(file: string, dxf: string, over?: string): string | undefined {
  // Compared by the files they lead to, so that a link to the input is the input.
  const real = (path: string): string => {
    const whole = resolve(path);

    if (existsSync(whole)) return realpathSync(whole);
    const folder = dirname(whole);

    return join(existsSync(folder) ? realpathSync(folder) : folder, basename(whole));
  };

  if (!/\.dxf$/i.test(dxf)) {
    return `The DXF goes to a path that ends in .dxf, not ${JSON.stringify(dxf)}`;
  }

  if (/\.(dxf|dwg)$/i.test(real(file))) {
    return "A DXF or a DWG is not written again as DXF: change a DXF with an edit file and render that with --dxf, and a DWG with an edit file and tsdraft write";
  }

  if (real(dxf) === real(file)) return "The DXF cannot be written over the drawing file";

  if (over !== undefined && real(dxf) === real(over)) {
    return "The DXF cannot be written over the file of --over";
  }

  return undefined;
}

/** Builds `file`, a real path, once and writes its pictures, as `tsdraft render` does. */
export async function render(file: string, options: RenderOptions): Promise<Rendered> {
  // The plotter loads only for --pdf, and before anything is built or written, as a static
  // import would: a plotter that fails to load stops the command first.
  const pdf = options.pdf ? await import("./pdf.ts") : undefined;
  // The compiler never outlives the render that started it, whatever ends the render.
  const stopCheck = new AbortController();
  const stop = (): void => stopCheck.abort();
  options.signal?.addEventListener("abort", stop, { once: true });

  const release = pdf?.holdPlotter();
  // Aborted once the render is over, for a plot it never came to. A cancel still finishes the plot
  // the command is waiting for.
  const unread = new AbortController();
  const drawApart = drawTogether();

  try {
    return await rendered(file, options, stopCheck.signal, unread.signal, pdf);
  } finally {
    options.signal?.removeEventListener("abort", stop);
    stopCheck.abort();
    unread.abort();
    drawApart();
    await release?.();
  }
}

async function rendered(
  file: string,
  options: RenderOptions,
  stopCheck: AbortSignal,
  unread: AbortSignal,
  pdf: typeof import("./pdf.ts") | undefined,
): Promise<Rendered> {
  const { builder, width, view } = options;
  let pngFailure: { kind: "png-unavailable" | "png-failed"; message: string } | undefined;

  const warn = (kind: "png-unavailable" | "png-failed", message: string) => {
    pngFailure ??= { kind, message };
    options.warn?.(message);
  };

  // The renderer's process starts while the drawing is built, unless no PNG is wanted. Its
  // modules load before the build starts, so their load time never counts against --timeout.
  options.signal?.throwIfAborted();

  if (options.pngs !== 0) startRenderer();

  // The compiler runs while the drawing is built.
  const checking = options.check ? typescriptOf(file, stopCheck) : undefined;

  let pngMs: number | undefined;
  const root = projectRoot(file);
  const building = builder.build(file, root, width);
  // The machine's fonts are looked for, and the plotter's process starts, while the drawing is built.
  faces();
  pdf?.startPlotter();
  const outcome = await building;

  if (options.closeBuilder) builder.close();

  options.interrupt?.throwIfAborted();

  if (!outcome) {
    options.signal?.throwIfAborted();
    throw new Error("The build was stopped before it answered");
  }

  const known = projectFaces(root, outcome.fontFiles, options.cwd);

  const dropped = options.interrupt ? AbortSignal.any([unread, options.interrupt]) : unread;

  // The sheets are plotted while their PNGs are drawn, and their PDFs are written after those.
  const plots =
    pdf && outcome.ok && outcome.svg && !outcome.view && !outcome.drawing?.omitted?.length
      ? plotSheets(
          (pictures) => pdf.plot(pictures, known, dropped),
          outcome.layouts.map((sheet) => sheet.svg),
          () => options.signal?.aborted === true || stopCheck.aborted,
        )
      : undefined;

  type Mutable<T> = { -readonly [K in keyof T]: T[K] };

  // A blank sheet comes after model space, so a PNG or two goes to what the drawing shows.
  const sheetKeys = (blank: boolean) =>
    outcome.ok
      ? outcome.layouts.flatMap((sheet, i) =>
          (sheet.blank === true) === blank ? [`layout ${i}`] : [],
        )
      : [];

  // The pictures that get a PNG, in the order a brief lists them.
  const order = [
    "view",
    ...(outcome.ok && outcome.changes
      ? [
          ...(outcome.changes.svg === null ? [] : ["changes"]),
          ...outcome.changes.layouts.map((_, i) => `changes ${i}`),
        ]
      : []),
    ...sheetKeys(false),
    "model",
    ...sheetKeys(true),
  ].filter((key) => key !== "view" || view !== undefined);

  const drawn = new Set(options.pngs === undefined ? order : order.slice(0, options.pngs));

  // Those pictures, in the order they are written below, each begun a few before it is waited for.
  const pictures = !outcome.ok
    ? []
    : outcome.view
      ? [{ key: "view", svg: outcome.view.svg }]
      : [
          { key: "model", svg: outcome.svg },
          ...outcome.layouts.map(({ svg }, i) => ({ key: `layout ${i}`, svg })),
          { key: "changes", svg: outcome.changes?.svg },
          ...(outcome.changes?.layouts ?? []).map(({ svg }, i) => ({ key: `changes ${i}`, svg })),
        ];

  const nextPng = ahead(
    pictures.flatMap(({ key, svg }) => (isString(svg) && drawn.has(key) ? [{ key, svg }] : [])),
    ({ key, svg }) => toPNG(svg, width, known, key.startsWith("layout "), dropped),
  );

  const layouts: Mutable<LayoutOutput>[] = [];

  // A picture may have answered just before cancellation, while its write was still pending.
  const writePicture = (path: string, data: string | Uint8Array) => {
    options.interrupt?.throwIfAborted();
    writeWhole(path, data);
  };

  /**
   * Draws the PNG of the picture `key` names and writes it. When the renderer dies on the picture, or no PNG can
   * hold it, gives the reason, and the rest of the run goes on: the SVG is written, and so is
   * every other picture.
   */
  const drawPng = async (
    key: string,
    to: string,
    sheet?: Mutable<LayoutOutput>,
  ): Promise<PngOutput> => {
    // A cancelled render draws no picture after the one in flight.
    if (options.signal?.aborted === true) return { png: null, pngError: PNG_CANCELLED };

    const t = performance.now();

    try {
      const { png, coverage } = await nextPng(key);

      writePicture(to, png);

      if (sheet && coverage) sheet.coverage = coverage;

      // IHDR records the final dimensions, including the renderer's rounding of the height.
      return {
        png: to,
        pngError: null,
        pngSize: { width: png.readUInt32BE(16), height: png.readUInt32BE(20) },
      };
    } catch (error) {
      options.interrupt?.throwIfAborted();

      const why =
        error instanceof RendererCrashed
          ? error.message
          : error instanceof PngTooLarge
            ? `No PNG: ${error.message}. Use the SVG`
            : undefined;

      if (why === undefined) throw error;
      warn("png-failed", why);

      return { png: null, pngError: why };
    } finally {
      pngMs = (pngMs ?? 0) + performance.now() - t;
    }
  };

  const outputs: Mutable<BuildState["outputs"]> = { ...emptyOutputs(), layouts };

  let failed: BuildError | null = null;
  const dir = resolve(options.out ?? join(file, "..", "out"));
  const name = pictureName(file);
  let path = dir;
  const given = options.drawingJson && outcome.ok ? outcome.drawingJson : undefined;

  if (options.drawingJson) {
    outputs.drawingJson = null;

    outputs.drawingJsonError =
      given === undefined
        ? outcome.ok
          ? "Only a drawing file, whose default export is a Drawing, is written as JSON: not a DXF, a DWG or an edit file"
          : "The build failed, so there is no drawing to write as JSON"
        : "error" in given
          ? given.error
          : null;
  }

  // An edit file's DXF is its edited copy, which `tsdraft write`'s own code makes once it built.
  const edit = options.dxf !== undefined && outcome.ok ? outcome.plan : undefined;
  const dxfGiven = options.dxf !== undefined && outcome.ok && !edit ? outcome.dxf : undefined;

  if (options.dxf !== undefined) {
    outputs.dxf = null;

    outputs.dxfError =
      edit !== undefined
        ? null
        : dxfGiven === undefined
          ? outcome.ok
            ? "Only a drawing file or an edit file is written as DXF: not a DXF or a DWG"
            : "The build failed, so no DXF is written, and a file at the path is left as it was"
          : "error" in dxfGiven
            ? dxfGiven.error
            : null;
  }

  try {
    if (outcome.ok && outcome.view && view) {
      // A view is the one picture of its run.
      mkdirSync(dir, { recursive: true });
      path = join(dir, `${name}.view.svg`);
      writePicture(path, outcome.view.svg);
      const unavailable = options.skipRenderer ? null : pngUnavailable();

      const made: ViewOutput = {
        layout: outcome.view.layout,
        box: { min: [view[0], view[1]], max: [view[2], view[3]] },
        svg: path,
        png: null,
        pngError: unavailable,
        pngFonts: pngFonts(outcome.view.fonts, outcome.view.svg, known),
      };

      outputs.view = made;

      if (unavailable === null && !drawn.has("view")) {
        outputs.view = { ...made, pngError: PNG_SKIPPED };
      } else if (unavailable === null) {
        path = join(dir, `${name}.view.png`);
        outputs.view = { ...made, ...(await drawPng("view", path)) };
      } else {
        warn("png-unavailable", unavailable);
      }
    } else if (outcome.ok && outcome.svg) {
      mkdirSync(dir, { recursive: true });
      path = join(dir, `${name}.svg`);
      writePicture(path, outcome.svg);
      outputs.svg = path;
      outputs.pngFonts = pngFonts(outcome.fonts, outcome.svg, known);
      // Without the optional renderer the drawing still built: the JSON says why no PNG.
      const unavailable = options.skipRenderer ? null : pngUnavailable();
      outputs.pngError = unavailable;

      if (outputs.pngError === null && !drawn.has("model")) {
        outputs.pngError = PNG_SKIPPED;
      } else if (outputs.pngError === null) {
        path = join(dir, `${name}.png`);
        Object.assign(outputs, await drawPng("model", path));
      } else {
        warn("png-unavailable", outputs.pngError);
      }

      // Each layout's sheet, beside the picture of model space.
      const taken = new Set<string>();
      const sheets: { stem: string; svg: string }[] = [];

      for (const [i, sheet] of outcome.layouts.entries()) {
        const stem = layoutFile(name, sheet.name, taken);
        path = join(dir, `${stem}.svg`);
        writePicture(path, sheet.svg);

        const made: Mutable<LayoutOutput> = {
          name: sheet.name,
          ...(sheet.file !== undefined && { file: sheet.file }),
          ...(sheet.blank && { blank: true }),
          svg: path,
          png: null,
          pngError: unavailable,
          pngFonts: pngFonts(sheet.fonts, sheet.svg, known),
          pdf: null,
          pdfError: null,
          pdfFonts: pdfFonts(sheet.fonts, known),
          pdfMissing: null,
        };

        const key = `layout ${i}`;

        if (unavailable === null && !drawn.has(key)) {
          made.pngError = PNG_SKIPPED;
        } else if (unavailable === null) {
          path = join(dir, `${stem}.png`);
          Object.assign(made, await drawPng(key, path, made));
        }

        layouts.push(made);
        sheets.push({ stem, svg: sheet.svg });
      }

      // An edit's pictures of what it changes, each beside the picture it marks.
      if (outcome.changes) {
        const write = async (svg: string, stem: string, key: string) => {
          path = join(dir, `${stem}.svg`);
          writePicture(path, svg);
          const svgPath = path;
          const pngError = unavailable === null && !drawn.has(key) ? PNG_SKIPPED : unavailable;

          if (pngError !== null) return { svg: svgPath, png: null, pngError };

          path = join(dir, `${stem}.png`);

          return { svg: svgPath, ...(await drawPng(key, path)) };
        };

        const model =
          outcome.changes.svg === null
            ? { svg: null, png: null, pngError: null }
            : await write(outcome.changes.svg, `${name}.changes`, "changes");

        const changed: Mutable<ChangesOutput> = {
          ...model,
          layouts: [],
        };

        for (const [i, sheet] of outcome.changes.layouts.entries()) {
          const stem = sheets[i]?.stem ?? layoutFile(name, sheet.name, taken);
          changed.layouts = [
            ...changed.layouts,
            { name: sheet.name, ...(await write(sheet.svg, `${stem}.changes`, `changes ${i}`)) },
          ];
        }

        outputs.changes = changed;
      }

      // Each sheet, then the set: a page for each sheet, in the order of the layouts.
      if (pdf && sheets.length === 0) {
        outputs.pdfError =
          "The drawing has no layout to plot. Add a layout before requesting a PDF";
      } else if (pdf) {
        options.interrupt?.throwIfAborted();
        const cancelled = () => options.signal?.aborted === true;

        if (!plots) {
          outputs.pdfError =
            "The build left out what lint refused, which drawing.omitted lists, so its sheets are not plotted";

          for (const made of layouts) made.pdfError = outputs.pdfError;
        } else {
          // A cancel plots nothing after the plot in flight.
          for (const [i, sheet] of sheets.entries()) {
            options.interrupt?.throwIfAborted();
            const made = layouts[i]!;
            const plotted = cancelled() ? undefined : await plots.sheets[i];

            if (!plotted) {
              made.pdfError = PDF_CANCELLED;
              continue;
            }

            made.pdfError = plotted.error;

            if (plotted.pdf) {
              path = join(dir, `${sheet.stem}.pdf`);
              writePicture(path, plotted.pdf);
              made.pdf = path;
              made.pdfMissing = plotted.missing[0] ?? "";
            }
          }

          options.interrupt?.throwIfAborted();
          const unplotted = layouts.find((made) => made.pdf === null);
          const plotted = cancelled() || unplotted ? undefined : await plots.set;

          if (unplotted && !cancelled()) {
            outputs.pdfError = `The sheet ${JSON.stringify(unplotted.name)} could not be plotted, so the set is not`;
          } else if (!plotted) {
            outputs.pdfError = PDF_CANCELLED;
          } else {
            outputs.pdfError = plotted.error;

            if (plotted.pdf) {
              path = join(dir, `${name}.pdf`);
              writePicture(path, plotted.pdf);
              outputs.pdf = path;
            }
          }
        }
      }
    }
  } catch (error) {
    options.interrupt?.throwIfAborted();
    failed = outputError(`Could not write ${path}`, error);
  }

  // With the flag the command owns <name>.drawing.json in any folder: it is this run's or gone.
  if (options.drawingJson) {
    const to = join(dir, `${name}.drawing.json`);

    if (given !== undefined && "json" in given) {
      try {
        mkdirSync(dir, { recursive: true });
        writeWhole(to, given.json);
        outputs.drawingJson = to;
      } catch (error) {
        const written = outputError(`Could not write ${to}`, error);
        failed ??= written;
        outputs.drawingJsonError = written.message;
      }
    }

    if (outputs.drawingJson === null) {
      try {
        rmSync(to, { force: true });
      } catch (error) {
        failed ??= outputError(`Could not remove the old ${to}`, error);
      }
    }
  }

  // With the flag the command owns the path it names: it holds this run's DXF or nothing. A
  // render cancelled by now leaves it as it was.
  if (options.dxf !== undefined && options.signal?.aborted === true) {
    outputs.dxfError = "The render was cancelled, so no DXF is written";
  } else if (options.dxf !== undefined && edit !== undefined) {
    // The path may be the firm's file, so a copy not written leaves it as it was.
    const clean = !outcome.linted && (outcome.drawing?.counts.errors ?? 0) === 0;

    const written = !clean
      ? {
          dxf: null,
          error:
            "The build reported errors, so the edited copy is not written, and a file at the path is left as it was",
        }
      : failed !== null
        ? {
            dxf: null,
            error: `The render's own outputs failed, so the edited copy is not written: ${failed.message}`,
          }
        : await writeCopy(file, edit, resolve(options.dxf), options);

    outputs.dxf = written.dxf;
    outputs.dxfError = written.error;
  } else if (options.dxf !== undefined) {
    const to = resolve(options.dxf);

    if (dxfGiven !== undefined && "text" in dxfGiven) {
      try {
        mkdirSync(dirname(to), { recursive: true });
        writeWhole(to, dxfGiven.text);
        outputs.dxf = to;
      } catch (error) {
        const written = outputError(`Could not write ${to}`, error);
        failed ??= written;
        outputs.dxfError = written.message;
      }
    }

    // Only a drawing file that built, with an error that keeps its DXF from being written, clears
    // the path. A build that failed may have been of an edit file, whose source the path names.
    if (outputs.dxf === null && dxfGiven !== undefined && "error" in dxfGiven) {
      try {
        rmSync(to, { force: true });
      } catch (error) {
        failed ??= outputError(`Could not remove the old ${to}`, error);
      }
    }
  }

  // Only the default folder belongs to the command. A file in --out may be the user's.
  if (options.out === undefined) {
    options.interrupt?.throwIfAborted();

    const removeOld = (old: string): void => {
      try {
        rmSync(old, { force: true });
      } catch (error) {
        if (outcome.ok) failed ??= outputError(`Could not remove the old ${old}`, error);
      }
    };

    for (const [kind, written] of Object.entries({
      svg: outputs.svg,
      png: outputs.png,
      "view.svg": outputs.view?.svg ?? null,
      "view.png": outputs.view?.png ?? null,
      "changes.svg": outputs.changes?.svg ?? null,
      "changes.png": outputs.changes?.png ?? null,
      pdf: outputs.pdf,
      "drawing.json": outputs.drawingJson ?? null,
    })) {
      // A view clears only an earlier view: the whole pictures may be what an earlier brief names.
      if (view !== undefined && !kind.startsWith("view.")) continue;

      if (written === null) removeOld(join(dir, `${name}.${kind}`));
    }

    if (view === undefined && existsSync(dir)) {
      const kept = new Set([
        ...layouts.flatMap((made) => [made.svg, made.png, made.pdf]),
        ...(outputs.changes?.layouts ?? []).flatMap((made) => [made.svg, made.png]),
      ]);

      let entries: string[] = [];

      try {
        entries = readdirSync(dir);
      } catch (error) {
        // An out/ that is a file holds no old pictures, and the write said why none is there.
        if (outcome.ok) failed ??= outputError(`Could not read ${dir}`, error);
      }

      for (const entry of entries) {
        if (!entry.startsWith(`${name}.layout-`) || !/\.(svg|png|pdf)$/.test(entry)) continue;
        const old = join(dir, entry);

        if (!kept.has(old)) removeOld(old);
      }
    }
  }

  const typescript = await checking;
  const built = toState(outcome, randomUUID().slice(0, 8), 1, file, outcome.ok ? 1 : null, outputs);
  const state = typescript ? { ...built, typescript } : built;
  const timings = pngMs === undefined ? state.timings : { ...state.timings, png: round(pngMs) };

  const result: BuildState = failed
    ? { ...state, ok: false, error: failed, timings }
    : { ...state, timings };

  if (outcome.linted) return buildResult(result, outcome);

  if (failed) return { kind: "output-failed", state: result, message: failed.message };

  if (!result.ok) return buildResult(result, outcome);

  if (pngFailure) return { ...pngFailure, state: result };

  if (outputs.pdfError) return { kind: "pdf-failed", state: result, message: outputs.pdfError };

  return { kind: "ok", state: result };
}

/** How many pictures are asked for at once: those the renderer's processes draw, and their next. */
const AHEAD = 6;

/**
 * Gives the result of the item each key names, with the ones after it already begun. They are asked
 * for in the order of `items`: another key throws, so that no picture gets another's name.
 */
function ahead<T extends { readonly key: string }, R>(
  items: readonly T[],
  begin: (item: T) => Promise<R>,
): (key: string) => Promise<R> {
  const waiting = [...items];
  const begun: { readonly key: string; readonly result: Promise<R> }[] = [];

  return (key) => {
    for (const item of waiting.splice(0, AHEAD - begun.length)) {
      const one = begin(item);
      // One that fails, or is cancelled, may do so before the render comes to it, or without that.
      one.catch(() => {});
      begun.push({ key: item.key, result: one });
    }

    const first = begun.shift();

    if (first?.key !== key) {
      throw new Error(`The PNG of "${key}" was asked for, and "${first?.key}" is next`);
    }

    return first.result;
  };
}

/** The plots of a render: undefined for one a cancel left unplotted. */
interface Plots {
  readonly sheets: readonly Promise<Plotted | undefined>[];
  /** The set, a page for each sheet. Undefined too when a sheet has no PDF. */
  readonly set: Promise<Plotted | undefined>;
}

/** Plots each sheet, one after another, and then the set. None begins once `ended` gives true. */
function plotSheets(
  plot: (pictures: readonly string[]) => Promise<Plotted>,
  pictures: readonly string[],
  ended: () => boolean,
): Plots {
  const sheets: Promise<Plotted | undefined>[] = [];

  for (const picture of pictures) {
    const before = sheets.at(-1);

    sheets.push(
      (async () => {
        await before;

        return ended() ? undefined : plot([picture]);
      })(),
    );
  }

  const set = Promise.all(sheets).then((made) => {
    // The set of one sheet is that sheet.
    if (made.length === 1) return made[0];

    return ended() || made.some((one) => !one?.pdf) ? undefined : plot(pictures);
  });

  // One that is interrupted rejects, maybe before the render comes to it.
  for (const made of [...sheets, set]) made.catch(() => {});

  return { sheets, set };
}

/**
 * Writes the edited copy of an edit file's source to `to` with `tsdraft write`'s own code: the
 * same checks, refusals and bytes, of the source, the file and the edit the build previewed. Its pictures
 * of the changed sheets and their record go to a folder of their own, removed after, or should the
 * command end first; the render's pictures of changes show the edit. A copy is in its source's
 * format, so the copy of a DWG is left to `tsdraft write`. Never throws: a failure is the error.
 */
async function writeCopy(
  file: string,
  plan: EditPlan,
  to: string,
  options: RenderOptions,
): Promise<{ dxf: string | null; error: string | null }> {
  const { reader, signal, cwd } = options;

  if (!/\.dxf$/i.test(plan.source)) {
    const { copyOnSource } = await import("./write.ts");

    // Without --out the copy goes to an out folder beside the edit file, unless that is the source.
    const command = ["npx tsdraft write", file]
      .concat(reader === undefined ? [] : ["--reader", reader])
      .map((word, i) => (i === 0 ? word : shellWord(word)))
      .concat(copyOnSource(file, plan.source, plan.sheets) ? ["--out <another folder>"] : [])
      .join(" ");

    return {
      dxf: null,
      error: `The edit's source, ${plan.source}, is no DXF, and an edited copy is in its source's format, so it is not written as DXF: write it with \`${command}\``,
    };
  }

  let out: string | undefined;
  let done: (() => void) | undefined;

  try {
    const { findReaders, ReaderRefusal } = await import("./readers.ts");
    const { onEnd, writeEdits } = await import("./write.ts");
    let readers;

    try {
      readers = findReaders({ cwd, inputs: [file], reader });
    } catch (error) {
      if (!(error instanceof ReaderRefusal)) throw error;

      return { dxf: null, error: error.message };
    }

    // A signal before the listeners are in place ends the command at once, so they come first.
    done = onEnd(() => {
      if (out !== undefined) rmSync(out, { recursive: true, force: true });
    });
    out = mkdtempSync(join(tmpdir(), "tsdraft-render-"));

    const job = await writeEdits([file], {
      readers,
      reader,
      cwd,
      out,
      to,
      expect: {
        source: plan.source,
        sha256: plan.edit.sha256,
        sheets: plan.sheets,
        found: plan.found,
        plan: editHash(plan.edit),
      },
      signal,
    });

    const result = job.files[0];

    return result?.written === true
      ? { dxf: to, error: null }
      : { dxf: null, error: result?.reason ?? "tsdraft write gave no answer for the edit" };
  } catch (error) {
    return {
      dxf: null,
      error: `The edited copy could not be written: ${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    done?.();

    try {
      if (out !== undefined) rmSync(out, { recursive: true, force: true });
    } catch {
      // The pictures of the check are left in the temporary folder: the copy stands as written.
    }
  }
}

/** A word a POSIX shell reads as it is: quoted when it holds anything but plain characters. */
const shellWord = (word: string): string =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

/**
 * What the project's own TypeScript reports, run as `tsc --noEmit` in the nearest folder from the
 * drawing file's up to its project's, the folder of its package.json, that has a tsconfig.json,
 * with each file by its absolute path, or why it could not run.
 */
async function typescriptOf(file: string, signal: AbortSignal): Promise<TypescriptCheck> {
  const project = projectRoot(file);
  let root = dirname(file);

  while (!existsSync(join(root, "tsconfig.json")) && root !== project && root !== dirname(root)) {
    root = dirname(root);
  }

  if (!existsSync(join(root, "tsconfig.json"))) {
    return {
      ok: false,
      error: `No tsconfig.json from ${dirname(file)} up to ${project}, so tsc has nothing to check`,
    };
  }

  const result = await check(root, { signal, timeout: CHECK_TIMEOUT });

  if (result.kind !== "ok") return { ok: false, error: result.message };

  return {
    ok: result.check.ok,
    diagnostics: result.check.diagnostics.map((d) => ({
      ...d,
      ...(d.file !== undefined && { file: resolve(root, d.file) }),
    })),
  };
}

/**
 * The name of a drawing file's pictures, without an extension: the file's name without its own,
 * `plan` for `plan.ts`. A DXF or a DWG keeps its extension, `plan.dxf`, when its folder holds
 * another file the command draws by that name, such as `plan.ts`, so their pictures stay apart.
 */
function pictureName(file: string): string {
  const stem = basename(file, extname(file));

  if (!/\.(?:dxf|dwg)$/i.test(file)) return stem;
  let others: string[];

  try {
    others = readdirSync(dirname(file));
  } catch {
    return stem;
  }

  // Without case, as a disk that ignores it would name the file itself.
  const own = basename(file).toLowerCase();

  const twin = pictureTwin(own, stem, others);

  return twin ? basename(file) : stem;
}

function outputError(what: string, cause: unknown): BuildError {
  // SAFETY: the writes, the renderer and the plot fail with Errors, those of the file system
  // with a code.
  const e = cause as NodeJS.ErrnoException;

  return {
    name: "Output",
    message: `${what}: ${e.message}`,
    code: isString(e.code) ? e.code : null,
    file: null,
    line: null,
    column: null,
    stack: e.stack ?? "",
  };
}
