// Which jobs of a drawing Blood does in the package, and which TypeScript. Blood takes about a tenth
// of a second to load and packs the drawing's JSON for each job, which takes longer than TypeScript
// takes to check plain lines and texts. It wins that back on text that has to be laid out, and on
// pictures of many entities or of a model that many viewports draw. The answers are the same either
// way, so a wrong guess costs time and nothing else. owners.md has the timings.
import { isNumber, isRecord, isString } from "../src/guards.ts";
import { drawingBytes, drawingLimit } from "./dwg-snapshot.mjs";
import { isProxy } from "./proxy.mjs";
import * as tsdraft from "../src/index.ts";

/** The time Blood saves on drawing an entity, in that of a line. Others count as one. */
const weights = { text: 0.4, insert: 0.6, dimension: 8, leader: 16, cell: 14 };

/** The same for a line of a hatch's pattern, for each corner it is cut at, and for a dash of it. */
const patterned = { line: 0.8, corner: 0.05, dash: 0.14 };

/** The lines it has to draw to win back its load, and what each entity costs it before it draws one. */
const load = 30_000;
const cost = { entity: 4, dimension: 34, pattern: 10 };

/**
 * The table cells that lint and toDXF have to lay out to win back Blood's load, with one more for
 * every 50 entities, and those that a leader and a dimension count for.
 */
const laidOut = {
  lint: { least: 1600, leader: 1, dimension: 1 },
  toDXF: { least: 1000, leader: 1.5, dimension: 1 },
};

/** The lines drawn, bytes of DXF and bytes of DWG up to which TypeScript ends before Blood is loaded. */
const least = { plot: 4000, dxf: 256 * 1024, dwg: 32 * 1024 };

/** The viewports that make a drawing with xrefs Blood's, as what an xref holds isn't known here. */
const views = 8;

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

/** The time Blood saves on a hatch's pattern, in that of a line: from its box, and not a number for a wrong one. */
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

/** The time Blood saves on the patterns of a list's hatches, which `count` found, in that of a line. */
function patternsWork(hatches, patterns) {
  const step = Math.ceil(hatches.length / measured.hatches);
  let work = 0;

  for (let i = 0; i < hatches.length; i += step) work += step * patternWork(hatches[i], patterns);

  return work;
}

/** The entities of a list, those with text to lay out, and the time to draw all in lines. */
function count(list) {
  const found = {
    own: list.length,
    cells: 0,
    leaders: 0,
    dimensions: 0,
    work: list.length,
    hatches: [],
  };

  for (let i = 0; i < list.length; i++) {
    const entity = Object.getOwnPropertyDescriptor(list, i)?.value;
    const kind = valueOf(entity, "kind");

    if (kind === "text" || kind === "insert") found.work += weights[kind] - 1;
    else if (kind === "hatch") {
      if (valueOf(entity, "pattern") !== undefined) found.hatches.push(entity);
    } else if (kind === "leader") {
      found.leaders++;
      found.work += weights.leader - 1;
    } else if (kind === "table") {
      const rows = listOf(entity, "rows")?.length ?? 0;
      const cells = rows * (listOf(entity, "columns")?.length ?? 0);
      found.cells += cells;
      found.work += weights.cell * cells;
    } else if (isString(kind) && kind.endsWith("-dimension")) {
      found.dimensions++;
      found.work += weights.dimension - 1;
    }
  }

  return found;
}

/** True for a drawing whose JSON is over the engine's limit, going by some of its entities. */
function overLimit(lists, own) {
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

  return bytes !== undefined && (bytes / entities.length) * own > drawingLimit;
}

const all = { lint: true, toDXF: true, pictures: true, checks: true, plot: true };
const none = { lint: false, toDXF: false, pictures: false, checks: false };

/**
 * The jobs of a drawing that Blood is quicker at, also where the call is the first of its process
 * and has to load it. `checks` are the command's checks of texts and dimensions, where Blood is
 * quicker at leaders and tables only. `plot` is toPDF. A drawing that can't be read here goes to
 * Blood, which judges it for itself.
 */
export function bloodsJobs(drawing) {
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
  const counts = lists.map(count);
  const sum = (field) => counts.reduce((total, found) => total + found[field], 0);
  const own = sum("own");
  const [cells, leaders, dimensions] = [sum("cells"), sum("leaders"), sum("dimensions")];

  const [lint, toDXF] = [laidOut.lint, laidOut.toDXF].map(
    ({ least, leader, dimension }) =>
      cells + leader * leaders + dimension * dimensions >= least + own / 50,
  );

  let work = sum("work") + viewports * counts[0].work;
  let costs = load + cost.entity * own + cost.dimension * dimensions;

  if (counts.some(({ hatches }) => hatches.length > 0)) {
    const patterns = patternsOf(drawing);

    for (const [i, { hatches }] of counts.entries()) {
      work += (i === 0 ? 1 + viewports : 1) * patternsWork(hatches, patterns);
      costs += cost.pattern * hatches.length;
    }
  }

  const xrefs = listOf(drawing, "xrefs")?.length !== 0;
  const pictures = work > costs || (xrefs && viewports > views);

  const plot = work > least.plot || xrefs;

  if (!(toDXF || pictures) || overLimit(lists, own)) return { ...none, plot };
  const checks = pictures && leaders + cells / 3 >= own / 50 && dimensions <= own / 10;

  return { lint, toDXF, pictures, checks, plot };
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

/** The engine, with TypeScript for the jobs it is quicker at. */
export function quickest(engine) {
  const { lint, toDXF, toPDF, readDXF, readDWG, inOneRun, drawingPictures } = engine;

  // Nothing changes the drawing of a run while the run lasts.
  let run;

  const jobs = (drawing) => (run?.drawing === drawing ? run.jobs : bloodsJobs(drawing));

  const checks = Object.fromEntries(
    [
      ["textWarnings", "checks"],
      ["dimensionWarnings", "checks"],
      ["drawingSummaries", "pictures"],
    ].map(([name, job]) => [
      name,
      (library, drawing, ...given) =>
        jobs(drawing)[job]
          ? engine[name](library, drawing, ...given)
          : given.pop()(library, drawing, ...given),
    ]),
  );

  return {
    ...engine,
    ...checks,
    lint: (drawing, options) => (jobs(drawing).lint ? lint : tsdraft.lint)(drawing, options),
    toDXF: (drawing, options) => (jobs(drawing).toDXF ? toDXF : tsdraft.toDXF)(drawing, options),
    toPDF: (drawing, options) =>
      (givesFiles(options) || jobs(drawing).plot ? toPDF : tsdraft.toPDF)(drawing, options),
    readDXF: (input, options) =>
      (isProxy && short(input, least.dxf) ? tsdraft.readDXF : readDXF)(input, options),
    readDWG: (input, options) =>
      (isProxy && short(input, least.dwg) ? tsdraft.readDWG : readDWG)(input, options),
    inOneRun(library, drawing, given, job, reference) {
      const outer = run;
      run = { drawing, jobs: jobs(drawing) };

      try {
        return run.jobs.pictures ? inOneRun(library, drawing, given, job, reference) : job();
      } finally {
        run = outer;
      }
    },
    drawingPictures: (drawing, options) =>
      jobs(drawing).pictures ? drawingPictures(drawing, options) : undefined,
  };
}
