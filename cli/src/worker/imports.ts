// Tracks imports and their versions, including the library a waiting process loads ahead.
// The drawing's imports decide which copy of the library checks and draws it.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire, isBuiltin, registerHooks } from "node:module";
import { dirname, join, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fileVersion } from "../version.ts";
import { isFunction, isObject, isString } from "../guards.ts";
import { librarySteps, type Library as OwnLibrary } from "../warmup.ts";
import type { WorkerMessage, FileVersion, WorkerResult } from "./protocol.ts";
import type { Library } from "./library.ts";

/**
 * The entries of the library of the command's own package, built, as source and with Blood: the
 * package is the folder three above this file, by its real path, whatever its package.json says.
 */
const ownEntries = ["dist/index.js", "src/index.ts", "blood/index.js"].map((entry) =>
  join(realpathSync.native(fileURLToPath(new URL("../../..", import.meta.url))), entry),
);

/** The module that looks for Blood's addon in a package of its own, which may not be installed. */
const addonLoader = /[\\/]blood[\\/]addon\.mjs$/;

/** Each module URL the build loaded. */
const loaded = new Set<string>();

/** The files each file imported, by the importer's path. */
const imported = new Map<string, string[]>();

/** Each tracked path the build read, with every version it was read at. */
const read = new Map<string, Set<string | null>>();

/** An import of a module loaded ahead: where it led, and the link it went through, if any. */
interface AheadImport {
  readonly url: string;
  readonly path: string;
  readonly link: FileVersion | undefined;
}

/** Each module loaded ahead of the build, by its URL, with its version from before it was read. */
const ahead = new Map<
  string,
  { readonly path: string; readonly version: string | null; readonly imports: AheadImport[] }
>();

/**
 * Each path an import of a module loaded ahead named, with its version from before it was
 * followed. A version names the file the path leads to, so it covers every link on the way.
 */
const links = new Map<string, string | null>();

/** Each package.json Node may have read for a module loaded ahead, with its version before. */
const scopes = new Map<string, string | null>();

/**
 * False once something loaded ahead was reached other than by a path, such as a package or a
 * part of Node, or failed to load. What this process holds can then not be told from its files.
 */
let closed = true;

/** True from the moment a build is asked for. Before it, every load is one ahead. */
let building = false;

/**
 * The folder of the library being loaded ahead, with a separator at its end. An import that
 * leads outside it, or to a part of Node, is refused before anything of it runs.
 */
let aheadFolder: string | undefined;
const modules = { read: 0, ahead: 0 };

/** While what a kept process keeps is made, each path it reads, to tell later that it is current. */
let collecting: FileVersion[] | undefined;

/**
 * Starts or ends collecting: while `files` is given, `track` adds each path to it and tells the
 * parent nothing, since what a kept process keeps is checked when it is next used.
 */
export function collect(files: FileVersion[] | undefined): void {
  collecting = files;
}

/** How many modules the build read itself and how many it took from those loaded ahead. */
export function moduleCounts(): WorkerResult["modules"] {
  return modules;
}

/** Notes a version of a path the build depends on, and tells the parent at once. */
export function track(path: string, version: string | null): void {
  if (collecting) {
    collecting.push([path, version]);

    return;
  }

  let versions = read.get(path);

  if (!versions) read.set(path, (versions = new Set()));

  if (versions.has(version)) return;
  versions.add(version);
  report({ type: "file", file: [path, version] });
}

/** Notes every package.json above a path, and above the file it leads to, before Node reads one. */
function scope(path: string): void {
  let real = path;

  try {
    real = realpathSync.native(path);
  } catch {
    // Missing: Node will say so.
  }

  for (const start of new Set([path, real])) {
    for (let dir = dirname(start); ; dir = dirname(dir)) {
      const manifest = join(dir, "package.json");

      if (!scopes.has(manifest)) scopes.set(manifest, fileVersion(manifest));

      if (dir === dirname(dir)) break;
    }
  }
}

let report: (message: { type: "file"; file: FileVersion } | { type: "reading" | "read" }) => void;

/** Install the hooks after the command's own modules have loaded. */
export function trackImports(entry: string, send: typeof report): void {
  report = send;
  scope(fileURLToPath(entry));
  registerHooks(hooks);
}

/** Tells the parent an edit's source read has started or ended, which its deadline follows. */
export function reportRead(type: "reading" | "read"): void {
  report({ type });
}

/**
 * Counts a module loaded ahead, and all it imports, as loaded by the build, with the versions
 * they were read at: the build runs them as if it had read them now.
 */
function claim(url: string): void {
  const module = ahead.get(url);

  if (!module || loaded.has(url)) return;
  loaded.add(url);
  modules.ahead++;

  if (tracked(module.path)) track(module.path, module.version);

  for (const { url: to, path, link } of module.imports) {
    if (link) track(...link);
    const list = imported.get(module.path);

    if (list) list.push(path);
    else imported.set(module.path, [path]);
    claim(to);
  }
}

/** From here on, imports count towards the build, including those loaded ahead. */
export function beginBuild(): void {
  building = true;
}

/**
 * Whether a file loaded ahead, a path that led to one or a package.json above one is no
 * longer as it was read.
 */
export function stale(): boolean {
  if (!closed) return true;

  for (const { path, version } of ahead.values()) if (fileVersion(path) !== version) return true;

  for (const [path, version] of links) if (fileVersion(path) !== version) return true;

  if (ahead.size === 0) return false;

  for (const [path, version] of scopes) if (fileVersion(path) !== version) return true;

  return false;
}

const hooks: Parameters<typeof registerHooks>[0] = {
  resolve(specifier, context, nextResolve) {
    // A path through a symlink: its version names the target, so pointing it elsewhere counts.
    // A bare import goes through the package's folder in node_modules, often a workspace link.
    const parent = context.parentURL?.startsWith("file:") ? context.parentURL : undefined;
    const byPath = /^(\.{0,2}\/|file:)/.test(specifier);

    const asked = !parent
      ? undefined
      : byPath
        ? fileURLToPath(new URL(specifier, parent))
        : packageFolder(specifier, fileURLToPath(parent));

    const version = asked === undefined ? null : fileVersion(asked);

    if (!building) {
      if (parent && byPath) {
        scope(asked!);

        if (!links.has(asked!)) links.set(asked!, version);
      } else if (!parent || !addonLoader.test(fileURLToPath(parent))) closed = false;
      else if (asked !== undefined && !links.has(asked)) links.set(asked, version);
    }

    const result = nextResolve(specifier, context);

    if (!building && aheadFolder !== undefined && !inside(result.url, aheadFolder)) {
      closed = false;
      throw new Error(`The library imports ${specifier}, which is not one of its own files`);
    }

    if (parent && result.url.startsWith("file:")) {
      const path = fileURLToPath(result.url);

      const link: FileVersion | undefined =
        asked !== undefined && path !== asked && tracked(path) ? [asked, version] : undefined;

      if (!building) {
        ahead.get(parent)?.imports.push({ url: result.url, path, link });

        return result;
      }

      if (link) track(...link);
      // Every file a file imports, also through an alias that names no folder to watch.
      const importer = fileURLToPath(parent);
      const list = imported.get(importer);

      if (list) list.push(path);
      else imported.set(importer, [path]);
      claim(result.url);
    }

    return result;
  },
  load(url, context, nextLoad) {
    if (!building) {
      if (url.startsWith("file:")) {
        const path = fileURLToPath(url);
        scope(path);
        ahead.set(url, { path, version: fileVersion(path), imports: [] });
      } else closed = false;
    } else if (url.startsWith("file:") && !loaded.has(url)) {
      loaded.add(url);
      modules.read++;
      const path = fileURLToPath(url);

      if (tracked(path)) track(path, fileVersion(path));
    }

    return nextLoad(url, context);
  },
};

/** Whether a module's URL is a file in a folder, by its real path. */
function inside(url: string, folder: string): boolean {
  if (!url.startsWith("file:")) return false;

  try {
    return realpathSync.native(fileURLToPath(url)).startsWith(folder);
  } catch {
    return false;
  }
}

/** Where Node looks for a bare import's package: the nearest `node_modules/<name>` that exists. */
function packageFolder(specifier: string, parent: string): string | undefined {
  const name = /^((?:@[^/:]+\/)?[^/:#.][^/:]*)(?:\/|$)/.exec(specifier)?.[1];

  if (!name || isBuiltin(specifier)) return undefined;

  for (let dir = dirname(parent); ; dir = dirname(dir)) {
    const folder = join(dir, "node_modules", name);

    if (existsSync(folder)) return folder;

    if (dir === dirname(dir)) return undefined;
  }
}

/** Whether a library the parent names is the command's own, the only one loaded ahead. */
export function isOwnEntry(library: string | null): library is string {
  return library !== null && ownEntries.includes(library);
}

/**
 * Loads the command's own library ahead and adds its warming steps. A failure leaves the
 * process unkept, so the build that follows loads everything afresh. Call it only for an
 * entry `isOwnEntry` accepts: warming awaits it, and any other library must not delay the
 * first step by a turn of the loop.
 */
export async function loadAhead(library: string, steps: (() => void)[]): Promise<void> {
  try {
    // The library is its folder: a file from elsewhere is one this process cannot answer for.
    aheadFolder = dirname(library) + sep;
    const loadedAhead: OwnLibrary = await import(pathToFileURL(library).href);
    steps.push(...librarySteps(loadedAhead));
  } catch {
    closed = false;
  }

  aheadFolder = undefined;
}

/** The answer to a warm request: whether the process may be kept, and each file it holds. */
export function warmed(): WorkerMessage {
  const held: FileVersion[] = [
    ...[...ahead.values()].map(({ path, version }): FileVersion => [path, version]),
    ...links,
    ...(ahead.size === 0 ? [] : scopes),
  ];

  return { type: "warmed", kept: closed, held };
}

/**
 * The copy of tsdraft that checks and draws the drawing. The drawing file's own import decides,
 * since that is the version its project chose. In order:
 *
 * 1. what the drawing file itself imports that is the library by its package: the entry of a
 *    package named `tsdraft`, reached by name, as source, or through an alias;
 * 2. with none of those, what the file itself imports that exports all of `createDrawing`,
 *    `lint`, `toSVG` and `toDXF`: a copy kept under another name, or a kit that passes the
 *    library on. Two of the names would not do, since a helper of the user's may export them;
 * 3. the one copy the build loaded, when the file imports none itself and a helper did;
 * 4. the copy the file would get by importing `tsdraft` by name, which is its project's. This
 *    settles a build that loaded several copies, and one that loaded none;
 * 5. the first copy the build loaded, when it loaded several and the project has none;
 * 6. the library this command was installed with.
 */
export async function findLibrary(
  file: string,
): Promise<{ library: Library; entry: string | null }> {
  const isLibrary = (path: string) =>
    /[\\/]index\.[jt]s$/.test(path) && packageName(path) === "tsdraft";

  const load = async (path: string): Promise<object> => await import(pathToFileURL(path).href);

  const found = (library: Library, path: string) => ({
    library,
    entry: ownEntries.includes(path) ? path : null,
  });

  const own = imported.get(file) ?? [];

  for (const path of own.filter(isLibrary)) {
    const library = await load(path);

    if (exportsFunctions(library, "lint", "toSVG")) return found(library, path);
  }

  for (const path of own.filter((path) => /\.m?[jt]s$/.test(path))) {
    const library = await load(path);

    if (exportsFunctions(library, "createDrawing", "lint", "toSVG", "toDXF")) {
      return found(library, path);
    }
  }

  const all = [...loaded].flatMap((url) => {
    const path = fileURLToPath(url);

    return isLibrary(path) ? [path] : [];
  });

  const named: string[] = [];

  try {
    named.push(createRequire(file).resolve("tsdraft"));
  } catch {
    // The drawing's folder has no tsdraft of its own.
  }

  for (const path of [...(all.length === 1 ? all : []), ...named, ...all]) {
    const library = await load(path);

    if (exportsFunctions(library, "lint", "toSVG")) return found(library, path);
  }

  // SAFETY: the command's own copy of tsdraft has each function Library names, and the worker
  // gives it only what it takes, as it does any copy.
  const installed = (await import("tsdraft")) as Library;

  return found(installed, fileURLToPath(import.meta.resolve("tsdraft")));
}

/**
 * Whether a module exports a function by each name, as a copy of tsdraft does. The rest of
 * `Library` is each optional, and each use checks it.
 */
function exportsFunctions(module: unknown, ...names: string[]): module is Library {
  return (
    isObject(module) &&
    names.every((name) => isFunction(Object.getOwnPropertyDescriptor(module, name)?.value))
  );
}

const packageNames = new Map<string, string | undefined>();

/** The name in the nearest package.json above a file. */
function packageName(path: string): string | undefined {
  const dir = dirname(path);

  if (packageNames.has(dir)) return packageNames.get(dir);
  let name: string | undefined;

  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));

    // A package.json of `null` has no name to read, as one that cannot be read.
    if (parsed === null) throw new TypeError("The package.json is null");
    name = isObject(parsed) && "name" in parsed && isString(parsed.name) ? parsed.name : undefined;
  } catch {
    name = dir === dirname(dir) ? undefined : packageName(dir);
  }

  packageNames.set(dir, name);

  return name;
}

/** Every version of every tracked path the build read, the drawing file first. */
export function readFiles(file: string): FileVersion[] {
  const first: FileVersion[] = [...(read.get(file) ?? [null])].map((v) => [file, v]);
  const rest = [...read].filter(([path]) => path !== file);

  return [
    ...first,
    ...rest.flatMap(([path, versions]) => [...versions].map((v): FileVersion => [path, v])),
  ];
}

/**
 * Whether a change to the file should rebuild: any file but an installed package's. A
 * workspace package linked into node_modules is tracked, as Node loads it by its real path.
 */
export function tracked(path: string): boolean {
  return !path.includes(`${sep}node_modules${sep}`);
}
