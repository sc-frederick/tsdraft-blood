// Freeze what the TypeScript 0.9.1 library answered in its own tests of reading and editing.
// capture/reading.mjs runs it over each test file. library-tests/record.mjs does the same for
// drawings: it follows a drawing builder, where this one follows editors, plans and async reads.
//
// Each call a test makes to the library becomes one line with its test, function, arguments and
// result or error. Values over a few hundred bytes are lines of their own, named by hash.
import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";

const root = new URL("../../../", import.meta.url).href;
const out = process.env.CAPTURE;
const most = Number(process.env.CAPTURE_CALLS ?? 400);
const here = import.meta.url;

export const current = new AsyncLocalStorage();
let made = 0;
let place;
let depth = 0;
const seen = new Set();
const lost = {};
const pass = new Set(
  ("createDrawing sweep fuzz seedFiles within timeLimit wrong dataOf copies ofKind isData recordsIn hasKey " +
    "fieldOf recordAt isString isNumber isObjectOrArray isPlainRecord callOf sha256 canonicalHandle layoutNameKey handleText").split(" "),
);

// JSON.stringify writes -0 as 0, which gives a DWG other GUIDs.
const json = (v) =>
  JSON.stringify(v, (_, x) => (Object.is(x, -0) ? "\0-0" : x))?.replaceAll('"\\u0000-0"', "-0");

function write(line) {
  if (place) appendFileSync(place, json(line) + "\n");
}

function blob(kind, body, value) {
  const id = createHash("sha256").update(kind).update(body).digest("hex").slice(0, 24);

  if (!seen.has(id)) {
    seen.add(id);
    write({ id, [kind]: value });
  }

  return id;
}

// A value of the library as JSON. What JSON leaves out is marked, so a test on it is not lost.
export function plain(v, notes, stack = []) {
  if (v === undefined) return { $undefined: true };

  if (typeof v === "number") return Number.isFinite(v) ? v : { $number: String(v) };

  if (typeof v === "bigint") return { $bigint: String(v) };

  if (typeof v === "function" || typeof v === "symbol") {
    notes.live = true;

    return { $function: v.name ?? "" };
  }

  if (typeof v === "string") {
    return v;
  }

  if (v === null || typeof v !== "object") return v;

  if (v instanceof Uint8Array) {
    return { $base64: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64") };
  }

  if (v instanceof Map) return { $map: [...v].map(([k, x]) => [plain(k, notes), plain(x, notes)]) };

  if (v instanceof Set) return { $set: [...v].map((x) => plain(x, notes)) };

  if (v instanceof Error) return { $error: v.message };

  // References shared many times over would be written out once a path.
  notes.size = (notes.size ?? 0) + 1;

  if (notes.size > 4e6) throw new Error("past what one line holds");

  if (stack.length > 60 || stack.includes(v)) {
    notes.circular = true;

    return { $circular: true };
  }

  stack.push(v);
  let result;

  if (Array.isArray(v)) {
    result = Array.from({ length: Math.min(v.length, 2e5) }, (_, i) => plain(v[i], notes, stack));

    if (v.length > 2e5) notes.live = true;
  } else {
    result = {};

    for (const k of Object.keys(v)) {
      const d = Object.getOwnPropertyDescriptor(v, k);

      if (d?.get) notes.live = true;

      // Where in the test file a statement was made. An edit in Blood has no such place.
      if (k === "call" && v[k]?.file !== undefined && v[k].line !== undefined) continue;

      if (v[k] !== undefined) Object.defineProperty(result, k, { value: plain(v[k], notes, stack), enumerable: true });
    }
  }

  stack.pop();

  return result;
}

// Most files are text, which compresses far better than base64.
function packBytes(v) {
  const buffer = Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  const text = buffer.toString("utf8");

  if (buffer.equals(Buffer.from(text, "utf8"))) return { $utf8: blob("text", text, text) };
  const data = buffer.toString("base64");

  return { $bytes: blob("bytes", data, data) };
}

const editors = new Map();

function pack(v, notes) {
  if (typeof v === "string") return v.length > 600 ? { $text: blob("text", v, v) } : v;

  if (v instanceof Uint8Array && Object.getPrototypeOf(v) !== undefined) return packBytes(v);

  if (Array.isArray(v) && v.length && v.every((c) => c instanceof Uint8Array))
    return { $chunks: v.map((c) => c.length), $of: packBytes(Buffer.concat(v)) };
  const editor = editors.get(v);

  if (editor) return { $editor: editor };
  const value = plain(v, notes);
  const text = json(value);

  if (text.length <= 600) return value;

  return { $json: blob("json", text, value) };
}

function record(fn, args, run) {
  const store = current.getStore();

  if (!store || depth) return run();
  store.counts ??= {};
  store.counts[fn] = (store.counts[fn] ?? 0) + 1;

  if (store.counts[fn] > most) return run();
  const line = { fn };

  if (limit) line.ms = limit;
  const notes = {};
  let held = args;

  // An async iterable is read once here and given on as the chunks it yielded.
  if (args[0]?.[Symbol.asyncIterator]) {
    return (async () => {
      const chunks = [];

      try {
        for await (const c of args[0]) chunks.push(c);
      } catch {
        return run();
      }
      held = [chunks, ...args.slice(1)];

      return record(fn, held, () => {
        args[0] = (async function* () {
          yield* chunks;
        })();

        return run();
      });
    })();
  }
  try {
    line.args = held.map((a) => pack(a, notes));
  } catch (e) {
    lost[fn] = (lost[fn] ?? 0) + 1;
    line.args = [];
    line.unreadable = String(e?.message ?? e).slice(0, 200);
  }

  const done = (key, value) => {
    try {
      line[key] = key === "error" ? { name: value?.name, message: String(value?.message ?? value) } : pack(value, notes);
    } catch {
      line.unreadable = "result";
    }

    delete notes.size;

    if (Object.keys(notes).length) line.notes = notes;
    write(line);
  };

  let value;
  depth++;

  try {
    value = run();
  } catch (e) {
    done("error", e);
    throw e;
  } finally {
    depth--;
  }

  if (value instanceof Promise) {
    return value.then(
      (v) => {
        done("value", v);

        return v;
      },
      (e) => {
        done("error", e);
        throw e;
      },
    );
  }

  done("value", value);

  return value;
}

// The edit builder is called back. Keep each call on it, in order, with what it gave or threw.
function watched(target, log, notes, path = "") {
  return new Proxy(target, {
    get(t, key, receiver) {
      const held = Reflect.get(t, key, receiver);

      if (Object.getOwnPropertyDescriptor(t, key)?.configurable === false) return held;

      if (typeof held !== "function" || typeof key !== "string") return held;

      return (...args) => {
        const line = { op: path + key };
        const real = args.map((a) => {
          if (typeof a !== "function" || path) return a;

          return (inner) => {
            const calls = [];
            line.calls = calls;

            return a(watched(inner, calls, notes, "draw."));
          };
        });

        line.args = args.map((a) => (typeof a === "function" ? { $function: "" } : plain(a, notes)));
        log.push(line);

        try {
          const value = held.apply(t, real);
          if (value !== undefined) line.value = plain(value, notes);

          // A revision is drawn by the calls on what declared it.
          return key === "revision" ? watched(value, log, notes, "revision.") : value;
        } catch (e) {
          line.error = { name: e?.name, message: String(e?.message ?? e) };
          throw e;
        }
      };
    },
  });
}

function wrapped(name, value) {
  if (name === "editDrawing") {
    // The calls exist only once the edit is built, so this one is written by hand.
    return (source, run) => {
      const file = value(source, run && watch(run));
      const build = file.build;

      function watch(fn) {
        const inner = (e, ...rest) => {
          const s = state;

          return fn(s ? watched(e, s.log, s.notes) : e, ...rest);
        };

        Object.defineProperty(inner, "length", { value: fn.length });

        return inner;
      }

      let state;

      return Object.assign(Object.create(Object.getPrototypeOf(file)), file, {
        build(read, xrefs) {
          const store = current.getStore();

          if (!store || depth) return build.call(file, read, xrefs);
          state = { log: [], notes: {} };
          const s = state;
          const line = { fn: "editDrawing" };
          depth++;

          try {
            const edit = build.call(file, read, xrefs);
            line.value = pack(edit, s.notes);

            return edit;
          } catch (e) {
            line.error = { name: e?.name, message: String(e?.message ?? e) };
            throw e;
          } finally {
            depth--;
            state = undefined;

            try {
              line.args = [pack(source, s.notes), typeof read === "function" ? { $function: "" } : pack(read, s.notes), pack(xrefs, s.notes)];
              line.calls = pack(s.log, s.notes);
            } catch {
              line.unreadable = "calls";
            }

            delete s.notes.size;

            if (Object.keys(s.notes).length) line.notes = s.notes;
            write(line);
          }
        },
      });
    };
  }

  if (name === "dxfEditor" || name === "dwgEditor") {
    const copy = { ...value };

    for (const k of ["read", "edit", "structure", "records", "links"])
      if (typeof value[k] === "function") copy[k] = (...a) => record(`${name}.${k}`, a, () => value[k](...a));

    originals.set(copy, value);
    editors.set(copy, name === "dxfEditor" ? "dxf" : "dwg");

    return copy;
  }

  // The tests ask only that a statement's call is in the test, which this file stands in front of.
  if (name === "statementCall")
    return (...a) => {
      const call = value(...a);

      return call && { ...call, file: process.argv[1] };
    };

  if (typeof value !== "function" || pass.has(name) || /^class\b/.test(Function.prototype.toString.call(value))) return value;

  return (...args) => record(name, args, () => value(...args.map((a) => originals.get(a) ?? a)));
}

const originals = new WeakMap();

export function wrap(module) {
  const result = {};

  for (const [name, value] of Object.entries(module)) result[name] = wrapped(name, value);

  return result;
}

let limit;

export function limited(real) {
  return {
    ...real,
    within(ms, fn) {
      const before = limit;
      limit = ms;

      try {
        return real.within(ms * 10, fn);
      } finally {
        limit = before;
      }
    },
  };
}

export function tested(real) {
  const fn = (name, ...rest) => {
    const run = rest.pop();

    // A file a case, which starts with its name.
    return real(name, ...rest, (t) => {
      seen.clear();
      place = join(out, String(++made).padStart(2, "0"));
      writeFileSync(place, JSON.stringify({ name }) + "\n");

      return current.run({ name }, () => run(t));
    });
  };

  return Object.assign(fn, real);
}

if (out)
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const parent = context.parentURL ?? "";

      if (parent.startsWith(root + "test/")) {
        if (specifier === "node:test" && parent.endsWith(".test.ts"))
          return {
            shortCircuit: true,
            url:
              "data:text/javascript," +
              encodeURIComponent(
                `import * as real from ${JSON.stringify("node:test")}; import { tested } from ${JSON.stringify(here)}; export const test = tested(real.test);`,
              ),
          };
        if (specifier === "./time-limit.ts")
          return {
            shortCircuit: true,
            url:
              "data:text/javascript," +
              encodeURIComponent(
                `import * as real from ${JSON.stringify(new URL(specifier, parent).href + "?real")}; import { limited } from ${JSON.stringify(here)}; export const { within, timeLimit, cpuMs } = limited(real);`,
              ),
          };
        const url = specifier.startsWith(".") ? new URL(specifier, parent).href : "";

        if (url.startsWith(root + "src/") && parent.endsWith(".test.ts"))
          return {
            shortCircuit: true,
            url:
              "data:text/javascript," +
              encodeURIComponent(
                `export * from ${JSON.stringify(url)}; import * as real from ${JSON.stringify(url)}; import { wrap } from ${JSON.stringify(here)}; const w = wrap(real);\n` +
                  exported(url)
                    .map((n) => `export const ${n} = w[${JSON.stringify(n)}];`)
                    .join("\n"),
              ),
          };
      }

      return nextResolve(specifier, context);
    },
  });

const names = new Map();

function exported(url) {
  if (!names.has(url)) names.set(url, namesOf[url] ?? []);

  return names.get(url);
}

// The names have to be known when an import resolves, which is not a time to load a module.
const namesOf = {};

if (out)
  for (const path of (process.env.CAPTURE_MODULES ?? "").split(",").filter(Boolean)) {
    const url = new URL(path, root).href;
    namesOf[url] = Object.keys(await import(url));
  }
