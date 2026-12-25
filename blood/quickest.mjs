// Which jobs of a drawing Blood does in the package, and which TypeScript. Blood takes about a tenth
// of a second to load and packs the drawing's JSON for each job, which takes longer than TypeScript
// takes to check plain lines and texts. It wins that back on text that has to be laid out, and on
// pictures of many entities or of a model that many viewports draw. The answers are the same either
// way, so a wrong guess costs time and nothing else. owners.md has the timings.
import { isNumber, isRecord, isString } from "../src/guards.ts";
import { isProxy } from "./proxy.mjs";
import * as tsdraft from "../src/index.ts";

/**
 * For each job, the time Blood saves on an entity, in that of a line or a table cell, and what it
 * has to save in all to win back its load. `pattern` is for a line of a hatch's pattern.
 */
const saved = {
  lint: { least: 1200, cell: 0.85, leader: 1, dimension: 1 },
  toDXF: { least: 1000, cell: 1, leader: 1.5, dimension: 1 },
  pictures: {
    least: 30_000,
    other: 1,
    text: 0.4,
    insert: 0.6,
    solid: 0.5,
    dimension: 8,
    leader: 16,
    cell: 14,
    pattern: 1,
  },
  plot: {
    least: 4000,
    other: 0.4,
    text: 0.4,
    insert: 3,
    solid: 0.7,
    leader: 4,
    cell: 3,
    pattern: 0.15,
  },
};

/**
 * What `lint` saves with the first dimension, leader or table, whose code TypeScript has yet to
 * compile, and what a drawing's viewports cost Blood. Where TypeScript draws the pictures, it does so
 * sooner after its own `lint`, so Blood's has to save more: `alone` without viewports, and
 * `framed` with them.
 */
const start = {
  dimension: 450,
  leader: 150,
  cell: 500,
  viewports: 1000,
  alone: 1500,
  framed: 6000,
};

/** What each entity costs Blood before it draws one, in the time it saves on a line. */
const cost = { entity: 4, dimension: 45, pattern: 10 };

/** The time of a line of a hatch's pattern, of each corner it is cut at, and of a dash of it. */
const patterned = { line: 0.8, corner: 0.05, dash: 0.14 };

/** The bytes of a DXF and of a DWG up to which TypeScript has read it before Blood is loaded. */
const least = { dxf: 1536 * 1024, dwg: 128 * 1024 };

/** The viewports that make a drawing with xrefs Blood's, as what an xref holds isn't known here. */
const views = 8;

/** The longest JSON of a drawing that the engine takes, `drawingLimit` in dwg-snapshot.mjs. */
const longest = 16 * 1024 * 1024;

/** The most entities of which a drawing's JSON is measured. */
const sampled = 100;

/** The most of a list's hatches whose patterns are measured, and of a loop's corners. */
const measured = { hatches: 1000, corners: 16 };

/** An own value, read without running any code of the drawing's. */
function valueOf(object, field) {
  if (!isRecord(object) || isProxy(object)) return;

  return Object.getOwnPropertyDescriptor(object, field)?.value;
}

/** An item of a list, read the same way. */
function itemOf(list, i) {
  if (!Array.isArray(list) || isProxy(list)) return;

  return Object.getOwnPropertyDescriptor(list, i)?.value;
}

/** A value that is a number, and NaN for any other, which no comparison below holds for. */
const number = (value) => (isNumber(value) ? value : NaN);

/** An own list, which is empty where it is missing. */
function listOf(object, field) {
  if (!isRecord(object) || isProxy(object)) return;

  if (!Object.hasOwn(object, field)) return field in object ? undefined : [];
  const value = valueOf(object, field);

  return Array.isArray(value) && !isProxy(value) ? value : undefined;
}

/** For each pattern of a drawing by name, how close its lines are, and its dashes. */
function patternsOf(drawing) {
  const patterns = new Map();

  for (const pattern of listOf(drawing, "patterns") ?? []) {
    let [lines, dashes] = [0, 0];

    for (const line of listOf(pattern, "lines") ?? []) {
      const across = 1 / Math.abs(number(itemOf(valueOf(line, "offset"), 1)));
      const parts = listOf(line, "dashes") ?? [];
      let length = 0;

      for (let i = 0; i < parts.length; i++) length += Math.abs(number(itemOf(parts, i)));
      lines += across;

      if (length > 0) dashes += (across * parts.length) / length;
    }

    patterns.set(valueOf(pattern, "name"), { lines, dashes });
  }

  return patterns;
}

/** The time of a hatch's pattern, in lines, going by its box. It is not a number for a wrong one. */
function patternWork(hatch, patterns) {
  const choice = valueOf(hatch, "pattern");
  const spacing = valueOf(choice, "spacing");
  const named = spacing === undefined;

  const { lines, dashes } = named
    ? (patterns.get(valueOf(choice, "name")) ?? { lines: 0, dashes: 0 })
    : { lines: (valueOf(choice, "crossed") === true ? 2 : 1) / number(spacing), dashes: 0 };

  const scale = named ? number(valueOf(choice, "scale") ?? 1) : 1;
  let [left, bottom, right, top] = [Infinity, Infinity, -Infinity, -Infinity];
  let corners = 0;

  for (const loop of listOf(hatch, "loops") ?? []) {
    const points = listOf(loop, "points") ?? [];
    corners += points.length;

    for (let i = 0; i < points.length; i += Math.ceil(points.length / measured.corners)) {
      const point = itemOf(points, i);
      const [x, y] = [number(itemOf(point, 0)), number(itemOf(point, 1))];
      left = Math.min(left, x);
      right = Math.max(right, x);
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
    }
  }

  const [width, height] = [right - left, top - bottom];
  const drawn = (Math.max(width, height) * lines) / scale;

  return (
    drawn * (patterned.line + patterned.corner * corners) +
    (patterned.dash * width * height * dashes) / scale ** 2
  );
}

/** The time of the patterns of some hatches, in lines. */
function patternsWork(hatches, patterns) {
  const step = Math.ceil(hatches.length / measured.hatches);
  let work = 0;

  for (let i = 0; i < hatches.length; i += step) work += step * patternWork(hatches[i], patterns);

  return work;
}

/** How many entities of each kind a list has, with the cells of its tables. */
function count(list) {
  const found = { other: 0, text: 0, insert: 0, solid: 0, dimension: 0, leader: 0, cell: 0 };
  const hatches = [];

  for (let i = 0; i < list.length; i++) {
    const entity = Object.getOwnPropertyDescriptor(list, i)?.value;
    const kind = valueOf(entity, "kind");

    if (kind === "text" || kind === "insert" || kind === "leader") found[kind]++;
    else if (kind === "hatch") hatches.push(entity);
    else if (kind === "table") {
      const rows = listOf(entity, "rows")?.length ?? 0;
      found.cell += rows * (listOf(entity, "columns")?.length ?? 0);
    } else if (isString(kind) && kind.endsWith("-dimension")) found.dimension++;
    else found.other++;
  }

  return { ...found, hatches, pattern: 0 };
}

/** The time Blood saves on what a list has, for a job. */
function savedOn(found, job) {
  let time = 0;

  for (const [kind, each] of Object.entries(saved[job]))
    if (kind !== "least") time += each * found[kind];

  return time;
}

/** True for a drawing whose JSON is over the engine's limit, going by some of its entities. */
function overLimit(lists, own, drawingBytes) {
  const step = Math.ceil(own / sampled);
  const entities = [];
  let next = 0;

  for (const list of lists) {
    for (; next < list.length; next += step) {
      const property = Object.getOwnPropertyDescriptor(list, next);

      if (!property || !("value" in property)) return false;
      entities.push(property.value);
    }

    next -= list.length;
  }

  const bytes = drawingBytes({ entities }, { omitUndefined: true })?.length;

  return bytes !== undefined && (bytes / entities.length) * own > longest;
}

const all = { lint: true, toDXF: true, pictures: true, checks: true, plot: true };

/** The answer of a function that runs at most once. */
function lazy(find) {
  let found;

  return () => (found ??= find());
}

/**
 * The jobs of a drawing that Blood is quicker at, also where the call is the first of its process
 * and has to load it. `checks` are the command's checks of texts and dimensions, where Blood is
 * quicker at leaders and tables only. `plot` is toPDF. A drawing that can't be read here goes to
 * Blood, which judges it for itself. `load` gives the engine, which is asked for only once a job
 * looks like Blood's, to measure the drawing's JSON. Without an engine no job is.
 */
export function bloodsJobs(drawing, load) {
  if (!isProxy) return all;
  const model = listOf(drawing, "entities");
  const lists = [model];
  let viewports = 0;

  for (const name of ["blocks", "layouts"]) {
    for (const space of listOf(drawing, name) ?? [undefined]) {
      lists.push(listOf(space, "entities"));
      viewports += listOf(space, "viewports")?.length ?? 0;
    }
  }

  if (!lists.every(Boolean)) return all;
  const own = lists.reduce((sum, list) => sum + list.length, 0);
  const counts = lists.map(count);
  const sum = (of) => counts.reduce((total, found) => total + of(found), 0);
  const [dimensions, notes] = [sum((f) => f.dimension), sum((f) => f.leader + f.cell / 3)];

  const within = lazy(() => {
    const engine = load();

    return engine !== undefined && !overLimit(lists, own, engine.drawingBytes);
  });

  const xrefs = listOf(drawing, "xrefs")?.length !== 0;

  const words = (job, more = 0) =>
    sum((found) => savedOn(found, job)) + more >= saved[job].least + own / 50 && within();

  // `lint` and `toDXF` don't draw hatches, whose patterns take a while to measure.
  const withPatterns = lazy(() => {
    if (!counts.some(({ hatches }) => hatches.length > 0)) return counts;
    const patterns = patternsOf(drawing);

    return counts.map((found) => {
      const hatches = found.hatches.filter((hatch) => valueOf(hatch, "pattern") !== undefined);
      const solid = found.hatches.length - hatches.length;

      return { ...found, hatches, solid, pattern: patternsWork(hatches, patterns) };
    });
  });

  // Each viewport draws the model again. A plot has the layouts alone.
  const drawn = (job, times) =>
    withPatterns().reduce((total, found) => total + savedOn(found, job), 0) +
    times * savedOn(withPatterns()[0], job);

  const pictures = lazy(() => {
    const costs =
      saved.pictures.least +
      cost.entity * own +
      cost.dimension * dimensions +
      cost.pattern * withPatterns().reduce((total, { hatches }) => total + hatches.length, 0);

    return (drawn("pictures", viewports) > costs || (xrefs && viewports > views)) && within();
  });

  return {
    get lint() {
      let more = viewports > 0 ? -start.viewports : 0;

      for (const kind of ["dimension", "leader", "cell"])
        if (sum((found) => found[kind]) > 0) more += start[kind];

      const alone = viewports > 0 ? start.framed : start.alone;

      return words("lint", more) && (pictures() || words("lint", more - alone));
    },
    get toDXF() {
      return words("toDXF");
    },
    get pictures() {
      return pictures();
    },
    get checks() {
      return notes >= own / 50 && dimensions <= own / 10 && pictures();
    },
    get plot() {
      return xrefs || drawn("plot", viewports - 1) > saved.plot.least;
    },
  };
}

const lengthOf = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype),
  "byteLength",
).get;

/** True for a file given whole, as text or bytes, of no more than `most`. */
function short(input, most) {
  if (isString(input)) return input.length <= most;

  return ArrayBuffer.isView(input) && !(input instanceof DataView) && lengthOf.call(input) <= most;
}

/** True for options that may give a picture, page or font, which take longer than a small drawing. */
function givesFiles(options) {
  if (options === undefined) return false;

  return (
    !isRecord(options) ||
    isProxy?.(options) ||
    ["images", "underlays", "fonts"].some((name) => Object.hasOwn(options, name))
  );
}

/**
 * The engine, with TypeScript for the jobs it is quicker at. `load` gives the engine and runs at the
 * first call that needs it, or gives nothing where its files are missing, and then TypeScript does
 * them all. `calls` are the public calls that Blood takes, and `methods` the command's own, whose last
 * argument is the reference in TypeScript.
 */
export function quickest(load, calls, methods) {
  const loaded = () => load(editors);

  const blood =
    (name) =>
    (...given) =>
      (loaded()?.[name] ?? tsdraft[name])(...given);

  // A call that gives a promise rejects it where the engine can't be loaded.
  const later = (name) => {
    const run = blood(name);

    return async (...given) => run(...given);
  };

  const ofCommand =
    (name) =>
    (...given) => {
      const run = loaded()?.[name];

      return run ? run(...given) : given.pop()(...given);
    };

  // The package's editors have to be there before the engine is, and to stay the same objects.
  const editorOf = (name) =>
    Object.fromEntries(
      Object.entries(tsdraft[name]).map(([key, own]) => {
        const run = (...given) => (loaded()?.[name][key] ?? own)(...given);

        return [key, key === "read" ? async (...given) => run(...given) : run];
      }),
    );

  const [dxfEditor, dwgEditor] = [editorOf("dxfEditor"), editorOf("dwgEditor")];

  const editors = {
    dxfEditor,
    dwgEditor,
    made: { dxfEditor: { ...dxfEditor }, dwgEditor: { ...dwgEditor } },
  };

  // What a drawing has is counted once, and again when its model has grown or shrunk. A drawing
  // changed in another way may go to the slower language.
  const known = new WeakMap();

  function jobs(drawing) {
    // Node 22.0 to 22.2 can't tell a proxy, so nothing of a drawing is read here.
    if (!isProxy || !isRecord(drawing)) return bloodsJobs(drawing, loaded);
    const size = listOf(drawing, "entities")?.length;
    const before = known.get(drawing);

    if (before && before.size === size) return before.jobs;
    const found = bloodsJobs(drawing, loaded);
    known.set(drawing, { size, jobs: found });

    return found;
  }

  const [lint, toDXF, toPDF] = ["lint", "toDXF", "toPDF"].map(blood);
  const [readDXF, readDWG, checkEditedCopy] = ["readDXF", "readDWG", "checkEditedCopy"].map(later);
  const inOneRun = ofCommand("inOneRun");

  const checks = Object.fromEntries(
    [
      ["textWarnings", "checks"],
      ["dimensionWarnings", "checks"],
      ["drawingSummaries", "pictures"],
    ].map(([name, job]) => {
      const run = ofCommand(name);

      return [
        name,
        (library, drawing, ...given) =>
          jobs(drawing)[job]
            ? run(library, drawing, ...given)
            : given.pop()(library, drawing, ...given),
      ];
    }),
  );

  return {
    ...Object.fromEntries(calls.map((name) => [name, blood(name)])),
    ...Object.fromEntries(methods.map((name) => [name, ofCommand(name)])),
    ...checks,
    dxfEditor,
    dwgEditor,
    lint: (drawing, options) => (jobs(drawing).lint ? lint : tsdraft.lint)(drawing, options),
    toDXF: (drawing, options) => (jobs(drawing).toDXF ? toDXF : tsdraft.toDXF)(drawing, options),
    toPDF: (drawing, options) =>
      (givesFiles(options) || jobs(drawing).plot ? toPDF : tsdraft.toPDF)(drawing, options),
    readDXF: (input, options) =>
      (isProxy && short(input, least.dxf) ? tsdraft.readDXF : readDXF)(input, options),
    readDWG: (input, options) =>
      (isProxy && short(input, least.dwg) ? tsdraft.readDWG : readDWG)(input, options),
    // Of a DWG the engine leaves it to TypeScript, and of an editor it doesn't know.
    checkEditedCopy: (editor, ...given) =>
      (editor === dxfEditor || editor === tsdraft.dxfEditor
        ? checkEditedCopy
        : tsdraft.checkEditedCopy)(editor, ...given),
    inOneRun: (library, drawing, given, job, reference) =>
      jobs(drawing).pictures ? inOneRun(library, drawing, given, job, reference) : job(),
    drawingPictures: (drawing, options) =>
      jobs(drawing).pictures ? loaded()?.drawingPictures(drawing, options) : undefined,
  };
}
