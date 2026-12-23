import { copies, copyKey, copyPlan, isContext, Refusals } from "../src/edit/copy.ts";
import { copyPlanOf, editedRead } from "../src/edit/edited.ts";
import { statementPlace } from "../src/edit/changes.ts";
import { rectangleRoute } from "../src/edit/revision.ts";
import { EDIT_FORMAT, EditError, canonicalHandle } from "../src/edit/model.ts";
import { ownPicture, partedLeaderNote } from "../src/edit/reach.ts";
import { handleProblem } from "../src/edit/lint.ts";
import { sheetShows, spaceShows, viewportToPaper } from "../src/read/questions.ts";
import { isBigint, isObjectOrArray, isString } from "../src/guards.ts";
import { isProxy, plainBytes, readBytes } from "./dwg-snapshot.mjs";
import { reachAPI } from "./reach-api.mjs";
import { transformAPI } from "./transform-api.mjs";
import { requestBytes } from "./response.mjs";

const reference = {
  copies,
  copyKey,
  copyPlan,
  isContext,
  copyPlanOf,
  statementPlace,
  rectangleRoute,
};

const decline = Symbol("unsupported copy input");
const decoder = new TextDecoder("utf-8", { fatal: true });

function get(o, key) {
  if (!isObjectOrArray(o) || isProxy?.(o)) throw decline;
  const d = Object.getOwnPropertyDescriptor(o, key);

  if (!d) {
    if (key in o) throw decline;

    return;
  }

  if (!("value" in d)) throw decline;

  return d.value;
}

function array(values) {
  if (
    isProxy?.(values) ||
    !Array.isArray(values) ||
    Object.getPrototypeOf(values) !== Array.prototype ||
    values.length > 1000000 ||
    Object.hasOwn(values, Symbol.iterator) ||
    ["map", "flatMap", "some", "forEach"].some((key) => Object.hasOwn(values, key))
  )
    throw decline;

  return values;
}

function string(value) {
  if (!isString(value)) throw decline;

  return value;
}

function handle(e, key = "handle") {
  const value = get(e, key);

  if (value === undefined) return;

  if (!isString(value) || !value.length || value.length > 256 || !/^[ -~]+$/.test(value))
    throw decline;

  return value;
}

// Repeated arrays cost the size of their projection each time.
function walker() {
  let remaining = 1000000;

  return (values, fn) => {
    remaining -= array(values).length;

    if (remaining < 0) throw decline;
    const out = [];

    for (let i = 0; i < values.length; i++) out.push(fn(get(values, i), i));

    return out;
  };
}

// The dependency graph has no geometry. Source records stay in the
// read until the handle pass has assigned every forward reference.
function entityRow(e, walk) {
  const kind = string(get(e, "kind"));
  const out = { kind, handle: handle(e) };

  if (kind === "insert") {
    out.block = string(get(e, "block"));
    out.blockHandle = handle(e, "blockHandle");
    const attributes = get(e, "attributes");

    if (attributes !== undefined) out.tags = walk(attributes, (a) => handle(a) ?? null);
  }

  if (kind === "leader") out.note = handle(e, "note");

  if (kind === "hatch" && get(e, "associative")) {
    out.loops = walk(get(e, "loops"), (l) => walk(get(l, "boundaries") ?? [], string));
  }

  return out;
}

function candidates(read, edit, reach, walk) {
  const index = reach.indexRead(read);
  const touched = reach.editReach(edit, index);
  const replaced = reach.replacement(read, edit);

  const skip = new Set([
    ...touched.twice.map(([h]) => h),
    ...replaced.erase,
    ...replaced.reuse.values(),
  ]);

  const pictures = new Set();

  const sources = [],
    rows = [];

  let inserts = false;
  edit.statements.forEach((s, statement) => {
    if (s.kind !== "copy") return;
    const unique = new Set();

    for (const h of s.handles) {
      const key = canonicalHandle(h);

      if (unique.has(key)) skip.add(key);
      unique.add(key);
    }

    for (const h of unique) {
      const at = index.byHandle.get(h);

      if (at?.kind !== "entity" || at.space.kind === "block" || skip.has(h)) continue;

      // The per-edit anonymous-block cap depends on earlier successes,
      // so leave it for the allocation walk rather than the lint query.
      if (
        handleProblem(read, index, edit, statement, h, false)?.severity === "error" ||
        partedLeaderNote(index, touched, "copy", statement, h) !== undefined
      )
        continue;
      const picture = ownPicture(index, at.entity);

      if (picture !== undefined) pictures.add(picture);
      const entity = entityRow(at.entity, walk);

      if (entity.kind === "insert") inserts = true;
      rows.push({ statement: String(statement), entity, picture });
      sources.push({ statement, of: h, space: at.space, entity: at.entity });
    }
  });

  return { sources, rows, pictures, inserts };
}

function inputs(read, edit, seed, reach, run, hasCopy) {
  const walk = walker();
  let selected = { rows: [], sources: [], pictures: new Set(), inserts: false };

  if (hasCopy && run(8, edit) && get(get(read, "model"), "entities") !== undefined)
    selected = candidates(read, edit, reach, walk);

  const blocks = walk(get(read, "blocks"), (b) => {
    const name = string(get(b, "name"));

    if (!selected.inserts && !selected.pictures.size) return { name };
    const id = handle(b);
    const record = { name, handle: id };

    if (
      id !== undefined &&
      (selected.pictures.has(canonicalHandle(id)) || (selected.inserts && /^\*U\d+$/i.test(name)))
    ) {
      record.dynamic = get(b, "stateOf") !== undefined;
      record.entities = walk(get(b, "entities"), (e) => entityRow(e, walk));
      record.definitions = walk(get(b, "attributeDefinitions") ?? [], (d) => handle(d) ?? null);
      const order = get(b, "drawOrder");

      if (order !== undefined) record.order = walk(order, string);
    }

    return record;
  });

  return {
    sources: selected.sources,
    request: { seed: seed.toString(16).toUpperCase(), blocks, rows: selected.rows },
  };
}

function copyRecord(original, patch, transform, geometry) {
  const moved = transform ? geometry.movedEntity(original, transform) : original;
  const result = { ...moved, handle: patch.handle || undefined };
  delete result.mark;

  if (patch.tags)
    result.attributes = moved.attributes.map((a, i) => ({
      ...a,
      handle: patch.tags[i] || undefined,
    }));

  if (patch.note !== undefined) {
    delete result.note;

    if (patch.note) result.note = patch.note;
  }

  if (patch.loops !== undefined) {
    result.loops = moved.loops.map((l, i) => {
      const { boundaries, ...rest } = l;

      return patch.loops && boundaries !== undefined
        ? { ...rest, boundaries: patch.loops[i] }
        : rest;
    });

    if (!patch.loops) delete result.associative;
  }

  if (patch.block !== undefined) result.block = patch.block;

  if (patch.blockHandle) result.blockHandle = patch.blockHandle;

  return result;
}

function assemble(read, edit, sources, reply, geometry) {
  const handles = new Map(reply.handles);

  function block(patch, transform) {
    const original = read.blocks[patch.slot];

    return {
      ...original,
      handle: patch.handle || undefined,
      name: patch.name,
      entities: original.entities.map((e, i) =>
        copyRecord(e, patch.entities[i], transform, geometry),
      ),
      attributeDefinitions: original.attributeDefinitions.map((d, i) => ({
        ...d,
        handle: patch.definitions[i] || undefined,
      })),
      ...(patch.order !== undefined && { drawOrder: patch.order }),
    };
  }

  const results = reply.copies.map((patch) => {
    const { statement, of, space, entity } = sources[patch.slot];
    const transform = geometry.transformOf(edit.statements[statement], read);
    const picture = patch.picture && block(patch.picture, transform);
    const blocks = patch.blocks?.map((p) => ({ of: p.of, block: block(p) }));
    const made = copyRecord(entity, patch.entity, transform, geometry);

    if (picture && "blockHandle" in made) {
      made.block = picture.name;
      made.blockHandle = picture.handle;
    }

    return {
      statement,
      of,
      handle: handles.get(statement + ":" + of),
      space,
      entity: made,
      ...(picture && { picture }),
      ...(blocks && { blocks }),
      transform,
    };
  });

  const next = reply.next.startsWith("-")
    ? -BigInt("0x" + reply.next.slice(1))
    : BigInt("0x" + reply.next);

  return { copies: results, handles, next, anonymous: new Map(reply.anonymous) };
}

function seedOf(read, reach, run) {
  const walk = walker();
  const records = [];
  const seed = get(get(read, "header"), "handseed");

  const items = [
    "layers",
    "linetypes",
    "textStyles",
    "dimensionStyles",
    "leaderStyles",
    "tableStyles",
    "images",
    "underlays",
    "xrefs",
  ];

  const collect = (e) => {
    const h = get(e, "handle");

    if (h !== undefined) records.push(string(h));
  };

  for (const name of items)
    walk(get(read, name) ?? (name === "leaderStyles" ? [] : undefined), collect);
  walk(get(read, "layouts"), (l) => walk(get(l, "viewports"), collect));

  if (seed !== undefined) {
    const index = reach.indexRead(read);

    for (const h of index.byHandle.keys()) records.push(h);

    for (const h of index.blocksByHandle.keys()) records.push(h);
  }

  const hex = run(5, { seed, records });

  return hex === null ? undefined : BigInt("0x" + hex);
}

// Visibility and viewport clipping belong to the read query. Keep its
// indexes for this read and collapse each repeated box in one Blood call.
function placesOf(read, cache, reach, run) {
  const held = cache.get(read);

  if (held) return held;

  const model = new Map(),
    members = new Map(),
    layouts = [];

  const groups = [];

  function add(map, h, box) {
    let group = map.get(h);

    if (!group) map.set(h, (group = { box }));
    else {
      if (!group.items) {
        group.items = [group.box];
        groups.push(group);
      }

      group.items.push(box);
    }
  }

  function member(e, layout) {
    if (!e.through.length) return;
    const h = e.through[1] ?? e.handle;

    if (h === undefined) return;
    const key = canonicalHandle(h);
    const index = reach.indexRead(read);
    const at = index.byHandle.get(key);

    if (at?.kind !== "entity" || at.space.kind !== "block") return;
    const name = at.space.name;

    if (index.inserts.get(name) !== 1 || index.insertsInBlocks.has(name)) return;

    if (!members.has(key)) members.set(key, new Map());
    add(members.get(key), layout, e.box);
  }

  for (const e of spaceShows(read)?.entities ?? []) {
    if (e.xrefs.length) continue;
    member(e);
    const h = e.through[0] ?? e.handle;

    if (h !== undefined) add(model, canonicalHandle(h), e.box);
  }

  const names = new Set();

  for (const layout of read.layouts) {
    if (layout.entities === undefined || names.has(layout.name)) continue;
    names.add(layout.name);

    const paper = new Map(),
      shown = new Map();

    for (const e of sheetShows(read, layout.name)?.entities ?? []) {
      const h = e.through[0] ?? e.handle;

      if (h === undefined || e.xrefs.length) continue;
      const key = canonicalHandle(h);
      member(e, layout.name);

      if (e.viewport === undefined) add(paper, key, e.box);
      else {
        if (!shown.has(key)) shown.set(key, new Map());
        add(shown.get(key), e.viewport, e.box);
      }
    }

    layouts.push({ name: layout.name, viewports: layout.viewports, paper, shown });
  }

  if (groups.length) {
    const boxes = run(
      9,
      groups.map((g) => g.items),
    );

    groups.forEach((group, i) => {
      group.box = boxes[i];
      delete group.items;
    });
  }

  const result = { model, members, layouts };
  cache.set(read, result);

  return result;
}

function point(p) {
  if (array(p).length !== 2 || !Number.isFinite(get(p, 0)) || !Number.isFinite(get(p, 1)))
    throw decline;

  return p;
}

function place(read, s, after, cache, reach, run) {
  const kind = get(s, "kind");

  if (["layer", "viewport", "xref"].includes(kind)) return { layouts: run(6, {}).sheets };
  const p = placesOf(read, cache, reach, run);

  const handles =
    kind === "change" || kind === "vertices"
      ? [canonicalHandle(get(s, "handle"))]
      : walker()(get(s, "handles"), canonicalHandle);

  let transform;

  if (kind === "move" || kind === "copy") {
    transform = get(s, "transform");

    if (!isObjectOrArray(transform) || Array.isArray(transform)) throw decline;

    for (const key of ["about", "by"]) {
      const p = get(transform, key);

      if (p !== undefined) point(p);
    }

    for (const key of ["rotate", "scale"]) {
      const v = get(transform, key);

      if (v !== undefined && !Number.isFinite(v)) throw decline;
    }
  } else if (kind === "stretch") {
    transform = { by: point(get(s, "by")) };
  }

  const model = [],
    members = [];

  let alone, placed;

  for (const h of handles) {
    const old = p.model.get(h);

    if (old) model.push({ box: old.box, direct: true });
    const index = reach.indexRead(read);
    const at = index.byHandle.get(h);

    if (at?.kind !== "entity" || at.space.kind !== "block") continue;
    alone ??= {
      format: EDIT_FORMAT,
      file: "drawing.dxf",
      name: "preview",
      sha256: read.sha256,
      statements: [s],
    };

    if (handleProblem(read, index, alone, 0, h)?.severity === "error") continue;
    const before = p.members.get(h);

    if (before) members.push(before);

    if (kind === "erase") continue;
    placed ??= placesOf(after ?? editedRead(read, alone), cache, reach, run);
    const newer = placed.members.get(h);

    if (newer) members.push(newer);
  }

  for (const m of members) if (m.has(undefined)) model.push({ box: m.get(undefined).box });

  const sheets = p.layouts.map((l) => {
    const rows = [];

    for (const m of members) if (m.has(l.name)) rows.push({ box: m.get(l.name).box });

    for (const h of handles) {
      if (l.paper.has(h)) rows.push({ box: l.paper.get(h).box, direct: true });

      for (const [i, shown] of l.shown.get(h) ?? []) {
        const v = l.viewports[i];
        const row = { box: shown.box };

        if (transform && v && p.model.has(h)) {
          row.before = p.model.get(h).box;
          row.map = viewportToPaper(v);
        }

        rows.push(row);
      }
    }

    return rows;
  });

  const vertices =
    kind === "vertices" && model.some((row) => row.direct) ? array(get(s, "points")) : undefined;

  const made = run(6, { model, sheets, transform, vertices });
  const layouts = [];

  function box(result, values) {
    return result === 0 ? values[0].box : result;
  }

  made.sheets.forEach((result, i) => {
    if (result !== null) layouts.push({ layout: p.layouts[i].name, box: box(result, sheets[i]) });
  });

  return { ...(made.model !== null && { model: box(made.model, model) }), layouts };
}

export function copyAPI(call) {
  const plans = new WeakMap(),
    places = new WeakMap();

  const reach = reachAPI(call),
    geometry = transformAPI(call);

  function run(op, n) {
    const bytes =
      op === 8 || op === 1
        ? plainBytes(n, 16 << 20)
        : op <= 3
          ? plainBytes(n, 65536)
          : readBytes(n, true);

    if (!bytes || bytes.length > 33554432) throw decline;
    const input = new Uint8Array(bytes.length + 1);
    input[0] = op;
    input.set(bytes, 1);

    const raw = requestBytes(
      call,
      "tsdraft_copy",
      input,
      Math.max(256, Math.min(65536, input.length)),
      64 << 20,
    );

    if (!raw?.length) throw decline;

    let response;

    try {
      response = JSON.parse(decoder.decode(raw));
    } catch {
      throw decline;
    }

    if (!response || !Object.hasOwn(response, "value")) throw decline;

    return response.value;
  }

  function any(edit) {
    const statements = array(get(edit, "statements"));
    const kinds = [];

    // Array.some may stop before an accessor, a hole or a malformed
    // statement. Let Blood decide whether the ordinary prefix suffices.
    try {
      for (let i = 0; i < statements.length; i++) {
        const kind = get(get(statements, i), "kind");
        kinds.push(isString(kind) ? kind : null);
      }
    } catch (error) {
      if (error === decline && kinds.length && run(1, kinds)) return true;
      throw error;
    }

    return run(1, kinds);
  }

  function plan(read, edit, seed, known = false) {
    if (!isBigint(seed)) throw decline;
    const prior = plans.get(edit)?.get(read)?.get(seed);

    if (prior) return prior;
    const { request, sources } = inputs(read, edit, seed, reach, run, known || any(edit));
    const made = assemble(read, edit, sources, run(4, request), geometry);

    if (!plans.has(edit)) plans.set(edit, new WeakMap());
    const byRead = plans.get(edit);

    if (!byRead.has(read)) byRead.set(read, new Map());
    byRead.get(read).set(seed, made);

    return made;
  }

  const methods = {
    copies: any,
    copyKey(statement, handle, of) {
      if (
        !Number.isFinite(statement) ||
        !/^[ -~]*$/.test(string(handle)) ||
        (of !== undefined && !/^[ -~]*$/.test(string(of)))
      )
        throw decline;

      return run(2, { statement, handle, ...(of !== undefined && { of }) });
    },
    isContext(kind) {
      return run(3, string(kind));
    },
    copyPlan(read, edit, seed) {
      return plan(read, edit, seed);
    },
    copyPlanOf(read, edit) {
      if (!any(edit)) return;

      try {
        const seed = seedOf(read, reach, run);

        if (seed !== undefined) return plan(read, edit, seed, true);
      } catch (error) {
        if (!(error instanceof EditError)) throw error;
      }
    },
    statementPlace(read, statement, after) {
      return place(read, statement, after, places, reach, run);
    },
    rectangleRoute(target) {
      return run(7, {
        box: get(target, "box"),
        offset: get(target, "offset"),
        bounds: get(target, "bounds"),
      });
    },
  };

  const api = { Refusals };

  for (const [key, method] of Object.entries(methods)) {
    api[key] = (...args) => {
      try {
        return method(...args);
      } catch (error) {
        if (error !== decline) throw error;

        return reference[key](...args);
      }
    };
  }

  return api;
}
