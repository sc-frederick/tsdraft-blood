// Records which functions of src/ the big jobs still reach through the Blood
// adapters. fallbacks.mjs loads this before reference-tests.mjs. It only
// watches calls and starts no process.
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, globSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";

const file = join(process.env.TSDRAFT_FALLBACKS, process.pid + ".txt");
const src = new URL("../src/", import.meta.url);
const adapters = new URL("./", import.meta.url).href;
const preload = new URL("./reference-tests.mjs", import.meta.url).href;

// The jobs Blood owns. Builders and small calls run in TypeScript on purpose.
const jobs = new Set([
  "lint",
  "lintDWG",
  "toDXF",
  "toDWG",
  "toPDF",
  "svgToPDF",
  "readDXF",
  "readDWG",
  "dxfStructure",
  "editDXF",
  "editDWG",
]);

// What the adapters use to pack a drawing for Blood, or to read its answer.
const helpers = new Set([
  "callsite.ts:callOf",
  "edit/model.ts:statementCall",
  "engine.ts:using",
  "papers.ts:paperInfo",
  "paragraphs.ts:withLayoutBackend",
  "raster.ts:base64",
  "raster.ts:base64Length",
  "read/dwg/document.ts:isEntityType",
  "read/dwg/schema.ts:holds",
  "read/dwg/schema.ts:isScalarType",
  "read/model.ts:canonicalHandle",
  "text-font.ts:textFontOf",
  "text-font.ts:textInk",
]);

// The part of a job that TypeScript owns. Blood finds a file's records and digest and decodes a
// DWG's, and TypeScript makes the edit or the read from them. See owners.md.
const owned = new Set([
  "edit/checks.ts:dxfEditor",
  "edit/dxf.ts:editDXF",
  "read/dwg/reader.ts:readDWGBytes",
  "read/dwg/reader.ts:whole",
  "write/dwg/edit.ts:editDWG",
  "write/dwg/editor.ts:editor",
]);

const isHelper = (label) =>
  label.startsWith("guards.ts:") || helpers.has(label) || owned.has(label);

const isFunction = (value) =>
  value instanceof Function && !/^class\b/.test(Function.prototype.toString.call(value));

const running = new AsyncLocalStorage();
const seen = new Set();

// Write each pair at once. A test may end its process without an exit event.
function record(label) {
  const job = running.getStore();
  const pair = `${job} src/${label}\n`;

  if (!job || seen.has(pair)) return;
  seen.add(pair);
  appendFileSync(file, pair);
}

function around(fn, call) {
  function wrapper(...args) {
    return call(() => (new.target ? Reflect.construct(fn, args) : fn.apply(this, args)), args);
  }

  Object.defineProperty(wrapper, "name", { value: fn.name });
  Object.defineProperty(wrapper, "length", { value: fn.length });

  return wrapper;
}

const watched = new Map();

/** An export of src/ as the adapters see it, the same one each time. */
export function source(value, label) {
  if (watched.has(value)) return watched.get(value);
  let shown = value;

  if (isFunction(value)) {
    shown = around(value, (run) => {
      record(label);

      return run();
    });
  } else if (/^(dxf|dwg)Editor$/.test(label.split(":")[1])) {
    shown = Object.fromEntries(
      Object.entries(value).map(([key, held]) => [key, source(held, `${label}.${key}`)]),
    );
  }

  watched.set(value, shown);

  return shown;
}

// A public call inside a user's callback is that call's own, not the job's.
function named(fn, name) {
  const job = jobs.has(name) || /^(dxf|dwg)Editor\./.test(name) ? name : undefined;

  return around(fn, (run) => running.run(job, run));
}

/** The engine with its public calls named, for the tests. */
export function counted(engine, registerAuditEditors) {
  const shown = Object.fromEntries(
    Object.entries(engine).map(([name, value]) => [
      name,
      isFunction(value) ? named(value, name) : value,
    ]),
  );

  // The edit audit knows an editor by identity and by its methods.
  for (const name of ["dxfEditor", "dwgEditor"]) {
    for (const [key, value] of Object.entries(engine[name])) {
      if (isFunction(value)) engine[name][key] = named(value, `${name}.${key}`);
    }
  }

  registerAuditEditors(engine.dxfEditor, engine.dwgEditor);

  return shown;
}

const modules = new Map();
const homes = new Map();

for (const path of globSync("**/*.ts", { cwd: src }).sort()) {
  const url = new URL(path, src).href;
  const text = readFileSync(new URL(url), "utf8");
  const exports = Object.entries(await import(url));
  modules.set(url, { path, exports });

  for (const [name, value] of exports) {
    // An index passes on what another module defines.
    if (new RegExp(`^export (async )?(function\\*?|const) ${name}\\b`, "m").test(text))
      homes.set(value, path);
  }
}

function watching(url) {
  const { path, exports } = modules.get(url);

  const lines = [
    `import * as held from ${JSON.stringify(url)};`,
    `import { source } from ${JSON.stringify(import.meta.url)};`,
  ];

  for (const [name, value] of exports) {
    const label = `${homes.get(value) ?? path}:${name}`;

    lines.push(
      isHelper(label)
        ? `export const ${name} = held.${name};`
        : `export const ${name} = source(held.${name}, ${JSON.stringify(label)});`,
    );
  }

  return lines.join("\n");
}

const mark = "?watched";

registerHooks({
  resolve(specifier, context, nextResolve) {
    const found = nextResolve(specifier, context);
    const parent = context.parentURL;

    return parent?.startsWith(adapters) && parent !== preload && modules.has(found.url)
      ? { shortCircuit: true, format: "module", url: found.url + mark }
      : found;
  },
  load(url, context, nextLoad) {
    return url.endsWith(mark)
      ? { shortCircuit: true, format: "module", source: watching(url.slice(0, -mark.length)) }
      : nextLoad(url, context);
  },
});
