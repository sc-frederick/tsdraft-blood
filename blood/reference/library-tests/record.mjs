// Records what the TypeScript library tests ask of tsdraft 0.9.1 and what it answers.
//
//   TSDRAFT_RECORD=out.jsonl node --import ./blood/reference/library-tests/record.mjs --test test/rules.test.ts
//
// Each call a test makes becomes a step: the function, its arguments, and its result or its error
// text. A builder's calls are nested in their callbacks as the test wrote them. Nothing the
// library calls by itself is recorded. The steps are replayed by the Blood tests beside this
// file. This goes with src/ and test/.
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import nodeTest from "node:test";
import { types } from "node:util";
import { inflateSync } from "node:zlib";

const root = new URL("../../../", import.meta.url).href;
const { toSVG } = await import(new URL("src/index.ts", root).href);
const { READ_PAPER, READ_PLOT_SCALE } = await import(new URL("src/picture-marks.ts", root).href);
const testFile = process.argv[1] ? new URL(process.argv[1], "file://" + process.cwd() + "/").href : "";
const active = testFile.includes("/test/");
const out = process.env.TSDRAFT_RECORD;

let current;
let steps;
let limit;
let depth = 0;
const refs = new WeakMap();
const targets = new WeakMap();
const written = new Set();

function emit(line) {
  appendFileSync(out, JSON.stringify(line) + "\n");
}

const sha = (data) => createHash("sha256").update(data).digest("hex").slice(0, 24);


// The most a value may hold. Tests of bounded work share one list between thousands of places,
// which JSON writes out. Blood reads no drawing of more than 16 MiB.
const MOST = testFile.endsWith("/bounded.test.ts") ? 16_000_000 : 6_000_000;
let room = 0;

// The most text one function's calls may take in one test. A test that makes thousands of random
// calls keeps this much of them and the number left out.
const SHARE = testFile.endsWith("/bounded.test.ts") ? 1e9 : 500_000;
let spent = new Map();

// The tests of bounded work check the library's boxes with walks of their own. What those walks ask
// of the library is left out, and each box is recorded as the one call that gives it.
const WALKS = testFile.endsWith("/bounded.test.ts")
  ? ["format.written", "blocks.mapPoint", "blocks.eachDrawn", "blocks.blocksByKey", "blocks.referencedByKey",
     "measure.measureText", "measureText", "polylineBox", "extents.boxer"]
  : [];

function boxed(boxer) {
  return (...given) => {
    const [textStyles, blocks, isHidden, isFrozen, xrefs, dimensionStyles, leaderStyles, , , tableStyles] = given;
    return new Proxy(boxer(...given), {
      apply(box, _, [entities]) {
        const off = layersOf(isHidden, entities, blocks);
        const frozen = layersOf(isFrozen, entities, blocks);
        // The DXF's extents hold every layer. A box without some is the one a picture is drawn in.
        if (off.length || frozen.length) {
          pictured({ textStyles, blocks, dimensionStyles, leaderStyles, tableStyles, entities }, off, frozen);
          return box(entities);
        }
        let own;
        const args = [entities, textStyles, blocks, undefined, undefined, xrefs, dimensionStyles, leaderStyles, undefined, tableStyles];
        step("extents.extents", undefined, args, () => (own = box(entities)) ?? [0, 0, 1, 1]);
        return own;
      },
    });
  };
}

function pictured(parts, off, frozen) {
  const names = layersOf(() => true, parts.entities, parts.blocks);
  const layers = [...new Set(["0", ...names])].map((name) => ({
    name, color: 7, ...(off.includes(name) && { off: true }), ...(frozen.includes(name) && { frozen: true }),
  }));
  const drawing = JSON.parse(JSON.stringify({ format: 0, units: "in", dxf: "R2018", layers, ...parts }));
  try {
    step("toSVG", undefined, [drawing], ([d]) => toSVG(d));
  } catch {
    // The refusal is recorded.
  }
}

// The layers a function of a layer says yes to, of those a list of entities and blocks names.
function layersOf(fn, ...lists) {
  if (!fn) return [];
  const names = new Set(JSON.stringify(lists).match(/(?<="layer":")[^"]*/g));
  return [...names].filter((name) => fn({ name }));
}

class Large extends Error {}

// A read's picture holds each layout's paper under a symbol. An argument shows it under the plain
// names Blood's picture of a read uses. A result is left as the test sees it.
let shown = false;

function paperOf(value) {
  const paper = value[READ_PAPER];
  if (!shown || !paper) return {};
  const scale = value[READ_PLOT_SCALE];
  return {
    _media: paper.media, _w: paper.width, _h: paper.height, _in: paper.units === "in",
    _turn: paper.medium.rotation === 1,
    ...(scale !== undefined && { _plotScale: scale }),
  };
}

/** A value as JSON, or {"$": "large"}. */
function encode(value, notes, argument = false) {
  // A long text or file the reference gives is kept as its hashes.
  room = !argument && (typeof value === "string" || value instanceof Uint8Array) ? Infinity : MOST;
  shown = argument;
  try {
    return coded(value, notes, []);
  } catch (error) {
    if (!(error instanceof Large)) throw error;
    notes.add("large");
    return { $: "large" };
  }
}

// What JSON has no form for is {"$": word}, and the word is noted on the step.
function coded(value, notes, seen) {
  room -= typeof value === "string" ? value.length + 3 : 6;
  if (room < 0) throw new Large();
  if (value === undefined) { notes.add("undefined"); return { $: "undefined" }; }
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (!value.isWellFormed()) { notes.add("surrogate"); return { $: "surrogate", units: [...Array(value.length).keys()].map((i) => value.charCodeAt(i)) }; }
    return value;
  }
  if (typeof value === "number") {
    if (Object.is(value, -0)) return { $: "-0" };
    if (Number.isFinite(value)) return value;
    notes.add("number");
    return { $: String(value) };
  }
  if (typeof value === "bigint") { notes.add("bigint"); return { $: "bigint", value: String(value) }; }
  if (typeof value === "symbol") { notes.add("symbol"); return { $: "symbol" }; }
  if (typeof value === "function") { notes.add("function"); return { $: "function" }; }
  if (refs.has(value)) return { $: "ref", id: refs.get(value) };
  // A test that counts reads must not count this one.
  if (types.isProxy(value)) { notes.add("proxy"); return { $: "proxy" }; }
  if (value instanceof Uint8Array) room -= value.length;
  if (room < 0) throw new Large();
  if (value instanceof Uint8Array) return { $: "bytes", base64: Buffer.from(value).toString("base64") };
  if (value instanceof Error) return { $: "error", name: value.name, message: value.message };
  if (seen.includes(value)) { notes.add("cycle"); return { $: "cycle" }; }
  const under = [...seen, value];
  if (value instanceof Map) return { $: "map", entries: [...value].map((e) => coded(e, notes, under)) };
  if (value instanceof Set) return { $: "set", items: [...value].map((e) => coded(e, notes, under)) };
  if (value instanceof Promise) { notes.add("promise"); return { $: "promise" }; }
  if (Array.isArray(value)) {
    if (value.length * 6 > room && value.length <= 100_000_000) throw new Large();
    if (value.length > 100_000_000) { notes.add("slots"); return { $: "slots", length: value.length }; }
    const list = [];
    if (Object.keys(value).length > value.length) notes.add("keys");
    for (let i = 0; i < value.length; i++) {
      if (value.length < 10_000 && Object.getOwnPropertyDescriptor(value, i)?.get) {
        notes.add("getter");
        list.push({ $: "getter" });
        continue;
      }
      if (!(i in value)) { notes.add("hole"); list.push({ $: "hole" }); } else list.push(coded(value[i], notes, under));
    }
    return list;
  }
  // A field may be called __proto__, which an assignment takes for the object's own.
  const fields = Object.keys(value).includes("__proto__") ? Object.create(null) : {};
  let live = false;
  for (const key of Object.keys(value)) {
    room -= key.length + 4;
    const own = Object.getOwnPropertyDescriptor(value, key);
    if (own.get) { notes.add("getter"); fields[key] = { $: "getter" }; continue; }
    if (typeof own.value === "function") live = true;
    // Where in this file a call was made says nothing about the test.
    if (key === "call" && own.value && typeof own.value === "object" && "line" in own.value) continue;
    if (own.value === undefined) { notes.add("undefined"); fields[key] = { $: "undefined" }; continue; }
    fields[key] = coded(own.value, notes, under);
  }
  Object.assign(fields, paperOf(value));
  const proto = Object.getPrototypeOf(value);
  if (live || (proto !== Object.prototype && proto !== null)) {
    const id = ids.get(value) ?? "o" + ++made;
    ids.set(value, id);
    if (proto !== Object.prototype && proto !== null && !live) fields.$class = proto.constructor?.name;
    return { $: "object", id, fields };
  }
  return fields;
}

let made = 0;
const ids = new WeakMap();

let cost = 0;

// Values of some size are kept once, by hash.
function pooled(value) {
  const text = JSON.stringify(value);
  if (text.length < 1500) return value;
  const id = sha(text);
  if (!written.has(id)) {
    written.add(id);
    cost += text.length;
    emit({ value: id, json: value });
  }
  return { $: "value", id };
}

function real(value) {
  return value !== null && typeof value === "object" && targets.has(value) ? targets.get(value) : value;
}

function unproxied(value, wrapFn) {
  if (typeof value === "function" && wrapFn) return wrapFn(value);
  return real(value);
}

// An inspection asks its caller which texts and leaders concern it, and which text is a leader's
// note. What the test answered is kept: the entities it picked, and each leader's note.
function asked(name, args, mine) {
  // A cloud's route gives its outline when the edit is built.
  if (name === "cloud" && typeof args[1]?.route === "function") {
    const { route } = args[1];
    mine.routes = [];
    const kept = (target) => {
      const outline = route(target);
      mine.routes.push(outline.map((p) => [...p]));
      return outline;
    };
    return [args[0], { ...args[1], route: kept }, ...args.slice(2)];
  }
  const at = { "inspect.inspectWithin": 3, "inspect.inspectTextConcerning": 2 }[name];
  if (at === undefined || typeof args[at] !== "function") return args;
  const [picks, notes] = [new Map(), new Map()];
  mine.picks = [];
  const given = [...args];
  given[at] = (layout, place) => {
    const yes = args[at](layout, place);
    const pick = [layout ?? "", place.entity, place.attribute ?? ""];
    if (yes && !picks.has(String(pick))) {
      picks.set(String(pick), pick);
      mine.picks.push(pick);
    }
    return yes;
  };
  const noteOf = args[at + 1]?.noteOf;
  if (noteOf) {
    mine.notesOf = [];
    given[at + 1] = {
      ...args[at + 1],
      noteOf(layout, leader) {
        const note = noteOf(layout, leader);
        if (note && !notes.has(leader.entity)) {
          notes.set(leader.entity, true);
          mine.notesOf.push([leader.entity, note.entity]);
        }
        return note;
      },
    };
  }
  return given;
}

function step(name, owner, args, run) {
  // A call from inside the library, or outside any test, is not the test's own.
  if (!steps || depth > 0 || name.startsWith("guards.")) return run(args);
  const share = owner ? undefined : spent.get(name);
  if (share && share.used > SHARE) {
    share.more ??= steps[steps.push({ fn: "$more", of: name, count: 0 }) - 1];
    share.more.count++;
    return run(args);
  }
  const notes = new Set();
  cost = 0;
  const encoded = args.map((a) => pooled(encode(real(a), notes, true)));
  const mine = { fn: name, args: encoded };
  if (owner) mine.on = owner;
  if (limit) mine.ms = limit;
  const list = steps;
  list.push(mine);
  const callbacks = asked(name, args, mine).map((a) =>
    unproxied(a, mine.picks ? undefined : (fn) =>
      function (...given) {
        const saved = [steps, depth];
        const body = (mine.body ??= []);
        steps = body;
        depth = 0;
        try {
          // The sheet a layout gives its callback, an edit and the space it draws in take calls as
          // the builder does.
          return fn.apply(
            this,
            given.map((g) => proxies.get(g) ?? (draws(g) ? builderProxy(g, "s" + ++builders) : g)),
          );
        } finally {
          [steps, depth] = saved;
        }
      },
    ),
  );
  if (notes.size) mine.notes = [...notes];
  const count = () => {
    const now = spent.get(name) ?? { used: 0 };
    now.used += cost + JSON.stringify(mine).length;
    spent.set(name, now);
  };
  const finish = (result) => {
    const kinds = new Set();
    if (result === owner?.self) return result;
    const packed = result instanceof Uint8Array && typeof args[1]?.deflate === "function";
    if (packed) mine.inflated = true;
    mine.result = pooled(encode(packed ? pdfPlain(result) : result, kinds));
    if (kinds.size) mine.resultNotes = [...kinds];
    if (!owner) count();
    return result;
  };
  const failed = (error) => {
    mine.error = { name: error?.name, message: String(error?.message ?? error) };
    if (error?.diagnostics) mine.error.diagnostics = pooled(encode(error.diagnostics, new Set()));
    if (!owner) count();
  };
  depth++;
  let result;
  try {
    result = run(callbacks);
  } catch (error) {
    depth--;
    failed(error);
    throw error;
  }
  depth--;
  if (result instanceof Promise) {
    mine.async = true;
    return result.then(finish, (error) => {
      failed(error);
      throw error;
    });
  }
  return finish(result);
}

// A PDF up to its table of objects, with each stream inflated and without the length of each, so
// that two compressors can be told apart from two pictures. pdf_plain in Blood has the same.
function pdfPlain(bytes) {
  const pdf = Buffer.from(bytes);
  const end = pdf.lastIndexOf("\nxref\n");
  const out = [];
  let from = 0;
  for (let at; (at = pdf.indexOf("\nstream\n", from)) >= 0 && at < end; ) {
    const head = pdf.subarray(from, at).toString("latin1");
    const size = Number(/\/Length (\d+)/.exec(head)[1]);
    const start = at + 8;
    const data = pdf.subarray(start, start + size);
    const packed = head.includes("/FlateDecode");
    out.push(Buffer.from((packed ? head.replace(/\/Length \d+/, "/Length ") : head) + "\nstream\n", "latin1"));
    out.push(packed ? inflated(data) : data);
    from = start + size;
  }
  return new Uint8Array(Buffer.concat([...out, pdf.subarray(from, end)]));
}

// The data of a broken PNG goes into the PDF as it is.
function inflated(data) {
  try {
    return inflateSync(data);
  } catch {
    return data;
  }
}

const draws = (g) =>
  g !== null && typeof g === "object" && !refs.has(g) && (typeof g.viewport === "function" || typeof g.leaderStyle === "function");

let builders = 0;
// An edit gives the same builder to each callback that draws in one space.
const proxies = new WeakMap();

// The library reads where a call was made from the stack. The frames of this file are left out.
let outer;
const capture = Error.captureStackTrace;
Error.captureStackTrace = (held, method) => capture(held, outer ?? method);

function from(method, run) {
  const saved = outer;
  outer = method;
  try {
    return run();
  } finally {
    outer = saved;
  }
}

function builderProxy(target, id) {
  const cache = new Map();
  // An edit locks the methods its spaces refuse, and a proxy of the target itself must give those as they are.
  const proxy = new Proxy(Object.create(Object.getPrototypeOf(target)), {
    get(_, key) {
      const t = target;
      const value = Reflect.get(t, key, t);
      if (typeof value !== "function" || typeof key === "symbol") return value;
      if (!cache.has(key)) {
        const method = (...args) => {
          let same = false;
          const got = from(method, () => step(String(key), id, args, (given) => {
            const r = value.apply(t, given);
            same = r === t;
            return same ? undefined : r;
          }));
          // An edit's revision takes calls of its own.
          if (key === "revision" && got) return builderProxy(got, "s" + ++builders);
          return same ? proxy : got;
        };
        cache.set(key, method);
      }
      return cache.get(key);
    },
  });
  refs.set(target, id);
  refs.set(proxy, id);
  targets.set(proxy, target);
  if (id.startsWith("s")) proxies.set(target, proxy);
  return proxy;
}

const called = (file, name) => (file === "src/index.ts" ? name : file.replace(/^src\/|\.ts$/g, "") + "." + name);

function wrap(file, namespace) {
  const wrapped = {};
  for (const [name, value] of Object.entries(namespace)) {
    if (typeof value !== "function") wrapped[name] = value;
    else if (/^class\b/.test(Function.prototype.toString.call(value))) {
      wrapped[name] =
        name === "DrawingBuilder"
          ? new Proxy(value, { construct: (t, args, own) => made_builder((a) => Reflect.construct(t, a, own), args) })
          : value;
    } else if (name === "createDrawing") {
      const method = (...args) => from(method, () => made_builder((a) => value(...a), args));
      wrapped[name] = method;
    }
    else if (name === "editDrawing") {
      // An edit file is built from a read, and its function runs then. Each build is one step.
      wrapped[name] = (source, ...rest) => {
        const file = value(source, ...rest);
        return {
          ...file,
          build: (read, xrefs) =>
            step(name, undefined, [source, rest[0], read, xrefs], ([, draw, own, refs]) =>
              value(source, draw && Object.defineProperty(draw, "length", { value: rest[0].length })).build(own, refs)),
        };
      };
    }
    else if (WALKS.includes(called(file, name))) wrapped[name] = name === "boxer" ? boxed(value) : value;
    else {
      wrapped[name] = (...args) =>
        step(called(file, name), undefined, args, (a) => value(...a));
      Object.assign(wrapped[name], value);
    }
  }
  return wrapped;
}

function made_builder(make, args) {
  const id = "d" + ++builders;
  let target;
  step("createDrawing", id, args, (given) => {
    target = make(given);
  });
  return builderProxy(target, id);
}

const scanned = new Map();

if (active && out) {
  const text = readFileSync(new URL(testFile), "utf8");
  // The helpers tests share are part of the test: what they call is recorded too.
  const files = [testFile, ...[...text.matchAll(/from "(\.\/[^"]+)"/g)].map((m) => new URL(m[1], testFile).href)];
  for (const f of files) {
    if (f.endsWith("time-limit.ts")) continue;
    const src = readFileSync(new URL(f), "utf8");
    for (const m of src.matchAll(/from "((?:\.\.\/)+src\/[^"]+)"/g)) {
      const url = new URL(m[1], f).href;
      if (scanned.has(url)) continue;
      const namespace = await import(url);
      scanned.set(url, wrap(url.slice(root.length), namespace));
    }
  }
  const { within, timeLimit, cpuMs } = await import(root + "test/time-limit.ts");

  globalThis.recorder = {
    modules: scanned,
    limits: {
      cpuMs,
      timeLimit(ms) {
        if (steps) steps.push({ fn: "$limit", ms });
        return timeLimit(ms);
      },
      within(ms, fn) {
        const before = limit;
        limit = ms;
        try {
          return within(ms * 20, fn);
        } finally {
          limit = before;
        }
      },
    },
    test: Object.assign((...given) => {
      const name = given.find((g) => typeof g === "string");
      const options = given.find((g) => typeof g === "object") ?? {};
      const fn = given.find((g) => typeof g === "function");
      return nodeTest(name, options, async (t) => {
        current = name;
        steps = [];
        depth = 0;
        spent = new Map();
        const mine = steps;
        let failure;
        try {
          await fn(t);
        } catch (error) {
          failure = error;
        }
        steps = undefined;
        emit({ test: name, file: testFile.slice(root.length), steps: mine, ...(failure && { failed: String(failure.message) }) });
        if (failure) throw failure;
      });
    }, nodeTest),
  };

  const module = (expression, names) =>
    "data:text/javascript," + encodeURIComponent(`const m = ${expression}; export const { ${names.join(", ")} } = m;`);

  registerHooks({
    resolve(specifier, context, next) {
      const parent = context.parentURL ?? "";
      if (!files.includes(parent)) return next(specifier, context);
      if (specifier === "node:test" && parent === testFile)
        return { shortCircuit: true, url: module("{ test: globalThis.recorder.test }", ["test"]) };
      if (specifier.endsWith("/time-limit.ts"))
        return { shortCircuit: true, url: module("globalThis.recorder.limits", ["within", "timeLimit", "cpuMs"]) };
      if (specifier.startsWith(".")) {
        const url = new URL(specifier, parent).href;
        if (scanned.has(url))
          return {
            shortCircuit: true,
            url: module(`globalThis.recorder.modules.get(${JSON.stringify(url)})`, Object.keys(scanned.get(url))),
          };
      }
      return next(specifier, context);
    },
  });
}
