// Send only the parts of the read an operation consumes. Slots refer
// back to live objects, including the original entities with call sites.
import * as reference from "../src/index.ts";
import { isString, isNumber, isBoolean } from "../src/guards.ts";
import { isProxy, readBytes } from "./dwg-snapshot.mjs";
import { requestBytes } from "./response.mjs";

const decline = Symbol("unsupported edit data");
const limit = 64 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const none = { reuse: new Map(), erase: [], places: new Map(), problems: [], kindChanged: [] };
const indexes = new WeakMap();
const attachments = new WeakMap();

function data(object) {
  if (!object || isProxy?.(object)) throw decline;
  const proto = Object.getPrototypeOf(object);

  if (proto !== Object.prototype && proto !== null) throw decline;

  return object;
}

function get(object, key) {
  const item = Object.getOwnPropertyDescriptor(data(object), key);

  if (!item) {
    if (key in object) throw decline;

    return;
  }

  if (!("value" in item) || !item.enumerable) throw decline;

  return item.value;
}

function string(value) {
  if (!isString(value)) throw decline;

  return value;
}

function handle(object, key = "handle") {
  const value = get(object, key);

  if (value === undefined) return;

  if (!isString(value) || !value.length || value.length > 256 || !/^[ -~]+$/.test(value))
    throw decline;

  return value;
}

function array(value) {
  if (
    isProxy?.(value) ||
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    value.length > 400000 ||
    Object.hasOwn(value, Symbol.iterator) ||
    Object.hasOwn(value, "forEach") ||
    Object.hasOwn(value, "map") ||
    Object.hasOwn(value, "flatMap")
  )
    throw decline;

  return value;
}

function mapList(value, fn) {
  const list = array(value);
  const out = [];

  for (let i = 0; i < list.length; i++) {
    const item = Object.getOwnPropertyDescriptor(list, i);

    if (!item || !("value" in item)) throw decline;
    out.push(fn(item.value, i));
  }

  return out;
}

// Bound the projected lists before allocating a slot per element.
// Sharing a large array across many records must not multiply the work
// without limit before the byte encoder sees the resulting document.
function traversal() {
  let left = 800000;

  return (value, fn) => {
    left -= array(value).length;

    if (left < 0) throw decline;

    return mapList(value, fn);
  };
}

function dictionary(object, fn) {
  data(object);

  for (const key in object) {
    if (!Object.hasOwn(object, key)) throw decline;
    fn(key, get(object, key));
  }
}

function lookup(map, key) {
  if (
    !map ||
    isProxy?.(map) ||
    Object.getPrototypeOf(map) !== Map.prototype ||
    Object.hasOwn(map, "get")
  )
    throw decline;

  return map.get(key);
}

function buildIndex(read, run) {
  const walk = traversal();
  const pool = [];
  const spaces = [];
  const ref = (value) => pool.push(value) - 1;

  function space(s, kind) {
    const id = spaces.length;
    const name = kind === "model" ? undefined : string(get(s, "name"));
    const place = kind === "model" ? { kind } : { kind, name };
    spaces.push({ source: s, place, unread: kind === "model" ? { kind } : place });

    const entities = walk(get(s, "entities") ?? [], (entity) => {
      const kind = string(get(entity, "kind"));
      const row = { ref: ref(entity), kind, handle: handle(entity) };

      if (kind === "insert") {
        row.block = string(get(entity, "block"));

        if (row.handle !== undefined)
          row.attributes = walk(get(entity, "attributes") ?? [], (a) => ({ handle: handle(a) }));
      } else {
        const picture = get(entity, "blockHandle");

        if (isString(picture)) row.blockHandle = handle(entity, "blockHandle");
      }

      return row;
    });

    const out = { ref: id, name, entities };

    if (kind === "block") {
      if (!get(s, "entities")) throw decline;
      out.handle = handle(s);
    } else {
      out.unread = walk(get(s, "unread") ?? [], (u) => ({ ref: ref(u), handle: handle(u) }));

      if (kind === "layout")
        out.viewports = walk(get(s, "viewports"), (v) => ({
          ref: ref(v),
          handle: handle(v),
          clipBy: handle(v, "clipBy"),
        }));
    }

    return out;
  }

  const model = space(get(read, "model"), "model");
  const layouts = walk(get(read, "layouts"), (s) => space(s, "layout"));
  const blocks = walk(get(read, "blocks"), (s) => space(s, "block"));
  const result = run("index", { model, layouts, blocks });
  const byHandle = new Map();
  const byName = new Map();
  const byBlock = new Map();

  for (const [key, kind, id, target] of result.by) {
    const { source, place, unread } = spaces[id];
    let at;

    switch (kind) {
      case "entity":
        at = { kind, space: place, entity: pool[target] };
        break;
      case "unread":
        at = { kind, space: unread, unread: pool[target] };
        break;
      case "attribute":
        at = { kind, space: place, insert: target };
        break;
      case "viewport":
        at = { kind, layout: source, viewport: pool[target] };
        break;
      case "picture":
        at = { kind, block: place.name, of: target };
        break;
      default:
        throw decline;
    }

    byHandle.set(key, at);
  }

  for (const [name, h, id] of result.blocks) {
    const block = spaces[id].source;
    byName.set(name, block);

    if (h) byBlock.set(h, block);
  }

  return {
    byHandle,
    blocks: byName,
    blocksByHandle: byBlock,
    inserts: new Map(result.inserts),
    insertsInBlocks: new Set(result.nested),
    clips: new Map(result.clips),
    pictures: new Map(result.pictures),
  };
}

function statement(s, walk = mapList) {
  const kind = string(get(s, "kind"));

  if (kind === "xref" || kind === "layer") return { kind, name: string(get(s, "name")) };

  if (kind === "viewport" || kind === "vertices" || kind === "change") {
    const h = handle(s);

    if (!h) throw decline;
    let tags;

    if (kind === "change") {
      const attrs = get(get(s, "changes"), "attributes");

      if (attrs !== undefined) tags = Object.keys(data(attrs));
    }

    return { kind, handle: h, tags };
  }

  const handles = walk(get(s, "handles"), (value) => {
    if (!isString(value) || !value.length || value.length > 256 || !/^[ -~]+$/.test(value))
      throw decline;

    return value;
  });

  return { kind, handles };
}

function related(index, step, h, reached, walk) {
  const { kind, tags } = step;
  const row = { h };

  if (kind === "viewport" || kind === "layer" || kind === "xref") return row;

  if (kind !== "change" && reached?.(h)) return row;
  const at = lookup(get(index, "byHandle"), h);

  if (at === undefined) return row;
  const type = get(at, "kind");

  if (type === "viewport" && kind !== "change") row.clipBy = handle(get(at, "viewport"), "clipBy");

  if (type !== "entity") return row;
  const entity = get(at, "entity");
  row.entity = string(get(entity, "kind"));

  if (row.entity === "insert") {
    if (kind !== "change" || tags !== undefined)
      row.attrs = walk(get(entity, "attributes") ?? [], (a) => ({
        handle: handle(a),
        tag: kind === "change" ? string(get(a, "tag")) : undefined,
      }));
  } else if (kind !== "change" && (kind === "erase" || row.entity !== "table")) {
    const raw = get(entity, "blockHandle");

    if (isString(raw)) {
      const key = reference.canonicalHandle(raw);
      row.handle = handle(entity);
      row.owner = lookup(get(index, "pictures"), key);

      if (row.owner !== undefined) {
        const block = lookup(get(index, "blocksByHandle"), key);

        if (block) row.children = walk(get(block, "entities"), (e) => handle(e) ?? null);
      }
    }
  }

  return row;
}

function expand(index, statements, run, single, reached) {
  const keys = run("names", { statements });

  if (!Array.isArray(keys) || keys.length !== statements.length) throw decline;
  const seen = new Set();
  const walk = traversal();

  const steps = statements.map((step, i) => {
    const items = keys[i].map((h) => {
      // Once a prior statement named the handle, no second expansion
      // can use its children (except for a change's named attributes).
      if (!single && step.kind !== "change" && seen.has(h)) return { h };
      seen.add(h);

      return related(index, step, h, reached, walk);
    });

    return { kind: step.kind, tags: step.tags, items };
  });

  return run(single ? "reach" : "edit", { steps });
}

function lengths(edit) {
  const a = get(edit, "additions");

  if (a === undefined) return [];
  const sizes = [array(get(a, "model")).length];

  if (sizes[0]) return sizes;

  for (const key of ["layouts", "definitions"]) {
    const lists = get(a, key);

    if (lists != null)
      dictionary(lists, (_, list) => sizes.push(list == null ? 0 : array(list).length));
  }

  return sizes;
}

function history(read) {
  return mapList(get(read, "edits") ?? [], (entry) => ({
    name: string(get(entry, "name")),
    size: array(get(entry, "additions")).length,
  }));
}

function additions(edit, objects) {
  const walk = traversal();
  const a = get(edit, "additions");

  if (a === undefined) return [];
  const groups = [];

  function group(space, list) {
    const items = walk(list, (entity) => {
      const id = get(entity, "id") ?? undefined;

      if (id !== undefined && !isString(id)) throw decline;
      const kind = objects ? undefined : string(get(entity, "kind"));

      return { id, kind, ref: objects ? objects.push({ entity, space }) - 1 : 0 };
    });

    groups.push({ space, items });
  }

  group("", get(a, "model"));
  const layouts = get(a, "layouts");

  if (layouts != null) dictionary(layouts, (name, list) => group(name, list ?? []));

  return groups;
}

function replacement(read, edit, run) {
  const walk = traversal();
  const name = string(get(edit, "name"));
  const i = run("prior", { history: history(read), name });

  if (i === null) return none;

  const previous = walk(get(get(read, "edits")[i], "additions"), (a) => ({
    id: string(get(a, "id")),
    handle: string(handle(a)),
  }));

  const erased = [];
  walk(get(edit, "statements"), (s) => {
    if (get(s, "kind") === "erase") for (const h of statement(s, walk).handles) erased.push(h);
  });

  function space(s, space) {
    const items = walk(get(s, "entities") ?? [], (e) => {
      const h = handle(e);

      return h !== undefined && get(e, "mark") !== undefined ? e : { handle: h };
    });

    return { space, items };
  }

  const spaces = [
    space(get(read, "model"), ""),
    ...walk(get(read, "layouts"), (l) => space(l, string(get(l, "name")))),
  ];

  const result = run("replace", {
    name,
    groups: additions(edit),
    previous,
    erased,
    spaces,
    only: get(read, "only") !== undefined,
  });

  return { ...result, reuse: new Map(result.reuse), places: new Map(result.places) };
}

function xrefList(read, statements, run) {
  const keys = run("keys", { items: statements });
  let map = attachments.get(read);

  if (!map) {
    const list = get(read, "xrefs");
    const names = mapList(list, (x) => string(get(x, "name")));
    const slots = run("xrefs", { names });
    map = new Map(slots.map(([key, i]) => [key, list[i]]));
    attachments.set(read, map);
  }

  return keys.map((k) => map.get(k));
}

export function reachAPI(call) {
  function run(op, body) {
    // Small scalar calls contain only strings and finite numbers that
    // have already been checked. Avoid a drawing-sized scratch buffer.
    let input;

    if ((op === "file" || op === "place") && !("toJSON" in Object.prototype)) {
      if ((body.layout?.length ?? 0) > 4096 || (body.kind?.length ?? 0) > 4096) throw decline;
      input = encoder.encode(JSON.stringify({ op, ...body }));
    } else input = readBytes({ op, ...body }, true);

    if (!input) throw decline;

    const result = requestBytes(
      call,
      "tsdraft_reach",
      input,
      Math.max(256, Math.min(input.length, 65536)),
      limit,
    );

    if (!result?.length) throw decline;
    let reply;

    try {
      reply = JSON.parse(decoder.decode(result));
    } catch {
      throw decline;
    }

    if (!reply || !Object.hasOwn(reply, "value")) throw decline;

    return reply.value;
  }

  const methods = {
    indexRead(read) {
      const cached = indexes.get(read);

      if (cached) return cached;
      const value = buildIndex(read, run);
      indexes.set(read, value);

      return value;
    },
    editReach(edit, index) {
      const walk = traversal();

      const result = expand(
        index,
        walk(get(edit, "statements"), (s) => statement(s, walk)),
        run,
        false,
      );

      return {
        erased: new Map(result.erased),
        moved: new Map(result.moved),
        changed: new Map(result.changed),
        copied: new Map(result.copied),
        twice: result.twice,
      };
    },
    xrefOf(read, s) {
      const [x] = xrefList(read, [{ name: string(get(s, "name")) }], run);

      return x !== undefined && !string(get(x, "name")).includes("|") ? x : undefined;
    },
    xrefPathsHeld(read, edit) {
      const statements = mapList(get(edit, "statements"), (s) => {
        const kind = string(get(s, "kind"));

        if (kind !== "xref") return { kind };

        return { kind, name: string(get(s, "name")), path: string(get(get(s, "changes"), "path")) };
      });

      if (statements[0]?.kind === "xref") {
        const refs = xrefList(read, statements, run);
        statements.forEach((s, i) => {
          if (refs[i] !== undefined) {
            s.name = string(get(refs[i], "name"));
            s.actual = string(get(refs[i], "path"));
          }
        });
      }

      return run("held", { items: statements });
    },
    placeId(layout, index) {
      if (
        (layout !== undefined && !isString(layout)) ||
        !isNumber(index) ||
        !Number.isSafeInteger(index) ||
        Object.is(index, -0)
      )
        throw decline;

      return run("place", { layout, index });
    },
    additionIds(edit) {
      const objects = [];
      const slots = run("ids", { groups: additions(edit, objects) });

      return new Map(slots.map(([key, i]) => [key, objects[i]]));
    },
    addsNothing(edit) {
      return run("nothing", { lengths: lengths(edit) });
    },
    writesAdditions(read, edit) {
      const sizes = lengths(edit);

      if (sizes.some((n) => n > 0)) return run("writes", { lengths: sizes });

      return run("writes", {
        lengths: sizes,
        name: string(get(edit, "name")),
        history: history(read),
      });
    },
    replacement(read, edit) {
      return replacement(read, edit, run);
    },
    withReplacement(edit, r) {
      const map = get(r, "reuse");

      if (
        !map ||
        isProxy?.(map) ||
        Object.getPrototypeOf(map) !== Map.prototype ||
        Object.hasOwn(map, "values")
      )
        throw decline;

      const next = run("with", {
        erase: mapList(get(r, "erase"), string),
        reuse: Array.from(map.values(), string),
      });

      if (next === null) return edit;

      return { ...edit, statements: [...edit.statements, next] };
    },
    fileKind(entity) {
      const kind = string(get(entity, "kind"));

      if (!/^[ -~]+$/.test(kind)) throw decline;
      let key;

      if (kind === "polyline") key = "heavy";

      if (kind === "solid") key = "trace";

      if (kind === "radial-dimension") key = "type";
      const input = { kind };

      if (key !== undefined) {
        const value = get(entity, key);

        if (value !== undefined && !(key === "type" ? isString(value) : isBoolean(value)))
          throw decline;
        input[key] = value;
      }

      return run("file", input);
    },
    markGroups(m) {
      const mark = {};

      for (const key of ["format", "name", "id", "handle", "hash"]) mark[key] = string(get(m, key));

      return run("groups", mark);
    },
    recordAdditions(groups) {
      return run("records", {
        groups: mapList(groups, (g) => {
          const code = get(g, "code");

          if (!isNumber(code)) throw decline;
          const value = code === 1 || code === 2 ? get(g, "value") : undefined;

          return { code, value: isString(value) ? value : undefined };
        }),
      });
    },
    markHash(e) {
      data(e);

      return run("hash", { e });
    },
    markUnchanged(e) {
      const mark = get(e, "mark");

      if (mark === undefined) return run("unchanged", { e: {} });
      string(handle(mark));
      handle(e);

      return run("unchanged", { e });
    },
  };

  const api = {};

  for (const [name, method] of Object.entries(methods)) {
    api[name] = (...args) => {
      try {
        return method(...args);
      } catch (error) {
        if (error !== decline) throw error;

        return reference[name](...args);
      }
    };
  }

  // The predicate is user code. It runs once per canonical named handle,
  // interleaved with index reads. Preserve thrown errors and never call
  // the predicate a second time if the host refuses a later request.
  api.reachOf = (index, s, reached) => {
    const answers = [];

    function record(h) {
      const answer = reached(h);
      answers.push(answer);

      return answer;
    }

    try {
      return expand(index, [statement(s)], run, true, reached === undefined ? undefined : record);
    } catch (error) {
      if (error !== decline) throw error;

      if (!answers.length) return reference.reachOf(index, s, reached);
      let i = 0;

      return reference.reachOf(index, s, (h) => (i < answers.length ? answers[i++] : reached(h)));
    }
  };

  return api;
}
