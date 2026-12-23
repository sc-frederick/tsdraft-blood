// Keep host objects and callback results live. The Blood planner addresses
// the original drawings and records by their space and position.
import { isBigint, isString, isObjectOrArray, isNumber } from "../src/guards.ts";
import { layerKey } from "../src/layers.ts";
import { idKey } from "../src/rules.ts";
import { toDXF } from "../src/dxf.ts";
import { readDXFNow } from "../src/read/dxf.ts";
import { textOnce } from "../src/read/groups.ts";
import { textFontOf } from "../src/text-font.ts";
import { leaderTargets } from "../src/picture-marks.ts";
import { sha256Text } from "../src/sha256.ts";
import { drawnDwg, handlesOf } from "../src/write/dwg/drawn.ts";
import {
  drawingImages,
  imageDefinitions,
  writtenImagePath,
  IMAGE_DICTIONARY,
} from "../src/images.ts";
import { drawingUnderlays, underlayDefinitions, UNDERLAY_DICTIONARY } from "../src/underlays.ts";
import {
  drawnSpaces,
  drawnRecords,
  refersBy,
  planRecord,
  planAdditions,
} from "../src/edit/additions.ts";
import { readAdditionsFile, addedOf } from "../src/edit/added.ts";
import { addedBlocks } from "../src/edit/checks.ts";
import { isStandIn } from "../src/edit/file-tables.ts";
import { indexRead } from "../src/edit/reach.ts";
import { replacement, placeId } from "../src/edit/replaced.ts";
import { EditError } from "../src/edit/model.ts";
import { copyPlan } from "../src/edit/copy.ts";
import { markHash } from "../src/edit/marks.ts";
import { placedText } from "../src/edit/text-change.ts";
import { readBytes, plainBytes, isProxy } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decoder = new TextDecoder("utf-8", { fatal: true });
const declined = Symbol("unsupported addition");
const limit = 64 * 1024 * 1024;

const tables = [
  "layers",
  "linetypes",
  "textStyles",
  "dimensionStyles",
  "leaderStyles",
  "tableStyles",
  "images",
  "underlays",
  "blocks",
];

const dictionaries = [
  ["leaderStyles", "ACAD_MLEADERSTYLE", "?MLEADERSTYLE"],
  ["tableStyles", "ACAD_TABLESTYLE", "?TABLESTYLE"],
  ["images", IMAGE_DICTIONARY, "?IMAGEDEF"],
  ["underlays", UNDERLAY_DICTIONARY, "?PDFDEFINITION"],
];

function attempt(run, standard) {
  try {
    return run();
  } catch (error) {
    if (error !== declined) throw error;

    return standard();
  }
}

function hex(seed) {
  if (!isBigint(seed) || seed < 0n || seed >> 4096n) throw declined;

  return seed.toString(16).toUpperCase();
}

function property(value, key) {
  if (!isObjectOrArray(value) || isProxy?.(value)) throw declined;
  const descriptor = Object.getOwnPropertyDescriptor(value, key);

  if (!descriptor && !(key in value)) return;

  if (!descriptor || !("value" in descriptor)) throw declined;

  return descriptor.value;
}

function project(list, visit) {
  if (
    isProxy?.(list) ||
    !Array.isArray(list) ||
    list.length > 1000000 ||
    Object.getPrototypeOf(list) !== Array.prototype ||
    Object.hasOwn(list, Symbol.iterator)
  )
    throw declined;
  const out = [];

  for (let i = 0; i < list.length; i++) out.push(visit(property(list, i)));

  return out;
}

function blockHandles(read) {
  return project(property(read, "blocks"), (b) => {
    const h = property(b, "handle");

    return isString(h) ? h : null;
  });
}

function fileOf(ask, read) {
  const dwg = property(read, "fileFormat") === "dwg";
  const seed = property(property(read, "header"), "handseed");

  if (seed !== undefined && !isString(seed)) throw declined;
  const packet = { seed, dwg };
  const handles = [];
  const tableHandles = [];
  const valid = seed !== undefined && /^[0-9A-Fa-f]{1,16}$/.test(seed) && !/^0+$/.test(seed);

  for (const key of [...tables, "xrefs"]) {
    const named = !dictionaries.some(([k]) => k === key);

    if (!valid && !named) continue;
    const list = property(read, key);

    const rows = project(key === "leaderStyles" ? (list ?? []) : list, (item) => {
      if (key === "blocks" && property(item, "anonymous")) return { anonymous: true };
      const handle = property(item, "handle");

      if (handle !== undefined && !isString(handle)) throw declined;

      if (key !== "blocks" && handle !== undefined) tableHandles.push(handle);

      if (!named) return;
      const name = property(item, "name");

      if (!isString(name)) throw declined;

      return { name, handle };
    });

    if (named) packet[key] = rows;
  }

  if (valid) {
    const index = indexRead(read);

    for (const keys of [index.byHandle.keys(), index.blocksByHandle.keys(), tableHandles])
      for (const h of keys) handles.push(h);

    for (const layout of read.layouts)
      for (const v of layout.viewports) if (v.handle !== undefined) handles.push(v.handle);
  }

  const data = ask("readAdditionsFile", { ...packet, handles });

  if (data.missing)
    throw new EditError("The file states no $HANDSEED, which an addition's handle is counted from");

  if (data.taken !== undefined)
    throw new EditError(
      `The file's $HANDSEED, ${seed}, is not above its handle ${data.taken}, so an addition's handle could be one the file holds`,
    );
  const records = new Map(data.records);

  return {
    handseed: BigInt("0x" + data.seed),
    record: (table, name) => records.get(`${table}:${name}`),
    space: (layout) =>
      layout === undefined || read.layouts.some((l) => layerKey(l.name) === layerKey(layout))
        ? "?"
        : undefined,
    root: "?ROOT",
    entries(dictionary) {
      if (dictionary === "?ROOT")
        return new Map(
          dictionaries
            .values()
            .filter(([key]) => read[key]?.length)
            .map(([, entry, handle]) => [entry, handle]),
        );
      const row = dictionaries.find(([, , handle]) => handle === dictionary);

      if (row) return new Map((read[row[0]] ?? []).map((item) => [item.name, item.handle ?? "?"]));
    },
    classes: new Set(),
    ...(dwg && { writes: (drawing) => handlesOf(drawnDwg(drawing)) }),
  };
}

function recordOf(ask, plan, file, name) {
  const first = plan.handseed;
  const originalRoot = Symbol("root");
  const appid = file.record("APPID", "tsdraft");
  const root = file.root === undefined ? undefined : file.entries(file.root);
  const dictionary = [...(root ?? [])].find(([key]) => key === "TSDRAFT")?.[1];
  const xrecord = dictionary === undefined ? undefined : file.entries(dictionary)?.get(name);

  // If a callback returns non-string data, reuse its result exactly once.
  return attempt(
    () => {
      const result = ask("planRecord", { seed: hex(first), appid, dictionary, xrecord });

      return { ...result, handseed: BigInt("0x" + result.handseed) };
    },
    () =>
      planRecord(
        { handseed: first },
        {
          record: () => appid,
          root: originalRoot,
          entries: (d) =>
            d === originalRoot ? new Map([["TSDRAFT", dictionary]]) : new Map([[name, xrecord]]),
        },
        name,
      ),
  );
}

function namesOf(ask, read, spaces) {
  for (const key of ["images", "underlays"]) {
    const files = [];

    for (const space of spaces) {
      const defs =
        key === "images"
          ? imageDefinitions(drawingImages(space.drawing))
          : underlayDefinitions(drawingUnderlays(space.drawing));

      for (const def of defs) files.push({ def, space });
    }

    if (!files.length) continue;

    const row = (d, held) => ({
      held,
      name: d.name,
      page: d.page,
      loaded: d.loaded,
      id: JSON.stringify([held ? d.path : writtenImagePath(d.path), d.page ?? d.pixels]),
    });

    const rows = read[key].map((d) => row(d, true));

    for (const { def } of files) rows.push(row(def, false));
    const names = ask("fileNames", { rows });
    files.forEach(({ def, space }, i) => space.fileNames.set(def.handle, names[i]));
  }
}

// An absent group still gives the live record its own handle property.
function attachHandles(records) {
  for (const [i, record] of records.entries()) {
    if (Object.hasOwn(record, "handle")) continue;
    const { kind, section, groups } = record;
    records[i] = { kind, section, handle: undefined, groups };
  }
}

function draw(ask, drawing, layout, file) {
  let text;

  try {
    text = toDXF(drawing);
  } catch (error) {
    const where = layout === undefined ? "model space" : "the layout " + JSON.stringify(layout);
    throw new EditError(
      "The additions of " +
        where +
        " cannot be written: " +
        (error instanceof Error ? error.message : String(error)),
    );
  }

  const { records, meta } = ask("drawnRecords", { text, details: true });

  attachHandles(records);

  return {
    layout,
    drawing,
    text,
    records,
    meta,
    written: file.writes?.(drawing),
    fileNames: new Map(),
  };
}

// Resolve only dictionary entries reached from the root. Callers can
// supply their own maps, so their values are requested in file order.
function lookup(space, file) {
  const { layout, meta: rows, fileNames, written } = space;
  const target = file.space(layout);

  if (target === undefined)
    throw new EditError(
      layout === undefined
        ? "The file has no model space"
        : "The file has no layout " + JSON.stringify(layout),
    );
  const by = new Map();
  let root;

  for (const r of rows) {
    if (r.h !== undefined) by.set(r.h, r);

    if (r.model) r.own = target;

    if (r.query) r.own = file.record(...r.query);

    if (r.section === "OBJECTS" && r.kind === "DICTIONARY") root ??= r.h;

    if (
      written &&
      r.h !== undefined &&
      r.own === undefined &&
      (r.section === "OBJECTS" || (r.query && r.kind !== "BLOCK_RECORD" && r.kind !== "TABLE"))
    )
      r.skip = !written.has(r.h);
  }

  const held = new Map();

  if (root !== undefined) {
    const queue = [[root, "", file.root]];
    const seen = new Set();
    let budget = limit;

    for (let i = 0; i < queue.length && i < rows.length; i++) {
      const [h, path, own] = queue[i];
      const r = by.get(h);

      if (own !== undefined) held.set(h, own);
      const entries = own === undefined ? undefined : file.entries(own);

      if (!r || !(r.kind === "DICTIONARY" || r.kind === "ACDBDICTIONARYWDFLT")) continue;
      const keys = new Map();

      for (const [name, value] of entries ?? []) {
        const key = layerKey(name);

        if (!keys.has(key)) keys.set(key, value);
      }

      for (const entry of r.entries ?? []) {
        const [value, , handle] = entry;
        const name = fileNames.get(handle) ?? (isStandIn(value) ? "Standard" : value);
        entry[0] = fileNames.get(handle) ?? textOnce(value);

        if (seen.has(handle)) continue;
        seen.add(handle);
        budget -= path.length + name.length + 1;

        if (budget < 0) throw declined;
        const full = path + "/" + name.toUpperCase();
        const item = by.get(handle);

        if (item) item.path = full;
        queue.push([handle, full, keys.get(layerKey(name))]);
      }
    }
  }

  return { layout, rows, held: [...held] };
}

function planned(ask, read, edit, file, reuse = new Map()) {
  const drawings = drawnSpaces(read, edit);
  const copied = copyPlan(read, edit, file.handseed);
  const layouts = [];
  const additions = edit.additions;

  if (additions) {
    if (additions.model.length) layouts.push(undefined);

    for (const name in additions.layouts) if (additions.layouts[name]?.length) layouts.push(name);
  }

  const seed = hex(copied.next);
  const classes = [...file.classes];
  const work = drawings.map((drawing, i) => draw(ask, drawing, layouts[i], file));
  namesOf(ask, read, work);
  const sources = work.map((space) => lookup(space, file));

  for (const [i, space] of work.entries()) {
    sources[i].entities = space.drawing.entities.map((e, k) => {
      const id = e.id ?? placeId(space.layout, k);

      return {
        id,
        reuse: reuse.get(idKey(id)),
        target: e.kind === "leader" ? e.target : undefined,
      };
    });
  }

  const result = ask("planAdditions", {
    spaces: sources,
    seed,
    classes,
    high: [...copied.anonymous],
  });

  if (result.error) throw new EditError(result.error);

  const spaces = work.map(({ layout, drawing, text, records, fileNames }, i) => ({
    layout,
    drawing,
    text,
    records,
    handles: new Map(result.spaces[i].handles),
    names: new Map(result.spaces[i].names),
    ...(fileNames.size && { fileNames }),
  }));

  const transplants = result.transplants.map((t) => ({
    ...t,
    record: spaces[t.space].records[t.record],
  }));

  const patches = result.patches;

  if (result.inserts.length) {
    const owner = new Map();

    for (const t of transplants) if (!owner.has(t.handle)) owner.set(t.handle, t.space);
    const blocks = result.spaces.map((space) => new Map(space.blocks));

    for (const [i, key, handle] of result.inserts) {
      const block = file.record("BLOCK_RECORD", key);
      const record = block ?? blocks[i].get(key);
      const source = owner.get(record);

      if (block === undefined ? source !== undefined && source !== i : source === undefined)
        patches.push({ kind: "list", record, list: "{BLKREFS", code: 331, handle });
    }
  }

  return {
    spaces,
    transplants,
    patches,
    classes: result.classes.map(([s, j]) => spaces[s].records[j]),
    handseed: BigInt("0x" + result.seed),
    marked: new Map(result.marked),
  };
}

// Keep omitted values, own undefined properties and numeric values intact.
// Only strings in reference fields cross the boundary for rebinding.
function snapshot(space) {
  const read = readDXFNow(space.text, { geometry: true });
  const slots = [];
  const refs = [];
  const definitions = [];
  const items = [];

  function copy(item, depth = 0) {
    if (depth > 32 || !isObjectOrArray(item)) return item;

    if (Array.isArray(item)) return item.map((value) => copy(value, depth + 1));
    const out = Object.fromEntries(Object.entries(item));

    for (const [key, value] of Object.entries(out)) {
      if (
        isString(value) &&
        (key === "handle" ||
          key === "definition" ||
          key.endsWith("Handle") ||
          key === "style" ||
          key === "textStyle" ||
          key === "name" ||
          key === "block")
      ) {
        slots.push([out, key]);
        refs.push([key, value]);
      } else out[key] = copy(value, depth + 1);
    }

    return out;
  }

  function add(table, item) {
    definitions.push({ table, handle: item.handle, name: item.name, anonymous: item.anonymous });
    items.push(copy(item));
  }

  for (const item of read.model.entities ?? []) add("entity", item);
  const census = copy(read.model.census);

  for (const key of tables) for (const item of read[key] ?? []) add(key, item);
  const data = { refs, definitions, handles: [...space.handles], names: [...space.names] };

  return { slots, items, census, data };
}

function positioned(entity, fonts) {
  const fixed = (t) => (t.startFrom === "widths" ? { ...t, startFrom: "file", stored: t.at } : t);

  if (entity.kind === "text") {
    const style = fonts.get(layerKey(entity.style));

    if (style && entity.alignAt !== undefined) {
      const point = placedText(entity, entity.value, entity.height, [style])?.stored;

      if (point) return { ...entity, at: point, stored: point, startFrom: "file" };
    }

    return fixed(entity);
  }

  if (entity.kind === "insert" && entity.attributes !== undefined)
    return { ...entity, attributes: entity.attributes.map(fixed) };

  return entity;
}

function added(ask, read, edit, file) {
  const replaced = replacement(read, edit);
  const plan = planned(ask, read, edit, file, replaced.reuse);

  const fonts = new Map(
    read.textStyles
      .values()
      .filter((s) => textFontOf(s))
      .map((s) => [layerKey(s.name), s]),
  );

  const snapshots = plan.spaces.map(snapshot);

  const results = ask("addedOf", {
    taken: plan.transplants.map((t) => t.handle),
    marked: [...plan.marked].map(([key, m]) => [key, m.id]),
    spaces: snapshots.map((s) => s.data),
  });

  const marks = new Map();
  const record = [];
  const requests = [];
  const targets = [];
  const lists = Object.fromEntries(tables.map((key) => [key, []]));

  const spaces = plan.spaces.map((space, i) => {
    const { slots, items, census, data } = snapshots[i];
    const { values, keep } = results[i];
    slots.forEach(([object, key], j) => {
      object[key] = values[j];
    });
    const entities = [];
    const starts = new Map();
    const selected = new Map(keep.map((k) => [k.index, k]));

    for (const [j, item] of items.entries()) {
      const source = data.definitions[j];
      const { table } = source;
      const selection = selected.get(j);

      if (table !== "entity" && !selection) continue;
      const own = table === "entity" ? positioned(item, fonts) : item;

      if (selection?.id !== undefined) {
        const { handle, id } = selection;

        if (table === "entity") requests.push({ entity: own });
        else {
          const { handle: _handle, ...rest } = own;
          requests.push({
            definition: JSON.stringify(table === "blocks" ? { name: own.name } : rest),
          });
        }

        targets.push(table === "entity" ? own : undefined);
        record.push({ id, handle });
      }

      if (table === "entity") {
        if (own.kind === "text" && own.handle !== undefined) starts.set(own.handle, own.at);
        const target = plan.marked.get(own.handle)?.target;

        if (own.kind === "multileader" && target !== undefined) leaderTargets.set(own, target);
        entities.push(own);
      } else {
        const name = table === "blocks" ? undefined : space.fileNames?.get(source.handle);
        lists[table].push(name === undefined ? own : { ...own, name });
      }
    }

    for (const text of census.texts) if (starts.has(text.handle)) text.at = starts.get(text.handle);

    return { layout: space.layout, entities, census };
  });

  if (requests.length) {
    const digests = attempt(
      () => ask("marks", { rows: requests }),
      () =>
        requests.map((r) =>
          r.entity ? markHash(r.entity) : sha256Text(r.definition).slice(0, 32),
        ),
    );

    for (const [i, { id, handle }] of record.entries()) {
      const mark = { format: "1", name: edit.name, id, handle, hash: digests[i] };
      marks.set(handle, mark);

      if (targets[i]) targets[i].mark = mark;
    }
  }

  if (!lists.images.length) delete lists.images;

  if (!lists.underlays.length) delete lists.underlays;

  return { plan, replaced, spaces, marks, ...lists, record };
}

export function additionsAPI(call) {
  function ask(op, fields) {
    const packet = { op, ...fields };
    const bytes = op === "refersBy" ? plainBytes(packet, 256) : readBytes(packet, true);

    if (!bytes) throw declined;

    const data = requestBytes(
      call,
      "tsdraft_additions",
      bytes,
      Math.min(65536, bytes.length + 256),
      limit,
    );

    if (!data) throw declined;

    return JSON.parse(decoder.decode(data)).value;
  }

  return {
    refersBy: (code) =>
      attempt(
        () => {
          if (!isNumber(code)) throw declined;

          return ask("refersBy", { code });
        },
        () => refersBy(code),
      ),
    drawnRecords: (text) =>
      attempt(
        () => {
          if (!isString(text)) throw declined;
          const { records } = ask("drawnRecords", { text });

          attachHandles(records);

          return records;
        },
        () => drawnRecords(text),
      ),
    planRecord: (plan, file, name) => recordOf(ask, plan, file, name),
    readAdditionsFile: (read) =>
      attempt(
        () => fileOf(ask, read),
        () => readAdditionsFile(read),
      ),
    addedBlocks: (read, edited) =>
      read === edited
        ? []
        : attempt(
            () => ask("addedBlocks", { before: blockHandles(read), after: blockHandles(edited) }),
            () => addedBlocks(read, edited),
          ),
    planAdditions: (...args) =>
      attempt(
        () => planned(ask, ...args),
        () => planAdditions(...args),
      ),
    addedOf: (...args) =>
      attempt(
        () => added(ask, ...args),
        () => addedOf(...args),
      ),
  };
}
