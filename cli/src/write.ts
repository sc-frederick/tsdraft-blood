// `tsdraft write`: an edited copy of each file the job's edit files name, each made in a process
// of its own, `write-child.ts`, under limits like a read's, which runs the first four checks. A copy
// is written to a temporary file in the folder it goes to. The fifth check then draws the job's
// sheets with every copy that passed in place, `sheets.ts`, and a copy is renamed into place once
// it has passed all five. It never writes the source's own path, but with `--in-place`: then the
// copy is made beside the source, and once every file of the job has passed, the lock and the
// SHA-256 are checked again, the source becomes `<name>.bak` and the copy takes its place.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { EditCheck, EditDiagnostic, EditSheet } from "tsdraft";
import { isJsonObject, isString, TIMER_MAX, type Json } from "./guards.ts";
import { holdPlotter, plot, startPlotter } from "./pdf.ts";
import { projectFaces } from "./fonts.ts";
import { RendererCrashed } from "./png-errors.ts";
import { pngUnavailable, startRenderer, toPNG } from "./png.ts";
import { builtInEditor, editorFor, noReader, ReaderRefusal, type Readers } from "./readers.ts";
import { locks } from "./locks.ts";
import { drawSheets, sheetStem } from "./sheets.ts";
import {
  WorkbookReviews,
  workbookCrop,
  type WorkbookPicture,
  type WorkbookReview,
} from "./workbooks.ts";
import { XREF_JOB, XREF_NOT_DRAWN } from "./xref-file.ts";
import type { GoMessage, WriteMessage } from "./write-child.ts";
import { writeWhole } from "./write-whole.ts";

const childPath = realpathSync.native(
  fileURLToPath(
    new URL(
      import.meta.url.endsWith(".ts") ? "./write-child.ts" : "./write-child.js",
      import.meta.url,
    ),
  ),
);

const MB = 1024 * 1024;

/** What `writeEdits` is given: where the readers come from, and where and how it writes. */
export interface WriteOptions {
  readonly readers: Readers;
  /** The package `--reader` names, from `cwd`, for the reads of the changed sheets. */
  readonly reader?: string | undefined;
  readonly cwd?: string | undefined;
  readonly out?: string | undefined;
  readonly root?: string | undefined;
  /** Writes each copy into its source's own place, keeping the source as `<name>.bak`. */
  readonly inPlace?: boolean | undefined;
  /**
   * For a job of one edit, the path its copy goes to in place of its path under `out`: render's
   * `--dxf`. The record of its own folder decides whether a file there may be replaced, and lists
   * the copy, so a write and a render each replace the other's copy. The pictures of the changed
   * sheets still go to `out`.
   */
  readonly to?: string | undefined;
  /**
   * The source, by its absolute path, and the SHA-256 the edit must name, as the render that asked
   * for the write built it. An edit file that names another when it is loaded again is refused.
   */
  readonly expect?:
    | {
        readonly source: string;
        readonly sha256: string;
        /** The sheets the render's build named, which no copy may replace either. */
        readonly sheets: readonly string[];
        /**
         * The file the build read for the source, by its real path and its device and inode: the
         * source must still be it, and no copy may replace it.
         */
        readonly found: { readonly real: string; readonly file: string };
        /** The `editHash` of the edit the build previewed, which the edit written must have. */
        readonly plan: string;
      }
    | undefined;
  /** Ends the edits' processes, and renames no copy into place, once it is aborted. */
  readonly signal?: AbortSignal | undefined;
  limits?: WriteLimits;
}

/** The limits of one edit's process. Each has its default. */
export interface WriteLimits {
  /** The heap of the process, in MB, as `--max-old-space-size`: 4096. */
  readonly maxMemoryMb?: number;
  /** How long one edit may take, from its start to its answer, in milliseconds: 300 seconds. */
  readonly timeoutMs?: number;
  /** The largest file written, in bytes: 1 GB. */
  readonly maxFileBytes?: number;
}

/** What became of one edit file. */
export interface WriteResult {
  readonly edit: string;
  /** The file the edit names, when the edit file said. */
  readonly source?: string;
  /** Where the edited copy goes: the source's own path, with `--in-place`. */
  readonly copy?: string;
  /** With `--in-place`, where the source was kept once its copy took its place. */
  readonly backup?: string;
  readonly written: boolean;
  readonly warnings: readonly string[];
  readonly checks?: readonly EditCheck[];
  /** Workbook frames on the edit's sheets, including those still awaiting an answer. */
  readonly workbooks?: readonly WorkbookReview[];
  /** Why no copy was written: a refusal, a failed check, or an error. */
  readonly reason?: string;
  /** The check of the source that refused it, when one did: see `RefusedBy`. */
  readonly refusedBy?: RefusedBy;
  /**
   * What `lintEdit` gives for the edit, errors first, each with the call of its statement: its
   * warnings for a copy it made, and its errors and warnings when its errors are the reason. An
   * edit that gives an xref a new path also has `write`'s own `edit-xref`: an error where its job
   * makes other edits too, or else the warning that no picture is drawn of it.
   */
  readonly diagnostics?: readonly EditDiagnostic[];
  readonly ms: number;
}

/**
 * The check of the source that refused a write: `lock`, a lock beside it, which refuses only a
 * write in place; `sha256`, a source that changed after the edit was planned; `path`, a source
 * that cannot be written in place; `job`, another file of the job that was not written, as a write
 * in place writes every file of its job or none.
 */
export type RefusedBy = "lock" | "sha256" | "path" | "job";

export interface WriteJob {
  readonly root: string;
  /** Where the pictures of the changed sheets go, and the copies but with `--in-place`. */
  readonly out: string;
  readonly inPlace?: true;
  readonly files: readonly WriteResult[];
}

/** The most bytes a message of JSON may hold: the checks and their problems, never a file. */
const MOST_MESSAGE = 64 * MB;

/** One edit's process, talked to in messages. */
class EditProcess {
  readonly child: ChildProcess;
  readonly #messages: { message: WriteMessage; bytes?: Uint8Array }[] = [];
  #waiting: (() => void) | undefined;
  /** What has come of the message being read: its length, then its JSON. */
  #head: Buffer[] = [];
  #headLength = 0;
  /** The length of the message being read, once its 4 bytes have come. */
  #length = -1;
  /** The written file that follows a `done` message, filled as it arrives. */
  #file: { message: WriteMessage; bytes: Uint8Array; filled: number } | undefined;
  ended: string | undefined;
  #stderr = "";
  readonly #limits: Required<WriteLimits>;
  /** When it started: its time limit runs from here to its answer. */
  readonly #started = Date.now();

  constructor(edit: string, limits: Required<WriteLimits>) {
    this.#limits = limits;
    const seconds = Math.ceil(limits.timeoutMs / 1000) + 30;
    const node = [`--max-old-space-size=${limits.maxMemoryMb}`, childPath, edit];
    const command = hasPrlimit() ? "prlimit" : process.execPath;

    const args = hasPrlimit()
      ? ["--core=1:1", `--cpu=${seconds}:${seconds + 5}`, "--", process.execPath, ...node]
      : node;

    const env = { ...process.env };
    delete env["NODE_OPTIONS"];
    this.child = spawn(command, args, { stdio: ["pipe", "ignore", "pipe", "pipe"], env });
    // SAFETY: the fourth of `stdio` is a pipe, which the parent reads.
    const answers = this.child.stdio[3] as Readable;
    answers.on("data", (chunk: Buffer) => this.#take(chunk));
    answers.on("error", () => {});
    this.child.stderr!.setEncoding("utf8");
    this.child.stderr!.on(
      "data",
      (text: string) => (this.#stderr = (this.#stderr + text).slice(-4_000)),
    );
    this.child.stdin!.on("error", () => {});
    this.child.once("error", (error) => this.#end(`could not start: ${error.message}`));
    this.child.once("close", (code, signal) => {
      const last = this.#stderr.trim().split("\n").at(-1)?.slice(0, 300);
      this.#end(
        /heap out of memory/.test(this.#stderr)
          ? `ran out of memory, over its heap of ${limits.maxMemoryMb} MB`
          : signal === "SIGXCPU"
            ? "used its limit of CPU time"
            : `ended ${signal ? `with ${signal}` : `with exit code ${code}`}${last ? `: ${last}` : ""}`,
      );
    });
  }

  #stop(why: string): void {
    this.ended ??= why;
    this.child.kill("SIGKILL");
    // A process that is ended is done with, whatever still holds its pipes.
    this.#waiting?.();
  }

  /** Reads a chunk of the answers: each byte is copied once, into a message or into the file. */
  #take(chunk: Buffer): void {
    let at = 0;

    while (at < chunk.length && this.ended === undefined) {
      const file = this.#file;

      if (file) {
        const n = Math.min(chunk.length - at, file.bytes.length - file.filled);
        file.bytes.set(chunk.subarray(at, at + n), file.filled);
        file.filled += n;
        at += n;

        if (file.filled === file.bytes.length) {
          this.#file = undefined;
          this.#push({ message: file.message, bytes: file.bytes });
        }

        continue;
      }

      // A message: its length in 4 bytes, then its JSON.
      const want = this.#length < 0 ? 4 : 4 + this.#length;
      const n = Math.min(chunk.length - at, want - this.#headLength);
      this.#head.push(chunk.subarray(at, at + n));
      this.#headLength += n;
      at += n;

      if (this.#length < 0 && this.#headLength === 4) {
        this.#length = Buffer.concat(this.#head, 4).readUInt32BE(0);

        if (this.#length > MOST_MESSAGE) {
          this.#stop("sent a message past its limit");

          return;
        }
      }

      if (this.#length < 0 || this.#headLength < 4 + this.#length) continue;
      const whole = Buffer.concat(this.#head, this.#headLength);
      this.#head = [];
      this.#headLength = 0;
      this.#length = -1;
      let message: WriteMessage;

      try {
        // SAFETY: the process is the command's own write-child.ts, which sends only a WriteMessage.
        message = JSON.parse(whole.subarray(4).toString("utf8")) as WriteMessage;
      } catch {
        this.#stop("gave an answer that is not JSON");

        return;
      }

      if (message.kind !== "done") {
        this.#push({ message });
        continue;
      }

      if (
        !(
          Number.isInteger(message.bytes) &&
          message.bytes >= 0 &&
          message.bytes <= this.#limits.maxFileBytes
        )
      ) {
        this.#stop(`wrote a file over the limit of ${this.#limits.maxFileBytes / MB} MB`);

        return;
      }

      this.#file = { message, bytes: new Uint8Array(message.bytes), filled: 0 };

      if (message.bytes === 0) {
        this.#file = undefined;
        this.#push({ message, bytes: new Uint8Array(0) });
      }
    }
  }

  #push(item: { message: WriteMessage; bytes?: Uint8Array }): void {
    this.#messages.push(item);
    this.#waiting?.();
  }

  #end(why: string): void {
    this.ended ??= why;
    this.#waiting?.();
  }

  /** The next message, or undefined once the process has ended without one or its time ran out. */
  async next(): Promise<{ message: WriteMessage; bytes?: Uint8Array } | undefined> {
    const ms = this.#limits.timeoutMs;

    const timer = setTimeout(
      () => this.#stop(`took longer than ${ms / 1000} s, and was ended`),
      Math.max(0, this.#started + ms - Date.now()),
    );

    try {
      while (this.#messages.length === 0 && this.ended === undefined)
        await new Promise<void>((go) => (this.#waiting = go));
    } finally {
      clearTimeout(timer);
      this.#waiting = undefined;
    }

    return this.#messages.shift();
  }

  /**
   * Says go, with the module of the editor of the source's format and the readers, which read the
   * source's xrefs for an edit that takes them, or stop.
   */
  say(line: "stop" | Omit<GoMessage, "deadline">): void {
    const go =
      line === "stop" ? undefined : { ...line, deadline: this.#started + this.#limits.timeoutMs };

    this.child.stdin!.end(line === "stop" ? "stop\n" : `go ${JSON.stringify(go)}\n`);
  }

  /** Ends the process and waits until it has. */
  async close(): Promise<void> {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    // Its exit, not its pipes' close, which a process it started may hold open.
    const exited = new Promise<void>((done) => this.child.once("exit", () => done()));
    this.child.kill("SIGKILL");
    await exited;
  }
}

let prlimit: boolean | undefined;

const hasPrlimit = (): boolean =>
  (prlimit ??= spawnSync("prlimit", ["--core=1:1", "true"], { stdio: "ignore" }).status === 0);

const inside = (path: string, folder: string): boolean => {
  const rest = relative(folder, path);

  return rest === "" || (rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest));
};

/** The deepest folder that holds every path. */
function commonFolder(paths: readonly string[]): string {
  let folder = dirname(paths[0]!);

  while (!paths.every((path) => inside(path, folder)) && dirname(folder) !== folder)
    folder = dirname(folder);

  return folder;
}

/** The files of a job no copy may replace: by real path, and by device and inode. */
export interface Kept {
  readonly reals: Map<string, string>;
  readonly files: Map<string, string>;
}

/** A file a source was read as: its real path, and its device and inode as `dev:ino`. */
interface Found {
  readonly real: string;
  readonly file: string;
}

/** Keeps the file `source` was read as, by a build or by its edit's process, from every copy. */
const keepFound = (kept: Kept, source: string, found: Found): void => {
  kept.reals.set(found.real, source);
  kept.files.set(found.file, source);
};

/** The files of the job, each resolved once, and the source's file as a build found it. */
export function keptFiles(
  paths: readonly string[],
  built?: { readonly source: string; readonly found: Found },
): Kept {
  const kept: Kept = { reals: new Map(), files: new Map() };

  for (const path of new Set(paths)) {
    try {
      const real = realpathSync.native(path);
      kept.reals.set(real, path);
      const { dev, ino } = statSync(real, { bigint: true });
      kept.files.set(`${dev}:${ino}`, path);
    } catch {
      // A file that is not there cannot be replaced.
    }
  }

  if (built !== undefined) keepFound(kept, built.source, built.found);

  return kept;
}

/**
 * The file of the job that writing `copy` would reach, or undefined: a source or a sheet itself,
 * by its real path, through a link to its folder, or as the same file under another name, as a
 * folder in another case on a file system that ignores case.
 */
export function reaches(copy: string, kept: Kept): string | undefined {
  const target = join(realpathSync.native(dirname(copy)), basename(copy));
  const byPath = kept.reals.get(target);

  if (byPath !== undefined) return byPath;

  try {
    const { dev, ino } = statSync(target, { bigint: true });

    return kept.files.get(`${dev}:${ino}`);
  } catch {
    return undefined;
  }
}

/** A refusal of a write in place, and the check that made it. */
interface Refusal {
  readonly refusedBy: RefusedBy;
  readonly reason: string;
}

const sha256Of = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** Where a write in place keeps the source, as the leading CAD app keeps its last copy. */
const backupOf = (source: string): string =>
  join(dirname(source), `${basename(source, extname(source))}.bak`);

/**
 * Why `source` may not be written in place, or undefined: a lock beside it, or a path that a
 * rename into it would not write as the firm's file. Asked before the edit and again before the
 * rename.
 */
function notInPlace(source: string, kept: Kept): Refusal | undefined {
  const path = (reason: string): Refusal => ({ refusedBy: "path", reason });
  const lock = locks(source);

  if (lock.length > 0)
    return {
      refusedBy: "lock",
      reason: `${lock.join(" and ")} beside ${source} says a CAD program has it open, and a write into the firm's file never replaces a file that is open`,
    };

  let held;

  try {
    held = lstatSync(source);
  } catch (error) {
    return path(
      `${source} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (held.isSymbolicLink())
    return path(
      `${source} is a link, which a write into the firm's file would replace with a file, and leave the file it leads to as it was`,
    );

  if (!held.isFile()) return path(`${source} is no file`);

  if (held.nlink > 1)
    return path(
      `${source} is one of ${held.nlink} names of its file, and a write into it would leave the others with the file as it was`,
    );

  try {
    accessSync(source, constants.W_OK);
  } catch {
    return path(`${source} is read-only, and a write into the firm's file never replaces one`);
  }

  try {
    accessSync(dirname(source), constants.W_OK);
  } catch {
    return path(`${dirname(source)}, the folder of ${source}, cannot be written`);
  }

  const backup = backupOf(source);

  try {
    if (!lstatSync(backup).isFile())
      return path(`${backup} is there and is no file, which the write would replace`);
  } catch {
    return undefined;
  }

  const reached = reaches(backup, kept);

  if (reached !== undefined)
    return path(`${backup} is ${reached}, a file of the job, which a write never replaces`);

  return undefined;
}

/** Why `source` is not the file the edit was planned on, or undefined. */
function changedSince(source: string, sha256: string): Refusal | undefined {
  let hash: string;

  try {
    hash = sha256Of(readFileSync(source));
  } catch (error) {
    return {
      refusedBy: "path",
      reason: `${source} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  return hash === sha256
    ? undefined
    : {
        refusedBy: "sha256",
        reason: `${source} has the SHA-256 ${hash}, not the ${sha256} the edit was planned on: it changed after the edit was planned`,
      };
}

/**
 * Why `source` is a file another edit of the job writes in place, by another path to it, or keeps
 * its `.bak` where another's goes, as `PLAN.dwg` and `PLAN.dxf` would; or undefined, and both are
 * claimed for it.
 */
function sameFile(
  source: string,
  claimed: Map<string, string>,
  backups: Map<string, string>,
): Refusal | undefined {
  let file: string;

  try {
    const { dev, ino } = statSync(source, { bigint: true });
    file = `${dev}:${ino}`;
  } catch (error) {
    return {
      refusedBy: "path",
      reason: `${source} cannot be read: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const backup = nameKey(backupOf(source));
  const other = claimed.get(file) ?? backups.get(backup);

  if (other !== undefined)
    return {
      refusedBy: "path",
      reason: `${source} is ${claimed.has(file) ? "the file" : "kept as the .bak"} of ${other} too, which the job writes in place`,
    };
  claimed.set(file, source);
  backups.set(backup, source);

  return undefined;
}

/** Whether the temporary copy still holds the bytes the checks passed. */
function copyHolds(temporary: string, sha256: string): boolean {
  try {
    return sha256Of(readFileSync(temporary)) === sha256;
  } catch {
    return false;
  }
}

/** A key of a file's name in its folder, the same in any case, as a folder may ignore case. */
function nameKey(path: string): string {
  let folder = dirname(path);

  try {
    folder = realpathSync.native(folder);
  } catch {
    // A folder not there is named as given.
  }

  return join(folder, basename(path)).toLowerCase();
}

/**
 * The record a write keeps in its out folder of each copy it wrote, by its path from the folder,
 * and the SHA-256 it wrote. A write replaces a copy only when the record names the bytes it holds
 * and, when recorded, the same source.
 */
const RECORD = ".tsdraft-write.json";

/** The most copies the record lists, past which it is read as no record. */
const MOST_RECORDED = 1_000_000;

/**
 * The copies and pictures a write made. A copy's source and a picture's sheet are recorded
 * relative to the out folder. In memory, sheets are absolute. Older records may list copies by
 * SHA-256 alone and sheets by absolute path.
 */
interface Recorded {
  readonly copies: Map<string, string | Copy>;
  readonly pictures: Map<string, Picture>;
}

interface Copy {
  readonly sha256: string;
  readonly source: string;
}

interface Picture {
  readonly sha256: string;
  readonly sheet: string;
  readonly legacy?: true;
}

const isSha = (value: Json | undefined): value is string =>
  isString(value) && /^[0-9a-f]{64}$/.test(value);

const recordedCopy = (value: Json): Copy | undefined => {
  if (
    !isJsonObject(value) ||
    !Object.keys(value).every((key) => key === "sha256" || key === "source")
  )
    return undefined;
  const { sha256, source } = value;

  return isSha(sha256) && isString(source) ? { sha256, source } : undefined;
};

function readRecordValue(path: string): Json {
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0),
  );

  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${path} is not a regular file`);

    return JSON.parse(readFileSync(fd, "utf8"));
  } finally {
    closeSync(fd);
  }
}

export function readRecord(out: string): Recorded {
  const record: Recorded = { copies: new Map(), pictures: new Map() };

  try {
    if (!lstatSync(join(out, RECORD)).isFile()) return record;
    const value: Json = readRecordValue(join(out, RECORD));
    let n = 0;

    const copies = isJsonObject(value) ? value["copies"] : undefined;
    const pictures = isJsonObject(value) ? value["pictures"] : undefined;

    // A path that leads out of the folder is no file of the write's, whatever the record says.
    const within = (path: string) => !isAbsolute(path) && inside(resolve(out, path), out);

    for (const [path, copy] of Object.entries(isJsonObject(copies) ? copies : {})) {
      if (++n > MOST_RECORDED) return { copies: new Map(), pictures: new Map() };

      if (!within(path)) continue;

      const decoded = isSha(copy) ? copy : recordedCopy(copy);

      if (decoded !== undefined) record.copies.set(path, decoded);
    }

    for (const [path, picture] of Object.entries(isJsonObject(pictures) ? pictures : {})) {
      if (++n > MOST_RECORDED) return { copies: new Map(), pictures: new Map() };

      if (
        !within(path) ||
        !isJsonObject(picture) ||
        !Object.keys(picture).every((key) => key === "sha256" || key === "sheet")
      )
        continue;

      const { sha256: sha, sheet } = picture;

      if (isSha(sha) && isString(sheet)) {
        record.pictures.set(path, {
          sha256: sha,
          sheet: resolve(realOf(out), sheet),
          ...(isAbsolute(sheet) && { legacy: true }),
        });
      }
    }
  } catch {
    // No record, or one that does not read: no file there is the write's to replace.
  }

  return record;
}

/**
 * Writes the record again, through a temporary file renamed into place: the record on the disk now,
 * with the entries of `keys` as `record` holds them, so that another job's entries written since
 * stay. `record` then holds what was written.
 */
function writeRecord(
  out: string,
  record: Recorded,
  keys: { readonly copies?: Iterable<string>; readonly pictures?: Iterable<string> },
): void {
  const merged = readRecord(out);

  const take = <T>(from: Map<string, T>, into: Map<string, T>, keys: Iterable<string>): void => {
    for (const key of keys) {
      const value = from.get(key);

      if (value === undefined) into.delete(key);
      else into.set(key, value);
    }
  };

  take(record.copies, merged.copies, keys.copies ?? []);
  take(record.pictures, merged.pictures, keys.pictures ?? []);

  const text = JSON.stringify(
    {
      copies: Object.fromEntries(merged.copies),
      ...(merged.pictures.size > 0 && {
        pictures: Object.fromEntries(
          [...merged.pictures].map(([path, p]): [string, Picture] => [
            path,
            { sha256: p.sha256, sheet: p.legacy ? p.sheet : relative(realOf(out), p.sheet) },
          ]),
        ),
      }),
    },
    null,
    1,
  );

  mkdirSync(out, { recursive: true });
  // A link made at the record's path since the copy's guard is no record, and stays.
  const why = notRecord(out, false);

  if (why !== undefined) throw new Error(why);
  writeWhole(join(out, RECORD), `${text}\n`);

  record.copies.clear();
  take(merged.copies, record.copies, merged.copies.keys());
  record.pictures.clear();
  take(merged.pictures, record.pictures, merged.pictures.keys());
}

const isErrno = (error: unknown): error is NodeJS.ErrnoException =>
  error instanceof Error && "code" in error;

/**
 * Why the file at the record's path in `folder` is not a record a write may replace, or undefined
 * when there is none or it is one: a regular file, and with `contents`, an object of `copies`
 * and, where it has them, of `pictures`.
 */
function notRecord(folder: string, contents: boolean): string | undefined {
  const path = join(folder, RECORD);
  const no = `${path} is there and is no record of a write, which a write never replaces`;
  let value: Json;

  try {
    if (!lstatSync(path).isFile()) return no;

    if (!contents) return undefined;
    value = readRecordValue(path);
  } catch (error) {
    if (isErrno(error) && error.code === "ENOENT") return undefined;

    return no;
  }

  const copies = isJsonObject(value) ? value["copies"] : undefined;
  const pictures = isJsonObject(value) ? value["pictures"] : undefined;

  const record =
    isJsonObject(value) &&
    isJsonObject(copies) &&
    Object.values(copies).every((copy) => isSha(copy) || recordedCopy(copy) !== undefined) &&
    (pictures === undefined ||
      (isJsonObject(pictures) &&
        Object.values(pictures).every(
          (p) =>
            isJsonObject(p) &&
            isSha(p["sha256"]) &&
            isString(p["sheet"]) &&
            Object.keys(p).every((key) => key === "sha256" || key === "sheet"),
        ))) &&
    Object.keys(value).every((key) => key === "copies" || key === "pictures");

  return record ? undefined : no;
}

/** Why the file at a copy's path is not the write's to replace, or undefined when it is. */
function notOurs(
  copy: string,
  out: string,
  record: ReadonlyMap<string, string | Copy>,
  source?: string,
): string | undefined {
  let held: Uint8Array;

  try {
    const found = lstatSync(copy);

    if (found.isSymbolicLink()) return `${copy} is a link, which a write never replaces`;

    if (!found.isFile()) return `${copy} is there and is no file`;
    held = readFileSync(copy);
  } catch (error) {
    // Only a path with no file is free: a file that cannot be read cannot be told for the write's.
    if (isErrno(error) && error.code === "ENOENT") return undefined;

    return `${copy} cannot be read to tell whether a write made it: ${error instanceof Error ? error.message : String(error)}`;
  }

  const written = record.get(relative(out, copy));

  if (written === undefined)
    return `${copy} is a file a write did not make, which a write never replaces`;

  if (!isString(written) && written.source !== source)
    return `${copy} is a copy of another source, which a write never replaces`;

  if (
    createHash("sha256").update(held).digest("hex") !==
    (isString(written) ? written : written.sha256)
  )
    return `${copy} changed since a write made it, and a write never replaces a change`;

  return undefined;
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * Runs `cleanup` should the command end before `done` is called: on its exit, and on SIGINT,
 * SIGTERM and SIGHUP, which then take their course unless another listener decides. Gives `done`.
 */
export function onEnd(cleanup: () => void): () => void {
  const onSignal = (signal: NodeJS.Signals): void => {
    done();

    try {
      cleanup();
    } catch {
      // What is left is left: the signal still takes its course.
    }

    if (process.listenerCount(signal) === 0) {
      try {
        process.kill(process.pid, signal);
      } catch {
        // Windows has no SIGHUP to raise again.
        process.exit();
      }
    }
  };

  const done = (): void => {
    process.off("exit", onExit);

    for (const signal of SIGNALS) process.off(signal, onSignal);
  };

  const onExit = (): void => {
    try {
      cleanup();
    } catch {
      // The command ends all the same.
    }
  };

  process.once("exit", onExit);

  for (const signal of SIGNALS) process.on(signal, onSignal);

  return done;
}

/** Whether `path` leads to the file a build found, by its real path and its device and inode. */
function isFound(path: string, found: { readonly real: string; readonly file: string }): boolean {
  try {
    const real = realpathSync.native(path);
    const { dev, ino } = statSync(real, { bigint: true });

    return real === found.real && `${dev}:${ino}` === found.file;
  } catch {
    return false;
  }
}

/** Why a write refuses a source that no longer leads to the file the build read, at `real`. */
const notBuildRead = (source: string, real: string): string =>
  `${source} is not the file the build read, ${real}: it changed since, so build it again`;

/** The real path of a file, or its path as given where it has none. */
const realOf = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
};

/**
 * Whether a write of the one edit file `edit`, with no out folder or root given, would put the copy
 * of `source` on the source itself, as an edit file beside `out/plan.dwg` that edits it would.
 */
export function copyOnSource(edit: string, source: string, sheets: readonly string[]): boolean {
  const root = commonFolder([source, ...sheets]);
  const copy = join(commonFolder([resolve(edit)]), "out", relative(root, source));

  return realOf(copy) === realOf(source);
}

/** How many edit files are loaded at once to find what they name. */
const LOADING_AT_ONCE = 4;

interface Named {
  readonly edit: string;
  readonly source: string;
  readonly fontFiles: readonly string[];
  /** The SHA-256 of the source the edit was planned on. */
  readonly sha256: string;
  readonly sheets: readonly string[];
}

/**
 * Writes the edited copy of each file the edit files name: the source's path from the job's
 * root, under `out`. The root is `root`, or the deepest folder that holds every source of the job
 * and every sheet the edits name. Each edit file is loaded first to find what it names, a few at
 * a time, and then edited in a process of its own, one at a time. Never throws for an edit file:
 * each one's result says why it wrote no copy.
 */
export async function writeEdits(
  edits: readonly string[],
  options: WriteOptions,
): Promise<WriteJob> {
  const limits: Required<WriteLimits> = {
    maxMemoryMb: options.limits?.maxMemoryMb ?? 4096,
    timeoutMs: options.limits?.timeoutMs ?? 300_000,
    maxFileBytes: options.limits?.maxFileBytes ?? 1024 * MB,
  };

  if (options.to !== undefined && (edits.length !== 1 || options.inPlace === true))
    throw new Error("A copy goes to a path of its own only in a job of one edit, not in place");

  if (cancelled(options.signal))
    return {
      root: resolve(options.root ?? process.cwd()),
      out: resolve(options.out ?? join(commonFolder(edits.map((e) => resolve(e))), "out")),
      files: edits.map((edit) => ({
        edit,
        written: false,
        warnings: [],
        reason: CANCELLED,
        ms: 0,
      })),
    };

  const started = Date.now();
  const results: WriteResult[] = [];
  const live = new Set<EditProcess>();
  // The copies that passed the first four checks, each in its temporary file until it passes all.
  const made: Made[] = [];
  // Whether each edit that was built holds `e.xref`: a job of new paths holds no other edit.
  const built = new Map<string, boolean>();
  const noPng = pngUnavailable();

  // The changed sheets are drawn as PNGs, so a machine that cannot make one writes nothing.
  if (noPng !== null)
    return {
      root: resolve(options.root ?? process.cwd()),
      out: resolve(options.out ?? join(commonFolder(edits.map((e) => resolve(e))), "out")),
      files: edits.map((edit) => ({
        edit,
        written: false,
        warnings: [],
        reason: `${noPng}. The check of the changed sheets draws each as a PNG, so nothing is written`,
        ms: 0,
      })),
    };

  const endAll = (): void => {
    for (const p of live) p.child.kill("SIGKILL");
  };

  // The temporary copies on the disk now, removed whatever ends the command.
  const temporaries = new Set<string>();

  const done = onEnd(() => {
    endAll();

    for (const temporary of temporaries) {
      try {
        rmSync(temporary, { force: true });
      } catch {
        // Left where it is: the end goes on.
      }
    }
  });

  options.signal?.addEventListener("abort", endAll, { once: true });

  const run = async <T>(edit: string, use: (p: EditProcess) => Promise<T>): Promise<T> => {
    const p = new EditProcess(edit, limits);
    live.add(p);

    try {
      return await use(p);
    } finally {
      await p.close();
      live.delete(p);
    }
  };

  try {
    // What each edit file names, a few at a time.
    const named: Named[] = [];
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(LOADING_AT_ONCE, edits.length) }, async () => {
        while (next < edits.length) {
          const edit = edits[next++]!;
          await run(edit, async (p) => {
            const first = await p.next();
            p.say("stop");

            if (first?.message.kind === "source")
              named.push({
                edit,
                source: first.message.source,
                fontFiles: first.message.fontFiles,
                sha256: first.message.sha256,
                sheets: first.message.sheets,
              });
            else
              results.push({
                edit,
                written: false,
                warnings: [],
                reason:
                  first?.message.kind === "error"
                    ? first.message.error
                    : `The edit's process ${p.ended ?? "said nothing"}`,
                ms: Date.now() - started,
              });
          });
        }
      }),
    );
    const order = new Map(edits.map((e, i) => [e, i]));
    named.sort((a, b) => order.get(a.edit)! - order.get(b.edit)!);

    const root =
      options.root !== undefined
        ? resolve(options.root)
        : named.length > 0
          ? commonFolder(named.flatMap((p) => [p.source, ...p.sheets]))
          : process.cwd();

    // All five checks must see the same fonts as the edits, even when the source
    // drawings and output files live outside the project.
    const folder = commonFolder(edits.map((e) => resolve(e)));
    const fontRoot = options.readers.project ?? folder;
    const fontFiles = [...new Set(named.flatMap((item) => item.fontFiles))];
    const out = resolve(options.out ?? join(folder, "out"));
    const seen = new Map<string, string>();

    // Every source and sheet of the job, which no copy may replace.
    const kept = keptFiles(
      [
        ...named.flatMap((n) => [n.source, ...n.sheets]),
        ...(options.expect === undefined ? [] : [options.expect.source, ...options.expect.sheets]),
      ],
      options.expect,
    );

    const record = readRecord(out);
    // Where the copies' record is: a copy at a path of its own is listed in its own folder's.
    const copiesAt = options.to === undefined ? out : dirname(resolve(options.to));
    const copies = options.to === undefined ? record : readRecord(copiesAt);
    const inPlace = options.inPlace === true;
    // With `--in-place`, each source's file and the name of its `.bak`, so no two edits reach one.
    const claimed = new Map<string, string>();
    const backups = new Map<string, string>();

    for (const { edit, source, sha256, sheets, fontFiles: requested } of named) {
      const result = (fields: Omit<WriteResult, "edit" | "source" | "ms">): void => {
        results.push({ edit, source, ...fields, ms: Date.now() - started });
      };

      const refused = (reason: string, copy?: string): void =>
        result({ ...(copy !== undefined && { copy }), written: false, warnings: [], reason });

      const rest = relative(root, source);

      if (!inPlace && (!inside(source, root) || rest === "")) {
        refused(`${source} is not inside the root ${root}`);
        continue;
      }

      const copy = inPlace ? source : (options.to ?? join(out, rest));

      if (seen.has(source)) {
        refused(`${seen.get(source)} edits the same file: one job makes one edit of a file`, copy);
        continue;
      }

      seen.set(source, edit);

      if (
        options.expect !== undefined &&
        (realOf(source) !== realOf(options.expect.source) ||
          sha256 !== options.expect.sha256.toLowerCase())
      ) {
        refused(
          `The edit file names ${source} with the SHA-256 ${sha256} now, not ${options.expect.source} with ${options.expect.sha256} as when it was built: it changed since, so build it again`,
          copy,
        );
        continue;
      }

      if (options.expect !== undefined && !isFound(source, options.expect.found)) {
        refused(notBuildRead(source, options.expect.found.real), copy);
        continue;
      }

      if (inPlace) {
        const refusal = notInPlace(source, kept) ?? sameFile(source, claimed, backups);

        if (refusal !== undefined) {
          result({ copy, written: false, warnings: [], ...refusal });
          continue;
        }
      }

      const extension = extname(source).toLowerCase();
      let editor: string | undefined;

      if (extension !== ".dxf") {
        let builtIn: boolean;

        try {
          editor = editorFor(options.readers, extension)?.editors?.[extension];
          builtIn = editor === undefined && builtInEditor(options.readers, extension);
        } catch (error) {
          if (!(error instanceof ReaderRefusal)) throw error;
          refused(error.message, copy);
          continue;
        }

        if (editor === undefined && !builtIn) {
          refused(noReader(options.readers, extension, "edits"), copy);
          continue;
        }
      }

      await run(edit, async (p) => {
        const first = await p.next();

        const same =
          first?.message.kind === "source" &&
          first.message.source === source &&
          first.message.sha256 === sha256 &&
          first.message.fontFiles.length === requested.length &&
          first.message.fontFiles.every((path, i) => path === requested[i]) &&
          first.message.sheets.length === sheets.length &&
          first.message.sheets.every((sheet, i) => sheet === sheets[i]);

        if (!same) {
          p.say("stop");
          refused(
            first?.message.kind === "source"
              ? "The edit file named other files the second time it was loaded than the first, or another SHA-256"
              : `The edit's process ${p.ended ?? "said nothing"}`,
            copy,
          );

          return;
        }

        p.say({
          ...(editor !== undefined && { editor }),
          readers: options.readers,
          fontRoot,
          fontFiles,
          timeoutMs: limits.timeoutMs,
          maxMemoryMb: limits.maxMemoryMb,
          maxFileBytes: limits.maxFileBytes,
        });
        const answer = await p.next();

        if (!answer || answer.message.kind === "source") {
          refused(`The edit's process ${p.ended ?? "gave no answer"}`, copy);

          return;
        }

        const m = answer.message;

        if (m.xref !== undefined) built.set(edit, m.xref);

        // The file the process read, which a link pointed elsewhere since the first load may make
        // another than the source's: no copy replaces it either.
        if (m.kind !== "error" && m.found !== undefined) keepFound(kept, source, m.found);

        if (
          options.expect !== undefined &&
          m.kind !== "error" &&
          m.found !== undefined &&
          (m.found.real !== options.expect.found.real || m.found.file !== options.expect.found.file)
        )
          return refused(notBuildRead(source, options.expect.found.real), copy);

        if (
          options.expect !== undefined &&
          m.kind !== "error" &&
          m.plan !== undefined &&
          m.plan !== options.expect.plan
        )
          return refused(
            "The edit file gives another edit now than the one its build previewed: it changed since, so build it again. An edit that is not the same on each run, as one that reads the time or a random number, is refused each time: make it the same on each run",
            copy,
          );

        if (m.kind === "error") return refused(m.error, copy);

        if (m.kind === "refused")
          return result({
            copy,
            written: false,
            warnings: m.warnings,
            reason: m.reason,
            ...(m.refusedBy && { refusedBy: m.refusedBy }),
            ...(m.diagnostics && { diagnostics: m.diagnostics }),
          });
        const failed = m.checks.filter((c) => !c.passed);

        if (failed.length > 0)
          return result({
            copy,
            written: false,
            warnings: m.warnings,
            ...(m.diagnostics && { diagnostics: m.diagnostics }),
            checks: [...m.checks, NOT_RUN],
            reason: `The written file failed the check ${failed.map((c) => c.check).join(", ")}`,
          });
        // The copy goes to a temporary file in its folder, is read back as it lies on the disk,
        // and is renamed into place once it has passed the changed sheets too, if those are the
        // bytes the checks passed, and the place is not the source's by any path. It keeps the
        // source's extension, so the sheets' reads find its reader. In place, the folder is the
        // source's, so the rename never leaves its file system.
        const temporary = join(dirname(copy), `.${randomUUID()}.tsdraft-write${extname(source)}`);

        const guard = (): void => {
          if (inPlace) {
            // The job's pictures are recorded beside them, with --in-place too.
            const why = notRecord(copiesAt, false);

            if (why !== undefined) throw new Error(why);

            return;
          }

          const reached = reaches(copy, kept);

          if (reached !== undefined)
            throw new Error(
              reached === source
                ? `${copy} is the source itself, which a write never replaces: give ${options.to === undefined ? "--out <another folder>" : "--dxf <another path>"}`
                : `${copy} is ${reached}, a file of the job, which a write never replaces`,
            );

          // A link at the record's path is no record. A path of its own may share a folder with a
          // project's files, one of them at the record's, so that record's contents are checked too.
          const why =
            notRecord(copiesAt, options.to !== undefined) ??
            notOurs(copy, copiesAt, copies.copies, relative(realOf(copiesAt), source));

          if (why !== undefined) throw new Error(why);
        };

        try {
          mkdirSync(dirname(copy), { recursive: true });
          guard();
          temporaries.add(temporary);
          writeFileSync(temporary, answer.bytes!);
          const onDisk = createHash("sha256").update(readFileSync(temporary)).digest("hex");

          if (onDisk !== m.sha256)
            throw new Error("the file on the disk is not the one the checks passed");
          made.push({ edit, source, sha256, sheets, copy, temporary, done: m, guard });
        } catch (error) {
          rmSync(temporary, { force: true });
          temporaries.delete(temporary);
          result({
            copy,
            written: false,
            warnings: m.warnings,
            ...(m.diagnostics && { diagnostics: m.diagnostics }),
            checks: [...m.checks, NOT_RUN],
            reason: `The copy could not be written: ${error instanceof Error ? error.message : String(error)}`,
          });
        }
      });
    }

    // Of the edits built, those that give new paths and any other are not written together: the
    // changed sheets draw no picture of a new path, so the others' pictures would not show it.
    if (new Set(built.values()).size > 1) {
      const refusal: EditDiagnostic = { rule: "edit-xref", severity: "error", message: XREF_JOB };

      for (const [i, r] of results.entries())
        if (built.has(r.edit))
          results[i] = { ...r, diagnostics: [refusal, ...(r.diagnostics ?? [])] };

      for (const p of made)
        results.push({
          edit: p.edit,
          source: p.source,
          copy: p.copy,
          written: false,
          warnings: p.done.warnings,
          diagnostics: [refusal, ...(p.done.diagnostics ?? [])],
          checks: p.done.checks,
          reason: XREF_JOB,
          ms: Date.now() - started,
        });
    } else if (made.length > 0) {
      // The changed sheets, drawn with every copy that passed the other checks in place. A copy
      // with a new path is checked in its bytes alone: its check draws nothing, and passes.
      const drawing = made.filter((p) => !p.done.xref);
      const files = [...new Set(drawing.flatMap((p) => [p.source, ...p.sheets]))];

      // An earlier write's pictures of a file with a new path go too: the copy no longer holds them.
      const swept = [
        ...new Set([...files, ...made.flatMap((p) => (p.done.xref ? [p.source] : []))]),
      ];

      const reviews = new WorkbookReviews();

      for (const p of made)
        if (p.done.workbooks) reviews.add(p.edit, [p.source, ...p.sheets], p.done.workbooks);

      // The processes that draw the PNGs and the PDFs start while the sheets are drawn.
      const release = holdPlotter();
      let pictures: Map<string, FilePictures>;

      try {
        if (drawing.length > 0) {
          startRenderer();
          startPlotter();
        }

        pictures = await sheetPictures(
          drawing.length === 0
            ? []
            : await drawSheets({
                files,
                copies: Object.fromEntries(
                  drawing.map((p) => [
                    p.source,
                    { copy: p.temporary, blocks: p.done.blocks, hint: p.done.hint },
                  ]),
                ),
                shows: shownBy(drawing),
                fontRoot,
                fontFiles,
                reader: options.reader,
                cwd: options.cwd ?? process.cwd(),
                timeoutMs: Math.min(limits.timeoutMs * files.length, TIMER_MAX),
              }),
          swept,
          reviews,
          root,
          fontRoot,
          fontFiles,
          out,
          record,
        );
      } finally {
        await release();
      }

      const passed: Checked[] = [];

      for (const p of made) {
        const sheets: EditSheet[] = [];
        const problems: string[] = [];
        const frames: WorkbookPicture[] = [];
        const warnings = [...p.done.warnings];

        for (const file of new Set([p.source, ...p.sheets])) {
          const shown = pictures.get(file);

          if (!shown) continue;
          sheets.push(...shown.sheets);

          for (const frame of shown.workbooks) frames.push(frame);
          warnings.push(...shown.warnings);

          for (const { text, source } of shown.problems)
            if (source === undefined || source === p.source) problems.push(text);
        }

        const workbooks = reviews.forEdit(p.edit, frames, warnings);

        const check: EditCheck = {
          check: "sheets",
          passed: problems.length === 0,
          problems: problems.slice(0, MOST_PROBLEMS),
          ...(sheets.length > 0 && { sheets }),
        };

        const checks = [...p.done.checks, check];

        const diagnostics: readonly EditDiagnostic[] = [
          ...(p.done.diagnostics ?? []),
          ...(p.done.xref
            ? [{ rule: "edit-xref", severity: "warning", message: XREF_NOT_DRAWN } as const]
            : []),
        ];

        const fields = {
          edit: p.edit,
          source: p.source,
          copy: p.copy,
          warnings,
          ...(workbooks.length > 0 && { workbooks }),
          ...(diagnostics.length > 0 && { diagnostics }),
          checks,
        };

        if (inPlace) {
          passed.push({ p, fields, check });
          continue;
        }

        try {
          if (!check.passed) throw new Error("The written file failed the check sheets");

          if (cancelled(options.signal)) throw new Error(CANCELLED);
          p.guard();
          renameSync(p.temporary, p.copy);
          temporaries.delete(p.temporary);
          const key = relative(copiesAt, p.copy);
          const before = copies.copies.get(key);
          copies.copies.set(key, {
            sha256: p.done.sha256,
            source: relative(realOf(copiesAt), p.source),
          });

          try {
            writeRecord(copiesAt, copies, { copies: [key] });
          } catch (error) {
            if (before === undefined) copies.copies.delete(key);
            else copies.copies.set(key, before);

            // A copy at a path of its own may stand where a file was: it stays, and no later write
            // replaces it. Under the out folder, a copy the record does not hold goes.
            if (options.to === undefined) {
              rmSync(p.copy, { force: true });
              throw error;
            }

            const why = error instanceof Error ? error.message : String(error);

            throw new Error(
              `${p.copy} holds the copy, but the record beside it could not be saved, so no later write replaces it: ${why}`,
              { cause: error },
            );
          }

          results.push({ ...fields, written: true, ms: Date.now() - started });
        } catch (error) {
          rmSync(p.temporary, { force: true });
          const why = error instanceof Error ? error.message : String(error);

          results.push({
            ...fields,
            written: false,
            reason: check.passed ? `The copy could not be written: ${why}` : why,
            ms: Date.now() - started,
          });
        }
      }

      if (inPlace) results.push(...placeAll(passed, results.length === 0, kept, started));
      keepWritten(results, out, record);
    }

    results.sort((a, b) => order.get(a.edit)! - order.get(b.edit)!);

    return { root, out, ...(inPlace && { inPlace: true }), files: results };
  } finally {
    endAll();
    done();
    options.signal?.removeEventListener("abort", endAll);

    for (const p of made) rmSync(p.temporary, { force: true });
  }
}

/** Whether the folders below out on the way to a picture are directories, not links. */
function pictureFolder(path: string, out: string): boolean {
  const parent = dirname(path);

  if (parent === out) return true;

  if (!inside(parent, out)) return false;
  let folder = out;

  for (const part of relative(out, parent).split(sep)) {
    folder = join(folder, part);

    try {
      if (!lstatSync(folder).isDirectory()) return false;
    } catch (error) {
      return isErrno(error) && error.code === "ENOENT";
    }
  }

  return true;
}

/**
 * Takes away each picture of a sheet that no copy written lists, as one drawn for a copy that then
 * failed: the out folder shows only what its copies hold. A failed copy's check keeps its problems.
 */
function keepWritten(results: WriteResult[], out: string, record: Recorded): void {
  const kept = new Set<string>();
  const gone = new Set<string>();

  for (const r of results) {
    if (!r.written) continue;

    for (const c of r.checks ?? []) for (const s of c.sheets ?? []) kept.add(s.png).add(s.pdf);

    for (const w of r.workbooks ?? []) if (w.status === "stale") kept.add(w.png);
  }

  const takeAway = (path: string): void => {
    if (kept.has(path) || !pictureFolder(path, out)) return;
    rmSync(path, { force: true });
    record.pictures.delete(relative(out, path));
    gone.add(relative(out, path));
  };

  for (const [i, r] of results.entries()) {
    if (r.written || r.checks === undefined) continue;

    const checks = r.checks.map((c) => {
      if (c.sheets === undefined) return c;

      for (const s of c.sheets) {
        takeAway(s.png);
        takeAway(s.pdf);
      }

      const { sheets, ...rest } = c;
      const left = sheets.filter((s) => kept.has(s.png));

      return left.length > 0 ? { ...rest, sheets: left } : rest;
    });

    const { workbooks, ...rest } = r;

    for (const w of workbooks ?? []) if (w.status === "stale") takeAway(w.png);
    results[i] = { ...rest, checks };
  }

  if (gone.size === 0) return;

  // A record that lists a picture taken away replaces nothing it should not.
  try {
    writeRecord(out, record, { pictures: gone });
  } catch {
    // Each copy written wrote it before; the next write reads that.
  }
}

/** Each sheet the copies' edits name, with the sources of those edits. */
function shownBy(made: readonly Made[]): Record<string, string[]> {
  const shows: Record<string, string[]> = Object.create(null);

  for (const p of made) for (const sheet of p.sheets) (shows[sheet] ??= []).push(p.source);

  return shows;
}

/** A copy that passed the first four checks, in its temporary file. */
interface Made {
  readonly edit: string;
  readonly source: string;
  /** The SHA-256 of the source the edit was planned on. */
  readonly sha256: string;
  readonly sheets: readonly string[];
  readonly copy: string;
  readonly temporary: string;
  readonly done: Extract<WriteMessage, { kind: "done" }>;
  /** Throws when the copy's path is a file of the job's, or a file the write may not replace. */
  readonly guard: () => void;
}

/** A copy of a write in place that has passed the first four checks and drawn its sheets. */
interface Checked {
  readonly p: Made;
  readonly fields: Omit<WriteResult, "written" | "ms">;
  readonly check: EditCheck;
}

/**
 * Writes every copy of a job in place, or none. Once every file has passed all five checks, each
 * source's lock and then its SHA-256 are checked again, and at once the source is renamed to its
 * `.bak`, an older one removed first, and the copy into its place, with the source's mode. A
 * failed second rename renames the `.bak` back, and so does any rename that fails for every file
 * of the job already written.
 */
function placeAll(
  passed: readonly Checked[],
  othersWritten: boolean,
  kept: Kept,
  started: number,
): WriteResult[] {
  const ms = (): number => Date.now() - started;
  const failed = passed.filter((c) => !c.check.passed);

  const notWritten = (c: Checked, refusal: Refusal): WriteResult => ({
    ...c.fields,
    written: false,
    ...refusal,
    ms: ms(),
  });

  const forJob = (why: string): Refusal => ({
    refusedBy: "job",
    reason: `${why}, and a write in place writes every file of its job or none`,
  });

  if (!othersWritten || failed.length > 0) {
    const why = forJob(
      failed.length > 0
        ? `${failed[0]!.p.source} failed the check sheets`
        : "Another file of the job was not written",
    );

    return passed.map((c) =>
      c.check.passed
        ? notWritten(c, why)
        : {
            ...c.fields,
            written: false,
            reason: "The written file failed the check sheets",
            ms: ms(),
          },
    );
  }

  // Both checks of each source again, and the copy as the checks passed it: for every file of the
  // job first, so a refusal renames nothing, and for each again just before its renames.
  const recheck = (c: Checked): Refusal | undefined =>
    notInPlace(c.p.source, kept) ??
    changedSince(c.p.source, c.p.sha256) ??
    (copyHolds(c.p.temporary, c.p.done.sha256)
      ? undefined
      : {
          refusedBy: "path",
          reason: "The copy on the disk is no longer the one the checks passed",
        });

  const placed: Checked[] = [];

  // Puts back the firm's file of each one written, and says which it could not.
  const undo = (): string => {
    const left = placed.filter((done) => {
      try {
        renameSync(backupOf(done.p.source), done.p.source);

        return false;
      } catch {
        return true;
      }
    });

    return left.length > 0
      ? `; ${left.map((d) => d.p.source).join(", ")} could not be put back, and hold the edited file, the firm's beside each as its .bak`
      : "";
  };

  const refuseAll = (at: Checked, refusal: Refusal, why: string): WriteResult[] =>
    passed.map((other) =>
      other === at ? notWritten(other, refusal) : notWritten(other, forJob(why)),
    );

  for (const c of passed) {
    const refusal = recheck(c);

    if (refusal !== undefined) return refuseAll(c, refusal, `${c.p.source} was refused`);
  }

  for (const c of passed) {
    const { source, temporary } = c.p;
    const backup = backupOf(source);
    const refusal = recheck(c);

    if (refusal !== undefined) {
      const left = undo();

      return refuseAll(
        c,
        { ...refusal, reason: `${refusal.reason}${left}` },
        `${source} was refused${left}`,
      );
    }

    try {
      chmodSync(temporary, statSync(source).mode & 0o7777);
      rmSync(backup, { force: true });
      renameSync(source, backup);

      try {
        renameSync(temporary, source);
      } catch (error) {
        renameSync(backup, source);
        throw error;
      }

      placed.push(c);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      const left = undo();

      return refuseAll(
        c,
        { refusedBy: "path", reason: `The copy could not be renamed into place: ${why}${left}` },
        `${source} could not be renamed into place${left}`,
      );
    }
  }

  return passed.map((c) => ({
    ...c.fields,
    backup: backupOf(c.p.source),
    written: true,
    ms: ms(),
  }));
}

// A function, so that the compiler does not take the signal for one that never changes.
const cancelled = (signal: AbortSignal | undefined): boolean => signal?.aborted === true;

/** Why a write that was cancelled wrote nothing. */
const CANCELLED = "The write was cancelled, so no copy is written";

/** The changed sheets' check of a copy that failed an earlier one. */
const NOT_RUN: EditCheck = {
  check: "sheets",
  passed: false,
  problems: ["not run: the copy failed an earlier check, so its source stood in its place"],
};

/** The most problems one check lists. */
const MOST_PROBLEMS = 50;

/** The width of a changed sheet's PNG, in pixels, as `tsdraft render` draws a sheet. */
const SHEET_WIDTH = 1600;

/**
 * What the changed sheets' check found of one file: the pictures written, and the problems, each
 * with the source of the edits it is a problem of where it is of those alone.
 */
interface FilePictures {
  readonly sheets: EditSheet[];
  readonly workbooks: WorkbookPicture[];
  readonly warnings: string[];
  readonly problems: { readonly text: string; readonly source?: string }[];
}

/**
 * Writes each changed sheet's PNG and PDF under `out`, at its file's path from the root, as
 * `<name>.layout-<layout>`, and records each. A recorded picture of a file of the job that this
 * write did not draw again, as its layout no longer changes, is removed when it holds what was
 * recorded. Gives each file's pictures and problems.
 */
async function sheetPictures(
  drawn: Awaited<ReturnType<typeof drawSheets>>,
  files: readonly string[],
  reviews: WorkbookReviews,
  root: string,
  fontRoot: string,
  fontFiles: readonly string[],
  out: string,
  record: Recorded,
): Promise<Map<string, FilePictures>> {
  const found = new Map<string, FilePictures>(
    files.map((f) => [f, { sheets: [], problems: [], workbooks: [], warnings: [] }]),
  );

  const known = projectFaces(fontRoot, fontFiles);

  if (isString(drawn)) {
    for (const f of files)
      found.get(f)!.problems.push({ text: `The sheets could not be drawn: ${drawn}` });

    return found;
  }

  const written = new Set<string>();
  const swept = new Set<string>();
  const shas = new Map([...record.pictures].map(([path, p]) => [path, p.sha256]));

  const taken = new Set<string>();

  for (const [path, p] of record.pictures) {
    if (files.includes(p.sheet) || (p.legacy && !existsSync(p.sheet))) continue;
    const at = join(out, path);

    // Keep a stem while its pictures remain, even when their sheet is offline.
    if (pictureFolder(at, out)) {
      try {
        lstatSync(at);
      } catch (error) {
        if (isErrno(error) && error.code === "ENOENT") {
          record.pictures.delete(path);
          swept.add(path);
          continue;
        }
      }
    }

    taken.add(`${dirname(at)}/${basename(path, extname(path))}`.toLowerCase());
  }

  for (const sheet of drawn) {
    const at = found.get(sheet.file);

    if (!at) continue;
    const place = sheet.layout === null ? sheet.file : `${sheet.file}, layout ${sheet.layout}`;

    if ("problem" in sheet) {
      at.problems.push({
        text: `${place}: ${sheet.problem}`,
        ...(sheet.source !== undefined && { source: sheet.source }),
      });
      continue;
    }

    const rest = relative(root, sheet.file);

    if (!inside(sheet.file, root) || rest === "") {
      at.problems.push({ text: `${place}: the sheet is not inside the root ${root}` });
      continue;
    }

    if (sheet.workbooks?.incomplete)
      at.warnings.push(`${place}: the list of workbook frames may be incomplete`);

    const folder = join(out, dirname(rest));
    const name = basename(rest, extname(rest));
    const stem = sheetStem(folder, name, sheet.layout, taken);
    const png = join(folder, `${stem}.png`);
    const pdf = join(folder, `${stem}.pdf`);
    const paths = sheet.unchanged ? [] : [png, pdf];
    const frames: WorkbookPicture[] = [];

    for (const view of sheet.workbooks?.views ?? []) {
      const crop = reviews.needsCrop(sheet.file, view)
        ? sheetStem(folder, `${name}.workbook-${view.handle}`, sheet.layout, taken)
        : undefined;

      const path = crop && join(folder, `${crop}.png`);

      if (path) paths.push(path);
      frames.push({
        ...view,
        sheet: sheet.file,
        layout: sheet.layout,
        changed: !sheet.unchanged,
        ...(path && { png: path }),
      });
    }

    const checkFolder = (path: string) => {
      if (!pictureFolder(path, out))
        throw new Error(
          `${folder} is not a folder of the out folder, which a write never writes through`,
        );
    };

    const save = (path: string, bytes: Uint8Array) => {
      checkFolder(path);
      mkdirSync(folder, { recursive: true });
      writeWhole(path, bytes);
      record.pictures.set(relative(out, path), {
        sha256: createHash("sha256").update(bytes).digest("hex"),
        sheet: sheet.file,
      });
      written.add(relative(out, path));
    };

    const render = async (svg: string, width: number) => {
      try {
        return (await toPNG(svg, width, known)).png;
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        throw new Error(error instanceof RendererCrashed ? why : `No PNG: ${why}`, {
          cause: error,
        });
      }
    };

    try {
      for (const path of paths) {
        checkFolder(path);
        const notMine = notOurs(path, out, shas);

        if (notMine !== undefined) throw new Error(notMine);
      }

      if (!sheet.unchanged) {
        // Each in a process of its own, at once. The reason a sheet has no PNG comes first.
        const unread = new AbortController();
        const plotting = plot([sheet.svg], known, unread.signal);
        plotting.catch(() => {});

        let image: Uint8Array;

        try {
          image = await render(sheet.svg, SHEET_WIDTH);
        } catch (error) {
          unread.abort();
          throw error;
        }

        const plotted = await plotting;

        if (plotted.pdf === null) throw new Error(plotted.error);
        save(png, image);
        save(pdf, plotted.pdf);
      }

      for (const frame of frames)
        if (frame.png) save(frame.png, await render(workbookCrop(sheet.svg, frame), 960));

      for (const frame of frames) at.workbooks.push(frame);

      if (!sheet.unchanged) at.sheets.push({ file: sheet.file, layout: sheet.layout, png, pdf });
    } catch (error) {
      // Keep the whole set together, including crops of unchanged sheets.
      for (const path of paths) {
        const key = relative(out, path);

        if (!written.delete(key)) continue;

        try {
          if (pictureFolder(path, out)) rmSync(path, { force: true });
        } catch {
          // Left where it is: the record forgets it all the same.
        }

        record.pictures.delete(key);
        swept.add(key);
      }

      at.problems.push({
        text: `${place}: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  // A picture of a file of the job from an earlier write, of a layout that no longer changes.
  const drawnFiles = new Set(files);

  for (const [path, { sheet }] of record.pictures) {
    if (written.has(path) || !drawnFiles.has(sheet)) continue;
    const at = join(out, path);

    try {
      if (pictureFolder(at, out) && notOurs(at, out, shas) === undefined && pictureFolder(at, out))
        rmSync(at, { force: true });
    } catch {
      // Left where it is: the record forgets it all the same.
    }

    record.pictures.delete(path);
    swept.add(path);
  }

  // Without the record a later write could not tell its pictures, so a copy waits for it.
  try {
    writeRecord(out, record, { pictures: [...written, ...swept] });
  } catch (error) {
    const why = `the out folder's record could not be written: ${error instanceof Error ? error.message : String(error)}`;

    // A picture the record does not hold is one no later write may replace: it goes.
    for (const path of written) {
      const at = join(out, path);

      if (pictureFolder(at, out)) rmSync(at, { force: true });
      record.pictures.delete(path);
    }

    for (const f of files) {
      const at = found.get(f)!;
      at.problems.push({ text: why });
      at.sheets.length = 0;
      at.workbooks.length = 0;
    }
  }

  return found;
}
