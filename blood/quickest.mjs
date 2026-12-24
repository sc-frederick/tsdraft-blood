// Which jobs of a drawing Blood does in the package, and which TypeScript. Blood takes about a tenth
// of a second to load and packs the drawing's JSON for each job, which takes longer than TypeScript
// takes to check plain lines and texts. It wins that back on text that has to be laid out, and on
// pictures of many entities or of a model that many viewports draw. The answers are the same either
// way, so a wrong guess costs time and nothing else. owners.md has the timings.
import { isRecord, isString } from "../src/guards.ts";
import { drawingBytes, drawingLimit } from "./dwg-snapshot.mjs";
import { isProxy } from "./proxy.mjs";
import * as tsdraft from "../src/index.ts";

/**
 * The time TypeScript takes to draw an entity, in that of a line. Others count as one. A hatch's
 * pattern can draw a few lines or many thousands, so it counts for many.
 */
const weights = { insert: 2, dimension: 2.5, leader: 8, cell: 4, pattern: 1000 };

/** The lines that TypeScript draws while Blood loads, and while Blood packs one. */
const load = 30_000;
const pack = 2;

/** The viewports that make a drawing with xrefs Blood's, as what an xref holds isn't known here. */
const views = 8;

/** The most entities of which a drawing's JSON is measured. */
const sampled = 100;

/** An own value, read without running any code of the drawing's. */
function valueOf(object, field) {
  if (!isRecord(object) || isProxy(object)) return;

  return Object.getOwnPropertyDescriptor(object, field)?.value;
}

/** An own list, which is empty where it is missing. */
function listOf(object, field) {
  if (!isRecord(object) || isProxy(object)) return;

  if (!Object.hasOwn(object, field)) return field in object ? undefined : [];
  const value = valueOf(object, field);

  return Array.isArray(value) && !isProxy(value) ? value : undefined;
}

/** The entities of a list, its leaders with thirds of table cells, and the time to draw all in lines. */
function count(list) {
  const found = { own: list.length, notes: 0, dimensions: 0, work: list.length };

  for (let i = 0; i < list.length; i++) {
    const entity = Object.getOwnPropertyDescriptor(list, i)?.value;
    const kind = valueOf(entity, "kind");

    if (kind === "insert") found.work += weights.insert - 1;
    else if (kind === "hatch") {
      if (valueOf(entity, "pattern") !== undefined) found.work += weights.pattern;
    } else if (kind === "leader") {
      found.notes++;
      found.work += weights.leader - 1;
    } else if (kind === "table") {
      const rows = listOf(entity, "rows")?.length ?? 0;
      const cells = rows * (listOf(entity, "columns")?.length ?? 0);
      found.notes += cells / 3;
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

const all = { text: true, pictures: true, checks: true };
const none = { text: false, pictures: false, checks: false };

/**
 * The jobs of a drawing that Blood is quicker at. `text` is lint and toDXF, for which viewports
 * change nothing. `checks` are the command's checks of texts and dimensions, where Blood is quicker
 * at leaders and tables only. A drawing that can't be read here goes to Blood, which judges it for itself.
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
  const [notes, dimensions] = [sum("notes"), sum("dimensions")];
  const enough = 400 + own / 50;
  const text = notes + dimensions >= enough;
  const work = sum("work") + viewports * counts[0].work;
  const xrefs = listOf(drawing, "xrefs")?.length !== 0;
  const pictures = notes >= enough || work > load + pack * own || (xrefs && viewports > views);

  if (!(text || pictures) || overLimit(lists, own)) return none;

  return { text, pictures, checks: pictures && notes >= own / 50 && dimensions <= own / 10 };
}

/** The engine, with TypeScript for the jobs it is quicker at. */
export function quickest(engine) {
  const { lint, toDXF, inOneRun, drawingPictures } = engine;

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
    lint: (drawing, options) => (jobs(drawing).text ? lint : tsdraft.lint)(drawing, options),
    toDXF: (drawing, options) => (jobs(drawing).text ? toDXF : tsdraft.toDXF)(drawing, options),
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
