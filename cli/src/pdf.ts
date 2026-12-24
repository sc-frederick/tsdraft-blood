// The plot of a drawing's sheets as a PDF, made from the pictures of its layouts with the
// command's own copy of tsdraft, so a drawing whose copy is older still plots. It embeds the font
// files `pdfFiles` finds, as `pdfFonts` reports them. The plots run in
// a process of their own, `pdf-child.ts`, one at a time, each with a deadline, and the process with a
// cap on its heap: a plot too large for its time or for the machine's memory costs that plot alone.
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pdfFiles, type Face } from "./fonts.ts";
import type { PdfAnswer, PdfRequest } from "./pdf-child.ts";

const childPath = fileURLToPath(
  new URL(import.meta.url.endsWith(".ts") ? "./pdf-child.ts" : "./pdf-child.js", import.meta.url),
);

/** How long one plot may take. */
const DEADLINE_MS = 120_000;

/** The most heap the plots' process may hold, in megabytes. */
const HEAP_MB = 4096;

/**
 * A PDF of the pictures, one page each, with the characters each page lacks in the order of the
 * pictures, or why there is none.
 */
export type Plotted =
  | {
      readonly pdf: Uint8Array;
      readonly missing: readonly string[];
      readonly error: null;
    }
  | { readonly pdf: null; readonly missing: null; readonly error: string };

/** The plot running, which the next waits for: plots run one at a time. */
let running: Promise<unknown> = Promise.resolve();

/** The process, when there is one. */
let plotter: Plotter | undefined;

/** The jobs that will plot more. The process waits between plots while there is one. */
let holders = 0;

/** A plot's process, and whether it has answered a plot. */
interface Plotter {
  readonly child: ChildProcess;
  used: boolean;
}

/**
 * Keeps one process for all the plots, until the function it gives is called. That one settles once
 * the process has ended, unless another job still holds it. A plot outside every job has a process
 * of its own.
 */
export function holdPlotter(): () => Promise<void> {
  holders++;

  return async () => {
    if (--holders > 0) return;
    // A cancelled plot ends its process first, and one nobody waits for is waited for here.
    await running;

    if (holders === 0 && plotter) await ended(plotter.child);
  };
}

/** Starts the process ahead of the first plot. A process that cannot start fails its plot instead. */
export function startPlotter(): void {
  try {
    if (plotter === undefined) startChild();
  } catch {
    // The plot that needs it tries again, and says why.
  }
}

function startChild(): Plotter {
  const child = fork(childPath, [], {
    serialization: "advanced",
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    execArgv: [`--max-old-space-size=${HEAP_MB}`],
  });

  const made = (plotter = { child, used: false });

  const gone = () => {
    if (plotter?.child === child) plotter = undefined;
  };

  child.once("exit", gone);
  // An error with no listener would end the command. The plot running listens for its own.
  child.on("error", gone);
  // The process must not keep the command from ending. It ends itself when the command does.
  child.unref();
  child.channel?.unref();

  return made;
}

/** Ends a process, and settles once it has left. A failed fork has no exit to wait for. */
function ended(child: ChildProcess): Promise<void> {
  if (plotter?.child === child) plotter = undefined;

  return new Promise((resolve) => {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
      resolve();

      return;
    }

    child.once("exit", () => resolve());
    child.ref();
    child.kill("SIGKILL");
  });
}

export function plot(
  pictures: readonly string[],
  known?: ReadonlyMap<string, Face>,
  signal?: AbortSignal,
): Promise<Plotted> {
  if (signal?.aborted) return Promise.reject(signal.reason);

  return new Promise((resolve, reject) => {
    // Only a waiting plot can be cancelled immediately. Once it starts, the child must exit first.
    const cancel = () => reject(signal?.reason);
    signal?.addEventListener("abort", cancel, { once: true });

    const next = running.then(async () => {
      signal?.removeEventListener("abort", cancel);
      signal?.throwIfAborted();
      const again = plotter?.used === true;
      const first = await plotNow(pictures, known, signal);

      // A process that has plotted before holds more than a new one. A plot it dies on gets a new
      // process, so that what came before never decides whether a plot is made.
      if (!("gone" in first) || !again) return "gone" in first ? failed(first.gone) : first;

      // A cancel while the dead process was cleared up.
      signal?.throwIfAborted();
      const last = await plotNow(pictures, known, signal);

      return "gone" in last ? failed(last.gone) : last;
    });

    running = next.then(resolve, reject);
  });
}

const failed = (why: string): Plotted => ({
  pdf: null,
  missing: null,
  error: `The sheets could not be plotted: ${why}`,
});

/** A plot, or how the process ended before it answered. */
function plotNow(
  pictures: readonly string[],
  known?: ReadonlyMap<string, Face>,
  signal?: AbortSignal,
): Promise<Plotted | { readonly gone: string }> {
  return new Promise((resolve, reject) => {
    let on: Plotter;

    try {
      on = plotter ?? startChild();
    } catch (error) {
      // SAFETY: `fork` fails with an Error of the system.
      resolve(failed((error as Error).message));

      return;
    }

    const { child } = on;
    let settled = false;

    /** Gives the answer, or rejects for a cancel. The process stays for a job that will plot more. */
    const settle = (answer: Plotted | { readonly gone: string } | undefined, stays = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      child.off("message", answered).off("error", broke).off("exit", left);
      child.unref();
      child.channel?.unref();

      const finish = () => {
        if (answer) resolve(answer);
        else reject(signal?.reason);
      };

      if (stays && holders > 0) finish();
      else void ended(child).then(finish);
    };

    const cancel = () => settle(undefined);

    const answered = (answer: PdfAnswer) => {
      on.used = true;
      settle(
        "pdf" in answer
          ? { pdf: answer.pdf, missing: answer.missing, error: null }
          : failed(answer.error),
        true,
      );
    };

    const broke = (error: Error) => settle({ gone: error.message });

    const left = (code: number | null, by: NodeJS.Signals | null) =>
      settle({ gone: `its process ended with ${by ?? `exit code ${code}`}` });

    signal?.addEventListener("abort", cancel, { once: true });

    const timer = setTimeout(
      () => settle(failed(`it took longer than ${DEADLINE_MS / 1000} seconds`)),
      DEADLINE_MS,
    );

    child.on("message", answered).on("error", broke).on("exit", left);
    child.ref();
    child.channel?.ref();

    try {
      child.send({ pictures, fonts: pdfFiles(known) } satisfies PdfRequest, (error) => {
        if (error) broke(error);
      });
    } catch (error) {
      // SAFETY: `send` throws an Error when the message cannot be sent, as do the fonts' reads.
      settle(failed((error as Error).message));
    }
  });
}
