// Where the command finds the file an xref's path names: from the folder of the file that holds
// it, or else by its name in that folder, where CAD programs look next. An absolute path, from
// `/`, `\` or a drive, and a network path are looked up by the file's name alone, since a path of
// another machine finds nothing on this one. A path that ends in neither `.dwg` nor `.dxf` is
// looked for with `.dwg` added first, as CAD programs add it.
import { existsSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

/**
 * The file an xref of `from` finds by `path`, or undefined when there is none. `passed` is told
 * each place looked before it, every place when there is none, so a watcher sees one appear.
 */
export function xrefFile(
  from: string,
  path: string,
  passed: (at: string) => void = () => {},
): string | undefined {
  const forward = path.replaceAll("\\", "/");
  const drive = /^[A-Za-z]:/.test(forward);
  // A drive's path with no folder, `C:plan.dwg`, names the file after the drive's colon.
  const name = forward.slice(Math.max(forward.lastIndexOf("/"), drive ? 1 : -1) + 1);

  // A bare name finds the same place both ways, which is looked at once.
  const places = new Set([
    ...(isAbsolute(forward) || drive ? [] : [join(dirname(from), forward)]),
    join(dirname(from), name),
  ]);

  // A path that ends in a folder names no file to add `.dwg` to.
  const tried = /\.(dwg|dxf)$|^\.{0,2}$/i.test(name)
    ? [...places]
    : [...places].flatMap((at) => [`${at}.dwg`, at]);

  return tried.find((at) => {
    if (existsSync(at) && statSync(at).isFile()) return true;
    passed(at);

    return false;
  });
}

/** A path as the file system resolves it, through every link, or as given where it resolves to none. */
export function realPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/** True when `found`, the file an xref's path finds, is `file` itself, through any link or hard link. */
export const isFileItself = (found: string, file: string): boolean => {
  if (realPath(found) === realPath(file)) return true;

  try {
    const a = statSync(found, { bigint: true });
    const b = statSync(file, { bigint: true });

    // Some Windows file systems and shares give every file an inode of 0.
    return a.ino !== 0n && a.dev === b.dev && a.ino === b.ino;
  } catch {
    return false;
  }
};

/** The warning for an xref an edit gives a path that finds no file. */
export const xrefNotFound = (name: string, path: string): string =>
  `The xref ${JSON.stringify(name)} takes the path ${JSON.stringify(path)}, and no file is found by it from the file's folder, nor by its name there: CAD programs draw the path in its place, and the pictures draw nothing for it, until the file is there`;

/** The warning for an xref an edit gives the path of the file that holds it. */
export const xrefOfItself = (name: string, path: string): string =>
  `The xref ${JSON.stringify(name)} takes the path ${JSON.stringify(path)}, which finds the file that holds it: an xref of a file to itself draws nothing`;

/** The warning, `edit-xref`, of the preview and of `tsdraft write` for an edit that gives a new path. */
export const XREF_NOT_DRAWN =
  "tsdraft draws no picture of an edit that gives an xref a new path: `tsdraft write` checks the new path in the file's bytes. To look at it, render the written copy as any file. A relative path is read from the copy's folder, so write the copy where its path finds the file, with --in-place or an --out folder beside the source's folder, and render it there";

/** The refusal, `edit-xref`, of each edit of a job that gives new paths and makes other edits too. */
export const XREF_JOB =
  "A job that gives an xref a new path holds only edits that give new paths: put the new paths in a job of their own, and the other edits in another";
