// The process that reads one drawing file for the command. `read.ts` starts it with the file's
// name, never its path, what to read, and the reader's module, if installed. It streams
// the file's bytes to its stdin. It answers once, as JSON on file descriptor 3, which a reader
// that prints cannot reach, and ends.
import { writeSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { ReadDrawingFile, ReadOptions } from "tsdraft";
import { isFunction, isObject, isString } from "./guards.ts";
import { standardInput } from "./stdio.ts";

/** What the process answers: the reader's result, or why there is none. */
export type ReadAnswer =
  | { readonly read: unknown }
  | { readonly error: string; readonly loading: boolean }
  | { readonly malformed: string };

const ANSWER = 3;

const [name = "", what = "{}", module] = process.argv.slice(2);

// SAFETY: read.ts passes the read's options as JSON, and only the fields here are taken, each
// held to its type below or by the reader.
const asked = JSON.parse(what) as ReadOptions;

// The reader holds `only` and `blocks` to their rules, and refuses one that breaks them with a `ReadError`.
const options: ReadOptions = {
  geometry: asked.geometry === true,
  ...(asked.only !== undefined && { only: asked.only }),
  ...(asked.blocks !== undefined && { blocks: asked.blocks }),
  ...(asked.fieldText === true && { fieldText: true }),
  ...(asked.olePictures === true && { olePictures: true }),
  ...(asked.oleObjects === true && { oleObjects: true }),
};

const message = (cause: unknown): string =>
  (cause instanceof Error ? cause.message : String(cause)).slice(0, 2_000);

/** How many causes of a failed load's error are followed, after the error itself. */
const CAUSES = 8;

/**
 * Node's denial of a file read as the reader loads, in the command's words, from the error or
 * one of the `CAUSES` causes after it: `ERR_ACCESS_DENIED` for `FileSystemRead`. Any other error,
 * a denied write, process or worker among them, keeps its own message, and so does one whose
 * fields throw when they are read.
 */
function deniedRead(cause: unknown): string | undefined {
  try {
    return denialIn(cause);
  } catch {
    return undefined;
  }
}

/** The denial in the error or the `CAUSES` causes after it, as `deniedRead` says it. */
function denialIn(cause: unknown): string | undefined {
  let at = cause;

  for (let depth = 0; depth <= CAUSES && isObject(at); depth++) {
    const denial =
      "code" in at &&
      at.code === "ERR_ACCESS_DENIED" &&
      "permission" in at &&
      at.permission === "FileSystemRead";

    if (denial) {
      const path = "resource" in at && isString(at.resource) ? at.resource : "";
      const what = path === "" ? "a file" : path;

      // A link on the way to tsdraft that leads outside the two folders, which a direct one avoids.
      const advice = /(^|[\\/])node_modules[\\/]tsdraft([\\/]|$)/.test(path)
        ? ". Link the reader's tsdraft directly to the running tsdraft's folder"
        : "";

      return `it was denied reading ${what}, which is outside its own folder and the running tsdraft's${advice}`;
    }

    at = "cause" in at ? at.cause : undefined;
  }

  return undefined;
}

function answer(value: ReadAnswer): never {
  let text: string;

  try {
    text = JSON.stringify(value);
  } catch (error) {
    text = JSON.stringify({ malformed: `it is not JSON: ${message(error)}` });
  }

  const bytes = Buffer.from(text);

  for (let at = 0; at < bytes.length;) at += writeSync(ANSWER, bytes, at);
  process.exit(0);
}

// The command ends this process when it is done with it. Should the command itself be ended,
// this one ends too, or at its CPU limit when a reader holds the thread.
const parent = process.ppid;

setInterval(() => process.ppid !== parent && process.exit(1), 1_000).unref();

/**
 * What a reader's module exports, as the reader's package says. The export is checked to be a
 * function, and `checkDrawingRead` checks each answer.
 */
interface ReaderModule {
  readonly readDrawingFile: ReadDrawingFile;
}

let read: ReadDrawingFile;

try {
  if (module) {
    const reader: ReaderModule = await import(pathToFileURL(module).href);
    read = reader.readDrawingFile;
  } else {
    const reader = await import("./read-built-in.ts");
    read = reader.readDrawingFile;
  }

  if (!isFunction(read)) throw new Error(`${module} exports no readDrawingFile`);
} catch (error) {
  answer({ error: deniedRead(error) ?? message(error), loading: true });
}

try {
  answer({ read: await read(standardInput(), name, options) });
} catch (error) {
  answer({ error: message(error), loading: false });
}
