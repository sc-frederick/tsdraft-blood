// Draws the preview SVG as a PNG with resvg, which needs no browser and no system program. The
// renderer runs in a process of its own, `png-child.ts`, because a fault in its native module
// ends the process it is in. A render has a few such processes draw its pictures at once, where the
// machine has the processors and the memory. Each picture has a deadline, and each process
// a cap on its heap: a picture that holds the renderer too long, or that is too large for the
// machine's memory, costs that picture alone.
import { fork, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { availableParallelism, freemem } from "node:os";
import { fileURLToPath } from "node:url";
import { faces, pictureFaces, shippedCap, type Face } from "./fonts.ts";
import { fitted, MAX_PIXELS } from "./framed.ts";
import type { PngAnswer, PngRequest, Rendered } from "./png-child.ts";
import type { SheetCoverage } from "./state.ts";
import { PngTooLarge, PngUnavailable, RendererCrashed } from "./png-errors.ts";

const require = createRequire(import.meta.url);

const childPath = fileURLToPath(
  new URL(import.meta.url.endsWith(".ts") ? "./png-child.ts" : "./png-child.js", import.meta.url),
);

let unavailable: string | null | undefined;

/**
 * Why no PNG can be made, or `null` when one can. The renderer is an optional dependency, so it
 * is absent after an install that left optional packages out, and on a platform it has no build
 * for. Loads the renderer on the first call, to see that it loads. It draws nothing here.
 */
export function pngUnavailable(): string | null {
  if (unavailable !== undefined) return unavailable;

  try {
    require("@resvg/resvg-js");
    unavailable = null;
  } catch (error) {
    // SAFETY: `require` fails with an Error, with a code when it finds no module.
    const { code, message } = error as NodeJS.ErrnoException;
    const cause = String(message).split("\n")[0];
    // The package itself is missing, or it is there and its native part is not.
    unavailable =
      code === "MODULE_NOT_FOUND" && cause?.includes("'@resvg/resvg-js'")
        ? `No PNG: the renderer @resvg/resvg-js, an optional dependency of tsdraft, is not ` +
          `installed. Install it with "npm i -D @resvg/resvg-js", or use the SVG`
        : `No PNG: the renderer @resvg/resvg-js has no build that loads on this platform, ` +
          `${process.platform} ${process.arch} (${cause}). Use the SVG`;
  }

  return unavailable;
}

interface Waiting {
  readonly request: PngRequest;
  readonly done: (picture: Rendered) => void;
  readonly failed: (error: Error) => void;
  /** Aborted when nobody wants the picture any more. */
  readonly signal: AbortSignal | undefined;
}

/** How long one picture may take, and the most heap the renderer's process may hold. */
export const renderLimits = { deadlineMs: 120_000, heapMb: 4096 };

/**
 * The most processes that draw at once. Each holds its picture several times over, about
 * `RENDERER_MB` for a sheet, so a machine or a container short of memory gets fewer.
 */
const RENDERERS = 3;
const RENDERER_MB = 512;

/** What the rest of the command, and of the machine, keeps of the memory available. */
const SPARE_MB = 1024;

/** One of the renderer's processes. */
interface Renderer {
  readonly child: ChildProcess;
  /** The picture it draws. */
  drawing: Waiting | undefined;
  /** Ends the process at the deadline of that picture. */
  deadline: ReturnType<typeof setTimeout> | undefined;
  /** Set once it is being ended, and holds no more pictures. */
  ending: boolean;
  /** What to call when it is found to be gone, or has passed its deadline. */
  readonly end: (how: string | RendererCrashed, again?: boolean) => void;
}

const renderers = new Set<Renderer>();

/** The pictures asked for that no process draws yet, in order. */
const queue: Waiting[] = [];
let lastId = 0;

/** Set once a process died while others drew, so that memory they shared can cost no picture. */
let alone = false;

/** The renders that draw their pictures together. Without one, a single process draws them all. */
let together = 0;

/** Lets pictures asked for at once be drawn at once, until the function it gives is called. */
export function drawTogether(): () => void {
  together++;

  return () => {
    together--;
  };
}

/**
 * How many processes may draw now. A container has its own limit of memory, and the machine under
 * it may have less left than that. Processes that have just started don't hold their memory yet, so
 * another is started only where all of them fit in what is free. Those that run go on while the
 * spare memory is left.
 *
 * On a Mac `freemem` counts only the pages that hold nothing, and not those the system would give up
 * when asked, so a Mac mostly has one process.
 */
export function rendererCount(): number {
  if (alone || together === 0) return 1;
  const free = Math.min(process.availableMemory(), freemem()) / 2 ** 20 - SPARE_MB;
  const running = free > 0 ? renderers.size : 1;
  const fits = Math.max(running, Math.floor(free / RENDERER_MB));

  return Math.max(1, Math.min(RENDERERS, availableParallelism() - 1, fits));
}

/**
 * Starts the renderer's process, when it is not running. `toPNG` does it too. A command that
 * will want a PNG calls this first, so the process starts while the drawing is built. Gives the
 * error when the process could not be started, and the next call tries again.
 */
export function startRenderer(): Error | undefined {
  return renderers.size > 0 || pngUnavailable() !== null ? undefined : addRenderer();
}

function addRenderer(): Error | undefined {
  let child: ChildProcess;

  try {
    child = fork(childPath, [], {
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      execArgv: [`--max-old-space-size=${renderLimits.heapMb}`],
    });
  } catch (error) {
    // SAFETY: `fork` throws an Error, such as E2BIG for an environment too large to pass on.
    return error as Error;
  }

  let running = false;

  // Once only for a process, however many of its events say that it is gone.
  const end = (how: string | RendererCrashed, again = true): void => {
    if (renderer.ending) return;
    renderer.ending = true;
    clearTimeout(renderer.deadline);
    // The picture it was drawing is the one it died on, or ran out of time on. An idle process
    // takes none with it.
    const { drawing } = renderer;

    const failure =
      how instanceof RendererCrashed
        ? how
        : new RendererCrashed(how, running ? "drawing" : "starting");

    // It may have died of what the others hold. The picture is drawn again with none beside it.
    const shared = again && [...renderers].some((other) => other !== renderer && other.drawing);

    const finish = () => {
      child.unref();
      child.channel?.unref();
      renderers.delete(renderer);

      // A cancel may have come while its process was still ending.
      if (drawing && shared && !drawing.signal?.aborted) {
        alone = true;
        queue.unshift(drawing);
      } else drawing?.failed(failure);

      next();
    };

    // The picture is answered once its renderer has exited. A failed fork has no exit.
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
      finish();

      return;
    }

    child.once("exit", finish);
    // Held until it exits, so that the command waits for the pictures queued behind its end.
    child.ref();
    child.kill("SIGKILL");
  };

  const renderer: Renderer = {
    child,
    drawing: undefined,
    deadline: undefined,
    ending: false,
    end,
  };

  renderers.add(renderer);
  // The process must not keep the command from ending. It ends itself when the command does.
  child.unref();
  child.channel?.unref();
  child.once("spawn", () => (running = true));

  child.on("message", (answer: PngAnswer) => {
    const { drawing } = renderer;

    if (renderer.ending || drawing?.request.id !== answer.id) return;
    clearTimeout(renderer.deadline);
    renderer.drawing = undefined;

    if ("png" in answer) drawing.done(answer);
    else drawing.failed(new RendererCrashed(answer.error, "answered"));
    next();
  });

  child.once("exit", (code, signal) => end(signal ?? `exit code ${code}`));
  // Kept for the life of the process: an error with no listener would end the command.
  child.on("error", (error) => end(error.message));

  return undefined;
}

/** Sends the waiting pictures to the processes that are free, starting more while they may run. */
function next(): void {
  while (queue.length > 0) {
    const all = [...renderers];
    const free = all.find((renderer) => !renderer.ending && !renderer.drawing);

    // A picture to draw alone waits for the others to finish, and to end.
    if (alone && all.some((renderer) => renderer !== free)) break;

    if (free) {
      // Where memory has run short since, the pictures left are for the processes still allowed.
      if (all.length > 1 && all.filter(({ drawing }) => drawing).length >= rendererCount()) {
        free.end("not needed");
        continue;
      }

      draw(free, queue.shift()!);
      continue;
    }

    // The first process is always worth starting, and the memory is looked at only for another.
    if (all.length > 0 && all.length >= rendererCount()) break;
    const failed = addRenderer();

    if (!failed) continue;

    // One that cannot start fails the picture it was started for, unless another will draw it.
    if (all.length > 0) break;
    queue.shift()?.failed(new RendererCrashed(failed.message, "starting"));
  }

  // One waits for the next picture, and the command does not wait for it.
  const idle = [...renderers].filter((renderer) => !renderer.ending && !renderer.drawing);

  for (const { child } of idle) {
    child.unref();
    child.channel?.unref();
  }

  if (alone || queue.length === 0) for (const { end } of idle.slice(1)) end("not needed");

  if (queue.length === 0 && idle.length === renderers.size) alone = false;
}

function draw(renderer: Renderer, waiting: Waiting): void {
  const { child, end } = renderer;
  renderer.drawing = waiting;
  // While a picture is being drawn the command waits for the answer, or for the process to end.
  child.ref();
  child.channel?.ref();

  // Set before the send, so that a send that fails at once and moves the queue on clears it.
  renderer.deadline = setTimeout(
    () => end(new RendererCrashed(`${renderLimits.deadlineMs / 1000} s`, "late"), false),
    renderLimits.deadlineMs,
  );

  try {
    child.send(waiting.request, (error) => error && end(error.message));
  } catch (error) {
    // SAFETY: `send` throws an Error when the channel is closed or the message cannot be sent.
    end((error as Error).message);
  }
}

/**
 * Renders the SVG `width` pixels wide, its height following the drawing's proportions, in the
 * renderer's process, with each TrueType font in the face `pictureFaces` of `fonts.ts` has
 * for it, and each text sized so that the capitals of the face it is drawn in are as tall as
 * the text. A width that would make more than `MAX_PIXELS` is narrowed to fit; the
 * result gives the width used. Rejects with a `PngTooLarge` for a picture that fits at no width,
 * a `PngUnavailable` with the reason `pngUnavailable()` gives, and a `RendererCrashed` when the
 * renderer's process died on this picture.
 *
 * @param known - The faces to choose from. The machine's unless given.
 * @param measure - Include an estimate of sheet coverage, for whole layouts only.
 * @param signal - Cancel just this request, even when other pictures are waiting.
 */
export async function toPNG(
  svg: string,
  width: number,
  known: ReadonlyMap<string, Face> = faces(),
  measure = false,
  signal?: AbortSignal,
): Promise<{ png: Buffer; width: number; coverage?: SheetCoverage }> {
  const reason = pngUnavailable();

  if (reason !== null) throw new PngUnavailable(reason);
  const { width: drawn } = fitted(svg, width);

  // Too tall even one pixel wide, or a box that is not numbers.
  if (Number.isNaN(drawn)) {
    throw new PngTooLarge(`The picture cannot be drawn within ${MAX_PIXELS} pixels at any width`);
  }

  // The font files this picture's text is set in, beside the renderer's own.
  const used = pictureFaces(svg, known);

  const request = {
    id: ++lastId,
    svg,
    width: drawn,
    faces: used,
    capHeight: shippedCap(),
    measure,
  };

  // A queued picture can simply be dropped. One being drawn ends its process with it.
  const cancel = () => {
    const at = queue.findIndex((waiting) => waiting.request === request);

    if (at >= 0) queue.splice(at, 1)[0]?.failed(new Error("cancelled"));
    else
      [...renderers].find(({ drawing }) => drawing?.request === request)?.end("cancelled", false);
  };

  signal?.throwIfAborted();
  signal?.addEventListener("abort", cancel, { once: true });

  const { png, coverage } = await new Promise<Rendered>((done, failed) => {
    queue.push({ request, done, failed, signal });
    next();
  }).finally(() => signal?.removeEventListener("abort", cancel));

  return {
    png: Buffer.from(png.buffer, png.byteOffset, png.byteLength),
    width: drawn,
    ...(coverage && { coverage }),
  };
}
